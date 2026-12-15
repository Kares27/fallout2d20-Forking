import { testPersistent } from "./system/CombatEffects.mjs";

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
