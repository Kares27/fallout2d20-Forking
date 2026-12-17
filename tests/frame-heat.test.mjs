import test from "node:test";
import assert from "node:assert/strict";
import {
	changeFrameHeat, equippedFrameHeat, frameHeat, heatState, warnIfOverheated,
} from "../system/src/system/FalloutConditionTracker.mjs";

function setup() {
	const warnings = [];
	const settings = {powerArmorHeat: true};
	globalThis.game = {
		settings: {get: (_, key) => settings[key]},
		i18n: {format: (key, {name}) => [key, name]},
	};
	globalThis.ui = {notifications: {warn: data => warnings.push(data)}};
	const frame = {
		name: "Frame", _id: "A", isOwner: true, type: "apparel",
		system: {apparelType: "powerArmor", equipped: true, powerArmor: {isFrame: true, powered: true}},
		flags: {fallout: {frameHeat: {enabled: true, current: 2, max: 3}}},
		async update(data) {
			this.flags.fallout.frameHeat.current = data["flags.fallout.frameHeat.current"];
		},
	};
	return {frame, settings, warnings};
}

test("frame heat is opt-in per world and per frame, never available on attached pieces", () => {
	const {frame, settings} = setup();
	assert.equal(equippedFrameHeat(frame).current, 2);
	settings.powerArmorHeat = false;
	assert.equal(frameHeat(frame), null);
	settings.powerArmorHeat = true;
	assert.equal(frameHeat(frame).current, 2);
	frame.system.powerArmor.isFrame = false;
	assert.equal(frameHeat(frame), null);
	frame.system.powerArmor.isFrame = true;
	delete frame.flags.fallout.frameHeat;
	assert.deepEqual(frameHeat(frame), {enabled: false, current: 0, max: 10, percent: 0, overheated: false});
	assert.equal(equippedFrameHeat(frame), null);
});

test("heat is stored per equipped frame and warns only on reaching the limit", async () => {
	const {frame, warnings} = setup();
	assert.equal(await changeFrameHeat(frame, {delta: 1}), 3);
	assert.equal(await changeFrameHeat(frame, {current: 24}), 3);
	assert.equal(frameHeat(frame).overheated, true);
	assert.equal(frame.system.powerArmor.powered, true);
	assert.deepEqual(warnings, [["FALLOUT.FrameHeat.Warning", "Frame"]]);
	assert.equal(await changeFrameHeat(frame, {delta: -1}), 2);
	assert.equal(frameHeat(frame).overheated, false);
	assert.equal(await changeFrameHeat(frame, {current: -5}), 0);
	await changeFrameHeat(frame, {current: 3});
	assert.equal(warnings.length, 2);
});

test("manual updates cannot change unequipped, stashed, read-only or disabled frames", async () => {
	const {frame, settings} = setup();
	for (const item of [
		{...frame, isOwner: false},
		{...frame, system: {...frame.system, equipped: false}},
		{...frame, system: {...frame.system, stashed: true}},
	]) {
		await changeFrameHeat(item, {delta: 1});
	}
	settings.powerArmorHeat = false;
	await changeFrameHeat(frame, {delta: 1});
	settings.powerArmorHeat = true;
	frame.flags.fallout.frameHeat.enabled = false;
	await changeFrameHeat(frame, {delta: 1});
	assert.equal(frameHeat(frame).current, 2);
});

test("lowering the limit clamps heat and raises the warning", () => {
	const {frame, warnings} = setup();
	const previous = frameHeat(frame);
	frame.flags.fallout.frameHeat.max = 1;
	warnIfOverheated(frame, previous);
	assert.equal(frameHeat(frame).current, 1);
	assert.equal(warnings.length, 1);
	assert.equal(heatState({max: 0}).max, 1);
	assert.equal(heatState({max: 7.3, current: 5.8}).current, 5);
});
