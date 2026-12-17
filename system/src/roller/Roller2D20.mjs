import { BANDS, combatEnabled, gridEnabled, gridRanges } from "../config.mjs";
import { recoveryEffect } from "../effects.mjs";
import {
	attackOrigin, gridDistance, locationAt, locationName, nonNegativeInt, rangeModifier,
} from "../utils/FalloutUtils.mjs";

export class Roller2D20 {
	dicesRolled = [];

	successTreshold = 0;

	critTreshold = 1;

	complicationTreshold = 20;

	successes = 0;

	static async rollD20({
		actor = null,
		attribute = 0,
		complication = 20,
		dicenum = 2,
		difficulty = 1,
		recovery = null,
		item = null,
		attack = prepareAttack(actor, item),
		rollLocation = false,
		rollname = "Roll xD20",
		skill = 0,
		tag = false,
	}={}) {
		let successTreshold = parseInt(attribute) + parseInt(skill);
		let critTreshold = tag ? parseInt(skill) : 1;
		let complicationTreshold = parseInt(complication);
		let formula = `${dicenum}d20`;
		let roll = new Roll(formula);

		await roll.evaluate();

		const animations = [this.showDiceSoNice(roll)];

		let hitLocation = undefined;
		let hitLocationResult = undefined;

		if (rollLocation) {
			let hitLocationRoll = await new Roll("1dh").evaluate();
			animations.push(this.showDiceSoNice(hitLocationRoll));

			hitLocation = hitLocationRoll.terms[0].getResultLabel(
				hitLocationRoll.terms[0].results[0]
			);

			hitLocationResult = hitLocationRoll.total;
		}

		await Promise.all(animations);
		const dicesRolled = await Roller2D20.parseD20Roll({
			difficulty,
			recovery,
			attack,
			actor: actor,
			complicationTreshold,
			critTreshold,
			hitLocation,
			hitLocationResult,
			item: item,
			roll: roll,
			rollname: rollname,
			successTreshold,
		});
		return {roll: roll, dicesRolled: dicesRolled};
	}

	static async parseD20Roll({
		difficulty = 1,
		apRoot = null,
		recovery = null,
		attack = null,
		actor = null,
		complicationTreshold = 20,
		critTreshold = 1,
		dicesRolled = [],
		hitLocation=null,
		hitLocationResult=null,
		item = null,
		rerollIndexes = [],
		roll = null,
		rollname = "Roll xD20",
		successTreshold = 0,
	}={}) {
		let i = 0;
		roll.dice.forEach(d => {
			d.results.forEach(r => {
				let diceSuccess = 0;
				let diceComplication = 0;

				if (r.result <= successTreshold) {
					diceSuccess++;
				}

				critTreshold = Math.max(critTreshold, 1);

				if (r.result <= critTreshold) {
					diceSuccess++;
				}

				if (r.result >= complicationTreshold) {
					diceComplication = 1;
				}

				// If there are no rollIndexes sent then it is a new roll.
				// Otherwise it's a re-roll and we should replace dices at given
				// indexes
				if (!rerollIndexes.length) {
					dicesRolled.push({
						success: diceSuccess,
						reroll: false,
						result: r.result,
						complication: diceComplication,
					});
				}
				else {
					dicesRolled[rerollIndexes[i]] = {
						success: diceSuccess,
						reroll: true,
						result: r.result,
						complication: diceComplication,
					};

					i++;
				}
			});
		});

		await Roller2D20.sendToChat({
			difficulty,
			apRoot,
			recovery,
			attack,
			actor: actor,
			complicationTreshold: complicationTreshold,
			critTreshold: critTreshold,
			dicesRolled: dicesRolled,
			hitLocation: hitLocation,
			hitLocationResult: hitLocationResult,
			item: item,
			rerollIndexes: rerollIndexes,
			roll: roll,
			rollname: rollname,
			successTreshold: successTreshold,
		});
		return dicesRolled;
	}

	static async rerollD20({
		difficulty = 1,
		apRoot = null,
		recovery = null,
		attack = null,
		hitLocation = null,
		hitLocationResult = null,
		complicationTreshold = 20,
		critTreshold = 1,
		dicesRolled = [],
		rerollIndexes = [],
		roll = null,
		rollname = "Roll xD20",
		successTreshold = 0,
	}={}) {
		if (!rerollIndexes.length) {
			ui.notifications.notify("Select Dice you want to Reroll");
			return;
		}

		const effect = recoveryEffect(recovery);
		if (recovery && !effect) {
			return;
		}
		let numOfDice = rerollIndexes.length;
		let formula = `${numOfDice}d20`;
		let _roll = new Roll(formula);

		await _roll.evaluate();

		await this.showDiceSoNice(_roll);

		const weapon = attack ? fromUuidSync(attack.weapon) : null;
		await Roller2D20.parseD20Roll({
			difficulty,
			apRoot,
			recovery,
			attack,
			hitLocation,
			hitLocationResult,
			actor: effect?.parent ?? weapon?.actor,
			item: weapon,
			rollname: `${rollname} re-roll`,
			roll: _roll,
			successTreshold: successTreshold,
			critTreshold: critTreshold,
			complicationTreshold: complicationTreshold,
			dicesRolled: dicesRolled,
			rerollIndexes: rerollIndexes,
		});
	}

	static async sendToChat({
		difficulty = 1,
		apRoot = null,
		recovery = null,
		attack = null,
		actor = null,
		complicationTreshold = 20,
		critTreshold = 1,
		dicesRolled = [],
		hitLocation=null,
		hitLocationResult=null,
		item = null,
		rerollIndexes = [],
		roll = null,
		rollname = "Roll xD20",
		successTreshold = 0,
	}={}) {
		let successesNum = Roller2D20.getNumOfSuccesses(dicesRolled);
		let complicationsNum = Roller2D20.getNumOfComplications(dicesRolled);
		// One AP award per test. For a multi-target attack the first target
		// sets the difficulty. Old chat cards stored only Defense.
		const first = attack?.targets[0];
		difficulty = recovery?.difficulty ?? first?.difficulty ?? first?.defense ?? difficulty;
		const passed = successesNum >= difficulty;
		const surplus = Math.max(0, successesNum - difficulty);
		if (attack) {
			attack = {
				...attack,
				targets: attack.targets.map(t => ({
					...t, hit: successesNum >= (t.difficulty ?? t.defense),
				})),
				location: hitLocationResult,
			};
			attack.hit = attack.targets.length
				? attack.targets.some(t => t.hit)
				: passed;
		}

		const effect = recoveryEffect(recovery);
		const stopped = !!effect && successesNum >= recovery.difficulty;
		const hitTargets = attack?.targets.filter(target => target.hit) ?? [];
		const locationGroups = hitLocationResult
			? chatLocations([hitLocationResult], hitTargets.length ? hitTargets : attack?.targets)
			: [];
		let rollData = {
			locationText: locationGroups.map(group => group.labels).join(" · "),
			difficulty,
			passed,
			surplus,
			recovery: effect ? recovery : null,
			stopped,
			attack,
			actor: actor,
			complications: complicationsNum,
			hitLocation: hitLocation,
			hitLocationResult: hitLocationResult,
			item: item,
			results: dicesRolled,
			rollname,
			successes: successesNum,
			successTreshold,
		};

		const html = await foundry.applications.handlebars.renderTemplate("systems/fallout/templates/chat/roll2d20.hbs", rollData);

		let falloutRoll = {};
		falloutRoll.complicationTreshold = complicationTreshold;
		falloutRoll.critTreshold = critTreshold;
		falloutRoll.diceFace = "d20";
		falloutRoll.difficulty = difficulty;
		falloutRoll.apRoot = apRoot;
		falloutRoll.attack = attack;
		falloutRoll.recovery = recovery;
		falloutRoll.dicesRolled = dicesRolled;
		falloutRoll.hitLocation= hitLocation;
		falloutRoll.hitLocationResult = hitLocationResult;
		falloutRoll.rerollIndexes = rerollIndexes;
		falloutRoll.rollname = rollname;
		falloutRoll.successTreshold = successTreshold;

		let chatData = {
			content: html,
			flags: { falloutroll: falloutRoll },
			roll,
			speaker: ChatMessage.getSpeaker({actor: actor}),
			user: game.user.id,
		};

		ChatMessage.applyMode(chatData, game.settings.get("core", "messageMode"));

		await ChatMessage.create(chatData);
		if (stopped && recoveryEffect(recovery)) {
			await effect.delete();
		}
	}

	static getNumOfSuccesses(results) {
		let s = 0;
		results.forEach(d => {
			s += d.success;
		});
		return s;
	}

	static getNumOfComplications(results) {
		let r = 0;
		results.forEach(d => {
			r += d.complication;
		});
		return r;
	}

	static async rollD6({
		impact = null,
		actor = null,
		dicenum = 2,
		rollname = "Roll D6",
		weapon = null,
	}={}) {
		impact ??= weapon ? captureImpact() : null;
		let formula = `${dicenum}dc`;
		let roll = new Roll(formula);

		await roll.evaluate();

		return Roller2D20.parseD6Roll({
			impact,
			rollname: rollname,
			roll: roll,
			weapon: weapon,
			actor: actor,
		});
	}

	static async parseD6Roll({
		impact = null,
		actor = null,
		addDice = [],
		dicesRolled = [],
		rerollIndexes = [],
		roll = null,
		rollname = "Roll D6",
		weapon = null,
	}={}) {
		let diceResults = [
			{ result: 1, effect: 0 },
			{ result: 2, effect: 0 },
			{ result: 0, effect: 0 },
			{ result: 0, effect: 0 },
			{ result: 1, effect: 1 },
			{ result: 1, effect: 1 },
		];

		let i = 0;
		roll.dice.forEach(d => {
			d.results.forEach(r => {
				let diceResult = diceResults[r.result - 1];
				diceResult.face = r.result;
				// if there are no rollIndexes sent then it is a new roll.
				// Otherwise it's a re-roll and we should replace dices at given
				// indexes
				if (!rerollIndexes.length) {
					dicesRolled.push(diceResult);
				}
				else {
					dicesRolled[rerollIndexes[i]] = diceResult;
					i++;
				}
			});
		});

		if (addDice.length) {
			dicesRolled = addDice.concat(dicesRolled);
		}

		await Roller2D20.sendD6ToChat({
			impact,
			actor: actor,
			dicesRolled: dicesRolled,
			rerollIndexes: rerollIndexes,
			roll: roll,
			rollname: rollname,
			weapon: weapon,
		});

		return dicesRolled;
	}

	static async rerollD6({
		impact = null,
		actor = null,
		dicesRolled = [],
		rerollIndexes = [],
		roll = null,
		rollname = "Roll D6",
		weapon = null,
	}={}) {
		if (!rerollIndexes.length) {
			ui.notifications.notify("Select Dice you want to Reroll");
			return;
		}
		let numOfDice = rerollIndexes.length;
		let formula = `${numOfDice}dc`;
		let _roll = new Roll(formula);

		await _roll.evaluate();

		return Roller2D20.parseD6Roll({
			impact,
			actor: actor,
			dicesRolled: dicesRolled,
			rerollIndexes: rerollIndexes,
			roll: _roll,
			rollname: `${rollname} [re-roll]`,
			weapon: weapon,
		});
	}

	static async addD6({ rollname = "Roll D6", dicenum = 2, falloutRoll = null, dicesRolled = [], weapon = null, actor = null } = {}) {
		let formula = `${dicenum}dc`;
		let _roll = new Roll(formula);

		await _roll.evaluate();

		let newRollName = `${falloutRoll.rollname} [+ ${dicenum} DC]`;
		let oldDiceRolled = falloutRoll.dicesRolled;

		return Roller2D20.parseD6Roll({
			impact: falloutRoll.impact,
			rollname: newRollName,
			roll: _roll,
			dicesRolled: dicesRolled,
			addDice: oldDiceRolled,
			weapon: weapon,
			actor: actor,
		});
	}

	static async sendD6ToChat({
		impact = null,
		actor = null,
		dicesRolled = [],
		rerollIndexes = [],
		roll = null,
		rollname = "Roll D6",
		weapon = null,
	}={}) {
		// Additional dice and rerolls belong to the same attack, even after an
		// item has been changed or consumed.
		const profile = weapon?.system.damage;
		const damageEffects = impact?.damageEffects ?? profile?.damageEffect ?? {};
		const weaponDamageTypesList = impact?.types ?? Object.keys(profile?.damageType ?? {})
			.filter(key => profile.damageType[key]);
		const traits = {};
		for (const [key, effect] of Object.entries(damageEffects)) {
			if (Number(effect.value) > 0) {
				traits[key] = Number(effect.rank) || 1;
			}
		}
		const effects = dicesRolled.reduce((sum, d) => sum + d.effect, 0);
		const damage = dicesRolled.reduce((sum, d) => sum + d.result, 0)
			+ (traits.vicious ? effects : 0);

		// Start both animations together and wait for the slower one before posting.
		const spread = traits.spread ? effects : 0;
		const [locations] = await Promise.all([
			impact ? rollLocations(impact.locations, 1 + spread) : null,
			this.showDiceSoNice(roll),
		]);
		if (impact) {
			impact = {
				targets: impact.targets,
				locations,
				traits,
				types: weaponDamageTypesList,
				persistentType: impact.persistentType ?? weapon?.flags?.fallout?.persistentType ?? "",
				damageEffects,
			};
		}

		let rollData = {
			locationGroups: impact ? chatLocations(impact.locations, impact.targets) : [],
			impact,
			damageEffects,
			damage,
			effects,
			results: dicesRolled,
			rollname,
			weapon,
			weaponDamageTypesList,
		};

		const html = await foundry.applications.handlebars.renderTemplate(
			"systems/fallout/templates/chat/rollD6.hbs",
			rollData
		);

		let falloutRoll = {};
		falloutRoll.damage = damage;
		falloutRoll.diceFace = "d6";
		falloutRoll.impact = impact;
		falloutRoll.dicesRolled = dicesRolled;
		falloutRoll.effects = effects;
		falloutRoll.rerollIndexes = rerollIndexes;
		falloutRoll.rollname = rollname;

		const weaponData = weapon ? {uuid: weapon.uuid} : null;
		const source = actor && typeof actor === "string" ? fromUuidSync(actor) : actor;

		const flags = {
			actor: {actor},
			falloutroll: falloutRoll,
			weapon: weaponData,
		};

		const { whisper, blind } = this.getRollModeSettings();

		const chatData = {
			blind,
			content: html,
			flags,
			roll,
			speaker: ChatMessage.getSpeaker({actor: weapon?.actor ?? source?.actor ?? source}),
			user: game.user.id,
			whisper,
		};

		await ChatMessage.create(chatData);
	}

	static async showDiceSoNice(roll) {
		if (!roll || !game.modules.get("dice-so-nice")?.active || !game.dice3d?.showForRoll) {
			return;
		}
		try {
			const { whisper, blind } = Roller2D20.getRollModeSettings();
			await game.dice3d.showForRoll(roll, game.user, true, whisper, blind);
		}
		catch(error) {
			// A failed animation must not discard an already evaluated roll.
			console.warn("Fallout | Dice So Nice animation failed", error);
		}
	}

	static getRollModeSettings() {
		const rollMode = game.settings.get("core", "messageMode");

		let blind = false;
		let whisper = null;

		switch (rollMode) {
			case "blindroll": {
				blind = true;
			}
			case "gmroll": {
				const gmList = game.users.filter(user => user.isGM);
				const gmIDList = [];
				gmList.forEach(gm => gmIDList.push(gm.id));
				whisper = gmIDList;
				break;
			}
			case "roll": {
				const userList = game.users.filter(user => user.active);
				const userIDList = [];
				userList.forEach(user => userIDList.push(user.id));
				whisper = userIDList;
				break;
			}
			case "selfroll": {
				whisper = [game.user.id];
				break;
			}
			default: {
				break;
			}
		}
		return { whisper, blind };
	}
}

// Attack targets and difficulty.
export function getTargets(origin = null, weaponRange = null) {
	const ranges = origin ? gridRanges() : null;
	return Array.from(game.user.targets ?? [])
		.filter(token => token.actor?.system.health && token.actor.system.body_parts)
		.map(token => ({
			uuid: token.document.uuid,
			name: token.name,
			defense: nonNegativeInt(token.actor.system.defense?.value ?? 1),
			...(origin && {
				rangeModifier: rangeModifier(ranges, weaponRange, gridDistance(origin, token)),
			}),
		}));
}

export function prepareAttack(actor, item) {
	if (item?.type !== "weapon" || (!combatEnabled() && !gridEnabled())) {
		return null;
	}
	const {range, weaponType} = item.system;
	const measure = gridEnabled() && BANDS.includes(range)
		&& !["meleeWeapons", "unarmed"].includes(weaponType);
	const origin = measure ? attackOrigin(actor ?? item.actor) : null;
	const targets = getTargets(origin, range);
	if (measure && !origin && targets.length) {
		ui.notifications.warn(game.i18n.localize("FALLOUT.Grid.NoOrigin"));
	}
	for (const target of targets) {
		target.difficulty = nonNegativeInt(target.defense + (target.rangeModifier ?? 0));
	}
	return {weapon: item.uuid, targets};
}

// The editable field refers to the first target. Apply the same situational
// adjustment to every target, preserving their individual defenses and ranges.
export function adjustAttack(attack, difficulty) {
	if (!attack?.targets.length) {
		return attack;
	}
	const adjustment = difficulty - attack.targets[0].difficulty;
	return {
		...attack,
		targets: attack.targets.map(target => ({
			...target, difficulty: nonNegativeInt(target.difficulty + adjustment),
		})),
	};
}

export function captureImpact(attack) {
	if (!combatEnabled()) {
		return null;
	}
	return {
		targets: attack?.targets.length ? attack.targets.filter(t => t.hit) : getTargets(),
		locations: attack?.location ? [attack.location] : [],
	};
}

// Keep the original locations when adding or re-rolling combat dice.
async function rollLocations(previous, count) {
	const locations = previous.slice(0, count);
	if (locations.length < count) {
		const roll = await new Roll(`${count - locations.length}dh`).evaluate();
		locations.push(...roll.dice[0].results.map(die => die.result));
		await Roller2D20.showDiceSoNice(roll);
	}
	return locations;
}

// Use the same location tables as damage resolution. Without a target, show
// the possible names for the location die without repeating identical labels.
export function chatLocations(rolls, targets = []) {
	const groups = new Map();
	for (const target of targets.length ? targets : [null]) {
		const actor = target?.uuid ? fromUuidSync(target.uuid)?.actor : null;
		const labels = rolls.map(roll => {
			const part = locationAt(actor, roll);
			if (!part) {
				return String(roll);
			}
			const names = actor ? [locationName(actor, part)]
				: Object.keys(CONFIG.FALLOUT.BODY_TYPES).map(body =>
					game.i18n.localize(`FALLOUT.BodyTypes.${body}.${part}`)
				);
			return `(${roll}) ${[...new Set(names)].join(" / ")}`;
		}).join(" · ");
		if (!groups.has(labels)) {
			groups.set(labels, {labels, targets: []});
		}
		if (target) {
			groups.get(labels).targets.push(target);
		}
	}
	return [...groups.values()];
}
