import { isPowerFrame } from "./FrameHeat.mjs";

function active(item) {
	return item.system.equipped && !item.system.stashed && item.system.powerArmor?.powered;
}

// A single piece can cover multiple locations. They share one HP pool, including
// during a roll with several hits. Never mutate the embedded item while planning.
export function wornPowerArmor(actor) {
	const locations = {};
	const frames = new Set(actor.items.filter(item => isPowerFrame(item) && active(item))
		.map(frame => frame.id ?? frame._id));
	for (const item of actor.items) {
		const {system} = item;
		if (item.type !== "apparel" || system.apparelType !== "powerArmor"
			|| isPowerFrame(item) || !active(item) || !system.powerArmor.frameId
			|| !frames.has(system.powerArmor.frameId)) {
			continue;
		}
		const hp = Math.max(0, Number(system.health.value) || 0);
		const piece = {
			id: item.id ?? item._id, name: item.name, hp, max: system.health.max,
			flagged: !!item.flags?.fallout?.powerArmorDamaged,
			get damaged() {
				return this.hp === 0 || this.flagged;
			},
			resistance: system.resistance,
		};
		for (const [part, covered] of Object.entries(system.location)) {
			if (covered && actor.system.body_parts[part]) {
				locations[part] ??= piece;
			}
		}
	}
	return locations;
}

// Only the sheet's copy shows the outer layer. The actor keeps the wearer's
// own DR (including ordinary apparel and active effects) for subsequent hits.
export function preparePowerArmorDisplay(context, actor) {
	const {system} = context;
	context.powerArmorLocations = wornPowerArmor(actor);
	for (const [part, piece] of Object.entries(context.powerArmorLocations)) {
		if (piece.damaged) {
			continue;
		}
		system.outfittedLocations[part] = {name: piece.name};
		const {resistance} = system.body_parts[part];
		for (const kind of Object.keys(resistance)) {
			resistance[kind] = Math.max(0, Number(piece.resistance[kind]) || 0);
		}
	}
}
