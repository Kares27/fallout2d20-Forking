import test from "node:test";
import assert from "node:assert/strict";
import { FALLOUT } from "../system/src/config.mjs";
import { captureImpact, chatLocations, getTargets, locationAt, planDamage } from "../system/src/system/CombatDamage.mjs";
import { applyConditions, onDamageTurnEnd, testPersistent } from "../system/src/system/CombatEffects.mjs";
import { bindDamageButtons, canApply, directTargets, applyDamageRequest } from "../system/src/system/CombatChat.mjs";
import { rememberHealth, showHealthChange } from "../system/src/system/HealthText.mjs";
import { Roller2D20 } from "../system/src/roller/Roller2D20.mjs";
import model from "../system/template.json" with {type: "json"};

globalThis.CONFIG = {FALLOUT};
globalThis.fromUuidSync = () => null;
globalThis.CONST = {ACTIVE_EFFECT_SHOW_ICON: {ALWAYS: 2, NEVER: 0}};
globalThis.game = {
	user: {targets: new Set(), isActiveGM: true},
	settings: {get: (_, key) => key === "combatAutomation"},
	i18n: {localize: key => key},
};
globalThis.ui = {notifications: {info() {}, error() { assert.fail("turn processing failed"); }}};

function target(type = "npc") {
	const system = {};
	for (const name of model.Actor[type].templates) {
		Object.assign(system, structuredClone(model.Actor.templates[name]));
	}
	Object.assign(system, structuredClone(model.Actor[type]));
	system.health = {value: 12, max: 12};
	return {type, system, items: [], isPlayerCharacter: ["character", "robot"].includes(type)};
}

const physical = {type: "physical", part: "head"};
const roll = (damage, effects = 0, traits = {}) => ({
	damage, effects, impact: {traits, locations: [1, 4, 17]},
});

test("d20 uses frozen Defense for each token, including rerolls", async () => {
	const a = target("npc");
	const b = target("creature");
	a.system.defense.value = 1;
	b.system.defense.value = 3;
	game.user.targets = new Set([a,b].map((actor, i) => ({actor, document: {uuid: String(i)}})));
	const attack = {weapon: "weapon", targets: getTargets()};
	game.user.targets.clear();
	b.system.defense.value = 1;
	const cards = [];
	globalThis.ChatMessage = {getSpeaker() {}, applyMode() {}, create: data => cards.push(data)};
	globalThis.foundry = {applications: {handlebars: {renderTemplate() { return ""; }}}};
	for (const success of [1, 0, 3]) {
		await Roller2D20.sendToChat({attack, hitLocationResult: 14, dicesRolled: [{success}]});
	}
	const results = cards.map(c => c.flags.falloutroll.attack);
	assert.deepEqual(results.map(r => r.hit), [true, false, true]);
	assert.deepEqual(captureImpact(results[0]).targets.map(t => t.uuid), ["0"]);
	assert.deepEqual(captureImpact(results[2]).locations, [14]);
	assert.equal(captureImpact(results[2]).targets.length, 2);
});

test("reroll preserves type, Vicious and hit location after the source item is gone", async () => {
	const cards = [];
	globalThis.ChatMessage = {getSpeaker() {}, create: data => cards.push(data)};
	globalThis.foundry = {applications: {handlebars: {renderTemplate() { return ""; }}}};
	const weapon = {uuid: "Item.W", system: {damage: {
		damageType: {energy: true}, damageEffect: {vicious: {value: 1}},
	}}};
	const impact = {targets: [{uuid: "A"}], locations: [12]};
	const dice = [{result: 1, effect: 1}, {result: 2, effect: 0}];
	await Roller2D20.sendD6ToChat({weapon, impact, dicesRolled: dice});
	const first = cards[0].flags.falloutroll;
	assert.equal(first.damage, 4);
	await Roller2D20.sendD6ToChat({impact: first.impact, dicesRolled: [dice[0]]});
	const next = cards[1].flags.falloutroll;
	assert.equal(next.damage, 2);
	assert.deepEqual(next.impact.types, ["energy"]);
	assert.deepEqual(next.impact.locations, [12]);
	assert.deepEqual(next.impact.targets, impact.targets);
});

test("chat groups targets sharing the same hit locations and labels every spread roll", t => {
	const dog = target("creature");
	dog.system.bodyType = "quadruped";
	const bus = target("vehicle");
	bus.system.bodyType = "bus";
	const actors = {Ada: target(), Rex: dog, Bob: target("character"), Bot: target("robot"), Bus: bus};
	t.mock.method(globalThis, "fromUuidSync", uuid => ({actor: actors[uuid]}));
	const targets = Object.keys(actors).map(name => ({uuid: name, name}));
	const groups = chatLocations([9, 17], targets);
	assert.deepEqual(groups.map(g => g.targets.map(t => t.uuid)), [["Ada", "Bob"], ["Rex"], ["Bot"], ["Bus"]]);
	assert.match(groups[0].labels, /\(9\) FALLOUT.BodyTypes.humanoid.armL/);
	assert.match(groups[1].labels, /\(17\) FALLOUT.BodyTypes.quadruped.legL/);
	assert.match(groups[2].labels, /\(9\) FALLOUT.BodyTypes.robot.armL/);
	assert.match(groups[3].labels, /\(17\) FALLOUT.BodyTypes.vehicle.wheelRL1/);
	assert.match(chatLocations([2])[0].labels, /humanoid.head/);
	assert.match(chatLocations([2], [{uuid: "deleted"}])[0].labels, /robot.head/);
});

test("only the GM can focus a chat target, using its current position and the GM's zoom", t => {
	const saved = {document: globalThis.document, canvas: globalThis.canvas};
	const user = game.user;
	t.after(() => {
		Object.assign(globalThis, saved);
		game.user = user;
	});
	const ping = t.mock.fn();
	const token = {document: {uuid: "Scene.S.Token.B"}, center: {x: 4, y: 6}};
	globalThis.canvas = {
		ready: true, scene: {id: "S"}, stage: {scale: {x: 1.5}},
		tokens: {placeables: [token]}, controls: {handlePing: ping},
	};
	let click;
	globalThis.document = {createElement: () => ({addEventListener: (_, fn) => { click = fn; }})};
	const label = {dataset: {targetUuid: token.document.uuid}, replaceWith() {}};
	const html = {querySelectorAll: () => [label]};
	const message = {flags: {falloutroll: {attack: {hit: false}}}};
	game.user = {isGM: false};
	bindDamageButtons(message, html);
	assert.equal(click, undefined);
	game.user.isGM = true;
	bindDamageButtons(message, html);
	token.center = {x: 8, y: 10};
	click();
	assert.deepEqual(ping.mock.calls[0].arguments, [game.user, token.center, {
		scene: "S", pull: true, zoom: 1.5,
	}]);
});

test("location tables cover all d20 faces, including single-value vehicle ranges", () => {
	for (const type of ["character", "npc", "robot", "creature", "vehicle"]) {
		const actor = target(type);
		for (const body of Object.keys(type === "vehicle" ? FALLOUT.VEHICLE_CATEGORIES : FALLOUT.BODY_TYPES)) {
			actor.system.bodyType = body;
			for (let n = 1; n <= 20; n++) {
				assert.ok(locationAt(actor, n), body + " " + n);
			}
		}
	}
	const vehicle = target("vehicle");
	vehicle.system.bodyType = "bus";
	assert.equal(locationAt(vehicle, 17), "wheelRL1");
	assert.equal(locationAt(target("robot"), 20), "legR");
});

test("each spread hit uses its own DR, Piercing never increases raw damage", () => {
	const actor = target("creature");
	const parts = actor.system.body_parts;
	parts.head.resistance.physical = 8;
	parts.torso.resistance.physical = 1;
	parts.legL.resistance.physical = 5;
	const plan = planDamage(actor, roll(9, 2, {piercing_x: 2, spread: 1}), physical);
	assert.deepEqual(plan.rows.map(r => r.taken), [5,4,3]);
	assert.equal(plan.changes["system.body_parts.head.injuryOpenCount"], 1);
	assert.equal(plan.changes["system.body_parts.legL.injuryOpenCount"], 1);
	assert.equal(plan.hp, 0);
	assert.equal(actor.system.health.value, 12);
});

test("immunity blocks poison and its effects, radiation is a separate hit", () => {
	const actor = target("character");
	actor.system.immunities.poison = true;
	actor.system.body_parts.head.resistance.radiation = 1;
	const attack = roll(7, 3, {radioactive: 1, stun: 1});
	const plan = planDamage(actor, attack, {...physical, type: "poison"});
	assert.deepEqual(plan.rows.map(r => r.taken), [0,2]);
	assert.deepEqual(plan.changes, {"system.radiation": 2, "system.health.value": 10});
	assert.deepEqual(plan.conditions, []);
	actor.system.immunities.radiation = true;
	assert.equal(planDamage(actor, attack, physical).rads, 0);
});

test("PC injuries keep treated slots and do not mutate sheet before confirmation", () => {
	const actor = target("robot");
	const slots = actor.system.body_parts.head.injuries;
	slots[0] = 1;
	const plan = planDamage(actor, roll(13), physical);
	assert.deepEqual(plan.changes["system.body_parts.head.injuries"], [1,2,2,0,0]);
	assert.equal(plan.changes["system.body_parts.head.status"], "crippled");
	assert.deepEqual(slots, [1,0,0,0,0]);
});

test("freeze threshold, arc rounding, breaking and tranquilize", () => {
	const actor = target("creature");
	actor.system.body.value = 5;
	actor.system.body_parts.head.resistance.physical = 2;
	const attack = roll(13, 2, {arc: 1, freeze: 1, breaking: 1, tranquilize_x: 2});
	const plan = planDamage(actor, attack, {...physical, secondary: true});
	assert.equal(plan.test, 2);
	assert.equal(plan.hp, 7);
	assert.deepEqual(plan.conditions, [{id: "breaking", part: "head", type: "physical", loss: 2}]);
	const other = planDamage(actor, {...attack, damage: 15, effects: 3}, {...physical, covered: true});
	assert.deepEqual(other.conditions.map(c => c.id), ["freeze", "unconscious"]);
	assert.equal(other.rows[0].wounds, 0);
});

test("only the active GM processes persistent damage once per completed target turn", async () => {
	const actor = target();
	actor.update = changes => { actor.system.health.value = changes["system.health.value"]; };
	actor.createEmbeddedDocuments = (_, data) => {
		actor.effects = data.map(e => ({
			...e, active: true,
			update(change) { this.flags.fallout.onTurnEnd = change["flags.fallout.onTurnEnd"]; },
			delete() { this.active = false; },
		}));
	};
	await applyConditions(actor, planDamage(actor, roll(4, 2, {persistent: 1, stun: 1}), physical));
	const combat = {id: "A", combatants: new Map([["B", {actor}]])};
	const tick = round => onDamageTurnEnd(combat, {round, turn: 1, combatantId: "B"}, {round, turn: 2});
	game.user.isActiveGM = false;
	await tick(1);
	assert.equal(actor.system.health.value, 12);
	game.user.isActiveGM = true;
	await tick(1);
	await tick(1);
	assert.equal(actor.system.health.value, 8);
	assert.equal(actor.effects.filter(e => e.active).length, 1);
	actor.system.body_parts.head.resistance.physical = 3;
	await tick(2);
	assert.equal(actor.system.health.value, 7);
	assert.equal(actor.effects.filter(e => e.active).length, 0);
});

test("persistent keeps the initial difficulty and can use a separate damage type", async () => {
	const actor = target("creature");
	actor.isOwner = true;
	const attack = roll(4, 3, {persistent: 1});
	attack.impact.persistentType = "poison";
	actor.system.immunities.poison = true;
	assert.deepEqual(planDamage(actor, attack, physical).conditions, []);
	actor.system.immunities.poison = false;
	const [condition] = planDamage(actor, attack, physical).conditions;
	assert.equal(condition.type, "poison");
	assert.equal(condition.difficulty, 3);
	const effect = {
		documentName: "ActiveEffect", uuid: "Actor.A.ActiveEffect.B", parent: actor, active: true,
		flags: {fallout: {onTurnEnd: {...condition, rounds: 1}}},
		delete() { this.active = false; },
	};
	globalThis.fromUuidSync = uuid => uuid === effect.uuid ? effect : null;
	globalThis.fallout = {Dialog2d20: {createDialog: data => data}};
	const {recovery} = testPersistent(effect);
	assert.equal(recovery.difficulty, 3);
	assert.equal(recovery.skills.length, 3);
	assert.equal(recovery.attributes.length, 2);
	globalThis.foundry = {applications: {handlebars: {renderTemplate() { return ""; }}}};
	globalThis.ChatMessage = {getSpeaker() {}, applyMode() {}, create() {}};
	await Roller2D20.sendToChat({recovery, dicesRolled: [{success: 2}]});
	assert.ok(effect.active);
	await Roller2D20.sendToChat({recovery, dicesRolled: [{success: 3}]});
	assert.equal(effect.active, false);
});

test("floating HP uses actual deltas, no duplicates, and respects visibility", () => {
	CONST.TEXT_ANCHOR_POINTS = {TOP: 1};
	const calls = [];
	globalThis.canvas = {ready: true, interface: {createScrollingText: (...args) => calls.push(args)}};
	const actor = target();
	const token = {actor, visible: true, center: {x: 100, y: 120}, h: 60};
	actor.getActiveTokens = () => [token];
	rememberHealth(token);
	for (const hp of [8, 8, 11]) {
		actor.system.health.value = hp;
		showHealthChange(actor);
	}
	token.visible = false;
	actor.system.health.value = 6;
	showHealthChange(actor);
	assert.deepEqual(calls.map(c => [c[1], c[2].fill]), [["-4 HP", 0xff4949], ["+3 HP", 0x54f584]]);
	assert.equal(calls[0][0].y, 90);
});

test("one-click priority is saved hits, then targets, then controlled tokens", () => {
	globalThis.canvas = {tokens: {controlled: [{document: {uuid: "C"}}]}};
	game.user.targets = new Set([{document: {uuid: "B"}}]);
	assert.deepEqual(directTargets({targets: [{uuid: "A"}]}), [{uuid: "A"}]);
	assert.deepEqual(directTargets({targets: []}), [{uuid: "B"}]);
	game.user.targets.clear();
	assert.deepEqual(directTargets({targets: []}), [{uuid: "C"}]);
});

test("active GM checks role, hidden tokens, uses the original roll and applies only once", async () => {
	CONST.USER_ROLES = {PLAYER: 1, TRUSTED: 2, ASSISTANT: 3, GAMEMASTER: 4};
	let threshold = 4;
	game.settings.get = (_, key) => key === "applyDamageRole" ? threshold : key === "combatAutomation";
	for (threshold = 1; threshold <= 4; threshold++) {
		for (let role = 1; role <= 4; role++) {
			assert.equal(canApply({role, isGM: role >= 3}), role >= threshold);
		}
	}
	const actor = target();
	actor.uuid = "Actor.A";
	actor.update = changes => { actor.system.health.value = changes["system.health.value"]; };
	const token = {uuid: "Scene.S.Token.T", actor, parent: {id: "S"}};
	globalThis.fromUuidSync = uuid => uuid === token.uuid ? token : null;
	const data = roll(3);
	data.diceFace = "d6";
	data.impact.types = ["physical"];
	const msg = {
		flags: {falloutroll: data, fallout: {}}, whisper: [],
		setFlag(scope, key, value) { this.flags[scope][key] = value; },
	};
	game.messages = new Map([["M", msg]]);
	const req = {messageId: "M", choices: [{uuid: token.uuid, damage: 100, type: "radiation"}]};
	const query = {user: {role: 2, viewedScene: "S"}};
	threshold = 4;
	assert.equal(await applyDamageRequest(req, query), "Denied");
	threshold = 2;
	token.hidden = true;
	assert.equal(await applyDamageRequest(req, query), "Denied");
	token.hidden = false;
	assert.equal(await applyDamageRequest(req, query), null);
	assert.equal(await applyDamageRequest(req, query), "Already");
	assert.equal(actor.system.health.value, 9);
});

test("even a GM uses the type and location saved on the damage card", async () => {
	const actor = target();
	actor.uuid = "Actor.Test";
	actor.system.body_parts.head.resistance.physical = 2;
	const token = {uuid: "Scene.S.Token.G", actor};
	globalThis.fromUuidSync = uuid => uuid === token.uuid ? token : null;
	const data = roll(7);
	data.diceFace = "d6";
	data.impact.types = ["physical"];
	const msg = {flags: {falloutroll: data}, setFlag() {}};
	game.messages = new Map([["G", msg]]);
	game.settings.get = (_, key) => key === "applyDamageRole" ? 4 : key === "combatAutomation";
	game.user.isActiveGM = true;
	CONST.USER_ROLES = {PLAYER: 1, GAMEMASTER: 4};
	let result;
	actor.update = changes => { result = changes; };
	const choices = [{uuid: token.uuid, type: "energy", part: "torso", injuries: false}];
	await applyDamageRequest({messageId: "G", choices}, {user: {role: 4, isGM: true}});
	assert.equal(result["system.health.value"], 7);
	assert.equal(result["system.body_parts.head.injuryOpenCount"], 1);
});
