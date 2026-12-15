export const BANDS = ["close", "medium", "long", "extreme"];
export const DEFAULT_GRID_RANGES = {
	minimum: 1,
	limits: [6, 13, 20],
	modifiers: BANDS.map((_, row) => BANDS.map((_, col) => Math.abs(row - col))),
};

export const gridEnabled = () => game.settings.get("fallout", "gridBasedGameplay");

export function gridRanges() {
	const ranges = game.settings.get("fallout", "gridRanges");
	const {minimum = 1, limits, modifiers} = ranges ?? {};
	if (!Number.isSafeInteger(minimum) || minimum < 0
		|| !Array.isArray(limits) || limits.length !== 3
		|| !limits.every((n, i) => Number.isSafeInteger(n) && n > (limits[i - 1] ?? minimum - 1))
		|| !Array.isArray(modifiers) || modifiers.length !== 4
		|| !modifiers.every(row => Array.isArray(row) && row.length === 4
			&& row.every(Number.isSafeInteger))) {
		return DEFAULT_GRID_RANGES;
	}
	return ranges;
}

export function rangeModifier(ranges, weaponRange, spaces) {
	if (spaces < (ranges.minimum ?? 1)) {
		return 0;
	}
	const row = BANDS.indexOf(weaponRange);
	const column = ranges.limits.filter(limit => spaces > limit).length;
	return ranges.modifiers[row]?.[column] ?? 0;
}

// A linked actor can have multiple tokens. Never guess which copy fired.
export function attackOrigin(actor) {
	if (!actor || !canvas.ready || !canvas.grid || canvas.grid.isGridless) {
		return null;
	}
	if (actor.token) {
		return actor.token.parent === canvas.scene ? actor.token.object : null;
	}
	const tokens = actor.getActiveTokens();
	const controlled = tokens.filter(token => token.controlled);
	return controlled.length === 1 ? controlled[0] : tokens.length === 1 ? tokens[0] : null;
}

function occupiedCells(token) {
	if (token.document.width > 1 || token.document.height > 1) {
		const offsets = token.document.getOccupiedGridSpaceOffsets();
		if (offsets.length) {
			return offsets.map(({i, j}) => ({i, j}));
		}
	}
	return [canvas.grid.getOffset({x: token.center.x, y: token.center.y})];
}

export function gridDistance(origin, target) {
	const destination = occupiedCells(target);
	let spaces = Infinity;
	for (const start of occupiedCells(origin)) {
		for (const end of destination) {
			spaces = Math.min(spaces, canvas.grid.measurePath([start, end]).spaces);
		}
	}
	return spaces;
}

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
