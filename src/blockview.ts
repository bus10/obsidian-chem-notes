import { Notice, setIcon } from "obsidian";
import { formatChem } from "./chem";
import { BlockIssue, StoichBlockResult, detectBlockType, splitLines, stoichBlock, stoichBlockMarkdown } from "./calcblock";
import { formatSig } from "./stoich";
import { exactMass } from "./steps";

// Rendering for ```chem blocks. Plain blocks show formatted lines, as they always
// have; blocks with a reaction and amounts show a worked calculation.

export function renderChemBlock(source: string, el: HTMLElement, calculations: boolean): void {
	const type = calculations ? detectBlockType(source) : null;
	if (type === stoichBlock) {
		const { result, issues } = stoichBlock.run(splitLines(source));
		if (result) return renderStoich(el, result, issues);
		renderPlain(el, source, issues);
		return;
	}
	renderPlain(el, source, []);
}

function renderPlain(el: HTMLElement, source: string, issues: BlockIssue[]): void {
	const box = el.createDiv({ cls: "chem-block" });
	splitLines(source).forEach((line, i) => {
		box.createDiv({ cls: "chem-line", text: formatChem(line) || "\u00a0" });
		for (const issue of issues.filter((x) => x.line === i)) renderIssue(box, issue);
	});
	for (const issue of issues.filter((x) => x.line === null)) renderIssue(box, issue);
}

function renderIssue(parent: HTMLElement, issue: BlockIssue, withLine = false): void {
	const div = parent.createDiv({ cls: `chem-calc-issue mod-${issue.level}` });
	div.setAttr("role", issue.level === "error" ? "alert" : "note");
	div.setText((withLine && issue.line !== null ? `Line ${issue.line + 1}: ` : "") + issue.message);
}

function renderStoich(el: HTMLElement, r: StoichBlockResult, issues: BlockIssue[]): void {
	const f = (x: number | null) => (x === null ? "–" : formatSig(x, r.sigFigs));
	const box = el.createDiv({ cls: "chem-calc" });

	const header = box.createDiv({ cls: "chem-calc-header" });
	header.createDiv({ cls: "chem-calc-eq", text: r.equation });
	const copy = header.createEl("button", { cls: "clickable-icon chem-calc-copy", attr: { "aria-label": "Copy as Markdown", type: "button" } });
	setIcon(copy, "copy");
	copy.addEventListener("click", () => {
		navigator.clipboard.writeText(stoichBlockMarkdown(r)).then(
			() => new Notice("Calculation copied as Markdown"),
			() => new Notice("Couldn't copy to the clipboard"),
		);
	});

	for (const issue of issues) renderIssue(box, issue, true);

	const wrap = box.createDiv({ cls: "chem-calc-table-wrap" });
	const table = wrap.createEl("table", { cls: "chem-calc-table" });
	const head = table.createEl("thead").createEl("tr");
	for (const h of ["Substance", "M (g/mol)", "Given", "Moles", "Reacts / forms", "Left over"]) head.createEl("th", { text: h, attr: { scope: "col" } });
	const body = table.createEl("tbody");
	for (const row of r.rows) {
		const tr = body.createEl("tr", { cls: row.limiting ? "is-limiting" : "" });
		const name = tr.createEl("th", { attr: { scope: "row" } });
		name.createSpan({ text: row.label });
		if (row.limiting) name.createSpan({ cls: "chem-calc-tag", text: "limiting" });
		tr.createEl("td", { text: row.molarMass === null ? "–" : exactMass(row.molarMass) });
		tr.createEl("td", { text: row.given ?? "" });
		tr.createEl("td", { text: row.givenMol === null ? "" : `${f(row.givenMol)} mol` });
		tr.createEl("td", { text: row.changeG === null ? `${f(row.changeMol)} mol` : `${f(row.changeG)} g` });
		tr.createEl("td", { text: row.leftoverMol === null ? "" : row.leftoverG === null ? `${f(row.leftoverMol)} mol` : `${f(row.leftoverG)} g` });
	}

	const summary = box.createEl("ul", { cls: "chem-calc-summary" });
	for (const a of r.explanation.answers) summary.createEl("li", { text: a });

	const details = box.createEl("details", { cls: "chem-calc-steps" });
	details.createEl("summary", { text: "Show steps" });
	const ol = details.createEl("ol");
	for (const s of r.explanation.steps) {
		const li = ol.createEl("li");
		li.createDiv({ cls: "chem-calc-step-title", text: s.title });
		if (s.formula) li.createDiv({ cls: "chem-calc-step-formula", text: s.formula });
		for (const w of s.work) li.createDiv({ cls: "chem-calc-step-work", text: w });
		if (s.note) li.createDiv({ cls: "chem-calc-step-note", text: s.note });
	}
	if (r.explanation.sigFigs) details.createEl("p", { cls: "chem-muted", text: r.explanation.sigFigs });
}
