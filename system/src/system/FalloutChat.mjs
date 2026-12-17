import { combatEnabled } from "../config.mjs";
import { applyConditions } from "../effects.mjs";
import { captureImpact } from "../roller/Roller2D20.mjs";
import { combatLabel, locationAt } from "../utils/FalloutUtils.mjs";
import { applyDamagePlan, damageSummary, planDamage } from "./FalloutConditionTracker.mjs";

export default class FalloutChat {

	static async _renderChatMessage(
		actor,
		data,
		template,
		mode
	) {
		const html = await foundry.applications.handlebars.renderTemplate(template, data);

		if (!mode) {
			mode = game.settings.get("core", "messageMode");
		}

		const chatData = {
			user: game.user.id,
			speaker: ChatMessage.getSpeaker({
				actor: actor,
			}),
			content: html,
		};

		ChatMessage.applyMode(chatData, mode);

		await ChatMessage.create(chatData);
	}

	static async renderGeneralMessage(actor, data, mode) {
		this._renderChatMessage(actor, data,
			"systems/fallout/templates/chat/general.hbs",
			mode
		);
	}

	static async renderConditionChangeMessage(actor, data, mode) {
		this._renderChatMessage(actor, data,
			"systems/fallout/templates/chat/condition-change.hbs",
			mode
		);
	}

	static async renderConsumptionMessage(actor, data, mode) {
		this._renderChatMessage(actor, data,
			"systems/fallout/templates/chat/consumption.hbs",
			mode
		);
	}

	static async renderPartySleepMessage(data, mode) {
		this._renderChatMessage(null, data,
			"systems/fallout/templates/chat/party-sleep.hbs",
			mode
		);
	}

	static async renderReadMagazineMessage(actor, data, mode) {
		this._renderChatMessage(actor, data,
			"systems/fallout/templates/chat/read-magazine.hbs",
			mode
		);
	}

	static async renderResetLuckPointsMessage(data, mode) {
		this._renderChatMessage(null, data,
			"systems/fallout/templates/chat/reset-luck-points.hbs",
			mode
		);
	}

	static async onRenderChatMessageHTML(message, html, context) {
		fallout.debug("Running renderChatMessage hook");
		bindDamageButtons(message, html);
		bindAPButtons(message, html);

		html.querySelectorAll(".reroll-button").forEach(element => {
			element.addEventListener("click", async event => {
				const rerollIndex = [];

				const selectedDice = html.querySelectorAll(".dice-selected");
				for (const die of selectedDice) {
					rerollIndex.push(die.dataset.index);
				}

				if (!rerollIndex.length) {
					return ui.notifications.notify(
						"Select Dice you want to Reroll"
					);
				}

				let falloutRoll = message.flags.falloutroll;

				if (falloutRoll.diceFace === "d20") {
					if (!message.isAuthor && !game.user.isGM) {
						return;
					}
					fallout.Roller2D20.rerollD20({
						difficulty: falloutRoll.difficulty,
						apRoot: falloutRoll.apRoot ?? message.id,
						recovery: falloutRoll.recovery,
						attack: falloutRoll.attack,
						hitLocation: falloutRoll.hitLocation,
						hitLocationResult: falloutRoll.hitLocationResult,
						complicationTreshold: falloutRoll.complicationTreshold,
						critTreshold: falloutRoll.critTreshold,
						dicesRolled: foundry.utils.deepClone(falloutRoll.dicesRolled),
						rerollIndexes: rerollIndex,
						rollname: falloutRoll.rollname,
						successTreshold: falloutRoll.successTreshold,
					});
				}
				else if (falloutRoll.diceFace === "d6") {
					const uuid = message.flags.weapon?.uuid;
					const weapon = uuid ? await fromUuid(uuid) : null;

					fallout.Roller2D20.rerollD6({
						impact: falloutRoll.impact,
						actor: message.flags.actor?.actor,
						dicesRolled: foundry.utils.deepClone(falloutRoll.dicesRolled),
						rerollIndexes: rerollIndex,
						rollname: falloutRoll.rollname,
						weapon,
					});
				}
				else {
					ui.notifications.notify("No dice face recognised");
				}

			});
		});

		html.querySelectorAll(".dice-icon").forEach(element => {
			element.addEventListener("click", async event => {
				const target = event.currentTarget;
				if (target.classList.contains("dice-selected")) {
					target.classList.remove("dice-selected");
				}
				else {
					target.classList.add("dice-selected");
				}
			});
		});

		html.querySelectorAll(".add-button").forEach(element => {
			element.setAttribute("data-messageId", message.id);

			element.addEventListener("click", ev => {
				const actor = message.flags.actor;
				const falloutRoll = message.flags.falloutroll;
				const weapon = message.flags.weapon;

				fallout.DialogD6.createDialog({
					rollName: falloutRoll.rollname,
					diceNum: 1,
					falloutRoll: falloutRoll,
					weapon: weapon,
					actor: actor.actor,
				});
			});
		});
	}
}

// Action point awards from test cards.
const apLabel = key => game.i18n.localize(`FALLOUT.AP.${key}`);
const pools = {partyAP: "Party", gmAP: "Overseer"};

// A reroll creates a new chat card but belongs to the same test. Only the
// latest result may award points, and choosing either pool consumes the award.
function available(message) {
	const roll = message.flags.falloutroll;
	const root = roll.apRoot ?? message.id;
	const cards = game.messages.contents.filter(m =>
		m.id === root || m.flags.falloutroll?.apRoot === root
	);
	return cards.at(-1)?.id === message.id && !cards.some(m => m.flags.fallout?.apClaim);
}

export function refreshRerolledAP(message) {
	const root = message.flags.falloutroll?.apRoot;
	if (!root) {
		return;
	}
	for (const panel of document.querySelectorAll(".fallout-ap[data-root]")) {
		if (panel.dataset.root === root && panel.dataset.card !== message.id) {
			panel.hidden = true;
		}
	}
}

async function award({messageId, pool}, user) {
	const message = game.messages.get(messageId);
	const roll = message?.flags.falloutroll;
	if (!game.user.isActiveGM || !Object.hasOwn(pools, pool) || roll?.diceFace !== "d20"
		|| (!user.isGM && (message.author.id !== user.id || message.blind))) {
		return "Denied";
	}
	if (!available(message)) {
		return "Claimed";
	}

	// Derive the award from the card on the GM client, never from button text.
	const dice = roll.dicesRolled;
	if (!Number.isSafeInteger(roll.difficulty) || roll.difficulty < 0
		|| !Array.isArray(dice) || dice.length > 5
		|| !dice.every(d => [0, 1, 2].includes(d.success))) {
		return "Denied";
	}
	const surplus = dice.reduce((sum, d) => sum + d.success, 0) - roll.difficulty;
	if (surplus <= 0) {
		return "Denied";
	}
	const current = game.settings.get("fallout", pool);
	const amount = pool === "partyAP"
		? Math.min(surplus, game.settings.get("fallout", "maxAP") - current)
		: surplus;
	if (amount <= 0) {
		return "Full";
	}

	await message.setFlag("fallout", "apClaim", {pool, amount});
	try {
		await fallout.APTrackerV2.setAP(pool, current + amount);
	}
	catch(error) {
		if (game.settings.get("fallout", pool) === current) {
			await message.unsetFlag("fallout", "apClaim");
		}
		throw error;
	}
	return null;
}

// Serialize the read/modify/write sequence for simultaneous clicks and rolls.
let apQueue = Promise.resolve();

export function claimAP(data, {user}) {
	const result = apQueue.then(() => award(data, user));
	apQueue = result.catch(error => console.error(error));
	return result;
}

function bindAPButtons(message, html) {
	const roll = message.flags.falloutroll;
	if (roll?.diceFace !== "d20" || message.isContentVisible === false) {
		return;
	}
	const panel = html.querySelector(".fallout-ap");
	if (!panel) {
		return;
	}
	const claim = message.flags.fallout?.apClaim;
	if (claim) {
		panel.textContent = `✓ ${pools[claim.pool]} +${claim.amount} AP`;
		panel.hidden = false;
		return;
	}
	if ((!game.user.isGM && !message.isAuthor) || !available(message)) {
		return;
	}
	panel.dataset.root = roll.apRoot ?? message.id;
	panel.dataset.card = message.id;
	panel.hidden = false;
	const buttons = panel.querySelectorAll("button[data-pool]");
	for (const button of buttons) {
		button.addEventListener("click", async () => {
			const gm = game.users.activeGM;
			if (!gm) {
				return ui.notifications.warn(apLabel("NoGM"));
			}
			const data = {messageId: message.id, pool: button.dataset.pool};
			buttons.forEach(b => b.disabled = true);
			try {
				const error = game.user.isActiveGM
					? await claimAP(data, {user: game.user})
					: await gm.query("falloutClaimAP", data);
				if (error) {
					ui.notifications.warn(apLabel(error));
				}
			}
			catch(error) {
				console.error(error);
				ui.notifications.error(apLabel("Failure"));
			}
			finally {
				buttons.forEach(b => b.disabled = false);
			}
		});
	}
}

// Damage cards and target controls.
const openCards = new Set();
const applying = new Set();

export function canApply(user) {
	const minimum = game.settings.get("fallout", "applyDamageRole");
	return combatEnabled() && user.role >= minimum && user.role >= CONST.USER_ROLES.PLAYER;
}

// Never combine a saved hit list with the GM's current selection implicitly.
// In particular, missed targets may still have the targeting marker.
export function directTargets(impact) {
	if (impact.targets.length) {
		return impact.targets.map(({uuid}) => ({uuid}));
	}
	const tokens = game.user.targets.size ? game.user.targets : canvas.tokens?.controlled ?? [];
	return Array.from(tokens, token => ({uuid: token.document.uuid}));
}

async function applyDamageToTargets(message, choices, user) {
	const roll = message.flags.falloutroll;
	const {impact} = roll;
	const applied = [...(message.flags.fallout?.applied ?? [])];
	const pending = [];
	const seen = new Set(applied.map(a => a.uuid));
	const types = CONFIG.FALLOUT.DAMAGE_TYPES;
	const type = impact.types.find(k => Object.hasOwn(types, k)) ?? "physical";
	for (const choice of choices) {
		if (typeof choice?.uuid !== "string" || !/^Scene\.[^.]+\.Token\.[^.]+$/.test(choice.uuid)) {
			continue;
		}
		const token = fromUuidSync(choice.uuid);
		if (!token?.actor?.system.health || !token.actor.system.body_parts) {
			continue;
		}
		if (!user.isGM && (token.hidden || token.parent.id !== user.viewedScene)) {
			return "Denied";
		}
		const {actor} = token;
		if (seen.has(actor.uuid)) {
			continue;
		}
		const part = locationAt(actor, impact.locations[0]);
		if (!part) {
			continue;
		}
		seen.add(actor.uuid);
		pending.push({actor, token, part});
	}
	if (!pending.length) {
		return choices.length && applied.length ? "Already" : "NoTargets";
	}
	for (const {actor, token, part} of pending) {
		const plan = planDamage(actor, roll, {type, part});
		await applyDamagePlan(actor, plan, {falloutToken: token.uuid});
		applied.push({uuid: actor.uuid});
		await message.setFlag("fallout", "applied", applied.slice());
		await applyConditions(actor, plan);
		ui.notifications.info(damageSummary(actor, plan));
	}
	return null;
}

// Foundry supplies the authenticated querying user. Fetch the roll locally on
// the active GM so that the client never supplies damage, DR or actor updates.
export async function applyDamageRequest({messageId, choices}, {user}) {
	if (!game.user.isActiveGM || !canApply(user) || !Array.isArray(choices)) {
		return "Denied";
	}
	const message = game.messages.get(messageId);
	if (!message?.flags.falloutroll?.impact || message.flags.falloutroll.diceFace !== "d6") {
		return "Missing";
	}
	if (!user.isGM && (message.blind || (message.whisper.length
		&& message.author?.id !== user.id && !message.whisper.includes(user.id)))) {
		return "Denied";
	}
	if (applying.has(messageId)) {
		return "Busy";
	}
	applying.add(messageId);
	try {
		return await applyDamageToTargets(message, choices, user);
	}
	finally {
		applying.delete(messageId);
	}
}

async function requestDamage(message, choices) {
	if (!canApply(game.user)) {
		return ui.notifications.warn(combatLabel("Denied"));
	}
	if (!choices.length) {
		return ui.notifications.warn(combatLabel("NoTargets"));
	}
	const gm = game.users.activeGM;
	if (!gm) {
		return ui.notifications.warn(combatLabel("NoGM"));
	}
	const data = {messageId: message.id, choices};
	const error = game.user.isActiveGM
		? await applyDamageRequest(data, {user: game.user})
		: await gm.query("falloutApplyDamage", data);
	if (error) {
		ui.notifications.warn(combatLabel(error));
	}
}

function bindDamageAction(button, message, action) {
	if (!button) {
		return;
	}
	button.hidden = false;
	button.addEventListener("click", async () => {
		if (openCards.has(message.id) || !combatEnabled()) {
			return;
		}
		openCards.add(message.id);
		button.disabled = true;
		try {
			await action();
		}
		catch(error) {
			console.error(error);
			ui.notifications.error(combatLabel("Failure"));
		}
		finally {
			button.disabled = false;
			openCards.delete(message.id);
		}
	});
}

function focusTarget(uuid) {
	if (!game.user.isGM) {
		return;
	}
	const token = canvas.ready && canvas.tokens.placeables.find(t => t.document.uuid === uuid);
	if (!token) {
		return ui.notifications.warn(combatLabel("TargetUnavailable"));
	}
	// Handle the ping on this client only, preserving zoom and token selection.
	return canvas.controls.handlePing(game.user, token.center, {
		scene: canvas.scene.id, pull: true, zoom: canvas.stage.scale.x,
	});
}

function bindTargetButtons(html) {
	for (const label of html.querySelectorAll("span.fallout-target[data-target-uuid]")) {
		const button = document.createElement("button");
		button.type = "button";
		button.className = label.className;
		button.textContent = label.textContent;
		button.title = [label.title, combatLabel("FocusTarget")].filter(Boolean).join(" · ");
		const uuid = label.dataset.targetUuid;
		button.addEventListener("click", () => focusTarget(uuid));
		label.replaceWith(button);
	}
}

export function bindDamageButtons(message, html) {
	const roll = message.flags.falloutroll;
	if (!roll || !combatEnabled() || message.isContentVisible === false) {
		return;
	}
	if (game.user.isGM) {
		bindTargetButtons(html);
	}
	if (roll.attack?.hit && (game.user.isGM || message.isAuthor)) {
		bindDamageAction(html.querySelector(".fallout-roll-damage"), message, async () => {
			const weapon = await fromUuid(roll.attack.weapon);
			if (weapon?.type !== "weapon" || !weapon.actor?.isOwner || weapon.isWeaponBroken) {
				return ui.notifications.warn(combatLabel("Missing"));
			}
			await fallout.DialogD6.createDialog({
				rollName: weapon.name,
				diceNum: weapon.currentWeaponDamage,
				actor: weapon.actor.token?.uuid ?? weapon.actor.uuid,
				weapon,
				impact: captureImpact(roll.attack),
			});
		});
	}
	if (!roll.impact || !canApply(game.user)) {
		return;
	}
	bindDamageAction(html.querySelector(".fallout-apply-damage"), message, () =>
		requestDamage(message, directTargets(roll.impact))
	);
}
