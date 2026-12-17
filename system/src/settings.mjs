import { FalloutModuleArtConfig } from "./apps/FalloutModuleArtConfig.mjs";
import { BANDS, DEFAULT_GRID_RANGES, gridEnabled, gridRanges } from "./config.mjs";
import { isPowerFrame } from "./system/FalloutConditionTracker.mjs";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

class HomebrewSettings extends HandlebarsApplicationMixin(ApplicationV2) {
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
			limitJunkSalvage: game.settings.get(SYSTEM_ID, "limitJunkSalvage"),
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
			"powerArmorHeat", "powerArmorCriticalDamage", "limitJunkSalvage",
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

function refreshCombatCards() {
	const buttons = document.querySelectorAll(".fallout-apply-damage, .fallout-roll-damage");
	for (const button of buttons) {
		const id = button.closest("[data-message-id]")?.dataset.messageId;
		const message = game.messages?.get(id);
		if (message) {
			ui.chat.updateMessage(message, {notify: false});
		}
	}
}

function refreshVehicleSheets() {
	for (const sheet of Object.values(ui.windows)) {
		if (sheet.actor?.isVehicle && sheet.document === sheet.actor) {
			sheet.render(false);
		}
	}
}

export default function registerSettings() {
	// -------------------
	//  INTERNAL SETTINGS
	// -------------------
	//
	game.settings.register(SYSTEM_ID, "partyAP", {
		name: "Party AP",
		scope: "world",
		config: false,
		default: 0,
		type: Number,
	});

	game.settings.register(SYSTEM_ID, "gmAP", {
		name: "GM AP",
		scope: "world",
		config: false,
		default: 0,
		type: Number,
	});

	game.settings.register(SYSTEM_ID, "maxAP", {
		name: "Max AP",
		scope: "world",
		config: false,
		default: 6,
		type: Number,
	});

	// ====================
	//  SETTINGS SUB-MENUS
	// ====================

	game.settings.registerMenu(SYSTEM_ID, "homebrew", {
		name: "FALLOUT.Homebrew.Title",
		label: "FALLOUT.Homebrew.Title",
		hint: "FALLOUT.Homebrew.Hint",
		icon: "fa-solid fa-flask",
		type: HomebrewSettings,
		restricted: true,
	});

	game.settings.register(SYSTEM_ID, "combatAutomation", {
		name: "FALLOUT.Combat.Automation",
		scope: "world",
		type: Boolean,
		config: false,
		default: true,
		onChange: refreshCombatCards,
	});

	game.settings.register(SYSTEM_ID, "limitJunkSalvage", {
		name: "FALLOUT.Homebrew.LimitJunkSalvage",
		scope: "world",
		type: Boolean,
		config: false,
		default: false,
	});

	game.settings.register(SYSTEM_ID, "powerArmorCriticalDamage", {
		name: "FALLOUT.Homebrew.PowerArmorCriticalDamage",
		scope: "world",
		type: Boolean,
		config: false,
		default: true,
	});

	game.settings.register(SYSTEM_ID, "powerArmorHeat", {
		name: "FALLOUT.FrameHeat.Title",
		scope: "world",
		type: Boolean,
		config: false,
		default: false,
		onChange: () => {
			for (const sheet of Object.values(ui.windows)) {
				const doc = sheet.document;
				if (isPowerFrame(doc) || (doc?.documentName === "Actor" && doc.items.find(isPowerFrame))) {
					sheet.render(false);
				}
			}
		},
	});

	game.settings.register(SYSTEM_ID, "gridBasedGameplay", {
		name: "FALLOUT.Grid.Title",
		scope: "world",
		type: Boolean,
		config: false,
		default: false,
	});
	game.settings.register(SYSTEM_ID, "gridRanges", {
		name: "FALLOUT.Grid.Ranges",
		scope: "world",
		type: Object,
		config: false,
		default: DEFAULT_GRID_RANGES,
	});

	const roles = CONST.USER_ROLES;
	game.settings.register(SYSTEM_ID, "applyDamageRole", {
		name: "FALLOUT.Combat.Role",
		scope: "world",
		type: Number,
		config: false,
		default: roles.GAMEMASTER,
		choices: {
			[roles.GAMEMASTER]: "USER.RoleGamemaster",
			[roles.ASSISTANT]: "USER.RoleAssistant",
			[roles.TRUSTED]: "USER.RoleTrusted",
			[roles.PLAYER]: "USER.RolePlayer",
		},
		onChange: refreshCombatCards,
	});

	game.settings.register(SYSTEM_ID, "vehicleFuelGauge", {
		name: "FALLOUT.Homebrew.VehicleFuelGauge",
		scope: "world",
		type: Boolean,
		config: false,
		default: false,
		onChange: refreshVehicleSheets,
	});

	game.settings.register(SYSTEM_ID, "vehicleFuelStyle", {
		name: "FALLOUT.Homebrew.VehicleFuelStyle",
		scope: "world",
		type: String,
		config: false,
		default: "bar",
		choices: {
			bar: "FALLOUT.Homebrew.FuelBar",
			dial: "FALLOUT.Homebrew.FuelDial",
			classic: "FALLOUT.Homebrew.FuelDialClassic",
		},
		onChange: refreshVehicleSheets,
	});

	game.settings.register(SYSTEM_ID, "vehicleFuelUnit", {
		name: "FALLOUT.Homebrew.VehicleFuelUnit",
		scope: "world",
		type: String,
		config: false,
		default: "percent",
		choices: {
			percent: "FALLOUT.Homebrew.FuelPercent",
			miles: "FALLOUT.Homebrew.FuelMiles",
			kilometers: "FALLOUT.Homebrew.FuelKilometers",
		},
		onChange: refreshVehicleSheets,
	});

	game.settings.register(SYSTEM_ID, "recoverSpentAmmo", {
		name: "FALLOUT.Homebrew.RecoverAmmo",
		scope: "world",
		type: Boolean,
		config: false,
		default: false,
	});

	// -----------------
	//  DYNAMIC ARTWORK
	// -----------------
	//
	game.settings.registerMenu(SYSTEM_ID, "moduleArtConfiguration", {
		name: "Module-provided Art",
		label: "Configure Art",
		hint: "Configure which module-provided art should be used",
		icon: "fa-solid fa-palette",
		type: FalloutModuleArtConfig,
		restricted: true,
	});

	game.settings.register(SYSTEM_ID, "moduleArtConfiguration", {
		name: "Module Art Configuration",
		scope: "world",
		config: false,
		type: Object,
		default: {
			fallout: {
				items: true,
			},
		},
	});

	// ---------------------
	//  SCAVENGING SETTINGS
	// ---------------------
	//
	game.settings.registerMenu(SYSTEM_ID, "scavenging", {
		name: "Scavenging Settings",
		hint: "Configuration settings related to the roll tables used for Scavenging Locations",
		label: "Configure Scavenging Settings",
		icon: "fa-solid fa-magnifying-glass",
		type: fallout.apps.ScavengingTableSettings,
		restricted: true,
	});
	fallout.apps.ScavengingTableSettings.registerSetting();

	// ----------------
	//  SOURCE FILTERS
	// ----------------
	//
	game.settings.registerMenu(SYSTEM_ID, "sources", {
		name: "Source Filter",
		hint: "If populated, only sources included in this list will be used by any part of the system which automatically pulls items from Compendiums. Items with no Source set will always be included.",
		label: "Configure Source Filter",
		icon: "fa-solid fa-book",
		type: fallout.apps.SourceFilterSettings,
		restricted: true,
	});
	fallout.apps.SourceFilterSettings.registerSetting();

	// -----------------
	//  PUBLIC SETTINGS
	// -----------------
	//
	game.settings.register(SYSTEM_ID, "gmMomentumShowToPlayers", {
		name: "Show Overseer AP To Players",
		hint: "Shows the Overseer's AP window to everyone. Requires refresh on the players side.",
		scope: "world",
		config: true,
		default: false,
		type: Boolean,
	});

	game.settings.register(SYSTEM_ID, "maxAppShowToPlayers", {
		name: "Players Can Setup Max AP",
		hint: "Allows players to settup the Party's MAX AP. Requires refresh on the players side.",
		scope: "world",
		config: true,
		default: false,
		type: Boolean,
	});

	game.settings.register(SYSTEM_ID, "automaticAmmunitionCalculation", {
		name: "Ammunition Calculation",
		hint: "Automatically decreases the ammunition count on the character sheet for weapon Items that have the Ammo field populated. Ammunition is decreased: 1. on the initial shot (d20 roll dialog) 2. when adding more dice to the DC (d6 roll dialog) 3. when adding more dice to a previously-rolled DC result (-Add- button in Chat Dialog). It takes in to the account Gatling (x10 ammo consumed) quality. It does NOT automatically reduce the ammo for the Burst effects, Gun-Fu perk, nor for the Accurate qulity.",
		scope: "world",
		config: true,
		default: true,
		type: Boolean,
	});

	game.settings.register(SYSTEM_ID, "applyWearAndTearToWeaponDamage", {
		name: "Apply Wear and Tear to Weapon Damage",
		hint: "Automatically decrease weapon damage dice by the amount of Wear and Tear on the weapon. Weapons become broken if their Base Damage, minus any Wear and Tear, is reduced to zero.",
		scope: "world",
		config: true,
		default: true,
		type: Boolean,
	});

	game.settings.register(SYSTEM_ID, "syncConditionsWithWorldClock", {
		name: "Sync Conditions with World Clock",
		hint: "If enabled player Hunger, Thirst and Rested conditions will be synced with game time. For this to work fully you must have installed/enabled a 3rd party world time module, such as Simple Calendar, which can be used to adjust the game time.  Otherwise time will only be advanced by the Party Sleep tool.",
		scope: "world",
		config: true,
		default: true,
		type: Boolean,
	});

	game.settings.register(SYSTEM_ID, "maxConditionCheckTimeJump", {
		name: "Max Time Jump (hours)",
		hint: "If the game time changes by more than this amount of hours in one step, then ignore it and set the last Hunger, Thirst and Sleep timestamps to the new time.",
		scope: "world",
		config: true,
		default: 13,
		type: Number,
	});

	game.settings.register(SYSTEM_ID, "conditionsSkipMissingPlayers", {
		name: "Conditions Skip Missing Players",
		hint: "Skip characters owned by players who are not logged in when changing party condition levels.",
		scope: "world",
		config: true,
		default: true,
		type: Boolean,
	});

	game.settings.register(SYSTEM_ID, "useVariableInitiative", {
		name: "Use Variable Initiative",
		hint: "If enabled the Variable Initiative method as detailed in the Gamemaster's Guide will be used instead of the base game's fixed initiative method.",
		scope: "world",
		config: true,
		default: false,
		type: Boolean,
		requiresReload: true,
	});


	// -----------------------------------
	//  HOMEBREW / CUSTOMISATION SETTINGS
	// -----------------------------------
	//
	game.settings.register(SYSTEM_ID, "carryUnit", {
		name: "Weight unit",
		hint: "The weight calculation formula will be different depending on the unit chosen",
		scope: "world",
		config: true,
		default: "lbs",
		type: String,
		choices: {
			lbs: "Lbs",
			kgs: "Kgs",
		},
		requiresReload: true,
	});

	game.settings.register(SYSTEM_ID, "carryBase", {
		name: "Base Carry Weight (Characters)",
		hint: "The base carry weight for characters before any STR modifiers are applied",
		scope: "world",
		config: true,
		default: 150,
		type: Number,
		requiresReload: true,
	});

	game.settings.register(SYSTEM_ID, "carryBaseRobot", {
		name: "Base Carry Weight (Robots)",
		hint: "The base carry weight for robots before any STR modifiers are applied",
		scope: "world",
		config: true,
		default: 150,
		type: Number,
		requiresReload: true,
	});

	game.settings.register(SYSTEM_ID, "baseSettlementStorage", {
		name: "Base Storage for Settlements",
		hint: "The base storage available at settlements before any modifiers from structures are applied",
		scope: "world",
		config: true,
		default: 300,
		type: Number,
		requiresReload: true,
	});

	game.settings.register(SYSTEM_ID, "deleteExhaustedConsumables", {
		name: "Delete consumed items that are reduced to quantity zero",
		hint: "By default the system will not delete items that are reduced to a quantity of zero when consumed.  Check this option if you prefer the old behaviour of deleting exhausted items.",
		scope: "world",
		type: Boolean,
		config: true,
		default: false,
		requiresReload: false,
	});

	game.settings.register(SYSTEM_ID, "disableAutoXpTarget", {
		name: "Disable Auto-calculated Player Level XP",
		hint: "By default the system will auto-calculate the next level target XP for player characters based on the core rulebook.  Check this if would prefer to populate these values manually.",
		scope: "world",
		type: Boolean,
		config: true,
		default: false,
		requiresReload: true,
	});

	game.settings.register(SYSTEM_ID, "disableAutoDerivedStats", {
		name: "Disable Auto-calculated Player Derived Stats",
		hint: "By default the system will auto-calculate derived stats for player characters based on the core rulebook.  Check this if would prefer to populate these values manually.",
		scope: "world",
		type: Boolean,
		config: true,
		default: false,
		requiresReload: true,
	});

	game.settings.register(SYSTEM_ID, "disableAutoXpReward", {
		name: "Disable Auto-calculated NPC XP Reward",
		hint: "By default the system will auto-calculate the XP reward level of an NPC based on the core rulebook.  Check this if would prefer to populate these values manually.",
		scope: "world",
		type: Boolean,
		config: true,
		default: false,
		requiresReload: true,
	});

	// ------------------
	// GENERAL SETTINGS
	// ------------------

	// TODO Implement sourceFilters fully once background items and character
	// creation are implemented
	//
	game.settings.register(SYSTEM_ID, "sourceFilters", {
		name: game.i18n.localize("FALLOUT.SETTINGS.sourceFilters.title"),
		hint: game.i18n.localize("FALLOUT.SETTINGS.sourceFilters.hint"),
		config: false,
		scope: "world",
		type: Array,
		requiresReload: true,
		default: [],
	});

	// ----------------
	//  DEBUG SETTINGS
	// ----------------
	//
	game.settings.register(SYSTEM_ID, "debugEnabled", {
		name: "Enable/Disable Debug",
		hint: "Enable or Disable additional debug features",
		scope: "world",
		type: Boolean,
		config: true,
		default: false,
		requiresReload: true,
	});

	game.settings.register(SYSTEM_ID, "worldSchemaVersion", {
		name: "Schema Version",
		hint: "Records the current schema version for the Fallout RPG system data. (don't modify this unless you know what you are doing)",
		scope: "world",
		config: game.settings.get(SYSTEM_ID, "debugEnabled"),
		default: -1,
		type: Number,
	});

	game.settings.register(SYSTEM_ID, "systemVersion", {
		name: "System Version",
		hint: "Records the current Fallout RPG system version number (don't modify this unless you know what you are doing)",
		scope: "world",
		config: game.settings.get(SYSTEM_ID, "debugEnabled"),
		default: "",
		type: String,
	});

	game.settings.register(SYSTEM_ID, "migrateSystemCompendiums", {
		name: "Migrate System Compendiums",
		hint: "Perform data migration on the built in Fallout RPG system compendiums (don't modify this unless you know what you are doing)",
		scope: "world",
		type: Boolean,
		config: game.settings.get(SYSTEM_ID, "debugEnabled"),
		default: false,
		requiresReload: true,
	});
}
