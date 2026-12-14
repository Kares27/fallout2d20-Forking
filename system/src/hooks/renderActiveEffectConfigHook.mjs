// Keep the input mode per editor, including re-renders after adding a change.
const manualEditors = new WeakSet();
const listeners = new WeakMap();

function getKeys(effect, transfer) {
	const parent = effect.parent;
	const target = parent?.documentName === "Item" && transfer ? parent.actor : parent;
	// Unowned items with transfer enabled use the standard character layout.
	const {type = "character", system = game.model.Actor.character} = target ?? {};
	const keys = new Map();
	const localize = key => game.i18n.localize(`FALLOUT.${key}`);
	function add(path, group, label) {
		if (typeof foundry.utils.getProperty(system, path) === "number") {
			keys.set(`system.${path}`, {group, label});
		}
	}

	const attributes = localize("TEMPLATES.Attributes");
	for (const [id, label] of Object.entries(CONFIG.FALLOUT.ATTRIBUTES)) {
		add(`attributes.${id}.value`, attributes, game.i18n.localize(label));
	}
	if (type === "creature") {
		add("body.value", attributes, localize("CREATURE.body"));
		add("mind.value", attributes, localize("CREATURE.mind"));
	}
	if (["character", "robot", "npc", "creature"].includes(type)) {
		const stats = localize("TEMPLATES.DERIVED");
		// NPCs and manually maintained sheets read the value directly.
		const auto = ["character", "robot"].includes(type)
			&& !game.settings.get(SYSTEM_ID, "disableAutoDerivedStats");
		const field = auto ? "bonus" : "value";
		add("luckPoints", stats, localize("EffectLuckPoints"));
		add(`defense.${field}`, stats, localize("EffectDefenseBonus"));
		add(`meleeDamage.${field}`, stats, localize("EffectMeleeBonus"));
	}

	const resistances = ["physical", "energy", "radiation", "poison"];
	if (["character", "robot"].includes(type) || target?.documentName === "Item") {
		const group = localize("TEMPLATES.Resistances");
		for (const damage of resistances) {
			add(`resistance.${damage}`, group, localize(`RESISTANCE.${damage}`));
		}
	}

	if (system.body_parts) {
		const vehicle = type === "vehicle";
		const body = vehicle || type === "robot" ? type : system.bodyType ?? "humanoid";
		const locations = vehicle
			? CONFIG.FALLOUT[`VEHICLE_${system.bodyType?.toUpperCase()}_VALUES`]
			: CONFIG.FALLOUT.BODY_VALUES;
		for (const part of Object.keys(locations ?? {})) {
			const name = localize(`BodyTypes.${body}.${part}`);
			for (const damage of vehicle ? ["physical", "energy"] : resistances) {
				const label = localize(`RESISTANCE.${damage}`);
				add(`body_parts.${part}.resistance.${damage}`, name, `${name} – ${label}`);
			}
		}
	}
	return keys;
}

function createKeySelect(keys) {
	const select = document.createElement("select");
	select.className = "fallout-effect-key";
	const prompt = game.i18n.localize(keys.size ? "FALLOUT.EffectChooseKey" : "FALLOUT.EffectNoKeys");
	select.setAttribute("aria-label", prompt);
	select.add(new Option(prompt, ""));
	let group;
	for (const [key, {group: category, label}] of keys) {
		if (group?.label !== category) {
			group = document.createElement("optgroup");
			group.label = category;
			select.append(group);
		}
		const option = new Option(label, key);
		option.title = key;
		group.append(option);
	}
	return select;
}

function renderKeyPicker(app, element) {
	const tab = element.querySelector('.tab[data-tab="changes"]');
	if (!tab || !app.isEditable) {
		return;
	}
	listeners.get(app)?.abort();
	const controller = new AbortController();
	listeners.set(app, controller);
	const transfer = element.querySelector('input[name="transfer"]');
	tab.querySelector(".fallout-key-mode")?.remove();
	const label = document.createElement("label");
	label.className = "fallout-key-mode";
	const manual = document.createElement("input");
	manual.type = "checkbox";
	manual.checked = manualEditors.has(app);
	label.append(manual, game.i18n.localize("FALLOUT.EffectManualKeys"));
	tab.prepend(label);

	function refresh() {
		tab.querySelectorAll(".fallout-effect-key").forEach(select => select.remove());
		const toActor = transfer?.checked ?? app.document.transfer;
		const keys = manual.checked ? null : getKeys(app.document, toActor);
		const template = keys && createKeySelect(keys);
		for (const input of tab.querySelectorAll('.key input[name^="system.changes."][name$=".key"]')) {
			// Only the original named input participates in Foundry's form submission.
			input.hidden = !manual.checked;
			if (manual.checked) {
				continue;
			}
			const select = template.cloneNode(true);
			if (input.value && !keys.has(input.value)) {
				select.add(new Option(input.value, input.value), 1);
			}
			select.value = input.value;
			select.title = input.value;
			select.disabled = input.disabled || input.readOnly;
			select.addEventListener("change", event => {
				event.stopPropagation();
				input.value = select.value;
				select.title = input.value;
				input.dispatchEvent(new Event("change", { bubbles: true }));
			});
			input.after(select);
		}
	}

	manual.addEventListener("change", event => {
		event.stopPropagation();
		if (manual.checked) {
			manualEditors.add(app);
		}
		else {
			manualEditors.delete(app);
		}
		refresh();
	});
	transfer?.addEventListener("change", refresh, {signal: controller.signal});
	refresh();
}

export const renderActiveEffectConfigHook = {
	attach: () => Hooks.on("renderActiveEffectConfig", renderKeyPicker),
};
