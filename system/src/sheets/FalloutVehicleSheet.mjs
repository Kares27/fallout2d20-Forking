import FalloutBaseActorSheet from "./FalloutBaseActorSheet.mjs";
import { captureImpact } from "../system/CombatDamage.mjs";

// Convert a coarse fuel state only on first use or an explicit dropdown change.
const FUEL_FRACTIONS = [1, 0.6, 0.2, 0];
const FUEL_CURRENT = "flags.fallout.fuel.current";
const FUEL_MAX = "flags.fallout.fuel.max";

const FUEL_UNITS = {
	miles: {suffix: "mi", label: "FALLOUT.VEHICLE.fuel.range"},
	kilometers: {suffix: "km", label: "FALLOUT.VEHICLE.fuel.rangeKm"},
};

const DIAL_TICKS = Array.from({length: 21}, (_, i) => ({
	angle: (i * 9) - 90,
	major: i % 2 === 0,
	reserve: i < 5,
}));

function fuelReadout(fuel, unit) {
	const distance = FUEL_UNITS[unit];
	return distance
		? `${fuel.current.toLocaleString(game.i18n.lang)} ${distance.suffix}`
		: `${fuel.percent}%`;
}

function getFuel(current, max, state) {
	max = Number.isFinite(max) && max > 0 ? max : 100;
	if (!Number.isFinite(current)) {
		current = max * (FUEL_FRACTIONS[state] ?? 1);
	}
	current = Math.min(max, Math.max(0, current));
	const ratio = current / max;
	return {
		current,
		max,
		percent: Math.round(ratio * 100),
		angle: (ratio * 180) - 90,
		state: ratio === 0 ? 3 : ratio <= 0.25 ? 2 : ratio < 1 ? 1 : 0,
	};
}

export default class FalloutVehicleSheet extends FalloutBaseActorSheet {

	/** @override */
	static get defaultOptions() {
		return foundry.utils.mergeObject(super.defaultOptions, {
			classes: ["fallout", "sheet", "vehicle"],
			width: 700,
			height: 710,
			tabs: [
				{
					navSelector: ".sheet-tabs",
					contentSelector: ".sheet-body",
					initial: this.initialTab,
				},
			],
		});
	}


	/** @override */
	get initialTab() {
		return "abilities";
	}


	/** @override */
	get inventorySections() {
		return [
			"weapon",
			"ammo",
		];
	}


	/** @override */
	get template() {
		return "systems/fallout/templates/actor/vehicle-sheet.hbs";
	}


	/** @override */
	activateListeners(html) {
		super.activateListeners(html);

		html.find(".vehicle-fuel input[type=number]").on("input change", event => {
			const container = event.currentTarget.closest(".vehicle-fuel");
			const currentInput = container.querySelector(`[name="${FUEL_CURRENT}"]`);
			const max = container.querySelector(`[name="${FUEL_MAX}"]`).valueAsNumber;
			if (!(max > 0)) {
				return;
			}
			currentInput.max = max;
			const current = currentInput.valueAsNumber;
			if (!Number.isFinite(current)) {
				return;
			}
			const fuel = getFuel(current, max);
			// Don't discard fuel while the user is still typing a multi-digit capacity.
			const editingMax = event.currentTarget.name === FUEL_MAX && event.type === "input";
			if (!editingMax && current !== fuel.current) {
				currentInput.value = fuel.current;
			}
			const meter = container.querySelector('[role="meter"]');
			meter.setAttribute("aria-valuenow", fuel.current);
			meter.setAttribute("aria-valuemax", fuel.max);
			meter.dataset.state = fuel.state;
			meter.style.setProperty("--fill", `${fuel.percent}%`);
			const readout = fuelReadout(fuel, meter.dataset.unit);
			meter.setAttribute("aria-valuetext", readout);
			meter.querySelector(".fuel-readout").textContent = readout;
			meter.querySelector(".fuel-pointer")?.setAttribute("transform", `rotate(${fuel.angle} 90 90)`);
		});

		html.find("[data-action='roll-vehicle-cover']").click(
			async event => this._onVehicleCoverRoll(event)
		);

		html.find("[data-action='roll-vehicle-impact']").click(
			async event => this._onVehicleImpactRoll(event)
		);

		html.find("[data-action='roll-vehicle-weapon-attack']").click(
			async event => this._onVehicleWeaponRoll(event)
		);

	}


	async getData(options) {
		const context = await super.getData(options);
		context.vehicleFuelGauge = game.settings.get(SYSTEM_ID, "vehicleFuelGauge");
		const tank = this.actor.getFlag(SYSTEM_ID, "fuel");
		context.fuel = getFuel(tank?.current, tank?.max, context.system.fuel);
		context.fuelUnit = game.settings.get(SYSTEM_ID, "vehicleFuelUnit");
		const distance = context.vehicleFuelGauge && FUEL_UNITS[context.fuelUnit];
		context.fuelLabel = distance?.label ?? "FALLOUT.VEHICLE.fuel.label";
		context.fuel.readout = fuelReadout(context.fuel, context.fuelUnit);
		context.fuel.type = tank?.type ?? "";
		context.fuel.listId = this.appId;
		context.fuel.types = [
			"FALLOUT.VEHICLE.fuel.gasoline",
			"FALLOUT.VEHICLE.fuel.diesel",
			"FALLOUT.VEHICLE.fuel.ethanol",
			"FALLOUT.VEHICLE.fuel.fusionCell",
			"FALLOUT.VEHICLE.fuel.fusionCore",
		];
		context.fuel.style = game.settings.get(SYSTEM_ID, "vehicleFuelStyle");
		if (["dial", "classic"].includes(context.fuel.style)) {
			context.fuel.ticks = DIAL_TICKS;
		}

		const bodyPartData = this.actor.system.body_parts;

		context.bodyParts = [];

		let bodyType = "vehicle";
		let valueConfig = {};

		switch (this.actor.system.bodyType) {
			case "apc":
				valueConfig = CONFIG.FALLOUT.VEHICLE_APC_VALUES;
				break;
			case "armored":
				valueConfig = CONFIG.FALLOUT.VEHICLE_ARMORED_VALUES;
				break;
			case "bus":
				valueConfig = CONFIG.FALLOUT.VEHICLE_BUS_VALUES;
				break;
			case "carTruck":
				valueConfig = CONFIG.FALLOUT.VEHICLE_CARTRUCK_VALUES;
				break;
			case "motorcycle":
				valueConfig = CONFIG.FALLOUT.VEHICLE_MOTORCYCLE_VALUES;
				break;
			case "sportsCar":
				valueConfig = CONFIG.FALLOUT.VEHICLE_SPORTSCAR_VALUES;
				break;
			case "vertibird":
				valueConfig = CONFIG.FALLOUT.VEHICLE_VERTIBIRD_VALUES;
				break;
			default:
				valueConfig = CONFIG.FALLOUT.VEHICLE_CARTRUCK_VALUES;
		}


		for (const part in valueConfig) {
			const name = game.i18n.localize(
				`FALLOUT.BodyTypes.${bodyType}.${part}`
			);
			context.bodyParts.push({
				name: name,
				roll: valueConfig[part],
				basePath: `system.body_parts.${part}`,
				resistanceValues: bodyPartData[part].resistance,
				injuryOpenCount: bodyPartData[part].injuryOpenCount ?? 0,
				injuryTreatedCount: bodyPartData[part].injuryTreatedCount ?? 0,
			});
		}

		await this._getVehicleQualities(context, this.actor);


		context.settlements = [];

		const settlements = game.actors.filter(a => a.type === "settlement");
		settlements.sort((a, b) => a.name.localeCompare(b.name));

		for (const settlement of settlements) {
			context.settlements.push({
				uuid: settlement.uuid,
				name: settlement.name,
			});
		}

		// ADD FAVOURITE ITEMS
		context.favoriteWeapons = context.itemsByType.weapon.filter(
			i => i.system.favorite
		);

		return context;
	}


	async _updateObject(event, formData) {
		if (FUEL_CURRENT in formData && FUEL_MAX in formData) {
			const tank = this.actor.getFlag(SYSTEM_ID, "fuel");
			const fuel = getFuel(
				formData[FUEL_CURRENT] ?? tank?.current,
				formData[FUEL_MAX] > 0 ? formData[FUEL_MAX] : tank?.max,
				this.actor.system.fuel
			);
			formData[FUEL_CURRENT] = fuel.current;
			formData[FUEL_MAX] = fuel.max;
			formData["system.fuel"] = fuel.state;
		}
		else if ("system.fuel" in formData && Number(formData["system.fuel"]) !== this.actor.system.fuel) {
			const tank = this.actor.getFlag(SYSTEM_ID, "fuel");
			const fuel = getFuel(null, tank?.max, formData["system.fuel"]);
			formData[FUEL_CURRENT] = fuel.current;
			formData[FUEL_MAX] = fuel.max;
		}

		for (const resistanceType of ["energy", "physical"]) {
			const key = `_all_${resistanceType}`;
			const val = formData[key] ?? null;

			if (val !== null && val >= 0) {
				// Update all locations
				for (const bodyPart in this.actor.system.body_parts) {
					const bodyPartKey = `system.body_parts.${bodyPart}.resistance.${resistanceType}`;
					formData[bodyPartKey] = val;
				}
			}

			delete formData[key];
		}

		return super._updateObject(event, formData);

	}


	async _getVehicleQualities(context, actor) {
		const vehicleQualities = [];
		for (const key in CONFIG.FALLOUT.VEHICLE_QUALITIES) {
			vehicleQualities.push({
				active: actor.system?.vehicleQuality[key].value ?? false,
				hasRank: CONFIG.FALLOUT.VEHICLE_QUALITY_HAS_RANK[key],
				rank: actor.system?.vehicleQuality[key].rank,
				key,
				label: CONFIG.FALLOUT.VEHICLE_QUALITIES[key],
			});
		}

		context.vehicleQualities = vehicleQualities.sort(
			(a, b) => a.label.localeCompare(b.label)
		);
	}


	async _onVehicleCoverRoll(event) {
		const numOfDice = this.actor.system.cover.value;

		let rollName = `${game.i18n.localize("TYPES.Actor.vehicle")} ${game.i18n.localize("FALLOUT.VEHICLE.cover")}`;

		let actorUUID;
		let _token = this.actor.token;
		if (_token) {
			actorUUID = this.actor.token.uuid;
		}
		else {
			actorUUID = this.actor.uuid;
		}

		// console.warn(fromUuidSync(actorUUID).actor)

		fallout.DialogD6.createDialog({
			rollName: rollName,
			diceNum: numOfDice,
			actor: actorUUID,
		});
	}


	async _onVehicleImpactRoll(event) {
		const numOfDice = this.actor.system.impact.value;

		let rollName = `${game.i18n.localize("TYPES.Actor.vehicle")} ${game.i18n.localize("FALLOUT.VEHICLE.impact")}`;

		let actorUUID;
		let _token = this.actor.token;
		if (_token) {
			actorUUID = this.actor.token.uuid;
		}
		else {
			actorUUID = this.actor.uuid;
		}

		// console.warn(fromUuidSync(actorUUID).actor)

		fallout.DialogD6.createDialog({
			rollName: rollName,
			diceNum: numOfDice,
			actor: actorUUID,
			impact: captureImpact(),
		});
	}


	async _onVehicleWeaponRoll(event) {
		const li = $(event.currentTarget).parents(".item");
		const item = this.actor.items.get(li.data("item-id"));

		if (item.isWeaponBroken) {
			return ui.notifications.warn(
				game.i18n.localize("FALLOUT.ERRORS.ThisWeaponIsBroken")
			);
		}

		let attribute;
		let rollName = item.name;
		let skill;

		let actor = await fallout.utils.getActorForUser();

		if (!actor || actor.type === "vehicle") {
			return ui.notifications.warn(
				game.i18n.localize("FALLOUT.ERRORS.NoUsableCharacterFound")
			);
		}

		if (actor.type === "creature") {
			const creatureAttribute = item.system.creatureAttribute ?? "";
			const creatureSkill = item.system.creatureSkill ?? "";

			if (creatureSkill === "" || creatureAttribute === "") {
				return ui.notifications.warn(
					game.i18n.localize("FALLOUT.ERRORS.WeaponHasMissingCreatureConfiguration")
				);
			}

			attribute = actor.system[creatureAttribute];

			skill = actor.system[creatureSkill];
			skill.tag = true;
		}
		else {
			const skillName = item.system.weaponType === "custom"
				? item.system.skill ?? ""
				: CONFIG.FALLOUT.WEAPON_SKILLS[item.system.weaponType];

			const customAttribute = item.system.weaponType === "custom"
				? item.system.attribute ?? ""
				: false;

			if (skillName === "") {
				return ui.notifications.error(
					game.i18n.localize("FALLOUT.ERRORS.UnableToDetermineWeaponSkill")
				);
			}

			const skillItem = actor.items.find(i => i.name === skillName);

			if (skillItem) {
				skill = skillItem.system;
			}
			else {
				skill = { value: 0, tag: false, defaultAttribute: "str" };
			}

			const attributeOverride = CONFIG.FALLOUT.WEAPON_ATTRIBUTE_OVERRIDE[
				item.system.weaponType
			];

			if (customAttribute) {
				attribute = actor.system.attributes[customAttribute];
			}
			else if (attributeOverride) {
				attribute = actor.system.attributes[attributeOverride];
			}
			else {
				attribute = actor.system.attributes[skill.defaultAttribute];
			}

			if (!attribute) {
				attribute = { value: 0 };
			}
		}

		// REDUCE AMMO
		const autoCalculateAmmo = game.settings.get(
			"fallout", "automaticAmmunitionCalculation"
		);

		const actorCanUseAmmo =
			["character", "robot", "vehicle"].includes(this.actor.type);

		const ammoPopulated = item.system.ammo !== "";

		if (autoCalculateAmmo && actorCanUseAmmo && ammoPopulated) {
			const [ammo, shotsAvailable] = this.actor._getAvailableAmmoType(
				item.system.ammo
			);

			if (!ammo) {
				ui.notifications.warn(`Ammo ${item.system.ammo} not found`);
				return;
			}

			if (shotsAvailable < item.system.ammoPerShot) {
				ui.notifications.warn(`Not enough ${item.system.ammo} ammo`);
				return;
			}
		}

		// Check for unreliable weapon quality
		let complication = parseInt(this.actor.system.complication);
		if (item.system.damage.weaponQuality.unreliable.value) {
			complication -= 1;
		}

		fallout.Dialog2d20.createDialog({
			rollName: rollName,
			diceNum: 2,
			attribute: attribute.value,
			skill: skill.value,
			tag: skill.tag,
			complication: complication,
			rollLocation: true,
			actor: this.actor,
			item: item,
		});
	}

}
