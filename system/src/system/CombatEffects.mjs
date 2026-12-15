import {
	applyDamagePlan, combatEnabled, damageSummary, locationName, locationTable, planDamage,
} from "./CombatDamage.mjs";

const t = key => game.i18n.localize(`FALLOUT.Combat.${key}`);

function conditionName(actor, condition) {
	const {id, part, loss, rounds} = condition;
	if (id === "unconscious") {
		return game.i18n.localize("FALLOUT.EFFECT.StatusUnconscious");
	}
	const label = game.i18n.localize(`FALLOUT.WEAPONS.damageEffect.${id}`);
	if (id === "persistent") {
		const type = CONFIG.FALLOUT.DAMAGE_TYPES[condition.type];
		return `${label} ×${rounds} · ${condition.damage} ${type} · ${locationName(actor, part)}`;
	}
	return id === "breaking" ? `${label} · ${locationName(actor, part)} −${loss} DR` : `${label} ×${rounds}`;
}

function effectData(actor, condition) {
	const {id, part, type, loss} = condition;
	const data = {
		name: conditionName(actor, condition),
		transfer: false,
		img: "icons/svg/fire.svg",
		showIcon: CONST.ACTIVE_EFFECT_SHOW_ICON.ALWAYS,
	};
	if (id === "breaking") {
		data.img = "icons/svg/shield.svg";
		data.showIcon = CONST.ACTIVE_EFFECT_SHOW_ICON.NEVER;
		data.system = {changes: [{
			key: condition.pieceId ? `system.resistance.${type}`
				: `system.body_parts.${part}.resistance.${type}`,
			type: "add", value: -loss,
			phase: !condition.pieceId && actor.isPlayerCharacter ? "final" : "initial",
		}]};
	}
	else if (id === "unconscious") {
		data.statuses = ["unconscious"];
		data.img = "systems/fallout/assets/icons/conditions/unconscious.svg";
		data.duration = {value: 3600, units: "seconds"};
	}
	else {
		if (id === "stun") {
			data.statuses = ["stunned"];
			data.img = "systems/fallout/assets/icons/conditions/stunned.svg";
		}
		if (id === "freeze") {
			data.img = "icons/svg/frozen.svg";
			data.statuses = ["frozen"];
		}
		const combat = game.combat;
		const skip = combat?.started && combat.combatant?.actor?.uuid === actor.uuid
			? `${combat.id}.${combat.round}.${combat.combatant.id}` : null;
		data.flags = {fallout: {onTurnEnd: {...condition, skip}}};
	}
	if (id !== "unconscious") {
		data.description = game.i18n.localize(`FALLOUT.TOOLTIPS.DamageEffect.${id}`);
	}
	return data;
}

export function testPersistent(effect) {
	const actor = effect.parent;
	const data = effect.flags.fallout?.onTurnEnd;
	if (!combatEnabled() || !actor.isOwner || !effect.active || data?.id !== "persistent") {
		return;
	}
	const creature = actor.type === "creature";
	const attributes = creature ? CONFIG.FALLOUT.CREATURE_ATTRIBUTES : CONFIG.FALLOUT.ATTRIBUTES;
	const stats = creature ? actor.system : actor.system.attributes;
	const choices = Object.entries(attributes).map(([key, name]) => ({
		name, value: stats?.[key]?.value ?? 0,
	}));
	const skills = creature
		? Object.entries(CONFIG.FALLOUT.CREATURE_SKILLS).map(([key, name]) => ({
			name, value: actor.system[key].value, tag: true,
		}))
		: actor.items.filter(i => i.type === "skill").map(i => ({
			name: i.name, value: i.system.value, tag: i.system.tag,
		})).sort((a, b) => a.name.localeCompare(b.name));
	const difficulty = data.difficulty ?? data.rounds;
	return fallout.Dialog2d20.createDialog({
		actor,
		rollName: `${actor.name} · ${t("Stop")} · ${t("Difficulty")} ${difficulty}`,
		complication: actor.system.complication ?? 20,
		recovery: {uuid: effect.uuid, difficulty, attributes: choices, skills},
	});
}

export function recoveryEffect(recovery) {
	if (!recovery?.uuid || !combatEnabled()) {
		return null;
	}
	const effect = fromUuidSync(recovery.uuid);
	const data = effect?.flags?.fallout?.onTurnEnd;
	if (effect?.documentName !== "ActiveEffect" || !effect.active || !effect.parent.isOwner
		|| data?.id !== "persistent" || (data.difficulty ?? data.rounds) !== recovery.difficulty) {
		return null;
	}
	return effect;
}

async function tranquilizeTest(actor, difficulty) {
	const creature = actor.type === "creature";
	const skill = creature ? actor.system.other : actor.items.find(i => i.type === "skill"
		&& ["Survival", game.i18n.localize("FALLOUT.SKILL.Survival")].includes(i.flags?.babele?.originalName ?? i.name))?.system;
	const result = await fallout.Dialog2d20.createDialog({
		rollName: `${actor.name} · ${t("Test")} ${difficulty}`,
		attribute: creature ? actor.system.body.value : actor.system.attributes.end.value,
		fixedDifficulty: difficulty,
		skill: skill?.value ?? 0,
		tag: creature || skill?.tag,
		complication: actor.system.complication,
	});
	if (!result) {
		ui.notifications.warn(t("ManualTest"));
		return;
	}
	if (fallout.Roller2D20.getNumOfSuccesses(result.dicesRolled) < difficulty) {
		await actor.createEmbeddedDocuments("ActiveEffect", [effectData(actor, {id: "unconscious"})]);
	}
}

export async function applyConditions(actor, plan) {
	const effects = [];
	for (const condition of plan.conditions) {
		const effect = effectData(actor, condition);
		if (condition.pieceId) {
			const piece = actor.items.get(condition.pieceId);
			await piece.createEmbeddedDocuments("ActiveEffect", [effect]);
		}
		else {
			effects.push(effect);
		}
	}
	if (effects.length) {
		await actor.createEmbeddedDocuments("ActiveEffect", effects);
	}
	if (plan.test) {
		await tranquilizeTest(actor, plan.test);
	}
}

// Use the target's next completed turn, even when initiative changes mid-round.
// Only the designated GM advances the effects. Going backwards never ticks them.
async function processTurn(actor, turn) {
	for (const effect of Array.from(actor.effects)) {
		const data = effect.flags.fallout?.onTurnEnd;
		if (!effect.active || !data || data.skip === turn || data.last === turn) {
			continue;
		}
		const {id, part, type, damage, rounds} = data;
		if (id === "persistent") {
			if (!locationTable(actor).some(([key]) => key === part)
				|| !Object.hasOwn(CONFIG.FALLOUT.DAMAGE_TYPES, type)
				|| !Number.isSafeInteger(damage)) {
				continue;
			}
			const tick = {damage, effects: 0, impact: {traits: {}}};
			const plan = planDamage(actor, tick, {part, type, injuries: data.injuries});
			await applyDamagePlan(actor, plan);
			const kind = game.i18n.localize(CONFIG.FALLOUT.DAMAGE_TYPES[type]);
			const result = `${effect.name} · ${plan.rows[0].taken} ${kind}`;
			ui.notifications.info(`${damageSummary(actor, plan)} · ${result}`);
		}
		if (rounds > 1) {
			const next = {
				...data, difficulty: data.difficulty ?? rounds, rounds: rounds - 1, last: turn,
			};
			await effect.update({"flags.fallout.onTurnEnd": next, "name": conditionName(actor, next)});
		}
		else {
			await effect.delete();
		}
	}
}

let turnQueue = Promise.resolve();

export function onDamageTurnEnd(combat, previous, current) {
	if (!game.user.isActiveGM || !combatEnabled() || !previous?.combatantId || !previous.round
		|| current.round < previous.round
		|| (current.round === previous.round && current.turn <= previous.turn)) {
		return;
	}
	const actor = combat.combatants.get(previous.combatantId)?.actor;
	if (actor) {
		const turn = `${combat.id}.${previous.round}.${previous.combatantId}`;
		turnQueue = turnQueue.then(() => processTurn(actor, turn)).catch(error => {
			console.error(error);
			ui.notifications.error(t("Failure"));
		});
		return turnQueue;
	}
}
