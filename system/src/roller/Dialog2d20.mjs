import { adjustAttack, prepareAttack } from "../system/CombatDamage.mjs";

export class Dialog2d20 extends Dialog {

	constructor(
		rollName,
		diceNum,
		attribute,
		skill,
		tag,
		complication,
		rollLocation,
		actor,
		item,
		dialogData={},
		options={}
	) {
		super(dialogData, options);
		this.rollName = rollName;
		this.diceNum = diceNum;
		this.attribute = attribute;
		this.skill = skill;
		this.tag = tag;
		this.complication = complication;
		this.rollLocation = rollLocation;
		this.actor = actor;
		this.item = item;
		this.options.classes = ["dice-icon"];
		this.deferred = new Deferred();
	}

	activateListeners(html) {
		super.activateListeners(html);

		html.ready(e => {
			this.markDiceNumber(html, this.diceNum);
		});

		html.on("click", ".dice-icon", (e, i, a) => {
			let index = e.currentTarget.dataset.index;
			this.diceNum = parseInt(index);
			this.markDiceNumber(html, this.diceNum);
		});
		this.data.buttons.roll.callback=this.rollButton.bind(this);
		if (this.recovery) {
			html.on("change", '[name="recoveryAttribute"]', e => {
				const stat = this.recovery.attributes[e.target.value];
				html.find('[name="attribute"]').val(stat?.value ?? 0);
			});
			html.on("change", '[name="recoverySkill"]', e => {
				const skill = this.recovery.skills[e.target.value];
				html.find('[name="skill"]').val(skill?.value ?? 0);
				html.find('[name="tag"]').prop("checked", !!skill?.tag);
			});
		}
	}

	async rollButton() {
		let attr = this.element.find('[name="attribute"]').val();
		let skill = this.element.find('[name="skill"]').val();
		let complication = this.element.find('[name="complication"]').val();
		let isTag = this.element.find('[name="tag"]').is(":checked");
		const field = this.element.find('[name="difficulty"]')[0];
		const value = this.fixedDifficulty ?? field?.valueAsNumber;
		const difficulty = Number.isFinite(value)
			? Math.max(0, Math.trunc(value)) : this.defaultDifficulty;

		this.rolling = true;
		let rollname = this.rollName;
		let recovery = null;
		if (this.recovery) {
			const {attributes, skills, uuid, difficulty} = this.recovery;
			const stat = attributes[this.element.find('[name="recoveryAttribute"]').val()];
			const ability = skills[this.element.find('[name="recoverySkill"]').val()];
			recovery = {uuid, difficulty};
			rollname += ` · ${stat?.name ?? attr} + ${ability?.name ?? skill}`;
		}
		fallout.Roller2D20.rollD20({
			rollname,
			recovery,
			dicenum: this.diceNum,
			difficulty,
			attack: adjustAttack(this.attack, difficulty),
			attribute: attr,
			skill: skill,
			tag: isTag,
			complication: complication,
			rollLocation: this.rollLocation,
			item: this.item,
			actor: this.actor,
		}).then(result => this.deferred.resolve(result));

		if (this.actor && game.settings.get("fallout", "automaticAmmunitionCalculation")) {
			const actorType = this.actor?.type;
			if (actorType !== "character" && actorType !== "robot" && actorType !== "vehicle") {
				return;
			}

			// REDUCE AMMO
			if (this.item?.system?.ammo) {
				try {
					await this.actor.reduceAmmo(
						this.item.system.ammo,
						this.item.system.ammoPerShot
					);
				}
				catch(er) {
					console.warn(er);
				}
			}
			else if (this.item?.system?.consumedOnUse) {
				const newQuantity = parseInt(this.item.system.quantity) - 1;

				this.item.update({
					"system.quantity": newQuantity,
				});
			}
		}
	}

	async close(options={}) {
		super.close(options);
		if (!this.rolling) {
			this.deferred.resolve(null);
		}
	}

	markDiceNumber(html) {
		$(html).find(".dice-icon").removeClass("marked");
		$(html).find(`[data-index="${this.diceNum}"]`).addClass("marked");
	}

	static async createDialog({
		rollName = "Roll D20", diceNum = 2, attribute = 0, skill = 0, tag = false,
		complication = 20, rollLocation = false, actor = null, item = null, recovery = null,
		difficulty = 1, fixedDifficulty = null,
	} = {}) {
		let dialogData = {};

		dialogData.rollName = rollName;
		dialogData.diceNum = diceNum;
		dialogData.attribute = attribute;
		dialogData.skill = skill;
		dialogData.tag = tag;
		dialogData.complication = complication;
		dialogData.rollLocation = rollLocation;
		dialogData.actor = actor;
		dialogData.item = item;
		dialogData.recovery = recovery;
		const attack = prepareAttack(actor, item);
		const locked = recovery?.difficulty ?? fixedDifficulty;
		dialogData.difficulty = locked ?? attack?.targets[0]?.difficulty ?? difficulty;
		dialogData.fixedDifficulty = locked != null;

		const html = await foundry.applications.handlebars.renderTemplate("systems/fallout/templates/dialogs/dialog2d20.hbs", dialogData);

		let d = new Dialog2d20(
			rollName,
			diceNum,
			attribute,
			skill,
			tag,
			complication,
			rollLocation,
			actor,
			item,
			{
				title: rollName,
				content: html,
				buttons: {
					roll: {
						icon: '<i class="fas fa-check"></i>',
						label: "ROLL",
					},
				},
			},
			{width: 540}
		);
		d.attack = attack;
		d.defaultDifficulty = dialogData.difficulty;
		d.fixedDifficulty = locked;
		d.recovery = recovery;
		d.options.classes.push("themed", "themed-light");

		d.render(true);
		return d.deferred.promise;
	}
}

class Deferred {
	constructor() {
		this.promise = new Promise((resolve, reject) => {
			this.reject = reject;
			this.resolve = resolve;
		});
	}
}
