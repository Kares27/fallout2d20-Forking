import { gridEnabled } from "../config.mjs";

export const initiativeHooks = {
	attach: () => {
		fallout.debug("Attaching createCombatant hook");

		Hooks.on("createCombatant", (combatant, options, userId) => {
			fallout.debug("Running createCombatant hook");

			if (!game.user.isGM) {
				return;
			}

			if (game.settings.get(SYSTEM_ID, "useVariableInitiative")) {
				return;
			}

			combatant.combat.setInitiative(
				combatant._id,
				combatant.actor?.system?.initiative?.value ?? 0
			);
		});

		fallout.debug("Attaching updateActor hook");

		Hooks.on("updateActor", (actor, updateData, options, userId) => {
			if (!game.user.isGM) {
				return;
			}
			if (!actor.inCombat) {
				return;
			}

			if (game.settings.get(SYSTEM_ID, "useVariableInitiative")) {
				return;
			}

			let newInitiative = updateData.system?.initiative?.value ?? null;

			const updateInititive = Number.isInteger(parseInt(newInitiative))
				|| Object.hasOwn(updateData.system ?? {}, "attributes");

			if (updateInititive) {
				for (const combat of game.combats) {
					const combatant = combat.combatants.find(
						c => c.actor.id === actor.id
					);

					if (combatant) {
						combatant.combat.setInitiative(
							combatant._id,
							actor.system.initiative.value
						);
					}
				}
			}
		});
	},
};

function endurance(document) {
	const value = document?.actor?.system.attributes?.end?.value;
	return Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : null;
}

export function checkGridMovement(document, movement) {
	// Foundry records participant movement in combat and resets it at turn start.
	if (!movement.recorded || !gridEnabled() || document.parent.grid.isGridless) {
		return;
	}
	const normal = endurance(document);
	const moving = movement.passed.spaces + movement.pending.spaces;
	if (normal === null || !moving) {
		return;
	}
	const sprint = movement.passed.waypoints.some(p => p.action === "falloutSprint")
		|| movement.pending.waypoints.some(p => p.action === "falloutSprint");
	const limit = normal * (sprint ? 2 : 1);
	const used = movement.history.spaces;
	if (used + moving > limit) {
		ui.notifications.warn(game.i18n.format("FALLOUT.Grid.Limit", {
			used, limit, remaining: Math.max(0, limit - used), sprint: normal * 2,
		}));
		return false;
	}
}

export function registerGridMovement() {
	CONFIG.Token.movement.actions.falloutSprint = {
		label: "FALLOUT.Grid.Sprint",
		icon: "fa-solid fa-person-running",
		order: 0.5,
		terrainAction: "walk",
		canSelect: token => gridEnabled() && endurance(token) !== null,
	};
	Hooks.on("preMoveToken", checkGridMovement);
}
