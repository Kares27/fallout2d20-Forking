import FalloutChat from "../system/FalloutChat.mjs";
import { claimAP, refreshRerolledAP } from "../system/ActionPoints.mjs";
import { applyDamageRequest } from "../system/CombatChat.mjs";
import { rememberHealth, showHealthChange } from "../system/HealthText.mjs";
import { onDamageTurnEnd } from "../system/CombatEffects.mjs";

export const renderChatMessageHTMLHook = {
	attach: () => {
		fallout.debug("Attaching renderChatMessageHTML hook");

		Hooks.on("renderChatMessageHTML", FalloutChat.onRenderChatMessageHTML);
		Hooks.on("combatTurnChange", onDamageTurnEnd);
		CONFIG.queries.falloutApplyDamage = applyDamageRequest;
		CONFIG.queries.falloutClaimAP = claimAP;
		Hooks.on("createChatMessage", refreshRerolledAP);
		Hooks.on("drawToken", rememberHealth);
		Hooks.on("canvasReady", () => canvas.tokens.placeables.forEach(rememberHealth));
		Hooks.on("updateActor", showHealthChange);
	},
};
