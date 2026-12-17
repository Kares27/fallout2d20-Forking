import { FALLOUT } from "../config.mjs";

// Count breaks between workdays, never after the final batch of 48.
export function planSalvage(quantity) {
	const work = quantity * FALLOUT.DEFAULT_JUNK_SALVAGE_MINS * 60;
	const days = Math.ceil(work / FALLOUT.EIGHT_HOURS_IN_SECONDS);
	const rest = Math.max(0, days - 1) * FALLOUT.SIXTEEN_HOURS_IN_SECONDS;
	return {work, rest, elapsed: work + rest};
}

function salvageDuration(seconds) {
	const minutes = Math.ceil(seconds / 60);
	const parts = [
		["day", Math.floor(minutes / 1440)],
		["hour", Math.floor(minutes / 60) % 24],
		["minute", minutes % 60],
	];
	return parts.filter(([unit, count]) => count || (!minutes && unit === "minute"))
		.map(([unit, count]) => new Intl.NumberFormat(game.i18n.lang, {
			style: "unit", unit, unitDisplay: "short",
		}).format(count)).join(" ");
}

// Multi-day batches can exceed Foundry's 999 dice per term.
async function salvageDice(count, die) {
	const terms = [];
	for (let left = count; left > 0; left -= 999) {
		terms.push(`${Math.min(999, left)}${die}`);
	}
	const roll = await new Roll(terms.join(" + ")).evaluate();
	await fallout.Roller2D20.showDiceSoNice(roll);
	return roll.dice.flatMap(term => term.results);
}

export default class SalvageJunk extends FormApplication {
	constructor(object, options={}) {
		super(object, options);

		this.actor = object;

		this.maxJunk = Number(this.actor.system?.materials?.junk ?? 0);
		this.maxJunk += this.actor.items.filter(
			i => i.system.canBeScrapped && i.system.isJunk
		).length;

		this.minJunk = this.maxJunk > 0 ? 1 : 0;

		this.junkToProcess = this.minJunk;
	}

	static get defaultOptions() {
		return foundry.utils.mergeObject(super.defaultOptions, {
			classes: ["fallout", "salvage-junk"],
			width: 400,
			height: "auto",
			submitOnChange: true,
			closeOnSubmit: false,
		});
	}

	/** @inheritdoc */
	get template() {
		return "systems/fallout/templates/apps/salvage-junk.hbs";
	}

	/** @inheritdoc */
	get title() {
		return `${game.i18n.localize("FALLOUT.APP.SalvageJunk.title")}`;
	}

	activateListeners(html) {
		super.activateListeners(html);

		html.find(".start-salvaging-button").click(async event => {
			event.preventDefault();
			const button = event.currentTarget;
			const slider = button.form.elements.junkToProcess;
			this.junkToProcess = slider.valueAsNumber;
			button.disabled = slider.disabled = true;
			try {
				await this._onStartSalvaging();
				await this.close();
			}
			finally {
				button.disabled = slider.disabled = false;
			}
		});
	}

	getData() {
		const context = super.getData();

		context.minJunk = this.minJunk;
		context.maxJunk = this.maxJunk;

		context.junkToProcess = this.junkToProcess;
		Object.assign(context, this.salvageTime());

		return context;
	}

	salvageTime() {
		if (!game.settings.get("fallout", "limitJunkSalvage")) {
			const minutes = this.junkToProcess * CONFIG.FALLOUT.DEFAULT_JUNK_SALVAGE_MINS;
			return {timeToSalvageMins: minutes, timeToSalvage: fallout.utils.minsToString(minutes)};
		}
		const {work, rest, elapsed} = planSalvage(this.junkToProcess);
		return {
			timeToSalvageMins: elapsed / 60,
			timeToSalvage: salvageDuration(elapsed),
			scheduleText: game.i18n.format("FALLOUT.APP.SalvageJunk.schedule", {
				work: salvageDuration(work), rest: salvageDuration(rest),
			}),
		};
	}

	async _onStartSalvaging() {
		const junkItems = this.actor.items.filter(
			i => i.system.canBeScrapped && i.system.isJunk
		);

		const available = Number(this.actor.system.materials.junk) + junkItems.length;
		if (!Number.isSafeInteger(this.junkToProcess) || this.junkToProcess < 1
			|| this.junkToProcess > available) {
			return ui.notifications.warn(game.i18n.localize("FALLOUT.APP.SalvageJunk.error.noJunkToSalvage"));
		}
		const itemIds = junkItems.slice(0, this.junkToProcess).map(item => item.id);

		const skillItem = this.actor.items.find(i => i.name === "Repair");

		const intelligence = this.actor?.system?.attributes?.int?.value ?? 0;
		const repair = skillItem?.system?.value ?? 0;
		const tag = skillItem?.system?.tag ?? false;

		const salvageConfig = {
			critSuccess: tag ? repair : 1,
			scrapper: this.actor.perkLevel("scrapper"),
			tn: intelligence + repair,
		};

		return this._salvage(salvageConfig, itemIds);
	}

	async _performMaterialRolls(config, rollData) {
		const diceToRoll = this.junkToProcess
			+ rollData.repair.successes
			+ rollData.repair.criticals;

		const dice = await salvageDice(diceToRoll, "dc");

		const results = {
			common: 0,
			uncommon: 0,
			rare: 0,
		};

		let effects = 0;

		dice.forEach(roll => {
			const effect = roll.result >= 5 ? 1 : 0;
			const value = roll.result <= 2 ? roll.result : 0;

			results.common += value + effect;
			effects += effect;
		});

		if (config.scrapper >= 1) {
			results.uncommon = effects;
		}
		if (config.scrapper >= 2) {
			results.rare = Math.floor(effects / 2);
		}

		return results;
	}

	async _performRepairRolls(config) {
		const results = {
			successes: 0,
			criticals: 0,
			complications: 0,
		};

		const numDice = this.junkToProcess * 2;

		const dice = await salvageDice(numDice, `d20cs<=${config.tn}cf>=20`);
		dice.forEach(roll => {
			const critical = roll.result <= config.critSuccess;

			results.successes += roll.success ? 1 : 0;
			results.criticals += critical ? 1 : 0;
			results.complications += roll.failure ? 1 : 0;
		});

		return results;
	}

	async _salvage(config, itemIds) {
		const rollData = { config };

		rollData.repair = await this._performRepairRolls(config);
		rollData.materials = await this._performMaterialRolls(config, rollData);

		rollData.junkToProcess = this.junkToProcess;
		rollData.junkedItems = itemIds.length;
		rollData.type = "salvage-junk";
		Object.assign(rollData, this.salvageTime());

		const actorMaterials = {...this.actor.system.materials};

		actorMaterials.junk -= (this.junkToProcess - itemIds.length);
		actorMaterials.common += rollData.materials.common;
		actorMaterials.uncommon += rollData.materials.uncommon;
		actorMaterials.rare += rollData.materials.rare;

		if (itemIds.length) {
			await this.actor.deleteEmbeddedDocuments("Item", itemIds);
		}
		await this.actor.update({"system.materials": actorMaterials});

		// Send a chat message
		const content = await foundry.applications.handlebars.renderTemplate(
			"systems/fallout/templates/chat/salvage-results.hbs",
			rollData
		);

		let chatData = {
			content,
			flags: {fallout: {salvage: rollData}},
			speaker: ChatMessage.getSpeaker({actor: this.actor}),
			user: game.user.id,
		};

		ChatMessage.applyMode(chatData, game.settings.get("core", "messageMode"));

		await ChatMessage.create(chatData);

		fallout.utils.playDiceSound();
	}

	/** @inheritdoc */
	async _updateObject(event, formData) {
		this.junkToProcess = Number(formData.junkToProcess);
		this.render(false);
	}
}
