import FalloutChat, { applyDamageRequest, claimAP, refreshRerolledAP } from "../system/FalloutChat.mjs";

export const renderChatMessageHTMLHook = {
	attach: () => {
		fallout.debug("Attaching renderChatMessageHTML hook");

		Hooks.on("renderChatMessageHTML", FalloutChat.onRenderChatMessageHTML);
		CONFIG.queries.falloutApplyDamage = applyDamageRequest;
		CONFIG.queries.falloutClaimAP = claimAP;
		Hooks.on("createChatMessage", refreshRerolledAP);
	},
};
