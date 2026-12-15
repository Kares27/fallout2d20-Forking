import { BANDS, gridEnabled, gridRanges } from "../system/GridGameplay.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export default class HomebrewSettings extends HandlebarsApplicationMixin(ApplicationV2) {
	static DEFAULT_OPTIONS = {
		id: "fallout-homebrew",
		tag: "form",
		window: { title: "FALLOUT.Homebrew.Title", contentClasses: ["standard-form"] },
		position: { width: 570 },
		form: { closeOnSubmit: true, handler: HomebrewSettings.#onSubmit },
	};

	static PARTS = {
		settings: { template: "systems/fallout/templates/apps/homebrew.hbs" },
	};

	async _prepareContext(options) {
		const {minimum = 1, limits, modifiers} = gridRanges();
		const bands = BANDS.map(key => CONFIG.FALLOUT.RANGES[key]);
		return {
			...await super._prepareContext(options),
			gridBasedGameplay: gridEnabled(),
			powerArmorHeat: game.settings.get(SYSTEM_ID, "powerArmorHeat"),
			powerArmorCriticalDamage: game.settings.get(SYSTEM_ID, "powerArmorCriticalDamage"),
			bands,
			rows: bands.map((label, index) => ({
				label, index, limit: limits[index], start: index ? limits[index - 1] + 1 : minimum,
				cells: modifiers[index].map((value, col) => ({value, col, label: bands[col]})),
			})),
			combatAutomation: game.settings.get(SYSTEM_ID, "combatAutomation"),
			applyDamageRole: String(game.settings.get(SYSTEM_ID, "applyDamageRole")),
			damageRoles: game.settings.settings.get(`${SYSTEM_ID}.applyDamageRole`).choices,
			recoverSpentAmmo: game.settings.get(SYSTEM_ID, "recoverSpentAmmo"),
			vehicleFuelGauge: game.settings.get(SYSTEM_ID, "vehicleFuelGauge"),
			vehicleFuelStyle: game.settings.get(SYSTEM_ID, "vehicleFuelStyle"),
			fuelStyles: game.settings.settings.get(`${SYSTEM_ID}.vehicleFuelStyle`).choices,
			vehicleFuelUnit: game.settings.get(SYSTEM_ID, "vehicleFuelUnit"),
			fuelUnits: game.settings.settings.get(`${SYSTEM_ID}.vehicleFuelUnit`).choices,
			automaticAmmo: game.settings.get(SYSTEM_ID, "automaticAmmunitionCalculation"),
		};
	}

	_onRender(context, options) {
		super._onRender(context, options);
		const form = this.form;
		const table = form.querySelector(".grid-ranges");
		form.elements.gridBasedGameplay.addEventListener("change", event => {
			table.open = event.target.checked;
		});
		const starts = table.querySelectorAll("[data-start]");
		const limits = table.querySelectorAll("[data-limit]");
		const updateBounds = () => {
			limits.forEach((limit, index) => {
				limit.min = starts[index].value || "0";
				starts[index].min = index ? Number(starts[index - 1].value) + 1 : 0;
			});
			const last = limits[limits.length - 1].valueAsNumber;
			table.querySelector("[data-extreme]").textContent = Number.isFinite(last) ? last + 1 : "–";
		};
		table.addEventListener("input", ({target}) => {
			const n = target.valueAsNumber;
			if (!Number.isSafeInteger(n)) {
				return;
			}
			const {start, limit} = target.dataset;
			if (start > 0) {
				limits[Number(start) - 1].value = n - 1;
			}
			if (limit !== undefined && Number(limit) < starts.length - 1) {
				starts[Number(limit) + 1].value = n + 1;
			}
			updateBounds();
		});
		table.addEventListener("invalid", () => {
			table.open = true;
		}, true);
		updateBounds();
	}

	static async #onSubmit(event, form) {
		const number = name => form.elements[name].valueAsNumber;
		const limits = BANDS.slice(0, -1).map((_, row) => number(`gridLimit${row}`));
		const modifiers = BANDS.map((_, row) => BANDS.map((_, col) => number(`gridMod${row}_${col}`)));
		const minimum = number("gridStart0");
		await game.settings.set(SYSTEM_ID, "gridRanges", {minimum, limits, modifiers});
		const toggles = [
			"recoverSpentAmmo", "vehicleFuelGauge", "combatAutomation", "gridBasedGameplay",
			"powerArmorHeat", "powerArmorCriticalDamage",
		];
		for (const key of toggles) {
			await game.settings.set(SYSTEM_ID, key, form.elements[key].checked);
		}
		const role = Number(form.elements.applyDamageRole.value);
		await game.settings.set(SYSTEM_ID, "applyDamageRole", role);
		await game.settings.set(SYSTEM_ID, "vehicleFuelStyle", form.elements.vehicleFuelStyle.value);
		await game.settings.set(SYSTEM_ID, "vehicleFuelUnit", form.elements.vehicleFuelUnit.value);
	}
}
