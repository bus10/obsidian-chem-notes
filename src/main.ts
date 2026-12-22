import {
	App,
	Editor,
	EditorPosition,
	EditorSuggest,
	EditorSuggestContext,
	EditorSuggestTriggerInfo,
	Modal,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TFile,
	editorLivePreviewField,
} from "obsidian";
import type { SettingControl, SettingDefinition, SettingDefinitionItem } from "obsidian";
import { Prec, RangeSetBuilder } from "@codemirror/state";
import { Decoration, DecorationSet, EditorView, MatchDecorator, ViewPlugin, ViewUpdate, WidgetType } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import type { SyntaxNode } from "@lezer/common";
import {
	ChemError,
	SNIPPETS,
	Snippet,
	balance,
	formatChem,
	fromSub,
	inlineChemBody,
	fromSup,
	isSubChar,
	isSupChar,
	liveConvert,
	molarMass,
	toSub,
	toSup,
	unformatChem,
} from "./chem";
import { renderChemBlock } from "./blockview";
import { electronConfig } from "./config";
import { ELEMENT_BY_SYMBOL, MassPrecision, setMassPrecision } from "./elements";
import { ConfigSuggest, ConstantsModal, InsertActions, NameModal, PeriodicTableModal, SigFigModal, StoichModal } from "./ui";
import { calculate } from "./units";

interface ChemSettings {
	chemMode: boolean;
	liveSubscripts: boolean;
	liveSuperscripts: boolean;
	liveArrows: boolean;
	snippetTrigger: string;
	massDecimals: number;
	configShorthand: boolean;
	massPrecision: MassPrecision;
	calcBlocks: boolean;
}

const DEFAULTS: ChemSettings = {
	chemMode: true,
	liveSubscripts: true,
	liveSuperscripts: true,
	liveArrows: true,
	snippetTrigger: ";",
	massDecimals: 2,
	configShorthand: true,
	massPrecision: "standard",
	calcBlocks: true,
};

/**
 * Noble-gas core in electron-config shorthand, e.g. the [Ar] in [Ar]3d⁵.
 * Skips real links such as [[Ar]] and [Ar](url) so they still open normally.
 */
const NOBLE_RE = /(^|[^[])\[(He|Ne|Ar|Kr|Xe|Rn|Og)\](?![\]([])/g;
/** Each [Xx] in s with its position (the regex's leading char excluded). Uses a fresh regex so a shared lastIndex can't skip any. */
const nobleMatches = (s: string) =>
	[...s.matchAll(new RegExp(NOBLE_RE.source, "g"))].map((m) => {
		const from = (m.index ?? 0) + m[1].length;
		return { from, to: (m.index ?? 0) + m[0].length, symbol: m[2], text: m[0].slice(m[1].length) };
	});

/** Fence names that render as a chem block. */
const CHEM_FENCE_LANGS = ["chem", "Chem", "CHEM"];

class InlineChemWidget extends WidgetType {
	constructor(readonly text: string) {
		super();
	}
	eq(other: InlineChemWidget) {
		return other.text === this.text;
	}
	toDOM() {
		return createSpan({ cls: "chem-inline", text: this.text });
	}
	ignoreEvent() {
		return false;
	}
}

/** Live Preview: show `ce: ...` inline code formatted, raw again when the cursor is in it. */
function inlineChemLivePreview() {
	const build = (view: EditorView): DecorationSet => {
		const builder = new RangeSetBuilder<Decoration>();
		if (!view.state.field(editorLivePreviewField, false)) return builder.finish();
		const tree = syntaxTree(view.state);
		const sel = view.state.selection.ranges;
		for (const { from, to } of view.visibleRanges) {
			tree.iterate({
				from,
				to,
				enter: (node) => {
					if (node.name !== "inline-code") return;
					const body = inlineChemBody(view.state.doc.sliceString(node.from, node.to));
					if (body === null) return;
					const open = tree.resolveInner(node.from, -1);
					const close = tree.resolveInner(node.to, 1);
					if (!/formatting-code/.test(open.name) || !/formatting-code/.test(close.name)) return;
					const start = open.from;
					const end = close.to;
					if (sel.some((r) => r.from <= end && r.to >= start)) return;
					builder.add(start, end, Decoration.replace({ widget: new InlineChemWidget(formatChem(body)) }));
				},
			});
		}
		return builder.finish();
	};
	return ViewPlugin.fromClass(
		class {
			decorations: DecorationSet;
			constructor(view: EditorView) {
				this.decorations = build(view);
			}
			update(u: ViewUpdate) {
				if (
					u.docChanged ||
					u.viewportChanged ||
					u.selectionSet ||
					syntaxTree(u.startState) !== syntaxTree(u.state) ||
					u.startState.field(editorLivePreviewField, false) !== u.state.field(editorLivePreviewField, false)
				)
					this.decorations = build(u.view);
			}
		},
		{ decorations: (v) => v.decorations },
	);
}

export default class ChemNotesPlugin extends Plugin {
	settings!: ChemSettings;
	private statusEl: HTMLElement | null = null;

	async onload() {
		this.settings = Object.assign({}, DEFAULTS, (await this.loadData()) as Partial<ChemSettings> | null);
		setMassPrecision(this.settings.massPrecision);

		// --- Chem mode toggle -------------------------------------------------
		this.statusEl = this.addStatusBarItem();
		this.statusEl.addClass("chem-status", "mod-clickable");
		this.statusEl.setAttr("aria-label", "Toggle chem mode (auto subscripts, charges and arrows)");
		this.statusEl.onClickEvent(() => this.toggleChemMode());
		this.addRibbonIcon("flask-conical", "Toggle chem mode", () => this.toggleChemMode());
		this.refreshStatus();

		this.addCommand({
			id: "toggle-chem-mode",
			name: "Toggle chem mode (live subscripts, charges, arrows)",
			callback: () => this.toggleChemMode(),
		});

		// --- Live typing ------------------------------------------------------
		this.registerEditorExtension(EditorView.inputHandler.of((view, from, to, text) => this.handleInput(view, from, to, text)));

		// --- Noble-gas shorthand: click [Ar] to open argon in the periodic table --
		this.registerEditorExtension(this.nobleGasLinks());

		// --- Editing commands -------------------------------------------------
		this.addCommand({
			id: "format-selection",
			name: "Format selection (or line) as chemistry",
			editorCallback: (editor) => this.transformSelectionOrLine(editor, formatChem),
		});
		this.addCommand({
			id: "unformat-selection",
			name: "Convert selection (or line) back to plain text",
			editorCallback: (editor) => this.transformSelectionOrLine(editor, unformatChem),
		});
		this.addCommand({
			id: "toggle-subscript",
			name: "Toggle subscript on selection",
			editorCallback: (editor) =>
				this.transformSelection(editor, (s) => ([...s].every((c) => isSubChar(c) || /\s/.test(c)) ? fromSub(s) : toSub(s))),
		});
		this.addCommand({
			id: "toggle-superscript",
			name: "Toggle superscript on selection",
			editorCallback: (editor) =>
				this.transformSelection(editor, (s) => ([...s].every((c) => isSupChar(c) || /\s/.test(c)) ? fromSup(s) : toSup(s))),
		});
		this.addCommand({
			id: "balance-equation",
			name: "Balance equation (selection or current line)",
			editorCallback: (editor) => this.balanceCommand(editor),
		});
		this.addCommand({
			id: "molar-mass",
			name: "Molar mass of selected formula",
			editorCallback: (editor) => this.molarMassCommand(editor),
		});
		this.addCommand({
			id: "insert-arrow",
			name: "Insert reaction arrow →",
			editorCallback: (editor) => editor.replaceSelection(" → "),
		});
		this.addCommand({
			id: "insert-equilibrium",
			name: "Insert equilibrium arrow ⇌",
			editorCallback: (editor) => editor.replaceSelection(" ⇌ "),
		});

		// --- Symbol quick-insert (;delta, ;Ksp, ;NA ...) -----------------------
		this.registerEditorSuggest(new SnippetSuggest(this.app, this));
		this.registerEditorSuggest(
			new ConfigSuggest(
				this.app,
				() => this.settings.snippetTrigger,
				() => this.settings.configShorthand,
			),
		);

		// --- Chemistry tools ------------------------------------------------------
		this.addCommand({
			id: "stoichiometry",
			name: "Stoichiometry helper (equation on current line)",
			editorCallback: (editor) => this.stoichCommand(editor),
		});
		this.addCommand({
			id: "electron-config",
			name: "Electron configuration of selected element or ion",
			editorCallback: (editor) => this.configCommand(editor),
		});
		this.addCommand({
			id: "periodic-table",
			name: "Open periodic table",
			callback: () => this.openPeriodicTable(),
		});
		this.addRibbonIcon("table-2", "Periodic table", () => this.openPeriodicTable());
		this.addCommand({
			id: "formula-name",
			name: "Convert formula ⇄ name",
			editorCallback: (editor) => new NameModal(this.app, editor.getSelection().trim(), this.insertActions(editor)).open(),
		});
		this.addCommand({
			id: "sig-fig-calculator",
			name: "Units & significant figures calculator",
			editorCallback: (editor) => new SigFigModal(this.app, editor.getSelection().trim(), this.insertActions(editor)).open(),
		});
		this.addCommand({
			id: "insert-constant",
			name: "Insert a physical constant",
			editorCallback: (editor) => new ConstantsModal(this.app, (text) => editor.replaceSelection(text)).open(),
		});
		this.addCommand({
			id: "count-sig-figs",
			name: "Count significant figures in selection",
			editorCallback: (editor) => {
				const sel = editor.getSelection().trim();
				if (!sel) return void new Notice("Select a number first");
				try {
					const r = calculate(sel);
					new Notice(r.kind === "count" ? `${sel}: ${r.answer}` : `${r.answer}${r.sigFigs ? ` (${r.sigFigs} sig figs)` : ""}`);
				} catch (e) {
					new Notice(e instanceof ChemError ? e.message : (e as Error).message, 6000);
				}
			},
		});

		// --- Rendering: ```chem blocks and `ce: ...` inline code ----------------
		// Obsidian matches the fence language case-sensitively, so ```Chem would
		// otherwise fall through to a plain grey code box.
		for (const lang of CHEM_FENCE_LANGS) {
			this.registerMarkdownCodeBlockProcessor(lang, (source, el) => renderChemBlock(source, el, this.settings.calcBlocks));
		}
		// Reading view
		this.registerMarkdownPostProcessor((el) => {
			el.querySelectorAll("code").forEach((code) => {
				if (code.parentElement?.tagName === "PRE") return;
				const body = inlineChemBody(code.textContent ?? "");
				if (body === null) return;
				const span = createSpan({ cls: "chem-inline", text: formatChem(body) });
				code.replaceWith(span);
			});
		});
		// Live Preview (post-processors only run in Reading view)
		this.registerEditorExtension(inlineChemLivePreview());

		this.registerMarkdownPostProcessor((el) => this.linkNobleGasesInReadingView(el));

		this.addSettingTab(new ChemSettingTab(this.app, this));
	}

	/** Editor side: mark [He]…[Og] in configs and open the periodic table on click. */
	private nobleGasLinks() {
		const decorator = new MatchDecorator({
			regexp: NOBLE_RE,
			decorate: (add, from, to, m) =>
				add(
					from + m[1].length,
					to,
					Decoration.mark({
						class: "chem-noble-link",
						attributes: { "aria-label": `Open ${ELEMENT_BY_SYMBOL[m[2]]?.name ?? m[2]} in the periodic table` },
					}),
				),
		});
		const marks = ViewPlugin.fromClass(
			class {
				decorations: DecorationSet;
				constructor(view: EditorView) {
					this.decorations = decorator.createDeco(view);
				}
				update(u: ViewUpdate) {
					this.decorations = decorator.updateDeco(u, this.decorations);
				}
			},
			{ decorations: (v) => v.decorations },
		);
		// Find the noble gas under a click, or null. Live Preview opens on a plain
		// click (like a link); Source mode needs Ctrl/Cmd-click so you can still edit.
		const symbolAt = (ev: MouseEvent, view: EditorView): string | null => {
			if (ev.button !== 0 || ev.shiftKey || ev.altKey) return null;
			const mark = (ev.target as HTMLElement | null)?.closest?.(".chem-noble-link");
			if (!mark) return null;
			const livePreview = view.state.field(editorLivePreviewField, false) ?? false;
			if (!livePreview && !(ev.ctrlKey || ev.metaKey)) return null;
			const pos = view.posAtDOM(mark);
			const line = view.state.doc.lineAt(pos);
			const off = pos - line.from;
			for (const m of nobleMatches(line.text)) if (m.from <= off && off < m.to) return m.symbol;
			return null;
		};
		const handlers = EditorView.domEventHandlers({
			mousedown: (ev, view) => {
				const sym = symbolAt(ev, view);
				if (!sym) return false;
				ev.preventDefault();
				this.openPeriodicTable(sym);
				return true;
			},
			click: (ev, view) => {
				if (!symbolAt(ev, view)) return false;
				ev.preventDefault();
				return true;
			},
		});
		return [marks, Prec.highest(handlers)];
	}

	/** Reading view: turn [Ar] in rendered text into a clickable element. */
	private linkNobleGasesInReadingView(root: HTMLElement) {
		const walker = activeDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
		const hits: Text[] = [];
		for (let n = walker.nextNode(); n; n = walker.nextNode()) {
			const t = n as Text;
			if (t.parentElement?.closest("code, pre, a, .chem-noble-link")) continue;
			if (nobleMatches(t.data).length) hits.push(t);
		}
		for (const t of hits) {
			const frag = createFragment();
			let last = 0;
			for (const m of nobleMatches(t.data)) {
				frag.append(t.data.slice(last, m.from));
				const sym = m.symbol;
				const span = createSpan({ cls: "chem-noble-link", text: m.text });
				span.setAttr("aria-label", `Open ${ELEMENT_BY_SYMBOL[sym]?.name ?? sym} in the periodic table`);
				span.setAttr("role", "link");
				span.setAttr("tabindex", "0");
				span.addEventListener("click", (ev) => {
					ev.preventDefault();
					this.openPeriodicTable(sym);
				});
				span.addEventListener("keydown", (ev) => {
					if (ev.key === "Enter") this.openPeriodicTable(sym);
				});
				frag.append(span);
				last = m.to;
			}
			frag.append(t.data.slice(last));
			t.replaceWith(frag);
		}
	}

	async saveSettings() {
		await this.saveData(this.settings);
	}

	async toggleChemMode() {
		this.settings.chemMode = !this.settings.chemMode;
		await this.saveSettings();
		this.refreshStatus();
		new Notice(`Chem mode ${this.settings.chemMode ? "on: H2O → H₂O as you type" : "off"}`);
	}

	refreshStatus() {
		if (!this.statusEl) return;
		this.statusEl.setText(this.settings.chemMode ? "Chem: on" : "Chem: off");
		this.statusEl.toggleClass("is-active", this.settings.chemMode);
	}

	// -----------------------------------------------------------------------
	// Live conversion while typing
	// -----------------------------------------------------------------------

	private handleInput(view: EditorView, from: number, to: number, text: string): boolean {
		const s = this.settings;
		if (!s.chemMode || from !== to || text.length !== 1) return false;
		if (view.composing) return false;
		if (this.inCodeOrMath(view, from)) return false;
		if (this.inConfigQuery(view, from)) return false;

		const doc = view.state.doc;
		const before = doc.sliceString(Math.max(0, from - 24), from);
		const res = liveConvert(before, text, s);
		if (!res) return false;
		const start = from - res.back;
		view.dispatch({
			changes: { from: start, to, insert: res.insert },
			selection: { anchor: start + res.insert.length },
			userEvent: "input.type",
		});
		return true;
	}

	/** Leave ";config Fe3+" alone so the configuration menu keeps matching. */
	private inConfigQuery(view: EditorView, pos: number): boolean {
		const t = this.settings.snippetTrigger;
		if (!t) return false;
		const line = view.state.doc.lineAt(pos);
		const before = line.text.slice(0, pos - line.from);
		const esc = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		return new RegExp(`(?:^|[\\s(])${esc}config\\s+\\S*$`).test(before);
	}

	private inCodeOrMath(view: EditorView, pos: number): boolean {
		try {
			for (let node: SyntaxNode | null = syntaxTree(view.state).resolveInner(pos, -1); node; node = node.parent) {
				if (/code|math|frontmatter|url|link/i.test(node.name)) return true;
			}
		} catch {
			/* no syntax tree yet */
		}
		// Fallback for inline $math$ and `code` on the current line
		const line = view.state.doc.lineAt(pos);
		const before = line.text.slice(0, pos - line.from);
		const count = (ch: string) => before.split(ch).length - 1;
		return count("`") % 2 === 1 || count("$") % 2 === 1;
	}

	// -----------------------------------------------------------------------
	// Commands
	// -----------------------------------------------------------------------

	private transformSelection(editor: Editor, fn: (s: string) => string) {
		const sel = editor.getSelection();
		if (!sel) {
			new Notice("Select some text first");
			return;
		}
		editor.replaceSelection(fn(sel));
	}

	private transformSelectionOrLine(editor: Editor, fn: (s: string) => string) {
		if (editor.somethingSelected()) {
			editor.replaceSelection(fn(editor.getSelection()));
			return;
		}
		const line = editor.getCursor().line;
		const text = editor.getLine(line);
		editor.replaceRange(fn(text), { line, ch: 0 }, { line, ch: text.length });
	}

	private balanceCommand(editor: Editor) {
		let from: EditorPosition;
		let to: EditorPosition;
		let text: string;
		if (editor.somethingSelected()) {
			from = editor.getCursor("from");
			to = editor.getCursor("to");
			text = editor.getSelection();
		} else {
			const line = editor.getCursor().line;
			const full = editor.getLine(line);
			// Keep any list bullet / leading text before the equation, e.g. "- " or "1. "
			const lead = /^(\s*(?:[-*+]|\d+\.)\s+)?/.exec(full)?.[0] ?? "";
			from = { line, ch: lead.length };
			to = { line, ch: full.length };
			text = full.slice(lead.length);
		}
		try {
			const res = balance(text);
			editor.replaceRange(res.text, from, to);
			new Notice([`Balanced: ${res.text}`, ...res.notes].join("\n"), res.notes.length ? 8000 : undefined);
		} catch (e) {
			new Notice(e instanceof ChemError ? e.message : `Couldn't balance: ${(e as Error).message}`, 6000);
		}
	}

	private molarMassCommand(editor: Editor) {
		const sel = editor.getSelection().trim();
		const word = sel || this.formulaAtCursor(editor);
		if (!word) {
			new Notice("Select a formula (like H2SO4) first");
			return;
		}
		try {
			const res = molarMass(word);
			new MolarMassModal(this.app, res, this.settings.massDecimals, (insert) => {
				const to = editor.somethingSelected() ? editor.getCursor("to") : editor.getCursor();
				editor.replaceRange(insert, to);
			}).open();
		} catch (e) {
			new Notice(e instanceof ChemError ? e.message : (e as Error).message, 6000);
		}
	}

	private stoichCommand(editor: Editor) {
		let text: string;
		let insertLine: number;
		if (editor.somethingSelected()) {
			text = editor.getSelection();
			insertLine = editor.getCursor("to").line;
		} else {
			insertLine = editor.getCursor().line;
			text = editor.getLine(insertLine).replace(/^\s*(?:[-*+]|\d+\.)\s+/, "");
		}
		new StoichModal(this.app, text, (md) => {
			const end = { line: insertLine, ch: editor.getLine(insertLine).length };
			editor.replaceRange("\n\n" + md + "\n", end);
		}).open();
	}

	private configCommand(editor: Editor) {
		const sel = editor.getSelection().trim();
		let target = sel;
		let insertAt: EditorPosition | null = editor.somethingSelected() ? editor.getCursor("to") : null;
		if (!target) {
			const cur = editor.getCursor();
			const line = editor.getLine(cur.line);
			const re = /[A-Z][a-z]?(?:\^?\d*[+-]|[⁰¹²³⁴⁵⁶⁷⁸⁹]*[⁺⁻])?/g;
			let m: RegExpExecArray | null;
			while ((m = re.exec(line)))
				if (m.index <= cur.ch && cur.ch <= m.index + m[0].length) {
					target = m[0];
					insertAt = { line: cur.line, ch: m.index + m[0].length };
				}
		}
		if (!target) {
			new Notice("Select an element or ion, like Fe or Fe3+");
			return;
		}
		try {
			const r = electronConfig(target);
			const cfg = this.settings.configShorthand ? r.short : r.full;
			editor.replaceRange(`: ${cfg}`, insertAt ?? editor.getCursor());
		} catch (e) {
			new Notice(e instanceof ChemError ? e.message : (e as Error).message, 6000);
		}
	}

	openPeriodicTable(symbol?: string) {
		const editor = this.app.workspace.activeEditor?.editor ?? null;
		new PeriodicTableModal(
			this.app,
			editor ? (text) => editor.replaceSelection(text) : null,
			this.settings.configShorthand,
			symbol,
		).open();
	}

	private insertActions(editor: Editor): InsertActions {
		return {
			hasSelection: editor.somethingSelected(),
			replace: (text) => editor.replaceSelection(text),
			after: (text) => {
				const to = editor.getCursor("to");
				editor.replaceRange(text, to);
				editor.setCursor({ line: to.line, ch: to.ch + text.length });
			},
		};
	}

	private formulaAtCursor(editor: Editor): string {
		const cur = editor.getCursor();
		const line = editor.getLine(cur.line);
		const re = /[A-Z([][A-Za-z0-9()[\]·*₀-₉]*/g;
		let m: RegExpExecArray | null;
		while ((m = re.exec(line))) {
			if (m.index <= cur.ch && cur.ch <= m.index + m[0].length) return m[0];
		}
		return "";
	}
}

// ---------------------------------------------------------------------------
// Molar mass modal
// ---------------------------------------------------------------------------

class MolarMassModal extends Modal {
	constructor(
		app: App,
		private res: ReturnType<typeof molarMass>,
		private decimals: number,
		private onInsert: (text: string) => void,
	) {
		super(app);
	}
	onOpen() {
		const { contentEl, res } = this;
		const d = this.decimals;
		this.titleEl.setText(`Molar mass of ${res.formula}`);
		const table = contentEl.createEl("table", { cls: "chem-mass-table" });
		const head = table.createEl("tr");
		["Element", "Count", "Atomic mass", "Subtotal", "Mass %"].forEach((h) => head.createEl("th", { text: h }));
		for (const r of res.breakdown) {
			const tr = table.createEl("tr");
			tr.createEl("td", { text: r.element });
			tr.createEl("td", { text: String(r.count) });
			tr.createEl("td", { text: String(r.mass) });
			tr.createEl("td", { text: r.subtotal.toFixed(d) });
			tr.createEl("td", { text: r.percent.toFixed(1) + "%" });
		}
		const total = res.total.toFixed(d);
		contentEl.createEl("p", { cls: "chem-mass-total", text: `Total: ${total} g/mol` });
		if (res.note) contentEl.createEl("p", { cls: "chem-note", text: res.note });
		new Setting(contentEl)
			.addButton((b) =>
				b
					.setButtonText("Insert “(M = … g/mol)”")
					.setCta()
					.onClick(() => {
						this.onInsert(` (M = ${total} g/mol)`);
						this.close();
					}),
			)
			.addButton((b) =>
				b.setButtonText("Copy value").onClick(async () => {
					await navigator.clipboard.writeText(total);
					new Notice("Copied");
				}),
			);
	}
	onClose() {
		this.contentEl.empty();
	}
}

// ---------------------------------------------------------------------------
// Symbol quick-insert popup
// ---------------------------------------------------------------------------

class SnippetSuggest extends EditorSuggest<Snippet> {
	constructor(app: App, private plugin: ChemNotesPlugin) {
		super(app);
		this.limit = 12;
		this.setInstructions([
			{ command: "↑↓", purpose: "choose" },
			{ command: "↵", purpose: "insert" },
			{ command: "esc", purpose: "dismiss" },
		]);
	}

	onTrigger(cursor: EditorPosition, editor: Editor, _file: TFile | null): EditorSuggestTriggerInfo | null {
		const t = this.plugin.settings.snippetTrigger;
		if (!t) return null;
		const before = editor.getLine(cursor.line).slice(0, cursor.ch);
		const esc = t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const m = new RegExp(`(?:^|[\\s(])(${esc}([A-Za-z]*))$`).exec(before);
		if (!m) return null;
		return { start: { line: cursor.line, ch: cursor.ch - m[1].length }, end: cursor, query: m[2] };
	}

	getSuggestions(ctx: EditorSuggestContext): Snippet[] {
		const q = ctx.query.toLowerCase();
		if (!q) return SNIPPETS;
		const exact = SNIPPETS.filter((s) => s.key.toLowerCase() === q);
		const starts = SNIPPETS.filter((s) => s.key.toLowerCase().startsWith(q) && !exact.includes(s));
		const inDesc = SNIPPETS.filter((s) => s.desc.toLowerCase().includes(q) && !exact.includes(s) && !starts.includes(s));
		return [...exact, ...starts, ...inDesc];
	}

	renderSuggestion(s: Snippet, el: HTMLElement) {
		el.addClass("chem-suggest");
		el.createSpan({ cls: "chem-suggest-insert", text: s.insert });
		el.createSpan({ cls: "chem-suggest-key", text: this.plugin.settings.snippetTrigger + s.key });
		el.createSpan({ cls: "chem-suggest-desc", text: s.desc });
	}

	selectSuggestion(s: Snippet) {
		const ctx = this.context;
		if (!ctx) return;
		ctx.editor.replaceRange(s.insert, ctx.start, ctx.end);
		ctx.editor.setCursor({ line: ctx.start.line, ch: ctx.start.ch + s.insert.length });
	}
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

type SettingKey = keyof ChemSettings;
type ChemSettingDef = SettingDefinition<SettingKey> & { control: SettingControl<SettingKey> };

class ChemSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: ChemNotesPlugin) {
		super(app, plugin);
	}

	/** One list of settings, used by both the declarative API (Obsidian 1.13+,
	 * which makes them searchable) and display() (older versions). */
	private definitions(): ChemSettingDef[] {
		return [
			{
				name: "Chem mode",
				desc: "Convert formulas as you type. Also toggled from the status bar, the flask icon, or the command palette.",
				control: { type: "toggle", key: "chemMode" },
			},
			{
				name: "Automatic subscripts",
				desc: "A digit typed right after a letter or ) becomes a subscript: H2O → H₂O. Coefficients like 2H₂ stay normal.",
				aliases: ["subscript"],
				control: { type: "toggle", key: "liveSubscripts" },
			},
			{
				name: "Caret superscripts",
				desc: "Type ^ then a charge or exponent: Fe^3+ → Fe³⁺, 10^-4 → 10⁻⁴.",
				aliases: ["superscript", "charge"],
				control: { type: "toggle", key: "liveSuperscripts" },
			},
			{
				name: "Arrows",
				desc: "-> becomes →, <=> becomes ⇌, <-> becomes ↔.",
				aliases: ["reaction arrow", "equilibrium"],
				control: { type: "toggle", key: "liveArrows" },
			},
			{
				name: "Symbol menu trigger",
				desc: "Type this then a name to insert symbols and constants, e.g. ;delta → Δ, ;Ksp → Kₛₚ, ;NA → Avogadro's number. Leave empty to turn off.",
				aliases: ["snippet", "constants"],
				control: { type: "text", key: "snippetTrigger" },
			},
			{
				name: "Noble-gas shorthand for electron configurations",
				desc: "On: [Ar]4s²3d⁶. Off: 1s²2s²2p⁶3s²3p⁶4s²3d⁶. The ;config menu always offers both.",
				aliases: ["electron configuration"],
				control: { type: "toggle", key: "configShorthand" },
			},
			{
				name: "Atomic masses",
				desc: "Standard uses full IUPAC values (S = 32.06, O = 15.999). Textbook rounds to two decimals (O = 16.00, H = 1.008), like the periodic tables in most courses and exams.",
				aliases: ["molar mass", "IUPAC", "textbook"],
				control: {
					type: "dropdown",
					key: "massPrecision",
					options: { standard: "Standard (IUPAC)", textbook: "Textbook (2 decimals)" },
				},
			},
			{
				name: "Calculation blocks",
				desc: "A ```chem block with a reaction and amounts (like H2 = 5.0 g) shows the full stoichiometry: moles, limiting reactant, yield, leftovers and worked steps. Off: chem blocks only format text.",
				aliases: ["stoichiometry", "limiting reactant", "percent yield", "code block"],
				control: { type: "toggle", key: "calcBlocks" },
			},
			{
				name: "Molar mass decimal places",
				aliases: ["rounding"],
				control: { type: "slider", key: "massDecimals", min: 0, max: 4, step: 1 },
			},
		];
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return this.definitions();
	}

	getControlValue(key: string): unknown {
		return this.plugin.settings[key as SettingKey];
	}

	async setControlValue(key: string, value: unknown): Promise<void> {
		const p = this.plugin;
		switch (key as SettingKey) {
			case "snippetTrigger":
				p.settings.snippetTrigger = String(value).trim();
				break;
			case "massPrecision":
				p.settings.massPrecision = value as MassPrecision;
				setMassPrecision(p.settings.massPrecision);
				break;
			case "massDecimals":
				p.settings.massDecimals = Number(value);
				break;
			default:
				(p.settings as unknown as Record<string, unknown>)[key] = value;
		}
		await p.saveSettings();
		p.refreshStatus();
	}

	/** Obsidian before 1.13: build the same settings by hand. */
	display() {
		const { containerEl } = this;
		containerEl.empty();
		for (const def of this.definitions()) {
			const setting = new Setting(containerEl).setName(def.name);
			if (typeof def.desc === "string") setting.setDesc(def.desc);
			const c = def.control;
			const value = this.getControlValue(c.key);
			const set = (v: unknown) => this.setControlValue(c.key, v);
			switch (c.type) {
				case "toggle":
					setting.addToggle((t) => t.setValue(Boolean(value)).onChange(set));
					break;
				case "text":
					setting.addText((t) => t.setValue(String(value)).onChange(set));
					break;
				case "dropdown":
					setting.addDropdown((d) => d.addOptions(c.options).setValue(String(value)).onChange(set));
					break;
				case "slider":
					setting.addSlider((s) => s.setLimits(c.min, c.max, c.step).setValue(Number(value)).onChange(set));
					break;
			}
		}
	}
}
