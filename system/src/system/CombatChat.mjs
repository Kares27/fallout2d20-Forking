import { captureImpact, combatEnabled, locationAt, planDamage } from "./CombatDamage.mjs";
import { applyConditions } from "./CombatEffects.mjs";

const t = key => game.i18n.localize(`FALLOUT.Combat.${key}`);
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

async function apply(message, choices, user) {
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
		if (Object.keys(plan.changes).length) {
			await actor.update(plan.changes, {falloutToken: token.uuid});
		}
		applied.push({uuid: actor.uuid});
		await message.setFlag("fallout", "applied", applied.slice());
		await applyConditions(actor, plan);
		ui.notifications.info(`${actor.name} · HP ${plan.hp}/${plan.max}`);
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
		return await apply(message, choices, user);
	}
	finally {
		applying.delete(messageId);
	}
}

async function requestDamage(message, choices) {
	if (!canApply(game.user)) {
		return ui.notifications.warn(t("Denied"));
	}
	if (!choices.length) {
		return ui.notifications.warn(t("NoTargets"));
	}
	const gm = game.users.activeGM;
	if (!gm) {
		return ui.notifications.warn(t("NoGM"));
	}
	const data = {messageId: message.id, choices};
	const error = game.user.isActiveGM
		? await applyDamageRequest(data, {user: game.user})
		: await gm.query("falloutApplyDamage", data);
	if (error) {
		ui.notifications.warn(t(error));
	}
}

function bind(button, message, action) {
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
			ui.notifications.error(t("Failure"));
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
		return ui.notifications.warn(t("TargetUnavailable"));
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
		button.title = [label.title, t("FocusTarget")].filter(Boolean).join(" · ");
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
		bind(html.querySelector(".fallout-roll-damage"), message, async () => {
			const weapon = await fromUuid(roll.attack.weapon);
			if (weapon?.type !== "weapon" || !weapon.actor?.isOwner || weapon.isWeaponBroken) {
				return ui.notifications.warn(t("Missing"));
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
	bind(html.querySelector(".fallout-apply-damage"), message, () =>
		requestDamage(message, directTargets(roll.impact))
	);
}
