const t = key => game.i18n.localize(`FALLOUT.AP.${key}`);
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
let queue = Promise.resolve();

export function claimAP(data, {user}) {
	const result = queue.then(() => award(data, user));
	queue = result.catch(error => console.error(error));
	return result;
}

export function bindAPButtons(message, html) {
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
				return ui.notifications.warn(t("NoGM"));
			}
			const data = {messageId: message.id, pool: button.dataset.pool};
			buttons.forEach(b => b.disabled = true);
			try {
				const error = game.user.isActiveGM
					? await claimAP(data, {user: game.user})
					: await gm.query("falloutClaimAP", data);
				if (error) {
					ui.notifications.warn(t(error));
				}
			}
			catch(error) {
				console.error(error);
				ui.notifications.error(t("Failure"));
			}
			finally {
				buttons.forEach(b => b.disabled = false);
			}
		});
	}
}
