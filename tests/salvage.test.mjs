import test from "node:test";
import assert from "node:assert/strict";
import {FALLOUT} from "../system/src/config.mjs";
import {getChatLogEntryContextHook} from "../system/src/hooks/getChatLogEntryContextHook.mjs";

globalThis.FormApplication = class {
	getData() { return {}; }
	render() {}
};
const {default: SalvageJunk, planSalvage} = await import("../system/src/apps/SalvageJunk.mjs");
const hour = 3600;
const start = 123456;

test("salvage has 10 minutes per unit and a break only before the next workday", () => {
	for (const [amount, minutes] of [[0, 0], [1, 10], [47, 470], [48, 480], [49, 1450], [96, 1920], [97, 2890]]) {
		const {work, rest, elapsed} = planSalvage(amount);
		assert.equal(work, amount * 600);
		assert.equal(elapsed, minutes * 60);
		assert.equal(rest, minutes * 60 - work);
	}
});

function setup(limited = true) {
	const cards = new Map();
	const actor = {
		system: {materials: {junk: 600, common: 0, uncommon: 0, rare: 0}},
		flags: {}, items: [], perkLevel: () => 0,
		async update(data) {
			this.system.materials = data["system.materials"];
			assert.deepEqual(Object.keys(data), ["system.materials"]);
		},
	};
	globalThis.CONFIG = {FALLOUT};
	globalThis.game = {
		user: {isGM: true}, messages: cards,
		settings: {get: (_, key) => key === "limitJunkSalvage" && limited},
		time: {worldTime: start, async advance(seconds) { this.worldTime += seconds; }},
		i18n: {lang: "pl", format: (_, data) => Object.values(data).join(" ")},
	};
	globalThis.ui = {notifications: {info() {}}};
	globalThis.fallout = {
		utils: {minsToString: String, playDiceSound() {}},
		Roller2D20: {async showDiceSoNice() {}},
	};
	globalThis.foundry = {applications: {handlebars: {renderTemplate: (_, data) => data.timeToSalvage}}};
	globalThis.ChatMessage = {
		getSpeaker() {}, applyMode() {}, create: data => cards.set(String(cards.size), data),
	};
	globalThis.Roll = class {
		constructor(formula) {
			this.dice = formula.split(" + ").map(term => {
				const count = parseInt(term);
				assert.ok(count <= 999);
				return {results: Array(count).fill({result: term.endsWith("dc") ? 1 : 3})};
			});
		}
		async evaluate() { return this; }
	};
	const options = [];
	globalThis.Hooks = {on(name, callback) {
		assert.equal(name, "getChatMessageContextOptions");
		callback({}, options);
	}};
	getChatLogEntryContextHook.attach();
	return {actor, cards, action: options[0]};
}

test("each batch starts fresh even with an old schedule and an unprocessed chat card", async () => {
	const {actor, cards, action} = setup();
	actor.flags.fallout = {salvageSchedule: {dayStart: start, finish: start + 8 * hour, worked: 8 * hour}};
	const dialog = new SalvageJunk(actor);
	await dialog._updateObject(null, {junkToProcess: "48"});
	assert.equal(dialog.getData().timeToSalvageMins, 480);
	await dialog._onStartSalvaging();
	const next = new SalvageJunk(actor);
	const preview = next.getData();
	assert.equal(preview.timeToSalvageMins, 10);
	assert.equal(preview.queuedText, undefined);
	await next._onStartSalvaging();
	assert.equal(cards.get("1").content, preview.timeToSalvage);
	assert.equal(cards.get("1").flags.fallout.salvage.schedule, undefined);
	assert.equal(actor.system.materials.junk, 551);
	assert.equal(actor.system.materials.common, 49);
	const first = {dataset: {messageId: "0"}};
	const second = {dataset: {messageId: "1"}};
	game.user.isGM = false;
	assert.equal(action.visible(second), false);
	await action.onClick(null, second);
	assert.equal(game.time.worldTime, start);
	game.user.isGM = true;
	await action.onClick(null, second);
	assert.equal(game.time.worldTime, start + 600);
	await action.onClick(null, first);
	assert.equal(game.time.worldTime, start + 490 * 60);
});

test("one batch of 49 includes exactly one break in preview, chat and clock", async () => {
	const {actor, cards, action} = setup();
	const app = new SalvageJunk(actor);
	app.junkToProcess = 49;
	assert.equal(app.getData().timeToSalvageMins, 1450);
	await app._onStartSalvaging();
	assert.equal(cards.get("0").flags.fallout.salvage.timeToSalvageMins, 1450);
	await action.onClick(null, {dataset: {messageId: "0"}});
	assert.equal(game.time.worldTime, start + 1450 * 60);
	assert.equal(new SalvageJunk(actor).getData().timeToSalvageMins, 10);
});

test("disabled rule preserves continuous time and ignores any schedule", async () => {
	const {actor, action} = setup(false);
	const app = new SalvageJunk(actor);
	app.junkToProcess = 49;
	assert.equal(app.getData().timeToSalvageMins, 490);
	assert.equal(app.getData().scheduleText, undefined);
	await app._onStartSalvaging();
	assert.deepEqual(actor.flags, {});
	await action.onClick(null, {dataset: {messageId: "0"}});
	assert.equal(game.time.worldTime, start + 490 * 60);
});

test("large batches split dice terms and award materials once", async () => {
	const {actor} = setup();
	const app = new SalvageJunk(actor);
	app.junkToProcess = 500;
	await app._onStartSalvaging();
	assert.equal(actor.system.materials.common, 500);
	assert.equal(actor.system.materials.junk, 100);
	assert.deepEqual(actor.flags, {});
});
