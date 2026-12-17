import { combatEnabled } from "./config.mjs";
import { applyDamagePlan, damageSummary, planDamage } from "./system/FalloutConditionTracker.mjs";
import { combatLabel, locationName, locationTable } from "./utils/FalloutUtils.mjs";

/**
 * Manage Active Effect instances through the Actor Sheet via effect control buttons.
 * @param {MouseEvent} event      The left-click event on the effect control
 * @param {Actor|Item} owner      The owning entity which manages this effect
 */
export function onManageActiveEffect(event, owner) {
	event.preventDefault();

	const a = event.currentTarget;
	const li = a.closest("li");
	// Copies of the same item can have identical embedded effect IDs.
	const effects = owner.documentName === "Actor" ? owner.allApplicableEffects() : owner.effects;
	const effect = Array.from(effects).find(e => e.uuid === li.dataset.effectUuid);
	if (a.dataset.action !== "create" && !effect) {
		return;
	}

	switch (a.dataset.action) {
		case "create":
			return owner.createEmbeddedDocuments("ActiveEffect", [{
				disabled: li.dataset.effectType === "inactive",
				duration: li.dataset.effectType === "temporary" ? {value: 1, units: "rounds"} : {},
				img: "icons/svg/aura.svg",
				name: game.i18n.localize("FALLOUT.EffectNew"),
				origin: owner.uuid,
			}]);
		case "stop-persistent":
			return testPersistent(effect);
		case "edit":
			return effect.sheet.render(true);
		case "delete":
			return effect.delete();
		case "toggle":
			return effect.update({disabled: !effect.disabled});
	}
}

/**
 * Prepare the data structure for Active Effects which are currently applied to
 * an Actor or Item.
 * @param {ActiveEffect[]} effects    The array of Active Effect instances to prepare sheet data for
 * @return {object}                   Data for rendering
 */
export function prepareActiveEffectCategories(effects) {
	const categories = {
		temporary: {
			type: "temporary",
			label: "FALLOUT.EffectTemporary",
			effects: [],
		},
		passive: {
			type: "passive",
			label: "FALLOUT.EffectPassive",
			effects: [],
		},
		inactive: {
			type: "inactive",
			label: "FALLOUT.EffectInactive",
			effects: [],
		},
	};

	for (const e of effects) {
		if (!e.active) {
			categories.inactive.effects.push(e);
		}
		else if (e.isTemporary) {
			categories.temporary.effects.push(e);
		}
		else {
			categories.passive.effects.push(e);
		}
	}

	return categories;
}

// Keep the input mode per editor, including re-renders after adding a change.
const manualEditors = new WeakSet();
const listeners = new WeakMap();

function getKeys(effect, transfer) {
	const parent = effect.parent;
	const target = parent?.documentName === "Item" && transfer ? parent.actor : parent;
	// Unowned items with transfer enabled use the standard character layout.
	const {type = "character", system = game.model.Actor.character} = target ?? {};
	const keys = new Map();
	const localize = key => game.i18n.localize(`FALLOUT.${key}`);
	function add(path, group, label) {
		if (typeof foundry.utils.getProperty(system, path) === "number") {
			keys.set(`system.${path}`, {group, label});
		}
	}

	const attributes = localize("TEMPLATES.Attributes");
	for (const [id, label] of Object.entries(CONFIG.FALLOUT.ATTRIBUTES)) {
		add(`attributes.${id}.value`, attributes, game.i18n.localize(label));
	}
	if (type === "creature") {
		add("body.value", attributes, localize("CREATURE.body"));
		add("mind.value", attributes, localize("CREATURE.mind"));
	}
	if (["character", "robot", "npc", "creature"].includes(type)) {
		const stats = localize("TEMPLATES.DERIVED");
		// NPCs and manually maintained sheets read the value directly.
		const auto = ["character", "robot"].includes(type)
			&& !game.settings.get(SYSTEM_ID, "disableAutoDerivedStats");
		const field = auto ? "bonus" : "value";
		add("luckPoints", stats, localize("EffectLuckPoints"));
		add(`defense.${field}`, stats, localize("EffectDefenseBonus"));
		add(`meleeDamage.${field}`, stats, localize("EffectMeleeBonus"));
	}

	const resistances = ["physical", "energy", "radiation", "poison"];
	if (["character", "robot"].includes(type) || target?.documentName === "Item") {
		const group = localize("TEMPLATES.Resistances");
		for (const damage of resistances) {
			add(`resistance.${damage}`, group, localize(`RESISTANCE.${damage}`));
		}
	}

	if (system.body_parts) {
		const vehicle = type === "vehicle";
		const body = vehicle || type === "robot" ? type : system.bodyType ?? "humanoid";
		const locations = vehicle
			? CONFIG.FALLOUT[`VEHICLE_${system.bodyType?.toUpperCase()}_VALUES`]
			: CONFIG.FALLOUT.BODY_VALUES;
		for (const part of Object.keys(locations ?? {})) {
			const name = localize(`BodyTypes.${body}.${part}`);
			for (const damage of vehicle ? ["physical", "energy"] : resistances) {
				const label = localize(`RESISTANCE.${damage}`);
				add(`body_parts.${part}.resistance.${damage}`, name, `${name} – ${label}`);
			}
		}
	}
	return keys;
}

function createKeySelect(keys) {
	const select = document.createElement("select");
	select.className = "fallout-effect-key";
	const prompt = game.i18n.localize(keys.size ? "FALLOUT.EffectChooseKey" : "FALLOUT.EffectNoKeys");
	select.setAttribute("aria-label", prompt);
	select.add(new Option(prompt, ""));
	let group;
	for (const [key, {group: category, label}] of keys) {
		if (group?.label !== category) {
			group = document.createElement("optgroup");
			group.label = category;
			select.append(group);
		}
		const option = new Option(label, key);
		option.title = key;
		group.append(option);
	}
	return select;
}

function renderKeyPicker(app, element) {
	const tab = element.querySelector('.tab[data-tab="changes"]');
	if (!tab || !app.isEditable) {
		return;
	}
	listeners.get(app)?.abort();
	const controller = new AbortController();
	listeners.set(app, controller);
	const transfer = element.querySelector('input[name="transfer"]');
	tab.querySelector(".fallout-key-mode")?.remove();
	const label = document.createElement("label");
	label.className = "fallout-key-mode";
	const manual = document.createElement("input");
	manual.type = "checkbox";
	manual.checked = manualEditors.has(app);
	label.append(manual, game.i18n.localize("FALLOUT.EffectManualKeys"));
	tab.prepend(label);

	function refresh() {
		tab.querySelectorAll(".fallout-effect-key").forEach(select => select.remove());
		const toActor = transfer?.checked ?? app.document.transfer;
		const keys = manual.checked ? null : getKeys(app.document, toActor);
		const template = keys && createKeySelect(keys);
		for (const input of tab.querySelectorAll('.key input[name^="system.changes."][name$=".key"]')) {
			// Only the original named input participates in Foundry's form submission.
			input.hidden = !manual.checked;
			if (manual.checked) {
				continue;
			}
			const select = template.cloneNode(true);
			if (input.value && !keys.has(input.value)) {
				select.add(new Option(input.value, input.value), 1);
			}
			select.value = input.value;
			select.title = input.value;
			select.disabled = input.disabled || input.readOnly;
			select.addEventListener("change", event => {
				event.stopPropagation();
				input.value = select.value;
				select.title = input.value;
				input.dispatchEvent(new Event("change", { bubbles: true }));
			});
			input.after(select);
		}
	}

	manual.addEventListener("change", event => {
		event.stopPropagation();
		if (manual.checked) {
			manualEditors.add(app);
		}
		else {
			manualEditors.delete(app);
		}
		refresh();
	});
	transfer?.addEventListener("change", refresh, {signal: controller.signal});
	refresh();
}

export const renderActiveEffectConfigHook = {
	attach: () => Hooks.on("renderActiveEffectConfig", renderKeyPicker),
};

// Weapon effects and end-of-turn damage.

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
		rollName: `${actor.name} · ${combatLabel("Stop")} · ${combatLabel("Difficulty")} ${difficulty}`,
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
		rollName: `${actor.name} · ${combatLabel("Test")} ${difficulty}`,
		attribute: creature ? actor.system.body.value : actor.system.attributes.end.value,
		fixedDifficulty: difficulty,
		skill: skill?.value ?? 0,
		tag: creature || skill?.tag,
		complication: actor.system.complication,
	});
	if (!result) {
		ui.notifications.warn(combatLabel("ManualTest"));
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
			ui.notifications.error(combatLabel("Failure"));
		});
		return turnQueue;
	}
}
