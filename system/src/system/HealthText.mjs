// Track displayed HP on each client, including synthetic (unlinked) actors.
// preUpdateActor only fires for the user who initiated an update.
const health = new WeakMap();

export function rememberHealth(token) {
	health.set(token, Number(token.actor?.system.health?.value));
}

export function showHealthChange(actor, changes, options) {
	if (!canvas.ready || !actor.system.health) {
		return;
	}
	for (const token of actor.getActiveTokens()) {
		if (token.actor?.uuid !== actor.uuid) {
			continue;
		}
		const before = health.get(token);
		rememberHealth(token);
		const delta = health.get(token) - before;
		if (!Number.isFinite(delta) || !delta || !token.visible
			|| (options?.falloutToken && token.document.uuid !== options.falloutToken)) {
			continue;
		}
		const top = CONST.TEXT_ANCHOR_POINTS.TOP;
		const origin = {x: token.center.x, y: token.center.y - (token.h / 2)};
		const text = `${delta > 0 ? "+" : ""}${delta} HP`;
		canvas.interface.createScrollingText(origin, text, {
			fill: delta > 0 ? 0x54f584 : 0xff4949,
			stroke: 0x151515,
			strokeThickness: 5,
			fontSize: 30,
			fontWeight: "bold",
			anchor: top,
			direction: top,
			distance: Math.max(50, token.h * 0.75),
			duration: 1900,
		});
	}
}
