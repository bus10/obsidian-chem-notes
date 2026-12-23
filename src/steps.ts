// A worked calculation, independent of any UI: what was given, each step with its
// formula, substitution and result, the final answers and how they were rounded.
// Calculators build one; the block renderer and "copy as Markdown" read it.

export interface Step {
	/** Short heading, e.g. "Moles of H₂". */
	title: string;
	/** The general relation, e.g. "n = m ÷ M". */
	formula?: string;
	/** The relation with numbers in it, ending in the unrounded result. */
	work: string[];
	/** Extra context, e.g. "O₂ gives the least reaction, so it runs out first". */
	note?: string;
}

export interface Explanation {
	given: string[];
	steps: Step[];
	answers: string[];
	/** Why the answers have the sig figs they have. */
	sigFigs?: string;
}

/**
 * Show an intermediate value: unrounded in the calculation, but displayed with two
 * guard digits beyond the answer's sig figs so readers can follow along.
 */
export function guard(x: number, sf: number): string {
	if (!isFinite(x)) return String(x);
	if (x === 0) return "0";
	const digits = Math.min(15, Math.max(3, sf + 2));
	const e = Math.floor(Math.log10(Math.abs(x)));
	if (e >= 6 || e >= digits || e <= -4) {
		const [m, ex] = x.toExponential(digits - 1).split("e");
		return `${m} × 10${superscript(parseInt(ex, 10))}`;
	}
	return x.toPrecision(digits);
}

/** A molar mass as calculated from the table (exact for this purpose), up to 4 decimals. */
export const exactMass = (x: number) => String(Number(x.toFixed(4)));

const SUP = "⁰¹²³⁴⁵⁶⁷⁸⁹";
function superscript(n: number): string {
	return [...String(n)].map((c) => (c === "-" ? "⁻" : SUP[Number(c)])).join("");
}

/** Markdown version of an explanation, for pasting into a note. */
export function explanationMarkdown(e: Explanation): string {
	const out: string[] = [];
	if (e.given.length) out.push("**Given**", "", ...e.given.map((g) => `- ${g}`), "");
	e.steps.forEach((s, i) => {
		out.push(`**${i + 1}. ${s.title}**`, "");
		if (s.formula) out.push(`- ${s.formula}`);
		for (const w of s.work) out.push(`- ${w}`);
		if (s.note) out.push(`- ${s.note}`);
		out.push("");
	});
	if (e.answers.length) out.push("**Answer**", "", ...e.answers.map((a) => `- ${a}`), "");
	if (e.sigFigs) out.push(`*${e.sigFigs}*`, "");
	return out.join("\n").trimEnd();
}
