import test from "node:test";
import assert from "node:assert/strict";
import { BANDS, DEFAULT_GRID_RANGES, gridRanges } from "../system/src/config.mjs";
import { checkGridMovement } from "../system/src/hooks/initiativeHooks.mjs";
import { adjustAttack, prepareAttack, captureImpact, Roller2D20 } from "../system/src/roller/Roller2D20.mjs";
import { rangeModifier } from "../system/src/utils/FalloutUtils.mjs";

function setup() {
	const settings = {
		combatAutomation: true, gridBasedGameplay: true, gridRanges: structuredClone(DEFAULT_GRID_RANGES),
	};
	const warnings = [];
	globalThis.ui = {notifications: {warn: value => warnings.push(value)}};
	globalThis.game = {
		user: {targets: new Set()}, modules: new Map(),
		settings: {get: (_, key) => settings[key]},
		i18n: {localize: key => key, format: (_, data) => data},
	};
	const grid = {
		getOffset: ({x, y}) => ({i: y, j: x}),
		measurePath: ([a, b]) => ({spaces: Math.abs(a.j - b.j), distance: 5 * Math.abs(a.j - b.j)}),
	};
	globalThis.canvas = {scene: {grid}, ready: true, grid};
	const token = (x, defense) => ({
		document: {uuid: "Scene.S.Token." + x, width: 1, height: 1},
		center: {x, y: 0}, actor: {system: {health: {}, body_parts: {}, defense: {value: defense}}},
	});
	const source = token(0, 1);
	const actor = {getActiveTokens: () => [source]};
	const item = {type: "weapon", actor, uuid: "Item.W", system: {range: "close", weaponType: "smallGuns"}};
	return {settings, warnings, token, source, actor, item, grid};
}

test("all four range bands include their upper bound and apply the full matrix", () => {
	for (const [spaces, column] of [[1,0],[6,0],[7,1],[13,1],[14,2],[20,2],[21,3],[90,3]]) {
		BANDS.forEach((band, row) => {
			assert.equal(rangeModifier(DEFAULT_GRID_RANGES, band, spaces), Math.abs(row - column));
		});
	}
});

test("the first lower bound is editable and old range settings start at one", () => {
	const {settings} = setup();
	const ranges = settings.gridRanges;
	delete ranges.minimum;
	ranges.limits = [5, 10, 15];
	assert.equal(rangeModifier(gridRanges(), "long", 1), 2);
	assert.equal(rangeModifier(gridRanges(), "close", 6), 1);
	ranges.minimum = 3;
	assert.equal(rangeModifier(gridRanges(), "long", 2), 0);
	assert.equal(rangeModifier(gridRanges(), "long", 3), 2);
	assert.equal(rangeModifier(gridRanges(), "close", 15), 2);
	assert.equal(rangeModifier(gridRanges(), "close", 16), 3);
	ranges.minimum = 6;
	assert.deepEqual(gridRanges(), DEFAULT_GRID_RANGES);
});

test("custom limits and asymmetric modifiers use the weapon row and target column", () => {
	const {settings, actor, item, token} = setup();
	settings.gridRanges.limits[0] = 4;
	settings.gridRanges.modifiers[0][1] = 3;
	game.user.targets.add(token(5, 2));
	assert.equal(prepareAttack(actor, item).targets[0].difficulty, 5);
	settings.gridRanges.limits[0] = 13;
	assert.deepEqual(gridRanges(), DEFAULT_GRID_RANGES);
});

test("measure nearest occupied cell, use controlled copy, and fall back to Defense if ambiguous", () => {
	const {actor, item, token, source, grid, warnings, settings} = setup();
	const large = token(8, 2);
	large.document.width = 3;
	large.document.getOccupiedGridSpaceOffsets = () => [{i: 0, j: 6}, {i: 0, j: 7}];
	game.user.targets.add(large);
	actor.getActiveTokens = () => [token(30, 1), source];
	const diff = () => prepareAttack(actor, item).targets[0].difficulty;
	assert.equal(diff(), 2);
	assert.equal(warnings.length, 1);
	source.controlled = true;
	assert.equal(diff(), 2);
	large.document.width = 1;
	assert.equal(diff(), 3);
	grid.isGridless = true;
	assert.equal(diff(), 2);
	grid.isGridless = false;
	settings.gridBasedGameplay = false;
	assert.equal(diff(), 2);
	settings.gridBasedGameplay = true;
	item.system.weaponType = "meleeWeapons";
	assert.equal(diff(), 2);
});

test("manual difficulty adjustment persists for all targets, AP and the actual reroll", async () => {
	const {actor, item, token} = setup();
	game.user.targets = new Set([token(7, 1), token(14, 2)]);
	const base = prepareAttack(actor, item);
	assert.deepEqual(base.targets.map(t => t.difficulty), [2, 4]);
	assert.deepEqual(adjustAttack(base, 0).targets.map(t => t.difficulty), [0, 2]);
	const attack = adjustAttack(base, 3);
	game.user.targets.clear();
	const cards = [];
	globalThis.ChatMessage = {applyMode() {}, getSpeaker() {}, create: data => cards.push(data)};
	globalThis.foundry = {applications: {handlebars: {renderTemplate: (_, data) => data}}};
	globalThis.fromUuidSync = () => item;
	globalThis.Roll = class {
		dice = [{results: [{result: 1}]}];
		async evaluate() { return this; }
	};
	await Roller2D20.sendToChat({attack, successTreshold: 10, dicesRolled: [{success: 2}, {success: 1}]});
	const first = cards[0].flags.falloutroll;
	assert.equal(first.difficulty, 3);
	assert.equal(cards[0].content.surplus, 0);
	assert.deepEqual(first.attack.targets.map(t => t.hit), [true, false]);
	await Roller2D20.rerollD20({...first, rerollIndexes: [1]});
	const next = cards[1].flags.falloutroll;
	assert.equal(cards[1].content.surplus, 1);
	assert.deepEqual(next.attack.targets.map(t => t.difficulty), [3, 5]);
	assert.deepEqual(captureImpact(next.attack).targets.map(t => t.uuid), ["Scene.S.Token.7"]);
});

test("movement uses END per turn, counts earlier steps, and doubles only for Sprint", () => {
	const {warnings, settings, grid} = setup();
	const doc = {actor: {system: {attributes: {end: {value: 4}}}}, parent: {grid}};
	const move = (used, spaces, action = "walk", recorded = true) => checkGridMovement(doc, {
		recorded, history: {spaces: used}, passed: {spaces, waypoints: [{action}]},
		pending: {spaces: 0, waypoints: []},
	});
	assert.equal(move(0, 4), undefined);
	assert.equal(move(2, 3), false);
	assert.deepEqual(warnings[0], {used: 2, limit: 4, remaining: 2, sprint: 8});
	assert.equal(move(3, 5, "falloutSprint"), undefined);
	assert.equal(move(4, 5, "falloutSprint"), false);
	assert.equal(move(0, 20, "walk", false), undefined);
	grid.isGridless = true;
	assert.equal(move(0, 20), undefined);
	grid.isGridless = false;
	settings.gridBasedGameplay = false;
	assert.equal(move(0, 20), undefined);
});
