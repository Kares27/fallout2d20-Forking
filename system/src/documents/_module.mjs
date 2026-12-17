export {default as FalloutActor} from "./FalloutActor.mjs";
export {default as FalloutItem} from "./FalloutItem.mjs";

export class FalloutActiveEffect extends foundry.documents.ActiveEffect {
	/** Apply location effects after the character's armor and general resistance. */
	shouldApplyChange(change, options) {
		const location = /^system\.body_parts\.\w+\.resistance\./.test(change.key);
		if (location && this.target?.isPlayerCharacter) {
			return options?.phase === "final";
		}
		return super.shouldApplyChange(change, options);
	}
}
