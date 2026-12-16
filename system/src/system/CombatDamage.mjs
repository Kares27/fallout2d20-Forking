import { attackOrigin, BANDS, gridDistance, gridEnabled, gridRanges, rangeModifier } from "./GridGameplay.mjs";
import { wornPowerArmor } from "./PowerArmor.mjs";

export const combatEnabled = () => game.settings.get("fallout", "combatAutomation");

const amount = value => Math.max(0, Math.trunc(Number(value) || 0));

export function getTargets(origin = null, weaponRange = null) {
	const ranges = origin ? gridRanges() : null;
	return Array.from(game.user.targets ?? [])
		.filter(token => token.actor?.system.health && token.actor.system.body_parts)
		.map(token => ({
			uuid: token.document.uuid,
			name: token.name,
			defense: amount(token.actor.system.defense?.value ?? 1),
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
		target.difficulty = amount(target.defense + (target.rangeModifier ?? 0));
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
			...target, difficulty: amount(target.difficulty + adjustment),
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
export async function rollLocations(previous, count) {
	const locations = previous.slice(0, count);
	if (locations.length < count) {
		const roll = await new Roll(`${count - locations.length}dh`).evaluate();
		locations.push(...roll.dice[0].results.map(die => die.result));
		await fallout.Roller2D20.showDiceSoNice(roll);
	}
	return locations;
}

export function locationTable(actor) {
	const table = actor?.type === "vehicle"
		? CONFIG.FALLOUT[`VEHICLE_${actor.system.bodyType.toUpperCase()}_VALUES`]
		: CONFIG.FALLOUT.BODY_VALUES;
	return Object.entries(table ?? {}).filter(([part]) => !actor || actor.system.body_parts[part]);
}

export function locationAt(actor, roll) {
	return locationTable(actor).find(([, range]) => {
		const [min, max = min] = range.split("-").map(Number);
		return roll >= min && roll <= max;
	})?.[0];
}

export function locationName(actor, part) {
	const body = ["vehicle", "robot"].includes(actor.type) ? actor.type : actor.system.bodyType;
	return game.i18n.localize(`FALLOUT.BodyTypes.${body}.${part}`);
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

function fullPowerArmor(armor) {
	return Object.keys(CONFIG.FALLOUT.BODY_VALUES).every(part => armor[part]?.damaged === false);
}

function addInjuries(actor, changes, part, count) {
	const key = `system.body_parts.${part}`;
	const data = actor.system.body_parts[part];
	if (!actor.isPlayerCharacter) {
		const field = `${key}.injuryOpenCount`;
		changes[field] = amount(changes[field] ?? data.injuryOpenCount) + count;
		return;
	}
	const slots = changes[`${key}.injuries`] ?? [...data.injuries];
	for (let i = 0; i < slots.length && count > 0; i++) {
		if (!Number(slots[i])) {
			slots[i] = 2;
			count--;
		}
	}
	changes[`${key}.injuries`] = slots;
	changes[`${key}.status`] = "crippled";
}

// Resolve each hit in order so later hits can reach the wearer after a breach.
export function planDamage(actor, roll, options) {
	const {type, part, covered = false, secondary = false, injuries = true} = options;
	const {system} = actor;
	const {locations, traits} = roll.impact;
	const effects = amount(roll.effects);
	const damage = secondary && traits.arc ? Math.ceil(roll.damage / 2) : amount(roll.damage);
	const changes = {};
	const armor = wornPowerArmor(actor);
	const damagedPieces = new Set();
	const rows = [];
	const conditions = [];
	const initialHP = amount(system.health.value);
	let hp = initialHP;
	let max = amount(system.health.max);
	let rads = 0;
	let test = 0;
	const immune = key => !!system.immunities?.[key];
	const tranquilize = traits.tranquilize_x && !immune("poison");

	function hit(location, kind, raw, piercing = 0) {
		const piece = armor[location]?.damaged ? null : armor[location];
		const layer = piece ?? system.body_parts[location];
		const resistance = amount(layer.resistance[kind]);
		const dr = Math.max(0, resistance - piercing);
		const taken = immune(kind) ? 0 : Math.max(0, raw - dr);
		let wounds = 0;
		if (piece && taken) {
			piece.hp = Math.max(0, piece.hp - taken);
			if (taken >= 5 && game.settings.get("fallout", "powerArmorCriticalDamage")) {
				piece.flagged = true;
			}
			damagedPieces.add(piece);
		}
		else if (kind === "radiation" && taken) {
			rads += Math.min(max, taken);
			max = Math.max(0, max - taken);
			hp = Math.min(hp, max);
		}
		else if (taken) {
			const down = hp > 0 && taken >= hp;
			hp = Math.max(0, hp - taken);
			wounds = Number(taken >= 5) + Number(down);
			if (wounds && tranquilize && !fullPowerArmor(armor)) {
				test = amount(traits.tranquilize_x);
				wounds = 0;
			}
			if (injuries && wounds) {
				addInjuries(actor, changes, location, wounds);
			}
		}
		rows.push({
			location, kind, raw, dr, resistance, immune: immune(kind), taken,
			wounds: injuries ? wounds : 0, piece,
		});
	}

	const piercing = amount(traits.piercing_x) * effects;
	hit(part, type, damage, piercing);
	if (traits.spread) {
		for (const result of locations.slice(1, effects + 1)) {
			hit(locationAt(actor, result), type, Math.floor(damage / 2), piercing);
		}
	}
	if (traits.radioactive && effects) {
		hit(part, "radiation", effects);
	}
	if (hp !== initialHP) {
		changes["system.health.value"] = hp;
	}
	if (rads) {
		if (system.radiation != null) {
			changes["system.radiation"] = amount(system.radiation) + rads;
		}
		if (!actor.isPlayerCharacter || game.settings.get("fallout", "disableAutoDerivedStats")) {
			changes["system.health.max"] = max;
		}
	}

	if (effects && !immune(type)) {
		const endurance = system.attributes?.end?.value ?? system.body?.value;
		if (traits.stun && actor.type !== "vehicle") {
			conditions.push({id: "stun", rounds: 1});
		}
		if (traits.freeze && effects * 2 >= endurance) {
			conditions.push({id: "freeze", rounds: 1});
		}
		if (traits.breaking && !covered && rows[0].resistance) {
			conditions.push({
				id: "breaking", loss: Math.min(effects, rows[0].resistance), type, part,
				...(rows[0].piece && {pieceId: rows[0].piece.id}),
			});
		}
	}
	const override = roll.impact.persistentType;
	const persistentType = Object.hasOwn(CONFIG.FALLOUT.DAMAGE_TYPES, override) ? override : type;
	if (traits.persistent && effects && !immune(persistentType)) {
		conditions.push({
			id: "persistent", rounds: effects, difficulty: effects, damage,
			type: persistentType, part, injuries,
		});
	}
	if (test && !hp) {
		conditions.push({id: "unconscious"});
		test = 0;
	}
	return {rows, changes, damagedPieces: [...damagedPieces], conditions, hp, max, rads, test};
}

export async function applyDamagePlan(actor, plan, options = {}) {
	if (plan.damagedPieces.length) {
		const updates = plan.damagedPieces.map(piece => ({
			"_id": piece.id,
			"system.health.value": piece.hp,
			...(piece.flagged && {"flags.fallout.powerArmorDamaged": true}),
		}));
		await actor.updateEmbeddedDocuments("Item", updates);
	}
	if (Object.keys(plan.changes).length) {
		await actor.update(plan.changes, options);
	}
}

export function damageSummary(actor, plan) {
	const labels = [actor.name];
	const pieces = new Set(plan.rows.map(row => row.piece).filter(Boolean));
	for (const piece of pieces) {
		const status = piece.damaged ? game.i18n.localize("FALLOUT.Item.PowerArmor.Damaged") : "";
		labels.push(`${piece.name} HP ${piece.hp}/${piece.max} ${status}`.trim());
	}
	if (plan.rows.some(row => !row.piece)) {
		labels.push(`HP ${plan.hp}/${plan.max}`);
	}
	return labels.join(" · ");
}
