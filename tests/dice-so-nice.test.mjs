import test from "node:test";
import assert from "node:assert/strict";
import {setImmediate as nextTurn} from "node:timers/promises";
import {FALLOUT} from "../system/src/config.mjs";
import {Roller2D20} from "../system/src/roller/Roller2D20.mjs";

function setup() {
	const cards = [];
	const animations = [];
	globalThis.CONFIG = {FALLOUT};
	globalThis.fallout = {Roller2D20};
	globalThis.foundry = {applications: {handlebars: {renderTemplate: (_, data) => data}}};
	globalThis.ChatMessage = {applyMode() {}, getSpeaker() {}, create: data => cards.push(data)};
	globalThis.Roll = class {
		constructor(formula) {
			this.formula = formula;
			this.total = 5;
			this.dice = [{results: [{result: 5}], getResultLabel: () => "Torso"}];
			this.terms = this.dice;
		}
		async evaluate() { return this; }
	};
	globalThis.game = {
		user: {id: "player"},
		users: [{id: "gm", isGM: true}],
		modules: new Map([["dice-so-nice", {active: true}]]),
		i18n: {localize: key => key, format: key => key},
		settings: {get: (_, key) => key === "messageMode" ? "gmroll" : false},
		dice3d: {
			showForRoll(roll, user, sync, whisper, blind) {
				const animation = Promise.withResolvers();
				animations.push({...animation, formula: roll.formula, user, sync, whisper, blind});
				return animation.promise;
			},
		},
	};
	return {cards, animations};
}

test("attack waits for both d20 and location animations, keeping GM visibility", async () => {
	const {cards, animations} = setup();
	const pending = Roller2D20.rollD20({rollLocation: true});
	await nextTurn();
	assert.deepEqual(animations.map(a => a.formula), ["2d20", "1dh"]);
	for (const animation of animations) {
		assert.deepEqual(animation.whisper, ["gm"]);
		assert.equal(animation.blind, false);
		assert.equal(animation.sync, true);
	}
	assert.equal(cards.length, 0);
	animations[1].resolve();
	await nextTurn();
	assert.equal(cards.length, 0);
	animations[0].resolve();
	await pending;
	assert.equal(cards.length, 1);
	assert.equal(cards[0].flags.falloutroll.hitLocationResult, 5);
});

test("damage waits for the extra Spread location and does not replay the saved one", async () => {
	const {cards, animations} = setup();
	const impact = {locations: [1], targets: [], damageEffects: {spread: {value: 1}}};
	const pending = Roller2D20.rollD6({impact, dicenum: 1});
	await nextTurn();
	assert.deepEqual(animations.map(a => a.formula).sort(), ["1dc", "1dh"]);
	animations.find(a => a.formula === "1dc").resolve();
	await nextTurn();
	assert.equal(cards.length, 0);
	animations.find(a => a.formula === "1dh").resolve();
	await pending;
	assert.equal(cards.length, 1);
	assert.deepEqual(cards[0].flags.falloutroll.impact.locations, [1, 5]);
});

for (const [action, options] of [
	["rollD20", {}],
	["rollD6", {}],
	["rerollD20", {rerollIndexes: [0]}],
	["rerollD6", {rerollIndexes: [0]}],
	["addD6", {falloutRoll: {rollname: "Damage", dicesRolled: []}}],
]) {
	test(action + " posts exactly once after Dice So Nice finishes", async () => {
		const {cards, animations} = setup();
		const pending = Roller2D20[action](options);
		await nextTurn();
		assert.equal(animations.length, 1);
		assert.equal(cards.length, 0);
		animations[0].resolve();
		await pending;
		assert.equal(cards.length, 1);
	});
}

test("the actor availability card waits for the DC animation", async () => {
	const {cards, animations} = setup();
	globalThis.Actor = class {};
	const {default: FalloutActor} = await import("../system/src/documents/FalloutActor.mjs");
	fallout.chat = {renderGeneralMessage: (_, data) => cards.push(data)};
	const pending = FalloutActor.prototype.rollAvailabilityCheck.call({system: {}});
	await nextTurn();
	assert.equal(cards.length, 0);
	assert.equal(animations.length, 1);
	animations[0].resolve();
	await pending;
	assert.equal(cards.length, 1);
});

test("disabled, unavailable or failed animation does not lose the roll", async t => {
	const {cards, animations} = setup();
	game.modules.clear();
	await Roller2D20.rollD20();
	assert.equal(animations.length, 0);
	game.modules.set("dice-so-nice", {active: true});
	delete game.dice3d;
	await Roller2D20.rollD6();
	const warning = t.mock.method(console, "warn", () => {});
	game.dice3d = {async showForRoll() { throw new Error("animation unavailable"); }};
	await Roller2D20.rollD20();
	assert.equal(warning.mock.callCount(), 1);
	assert.equal(cards.length, 3);
});
