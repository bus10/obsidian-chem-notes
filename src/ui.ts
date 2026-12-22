import { App, Editor, EditorPosition, EditorSuggest, EditorSuggestContext, EditorSuggestTriggerInfo, Modal, Notice, Setting, SuggestModal, TFile } from "obsidian";
import { ChemError, formatChem } from "./chem";
import { ConfigResult, electronConfig } from "./config";
import { Category, ELEMENTS, ElementInfo } from "./elements";
import { Amount, StoichResult, formatSig, stoichMarkdown, stoichiometry } from "./stoich";
import { balance } from "./chem";
import { NameResult, UnsupportedNameError, convertName } from "./naming";
import { CalcResult, calculate } from "./units";
import { CONSTANTS, PhysicalConstant, constantValueText, describeConstant } from "./constants";

const errMsg = (e: unknown) => (e instanceof ChemError ? e.message : (e as Error).message);

// ---------------------------------------------------------------------------
// ;config Fe3+  ->  [Ar]3d⁵
// ---------------------------------------------------------------------------

interface ConfigChoice {
	text: string;
	note: string;
}

export class ConfigSuggest extends EditorSuggest<ConfigChoice> {
	constructor(
		app: App,
		private getTrigger: () => string,
		private preferShort: () => boolean,
	) {
		super(app);
	}

	onTrigger(cursor: EditorPosition, editor: Editor, _file: TFile | null): EditorSuggestTriggerInfo | null {
		const t = this.getTrigger();
		if (!t) return null;
		const before = editor.getLine(cursor.line).slice(0, cursor.ch);
		const esc = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const m = new RegExp(`(?:^|[\\s(])(${esc}config\\s+([A-Za-z0-9^+\\-⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻₀₁₂₃₄₅₆₇₈₉]*))$`).exec(before);
		if (!m) return null;
		return { start: { line: cursor.line, ch: cursor.ch - m[1].length }, end: cursor, query: m[2] };
	}

	getSuggestions(ctx: EditorSuggestContext): ConfigChoice[] {
		if (!ctx.query) return [{ text: "", note: "Type an element or ion: Fe, Fe3+, O2-" }];
		let r: ConfigResult;
		try {
			r = electronConfig(ctx.query);
		} catch (e) {
			return [{ text: "", note: errMsg(e) }];
		}
		const short = { text: r.short, note: `${r.label}, noble-gas shorthand` };
		const full = { text: r.full, note: `${r.label}, full` };
		const both = { text: `${r.label}: ${this.preferShort() ? r.short : r.full}`, note: "with the symbol in front" };
		const list = this.preferShort() ? [short, full] : [full, short];
		return r.short === r.full ? [full, both] : [...list, both];
	}

	renderSuggestion(c: ConfigChoice, el: HTMLElement) {
		el.addClass("chem-suggest");
		if (c.text) el.createSpan({ cls: "chem-suggest-insert", text: c.text });
		el.createSpan({ cls: "chem-suggest-desc", text: c.note });
	}

	selectSuggestion(c: ConfigChoice) {
		const ctx = this.context;
		if (!ctx || !c.text) return;
		ctx.editor.replaceRange(c.text, ctx.start, ctx.end);
		ctx.editor.setCursor({ line: ctx.start.line, ch: ctx.start.ch + c.text.length });
	}
}

// ---------------------------------------------------------------------------
// Stoichiometry helper
// ---------------------------------------------------------------------------

export class StoichModal extends Modal {
	private amounts: Record<number, Amount> = {};
	private resultEl!: HTMLElement;
	private last: StoichResult | null = null;

	constructor(
		app: App,
		private equation: string,
		private onInsert: (markdown: string) => void,
	) {
		super(app);
	}

	onOpen() {
		this.modalEl.addClass("chem-stoich-modal");
		let bal: ReturnType<typeof balance>;
		try {
			bal = balance(this.equation);
		} catch (e) {
			this.titleEl.setText("Stoichiometry");
			this.contentEl.createEl("p", { text: errMsg(e) });
			this.contentEl.createEl("p", {
				cls: "chem-muted",
				text: "Put your cursor on a line with a reaction, like: H2 + O2 -> H2O",
			});
			return;
		}
		this.titleEl.setText("Stoichiometry");
		this.contentEl.createEl("p", { cls: "chem-stoich-eq", text: bal.text });
		for (const n of bal.notes) this.contentEl.createEl("p", { cls: "chem-note", text: n });
		this.contentEl.createEl("p", {
			cls: "chem-muted",
			text: "Enter what you have (grams or moles). Give two or more reactants to find the limiting one.",
		});

		const table = this.contentEl.createEl("table", { cls: "chem-stoich-inputs" });
		bal.species.forEach((sp, i) => {
			const tr = table.createEl("tr");
			const isReactant = i < bal.reactantCount;
			tr.createEl("td", { text: isReactant ? "Reactant" : "Product", cls: "chem-muted" });
			const k = bal.coefficients[i];
			tr.createEl("td", { cls: "chem-stoich-species", text: (k === 1 ? "" : String(k)) + formatChem(sp.raw) });
			const inputTd = tr.createEl("td");
			const input = inputTd.createEl("input", { type: "text", placeholder: "amount" });
			input.inputMode = "decimal";
			const select = inputTd.createEl("select");
			["g", "mol"].forEach((u) => select.createEl("option", { text: u, value: u }));
			const update = () => {
				this.amounts[i] = { value: input.value, unit: select.value as "g" | "mol" };
				this.recompute();
			};
			input.addEventListener("input", update);
			select.addEventListener("change", update);
			if (i === 0) window.setTimeout(() => input.focus(), 0);
		});

		this.resultEl = this.contentEl.createDiv({ cls: "chem-stoich-result" });
		this.recompute();

		new Setting(this.contentEl).addButton((b) =>
			b
				.setButtonText("Insert into note")
				.setCta()
				.onClick(() => {
					if (!this.last) {
						new Notice("Enter an amount first");
						return;
					}
					this.onInsert(stoichMarkdown(this.last));
					this.close();
				}),
		);
	}

	private recompute() {
		const el = this.resultEl;
		el.empty();
		const any = Object.values(this.amounts).some((a) => a.value.trim());
		if (!any) {
			this.last = null;
			return;
		}
		try {
			const r = stoichiometry(this.equation, this.amounts);
			this.last = r;
			const f = (x: number) => formatSig(x, r.sigFigs);
			if (r.limiting) el.createEl("p", { cls: "chem-stoich-limiting", text: `Limiting reactant: ${r.limiting}` });
			const t = el.createEl("table", { cls: "chem-mass-table" });
			const h = t.createEl("tr");
			["Substance", "Moles", "Grams", "Left over"].forEach((x) => h.createEl("th", { text: x }));
			for (const row of r.rows) {
				const tr = t.createEl("tr");
				tr.createEl("td", { text: row.label + (row.limiting ? " (limiting)" : "") });
				tr.createEl("td", { text: `${row.isReactant ? "−" : "+"}${f(row.changeMol)}` });
				tr.createEl("td", { text: row.changeG === null ? "–" : `${row.isReactant ? "−" : "+"}${f(row.changeG)}` });
				tr.createEl("td", { text: row.leftoverG === null ? "" : `${f(row.leftoverG)} g` });
			}
			const products = r.rows.filter((x) => !x.isReactant && x.changeG !== null);
			if (products.length)
				el.createEl("p", {
					cls: "chem-mass-total",
					text: `Theoretical yield: ${products.map((p) => `${f(p.changeG as number)} g ${p.label}`).join(", ")}`,
				});
			el.createEl("p", { cls: "chem-muted", text: `Rounded to ${r.sigFigs} sig figs (the fewest in your inputs).` });
		} catch (e) {
			this.last = null;
			el.createEl("p", { cls: "chem-error", text: errMsg(e) });
		}
	}

	onClose() {
		this.contentEl.empty();
	}
}

// ---------------------------------------------------------------------------
// Periodic table
// ---------------------------------------------------------------------------

const CATEGORY_LABEL: Record<Category, string> = {
	"alkali-metal": "Alkali metal",
	"alkaline-earth": "Alkaline earth metal",
	"transition-metal": "Transition metal",
	"post-transition": "Post-transition metal",
	metalloid: "Metalloid",
	nonmetal: "Nonmetal",
	halogen: "Halogen",
	"noble-gas": "Noble gas",
	lanthanide: "Lanthanide",
	actinide: "Actinide",
};

const fmtCharge = (c: number) => (c > 0 ? `${c === 1 ? "" : c}+` : `${c === -1 ? "" : -c}−`);

export class PeriodicTableModal extends Modal {
	private detailEl!: HTMLElement;
	private selected: ElementInfo | null = null;
	private cellEls = new Map<number, HTMLElement>();

	constructor(
		app: App,
		private onInsert: ((text: string) => void) | null,
		private preferShort: boolean,
		private initialSymbol?: string,
	) {
		super(app);
	}

	onOpen() {
		this.modalEl.addClass("chem-ptable-modal");
		this.titleEl.setText("Periodic table");

		const search = this.contentEl.createEl("input", {
			type: "text",
			cls: "chem-ptable-search",
			placeholder: "Find an element: name, symbol or number",
		});
		search.addEventListener("input", () => this.filter(search.value));
		search.addEventListener("keydown", (ev) => {
			if (ev.key === "Enter") {
				const hit = this.matches(search.value)[0];
				if (hit) {
					if (this.selected === hit && this.onInsert) this.insert(hit.symbol);
					else this.select(hit);
				}
			}
		});

		const grid = this.contentEl.createDiv({ cls: "chem-ptable" });
		for (const el of ELEMENTS) {
			const cell = grid.createDiv({ cls: `chem-pt-cell chem-pt-element chem-cat-${el.category}` });
			// Position via custom properties; styles.css places .chem-pt-element with them.
			cell.setCssProps({ "--chem-pt-row": String(el.row), "--chem-pt-col": String(el.col) });
			cell.setAttr("aria-label", `${el.name} (${el.z})`);
			cell.setAttr("tabindex", "0");
			cell.createDiv({ cls: "chem-pt-z", text: String(el.z) });
			cell.createDiv({ cls: "chem-pt-sym", text: el.symbol });
			cell.createDiv({ cls: "chem-pt-mass", text: el.mass < 100 ? el.mass.toFixed(2) : String(Math.round(el.mass * 10) / 10) });
			cell.addEventListener("click", () => this.select(el));
			cell.addEventListener("dblclick", () => this.onInsert && this.insert(el.symbol));
			cell.addEventListener("keydown", (ev) => {
				if (ev.key === "Enter") this.selected === el && this.onInsert ? this.insert(el.symbol) : this.select(el);
			});
			this.cellEls.set(el.z, cell);
		}
		// Placeholders that point to the f-block rows
		grid.createDiv({ cls: "chem-pt-cell chem-pt-placeholder chem-pt-la chem-cat-lanthanide", text: "57–71" });

		grid.createDiv({ cls: "chem-pt-cell chem-pt-placeholder chem-pt-ac chem-cat-actinide", text: "89–103" });

		grid.createDiv({ cls: "chem-pt-gap" });

		this.detailEl = this.contentEl.createDiv({ cls: "chem-pt-detail" });
		this.detailEl.createEl("p", {
			cls: "chem-muted",
			text: this.onInsert ? "Click an element for details. Double-click to insert its symbol." : "Click an element for details.",
		});
		const initial = this.initialSymbol ? ELEMENTS.find((e) => e.symbol === this.initialSymbol) : undefined;
		if (initial) {
			this.select(initial);
			const cell = this.cellEls.get(initial.z);
			window.setTimeout(() => cell?.focus(), 0);
		} else {
			window.setTimeout(() => search.focus(), 0);
		}
	}

	private matches(q: string): ElementInfo[] {
		const s = q.trim().toLowerCase();
		if (!s) return [];
		const exact = ELEMENTS.filter((e) => e.symbol.toLowerCase() === s || String(e.z) === s || e.name.toLowerCase() === s);
		const starts = ELEMENTS.filter((e) => !exact.includes(e) && e.name.toLowerCase().startsWith(s));
		return [...exact, ...starts];
	}

	private filter(q: string) {
		const hits = new Set(this.matches(q).map((e) => e.z));
		for (const [z, cell] of this.cellEls) cell.toggleClass("is-dimmed", q.trim() !== "" && !hits.has(z));
	}

	private select(el: ElementInfo) {
		this.selected = el;
		for (const [z, cell] of this.cellEls) cell.toggleClass("is-selected", z === el.z);
		const d = this.detailEl;
		d.empty();
		const head = d.createDiv({ cls: "chem-pt-detail-head" });
		head.createSpan({ cls: "chem-pt-detail-sym", text: el.symbol });
		const info = head.createDiv();
		info.createDiv({ cls: "chem-pt-detail-name", text: el.name });
		info.createDiv({
			cls: "chem-muted",
			text: `${CATEGORY_LABEL[el.category]} · Z = ${el.z} · period ${el.period}${el.group ? ` · group ${el.group}` : ""}`,
		});

		let cfg: ConfigResult | null = null;
		try {
			cfg = electronConfig(el.symbol);
		} catch {
			/* ignore */
		}
		const facts: [string, string][] = [
			["Molar mass", `${el.mass} g/mol`],
			["Electronegativity", el.en === null ? "–" : String(el.en)],
			["Common charges", el.charges.length ? el.charges.map(fmtCharge).join(", ") : "–"],
			["Electron config", cfg ? cfg.short : "–"],
		];
		const dl = d.createDiv({ cls: "chem-pt-facts" });
		for (const [k, v] of facts) {
			const row = dl.createDiv({ cls: "chem-pt-fact" });
			row.createSpan({ cls: "chem-muted", text: k });
			row.createSpan({ text: v });
		}

		if (!this.onInsert) return;
		const buttons = new Setting(d);
		const add = (label: string, text: string, cta = false) =>
			buttons.addButton((b) => {
				b.setButtonText(label).onClick(() => this.insert(text));
				if (cta) b.setCta();
			});
		add("Insert symbol", el.symbol, true);
		add("Name", el.name.toLowerCase());
		add("Mass", `${el.mass} g/mol`);
		if (cfg) add("Config", this.preferShort ? cfg.short : cfg.full);
	}

	private insert(text: string) {
		this.onInsert?.(text);
		this.close();
	}

	onClose() {
		this.contentEl.empty();
	}
}

// ---------------------------------------------------------------------------
// Formula ⇄ name converter
// ---------------------------------------------------------------------------

export interface InsertActions {
	/** Replace the selection (or insert at the cursor). */
	replace: (text: string) => void;
	/** Insert after the selection, keeping it. */
	after: (text: string) => void;
	hasSelection: boolean;
}

abstract class OneBoxModal extends Modal {
	protected input!: HTMLInputElement;
	protected resultEl!: HTMLElement;

	constructor(
		app: App,
		protected initial: string,
		protected actions: InsertActions,
	) {
		super(app);
	}

	protected abstract title: string;
	protected abstract placeholder: string;
	protected abstract examples: string[];
	protected abstract render(value: string): void;
	protected abstract primary(): string | null;
	protected abstract secondary(): string | null;
	protected abstract primaryLabel: string;
	protected abstract secondaryLabel: string;

	onOpen() {
		this.modalEl.addClass("chem-onebox-modal");
		this.titleEl.setText(this.title);
		this.input = this.contentEl.createEl("input", { type: "text", cls: "chem-onebox-input", placeholder: this.placeholder });
		this.input.value = this.initial;
		this.input.addEventListener("input", () => this.render(this.input.value));
		this.input.addEventListener("keydown", (e) => {
			if (e.key === "Enter" && !e.isComposing) {
				e.preventDefault();
				this.doInsert(this.primary());
			}
		});
		this.resultEl = this.contentEl.createDiv({ cls: "chem-onebox-result" });
		const ex = this.contentEl.createDiv({ cls: "chem-onebox-examples chem-muted" });
		ex.createSpan({ text: "Try: " });
		this.examples.forEach((x, i) => {
			const a = ex.createEl("a", { text: x, href: "#" });
			a.addEventListener("click", (e) => {
				e.preventDefault();
				this.input.value = x;
				this.render(x);
				this.input.focus();
			});
			if (i < this.examples.length - 1) ex.createSpan({ text: " · " });
		});
		new Setting(this.contentEl)
			.addButton((b) => b.setButtonText(this.primaryLabel).setCta().onClick(() => this.doInsert(this.primary())))
			.addButton((b) => b.setButtonText(this.secondaryLabel).onClick(() => this.doInsert(this.secondary(), this.actions.hasSelection)))
			.addExtraButton((b) =>
				b
					.setIcon("copy")
					.setTooltip("Copy answer")
					.onClick(async () => {
						const t = this.primary();
						if (!t) return;
						await navigator.clipboard.writeText(t);
						new Notice("Copied");
					}),
			);
		this.render(this.initial);
		window.setTimeout(() => {
			this.input.focus();
			this.input.select();
		}, 0);
	}

	private doInsert(text: string | null, after = false) {
		if (!text) {
			new Notice("Nothing to insert yet");
			return;
		}
		(after ? this.actions.after : this.actions.replace)(text);
		this.close();
	}

	onClose() {
		this.contentEl.empty();
	}
}

export class NameModal extends OneBoxModal {
	protected title = "Formula ⇄ name";
	protected placeholder = "Fe2(SO4)3 or iron(III) sulfate";
	protected examples = ["Fe2(SO4)3", "copper(II) sulfate pentahydrate", "N2O5", "sulfuric acid", "NH4NO3", "SO4^2-"];
	protected primaryLabel = "Insert";
	protected secondaryLabel = "Insert both";
	private last: NameResult | null = null;
	private lastInput = "";

	protected render(value: string) {
		const el = this.resultEl;
		el.empty();
		this.last = null;
		if (!value.trim()) {
			el.createEl("p", { cls: "chem-muted", text: "Type a formula to get its name, or a name to get its formula." });
			return;
		}
		try {
			const r = convertName(value);
			this.last = r;
			this.lastInput = value.trim();
			el.createEl("p", { cls: "chem-onebox-answer", text: r.result });
			if (r.alternatives.length) el.createEl("p", { cls: "chem-muted", text: `Also called: ${r.alternatives.join(", ")}` });
			if (r.note) el.createEl("p", { cls: "chem-muted", text: r.note });
		} catch (e) {
			// A valid formula we can't name isn't the user's mistake, so it isn't shown as an error.
			el.createEl("p", { cls: e instanceof UnsupportedNameError ? "chem-muted" : "chem-error", text: errMsg(e) });
		}
	}

	protected primary() {
		return this.last?.result ?? null;
	}

	/** "Fe₂(SO₄)₃ (iron(III) sulfate)"; after a selection just " (name)". */
	protected secondary() {
		if (!this.last) return null;
		const r = this.last;
		const input = r.kind === "name" ? formatChem(this.lastInput) : this.lastInput;
		return this.actions.hasSelection ? ` (${r.result})` : `${input} (${r.result})`;
	}
}

// ---------------------------------------------------------------------------
// Units & significant figures
// ---------------------------------------------------------------------------

export class SigFigModal extends OneBoxModal {
	protected title = "Units & significant figures";
	protected placeholder = "25.0 mL to L   ·   12.0 * 3.456 / 2.1   ·   0.00250";
	protected examples = ["0.00250", "12.0 * 3.456 / 2.1", "25.0 + 3.14159", "-log(1.0e-3)", "25.0 mL to L", "1.50 atm to kPa", "37.0 °C to K", "5.00 g NaCl to mol", "8.3145 J/(mol K) to cal/(mol K)", "123456 to 3 sf", "h * c / 500e-9", "0.500 * Ratm * 298.15 / 1.00"];
	protected primaryLabel = "Insert answer";
	protected secondaryLabel = "Insert with working";
	private last: CalcResult | null = null;

	protected render(value: string) {
		const el = this.resultEl;
		el.empty();
		this.last = null;
		if (!value.trim()) {
			el.createEl("p", {
				cls: "chem-muted",
				text: "Type a number to count its sig figs, a calculation to get a correctly rounded answer, or a conversion like “25.0 mL to L”.",
			});
			return;
		}
		try {
			const r = calculate(value);
			this.last = r;
			el.createEl("p", { cls: "chem-onebox-answer", text: r.kind === "count" ? `${value.trim()}: ${r.answer}` : r.answer });
			if (r.explanation) el.createEl("p", { cls: "chem-muted", text: r.explanation });
		} catch (e) {
			el.createEl("p", { cls: "chem-error", text: errMsg(e) });
		}
	}

	protected primary() {
		if (!this.last) return null;
		return this.last.kind === "count" ? String(this.last.sigFigs) : this.last.answer;
	}

	protected secondary() {
		if (!this.last) return null;
		if (this.actions.hasSelection) {
			const r = this.last;
			return r.kind === "count" ? ` (${r.sigFigs} sig fig${r.sigFigs === 1 ? "" : "s"})` : r.kind === "round" ? ` ≈ ${r.answer}` : ` = ${r.answer}`;
		}
		return this.last.line;
	}
}

// ---------------------------------------------------------------------------
// Physical constants reference
// ---------------------------------------------------------------------------

/** Searchable list of constants; choosing one inserts "R = 8.314462618 J/(mol·K)". */
export class ConstantsModal extends SuggestModal<PhysicalConstant> {
	constructor(
		app: App,
		private insert: (text: string) => void,
	) {
		super(app);
		this.setPlaceholder("Search constants: gas constant, Avogadro, Planck…");
	}

	getSuggestions(query: string): PhysicalConstant[] {
		const q = query.trim().toLowerCase();
		return CONSTANTS.filter((c) => !q || [c.key, c.name, c.symbol, c.unit, ...c.aliases].some((t) => t.toLowerCase().includes(q)));
	}

	renderSuggestion(c: PhysicalConstant, el: HTMLElement) {
		el.createDiv({ text: describeConstant(c) });
		el.createDiv({
			cls: "chem-muted",
			text: `${c.name} · in the calculator: ${[c.key, ...c.aliases].join(" or ")}${c.exact ? " · exact by definition" : " · CODATA 2022"}`,
		});
	}

	onChooseSuggestion(c: PhysicalConstant) {
		this.insert(`${c.symbol} = ${constantValueText(c)} ${c.unit}`);
	}
}
