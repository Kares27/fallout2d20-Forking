import { locationAt, nonNegativeInt } from "../utils/FalloutUtils.mjs";

export default class FalloutConditionTracker {
	constructor() {
		this.lastWorldTime = 0;
		this.updateIntervalSecs = 60;
	}

	get isDisabled() {
		return !this.isEnabled;
	}

	get isEnabled() {
		return game.settings.get(SYSTEM_ID, "syncConditionsWithWorldClock");
	}

	_checkConditions(worldTime) {
		fallout.debug("Condition Tracker: running checks");

		const actors = game.actors.filter(
			a => a.hasPlayerOwner && a.type === "character"
		).sort(
			(a, b) => a.name.localeCompare(b.name)
		);

		const skipMissingPlayers = game.settings.get(
			SYSTEM_ID, "conditionsSkipMissingPlayers"
		);
		const skipStatus = skipMissingPlayers ? "will" : "will not";

		if (skipMissingPlayers) {
			fallout.debug(`Condition Tracker: ${skipStatus} skip missing players`);
		}

		for (const actor of actors) {
			if (skipMissingPlayers && actor.ownerIsOffline) {
				fallout.log(`Condition Tracker: skipping character ${actor.name} as owner is offline`);
				continue;
			}

			fallout.log(`Condition Tracker: checking conditions for character ${actor.name}`);
			actor.checkConditions(worldTime);
		}
	}

	onUpdateWorldTime(worldTime, worldDelta) {
		if (this.isDisabled) {
			return;
		}
		if (!game.user.isGM) {
			return;
		}

		const secondsSinceLastTick = Math.abs(worldTime - this.lastWorldTime);

		if (secondsSinceLastTick >= this.updateIntervalSecs) {
			this.lastWorldTime = worldTime;
			this._checkConditions(worldTime);
		}
	}
}

// Power armor condition and frame heat.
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

function isPoweredApparel(item) {
	return item.system.equipped && !item.system.stashed && item.system.powerArmor?.powered;
}

// A single piece can cover multiple locations. They share one HP pool, including
// during a roll with several hits. Never mutate the embedded item while planning.
function wornPowerArmor(actor) {
	const locations = {};
	const frames = new Set(actor.items.filter(item => isPowerFrame(item) && isPoweredApparel(item))
		.map(frame => frame.id ?? frame._id));
	for (const item of actor.items) {
		const {system} = item;
		if (item.type !== "apparel" || system.apparelType !== "powerArmor"
			|| isPowerFrame(item) || !isPoweredApparel(item) || !system.powerArmor.frameId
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

// Damage, injuries and radiation.
function fullPowerArmor(armor) {
	return Object.keys(CONFIG.FALLOUT.BODY_VALUES).every(part => armor[part]?.damaged === false);
}

function addInjuries(actor, changes, part, count) {
	const key = `system.body_parts.${part}`;
	const data = actor.system.body_parts[part];
	if (!actor.isPlayerCharacter) {
		const field = `${key}.injuryOpenCount`;
		changes[field] = nonNegativeInt(changes[field] ?? data.injuryOpenCount) + count;
		return;
	}
	const slots = changes[`${key}.injuries`] ?? [...data.injuries];
	for (let i = 0; i < slots.length && count > 0; i++) {
		if (!Number(slots[i])) {
			slots[i] = 2;
			count--;
		}
	}
	changes[`${key}.injuries`] = slots;
	changes[`${key}.status`] = "crippled";
}

// Resolve each hit in order so later hits can reach the wearer after a breach.
export function planDamage(actor, roll, options) {
	const {type, part, covered = false, secondary = false, injuries = true} = options;
	const {system} = actor;
	const {locations, traits} = roll.impact;
	const effects = nonNegativeInt(roll.effects);
	const damage = secondary && traits.arc
		? Math.ceil(roll.damage / 2) : nonNegativeInt(roll.damage);
	const changes = {};
	const armor = wornPowerArmor(actor);
	const damagedPieces = new Set();
	const rows = [];
	const conditions = [];
	const initialHP = nonNegativeInt(system.health.value);
	let hp = initialHP;
	let max = nonNegativeInt(system.health.max);
	let rads = 0;
	let test = 0;
	const immune = key => !!system.immunities?.[key];
	const tranquilize = traits.tranquilize_x && !immune("poison");

	function hit(location, kind, raw, piercing = 0) {
		const piece = armor[location]?.damaged ? null : armor[location];
		const layer = piece ?? system.body_parts[location];
		const resistance = nonNegativeInt(layer.resistance[kind]);
		const dr = Math.max(0, resistance - piercing);
		const taken = immune(kind) ? 0 : Math.max(0, raw - dr);
		let wounds = 0;
		if (piece && taken) {
			piece.hp = Math.max(0, piece.hp - taken);
			if (taken >= 5 && game.settings.get("fallout", "powerArmorCriticalDamage")) {
				piece.flagged = true;
			}
			damagedPieces.add(piece);
		}
		else if (kind === "radiation" && taken) {
			rads += Math.min(max, taken);
			max = Math.max(0, max - taken);
			hp = Math.min(hp, max);
		}
		else if (taken) {
			const down = hp > 0 && taken >= hp;
			hp = Math.max(0, hp - taken);
			wounds = Number(taken >= 5) + Number(down);
			if (wounds && tranquilize && !fullPowerArmor(armor)) {
				test = nonNegativeInt(traits.tranquilize_x);
				wounds = 0;
			}
			if (injuries && wounds) {
				addInjuries(actor, changes, location, wounds);
			}
		}
		rows.push({
			location, kind, raw, dr, resistance, immune: immune(kind), taken,
			wounds: injuries ? wounds : 0, piece,
		});
	}

	const piercing = nonNegativeInt(traits.piercing_x) * effects;
	hit(part, type, damage, piercing);
	if (traits.spread) {
		for (const result of locations.slice(1, effects + 1)) {
			hit(locationAt(actor, result), type, Math.floor(damage / 2), piercing);
		}
	}
	if (traits.radioactive && effects) {
		hit(part, "radiation", effects);
	}
	if (hp !== initialHP) {
		changes["system.health.value"] = hp;
	}
	if (rads) {
		if (system.radiation != null) {
			changes["system.radiation"] = nonNegativeInt(system.radiation) + rads;
		}
		if (!actor.isPlayerCharacter || game.settings.get("fallout", "disableAutoDerivedStats")) {
			changes["system.health.max"] = max;
		}
	}

	if (effects && !immune(type)) {
		const endurance = system.attributes?.end?.value ?? system.body?.value;
		if (traits.stun && actor.type !== "vehicle") {
			conditions.push({id: "stun", rounds: 1});
		}
		if (traits.freeze && effects * 2 >= endurance) {
			conditions.push({id: "freeze", rounds: 1});
		}
		if (traits.breaking && !covered && rows[0].resistance) {
			conditions.push({
				id: "breaking", loss: Math.min(effects, rows[0].resistance), type, part,
				...(rows[0].piece && {pieceId: rows[0].piece.id}),
			});
		}
	}
	const override = roll.impact.persistentType;
	const persistentType = Object.hasOwn(CONFIG.FALLOUT.DAMAGE_TYPES, override) ? override : type;
	if (traits.persistent && effects && !immune(persistentType)) {
		conditions.push({
			id: "persistent", rounds: effects, difficulty: effects, damage,
			type: persistentType, part, injuries,
		});
	}
	if (test && !hp) {
		conditions.push({id: "unconscious"});
		test = 0;
	}
	return {rows, changes, damagedPieces: [...damagedPieces], conditions, hp, max, rads, test};
}

export async function applyDamagePlan(actor, plan, options = {}) {
	if (plan.damagedPieces.length) {
		const updates = plan.damagedPieces.map(piece => ({
			"_id": piece.id,
			"system.health.value": piece.hp,
			...(piece.flagged && {"flags.fallout.powerArmorDamaged": true}),
		}));
		await actor.updateEmbeddedDocuments("Item", updates);
	}
	if (Object.keys(plan.changes).length) {
		await actor.update(plan.changes, options);
	}
}

export function damageSummary(actor, plan) {
	const labels = [actor.name];
	const pieces = new Set(plan.rows.map(row => row.piece).filter(Boolean));
	for (const piece of pieces) {
		const status = piece.damaged ? game.i18n.localize("FALLOUT.Item.PowerArmor.Damaged") : "";
		labels.push(`${piece.name} HP ${piece.hp}/${piece.max} ${status}`.trim());
	}
	if (plan.rows.some(row => !row.piece)) {
		labels.push(`HP ${plan.hp}/${plan.max}`);
	}
	return labels.join(" · ");
}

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
