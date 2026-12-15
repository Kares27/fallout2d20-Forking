import test from "node:test";
import assert from "node:assert/strict";
import { Roller2D20 } from "../system/src/roller/Roller2D20.mjs";
import { claimAP } from "../system/src/system/ActionPoints.mjs";

const player = {id: "p", isGM: false};
const gm = {id: "gm", isGM: true, isActiveGM: true};

function environment() {
	const pools = {partyAP: 0, gmAP: 0, maxAP: 6};
	const cards = [];
	globalThis.game = {
		user: gm,
		messages: {contents: cards, get: id => cards.find(m => m.id === id)},
		settings: {get: (_, key) => pools[key]},
	};
	globalThis.fallout = {
		APTrackerV2: {async setAP(key, n) { pools[key] = n; }},
	};
	globalThis.foundry = {applications: {handlebars: {renderTemplate: (_, data) => data}}};
	globalThis.ChatMessage = {
		getSpeaker() {}, applyMode() {},
		create(data) {
			const card = {
				...data, id: String(cards.length), author: player,
				async setFlag(key, flag, value) { this.flags[key] = {[flag]: value}; },
				async unsetFlag(key, flag) { delete this.flags[key][flag]; },
			};
			cards.push(card);
			return card;
		},
	};
	async function roll(difficulty, successes, options = {}) {
		const dicesRolled = successes.map(success => ({success, complication: 0}));
		await Roller2D20.sendToChat({difficulty, dicesRolled, ...options});
		return cards.at(-1);
	}
	const claim = (card, pool, user = player) => claimAP({messageId: card.id, pool}, {user});
	return {pools, roll, claim};
}

test("Diff. compares total successes and awards only the excess, including difficulty zero", async () => {
	const {roll, claim} = environment();
	for (const [difficulty, successes, passed, surplus] of [
		[2, [0,1], false, 0],
		[2, [1,1], true, 0],
		[2, [2,1], true, 1],
		[0, [0,0], true, 0],
		[0, [2,1], true, 3],
	]) {
		const card = await roll(difficulty, successes);
		assert.equal(card.content.passed, passed);
		assert.equal(card.content.surplus, surplus);
		assert.equal(card.flags.falloutroll.difficulty, difficulty);
		assert.equal(await claim(card, "partyAP"), surplus ? null : "Denied");
	}
});

test("only the author or GM can claim, and both buttons share the same one-time award", async () => {
	const {pools, roll, claim} = environment();
	const card = await roll(2, [2,1]);
	assert.equal(await claim(card, "partyAP", {id: "other"}), "Denied");
	assert.equal(await claim(card, "maxAP", gm), "Denied");
	const answers = await Promise.all([claim(card, "partyAP"), claim(card, "gmAP", gm)]);
	assert.deepEqual(answers, [null, "Claimed"]);
	assert.deepEqual(pools, {partyAP: 1, gmAP: 0, maxAP: 6});
});

test("respects the custom party cap and leaves the Overseer pool uncapped", async () => {
	const {pools, roll, claim} = environment();
	pools.maxAP = 8;
	pools.partyAP = 7;
	pools.gmAP = 12;
	const card = await roll(1, [2,2]);
	await claim(card, "partyAP");
	assert.equal(pools.partyAP, 8);
	assert.equal(card.flags.fallout.apClaim.amount, 1);
	const other = await roll(1, [2,2]);
	assert.equal(await claim(other, "partyAP"), "Full");
	assert.equal(await claim(other, "gmAP", gm), null);
	assert.equal(pools.gmAP, 15);
});

test("a reroll replaces the previous AP offer but cannot credit a claimed test twice", async () => {
	const {pools, roll, claim} = environment();
	const first = await roll(2, [2,1]);
	const next = await roll(2, [2,2], {apRoot: first.id});
	assert.equal(await claim(first, "partyAP"), "Claimed");
	assert.equal(await claim(next, "partyAP"), null);
	assert.equal(pools.partyAP, 2);
	const last = await roll(2, [2,1], {apRoot: first.id});
	assert.equal(await claim(last, "gmAP", gm), "Claimed");
});

test("multi-target attacks generate AP once and keep individual hit results", async () => {
	const {roll} = environment();
	const card = await roll(1, [2,1], {attack: {targets: [{defense: 2}, {defense: 4}]}});
	assert.equal(card.content.surplus, 1);
	assert.deepEqual(card.content.attack.targets.map(t => t.hit), [true, false]);
});
