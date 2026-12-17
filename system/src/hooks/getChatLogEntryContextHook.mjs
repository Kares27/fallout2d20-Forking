function salvageData(li) {
	const message = game.messages.get(li.dataset.messageId);
	const data = message?.flags.fallout?.salvage ?? message?.flags.data;
	return data?.type === "salvage-junk" ? data : null;
}

function salvageSeconds(data) {
	if (!data || !game.user.isGM) {
		return 0;
	}
	const seconds = data.timeToSalvageMins * 60;
	return Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
}

export const getChatLogEntryContextHook = {
	attach: () => {
		Hooks.on("getChatMessageContextOptions", (app, options) => {
			options.push({
				label: "FALLOUT.APP.SalvageJunk.AdvanceGameTime",
				icon: "fa-solid fa-clock",
				visible: li => salvageSeconds(salvageData(li)) > 0,
				onClick: async (event, li) => {
					const data = salvageData(li);
					const seconds = salvageSeconds(data);
					if (!seconds) {
						return;
					}
					await game.time.advance(seconds);
					const time = data.timeToSalvage;
					ui.notifications.info(game.i18n.format("FALLOUT.APP.SalvageJunk.gameTimeAdvanced", {time}));
				},
			});
		});
	},
};
