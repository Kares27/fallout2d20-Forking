export function isPowerFrame(item) {
	return item?.type === "apparel" && item.system.apparelType === "powerArmor"
		&& item.system.powerArmor?.isFrame === true;
}

export function heatState({enabled = false, current = 0, max = 10} = {}) {
	max = Number.isFinite(max) ? Math.max(1, Math.trunc(max)) : 10;
	current = Number.isFinite(current) ? Math.min(max, Math.max(0, Math.trunc(current))) : 0;
	return {
		enabled, current, max, percent: current / max * 100, overheated: enabled && current === max,
	};
}

export function frameHeat(item) {
	if (!isPowerFrame(item) || !game.settings.get("fallout", "powerArmorHeat")) {
		return null;
	}
	return heatState(item.flags?.fallout?.frameHeat);
}

export function equippedFrameHeat(item) {
	if (!item?.system.equipped || item.system.stashed) {
		return null;
	}
	const heat = frameHeat(item);
	return heat?.enabled ? {id: item._id, name: item.name, ...heat} : null;
}

export function warnIfOverheated(item, previous) {
	if (previous && !previous.overheated && frameHeat(item)?.overheated) {
		ui.notifications.warn(game.i18n.format("FALLOUT.FrameHeat.Warning", {name: item.name}));
	}
}

export async function changeFrameHeat(item, {current, delta = 0}) {
	const previous = equippedFrameHeat(item);
	if (!previous || !item.isOwner) {
		return;
	}
	const value = Number.isFinite(current) ? current : previous.current + delta;
	const next = heatState({...previous, current: value});
	if (next.current !== previous.current) {
		await item.update({"flags.fallout.frameHeat.current": next.current});
		warnIfOverheated(item, previous);
	}
	return next.current;
}
