import { conditionTrackerHook } from "../hooks/conditionTrackerHook.mjs";
import { diceSoNiceReadyHook } from "../hooks/diceSoNiceReadyHook.mjs";
import { getChatLogEntryContextHook } from "../hooks/getChatLogEntryContextHook.mjs";
import { hotbarDropHook } from "../hooks/hotbarDropHook.mjs";
import { initiativeHooks } from "../hooks/initiativeHooks.mjs";
import { itemPilesReadyHook } from "../hooks/itemPilesReadyHook.mjs";
import { preCreateItemHook } from "../hooks/preCreateItemHook.mjs";
import { readyHook } from "../hooks/readyHook.mjs";
import { renderChatMessageHTMLHook } from "../hooks/renderChatMessageHTMLHook.mjs";
import { settlementActorUpdateHooks } from "../hooks/settlementActorUpdateHooks.mjs";
import { setupHook } from "../hooks/setupHook.mjs";
import { onDamageTurnEnd, renderActiveEffectConfigHook } from "../effects.mjs";
import { rememberHealth, showHealthChange } from "./FalloutConditionTracker.mjs";

export const FalloutHooks = {
	attach: () => {
		fallout.debug("Attaching hooks");

		const listeners = [
			conditionTrackerHook,
			diceSoNiceReadyHook,
			getChatLogEntryContextHook,
			hotbarDropHook,
			initiativeHooks,
			itemPilesReadyHook,
			preCreateItemHook,
			readyHook,
			renderActiveEffectConfigHook,
			renderChatMessageHTMLHook,
			settlementActorUpdateHooks,
			setupHook,
		];

		for (const listener of listeners) {
			listener.attach();
		}

		Hooks.on("combatTurnChange", onDamageTurnEnd);
		Hooks.on("drawToken", rememberHealth);
		Hooks.on("canvasReady", () => canvas.tokens.placeables.forEach(rememberHealth));
		Hooks.on("updateActor", showHealthChange);
	},
};
