const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export default class HomebrewSettings extends HandlebarsApplicationMixin(ApplicationV2) {
	static DEFAULT_OPTIONS = {
		id: "fallout-homebrew",
		tag: "form",
		window: { title: "FALLOUT.Homebrew.Title", contentClasses: ["standard-form"] },
		position: { width: 480 },
		form: { closeOnSubmit: true, handler: HomebrewSettings.#onSubmit },
	};

	static PARTS = {
		settings: { template: "systems/fallout/templates/apps/homebrew.hbs" },
	};

	async _prepareContext(options) {
		return {
			...await super._prepareContext(options),
			recoverSpentAmmo: game.settings.get(SYSTEM_ID, "recoverSpentAmmo"),
			automaticAmmo: game.settings.get(SYSTEM_ID, "automaticAmmunitionCalculation"),
		};
	}

	static async #onSubmit(event, form) {
		await game.settings.set(SYSTEM_ID, "recoverSpentAmmo", form.elements.recoverSpentAmmo.checked);
	}
}
