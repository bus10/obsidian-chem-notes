import { ChemError } from "./chem";
import { Explanation, explanationMarkdown } from "./steps";
import { formatSig } from "./stoich";
import { literal, parseUnit, roundPlace } from "./units";

// Shared pieces for calculation blocks: the block-type interface, measured values
// that carry their precision, "name = value unit" lines, and a common result shape
// for formula-style blocks (dilution, gas laws, solutions).

export interface BlockIssue {
	/** 0-based line in the block, or null for the block as a whole. */
	line: number | null;
	message: string;
	/** "error" stops the calculation; "warning" doesn't. */
	level: "error" | "warning";
}

export interface BlockType<R> {
	id: string;
	/** Does this type handle the block? Cheap, no calculation. */
	detect(lines: string[]): boolean;
	run(lines: string[]): { result: R | null; issues: BlockIssue[] };
}

/** A reaction arrow. Test for it before "=", because "<=>" has one in it. */
export const REACTION_ARROW = /<=>|<->|-->|->|⇌|↔|→|⟶/;

export const isBlank = (line: string) => !line.trim() || /^\s*(%%|\/\/)/.test(line);
export const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------------------------------------------------------------------------
// Measured values
// ---------------------------------------------------------------------------

/**
 * A value with its precision: sf for × and ÷, lsd (power of ten of the last
 * significant digit) for + and −. Exact values have sf = Infinity.
 */
export interface Measured {
	v: number;
	sf: number;
	lsd: number;
}

const mag = (x: number) => (x === 0 ? 0 : Math.floor(Math.log10(Math.abs(x))));
const bySf = (v: number, sf: number): Measured => ({ v, sf, lsd: isFinite(sf) ? mag(v) - sf + 1 : -Infinity });
const byLsd = (v: number, lsd: number): Measured => ({ v, lsd, sf: isFinite(lsd) ? Math.max(1, mag(v) - lsd + 1) : Infinity });

export const exactly = (v: number): Measured => ({ v, sf: Infinity, lsd: -Infinity });

/** A number as typed: "25.0" is 3 sig figs. */
export function measured(text: string): Measured {
	const l = literal(text);
	return { v: l.v, sf: l.sf, lsd: l.lsd };
}

export const times = (...xs: Measured[]): Measured =>
	bySf(
		xs.reduce((p, x) => p * x.v, 1),
		Math.min(...xs.map((x) => x.sf)),
	);
export const over = (a: Measured, b: Measured): Measured => {
	if (b.v === 0) throw new ChemError("Can't divide by zero");
	return bySf(a.v / b.v, Math.min(a.sf, b.sf));
};
export const plus = (a: Measured, b: Measured): Measured => byLsd(a.v + b.v, Math.max(a.lsd, b.lsd));
export const minus = (a: Measured, b: Measured): Measured => byLsd(a.v - b.v, Math.max(a.lsd, b.lsd));
/** Multiply by an exact factor, such as a unit conversion. */
export const scale = (a: Measured, k: number): Measured => bySf(a.v * k, a.sf);

/** Rounded to its own precision. */
export const fmt = (m: Measured, sf = m.sf): string => (isFinite(sf) ? formatSig(m.v, sf) : String(Number(m.v.toPrecision(10))));

// ---------------------------------------------------------------------------
// Temperatures
// ---------------------------------------------------------------------------

export type TempUnit = "K" | "°C" | "°F";

/** "C", "degC", "℃" and "°C" all mean degrees Celsius when a temperature is expected. */
export function tempUnit(text: string): TempUnit | null {
	const t = text.trim().replace(/^deg\s?|^o(?=[CF]$)/, "°").replace("℃", "°C").replace("℉", "°F");
	if (t === "K") return "K";
	if (t === "°C" || t === "C" || t === "° C") return "°C";
	if (t === "°F" || t === "F" || t === "° F") return "°F";
	return null;
}

/** A temperature reading in kelvin. The offsets are exact, so decimal places carry over. */
export function toKelvin(m: Measured, unit: TempUnit): Measured {
	if (unit === "K") return m;
	const k = unit === "°C" ? m.v + 273.15 : (m.v - 32) * (5 / 9) + 273.15;
	return byLsd(k, m.lsd);
}

/** A kelvin value written in the unit asked for, rounded to sf in kelvin. */
export function fromKelvin(k: Measured, unit: TempUnit, sf = k.sf): string {
	if (unit === "K") return fmt(k, sf);
	const lsd = mag(k.v) - sf + 1;
	const v = unit === "°C" ? k.v - 273.15 : (k.v - 273.15) * (9 / 5) + 32;
	return roundPlace(v, lsd);
}

export const kelvinValue = (k: number, unit: TempUnit) => (unit === "K" ? k : unit === "°C" ? k - 273.15 : (k - 273.15) * (9 / 5) + 32);

// ---------------------------------------------------------------------------
// "name = value unit" lines
// ---------------------------------------------------------------------------

export const NUM = String.raw`[+\-−]?(?:\d+\.?\d*|\.\d+)(?:\s*[eE][+\-−]?\d+|\s*[x×*·]\s*10\s*(?:\^\s*[+\-−]?\d+|[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+))?`;
const NUM_START = new RegExp(`^(${NUM})\\s*(.*)$`);

export interface Assignment {
	line: number;
	/** Name as typed, trimmed. */
	name: string;
	/** "?" (optionally followed by a unit) marks the value to find. */
	unknown: boolean;
	value: Measured | null;
	/** The number as typed. */
	numText: string;
	/** Everything after the number (or after "?"): unit and maybe a formula. */
	rest: string;
}

/** Split "name = rhs"; null if the line isn't an assignment. */
export function splitAssignment(text: string): { name: string; rhs: string } | null {
	const m = /^\s*([^=]+?)\s*=\s*(.*?)\s*$/.exec(text);
	return m ? { name: m[1], rhs: m[2] } : null;
}

export function readAssignment(line: number, text: string): Assignment | null {
	const a = splitAssignment(text);
	if (!a) return null;
	const q = /^\?\s*(.*)$/.exec(a.rhs);
	if (q) return { line, name: a.name, unknown: true, value: null, numText: "?", rest: q[1].trim() };
	const m = NUM_START.exec(a.rhs);
	if (!m) throw new ChemError(`Write a number and a unit after "=", or ? for the value to find`);
	const numText = m[1].replace(/−/g, "-");
	return { line, name: a.name, unknown: false, value: measured(numText), numText: m[1].trim(), rest: m[2].trim() };
}

/** Variable names: "V₁", "V_1" and "V1" are the same. */
export const normName = (name: string) => name.replace(/₁/g, "1").replace(/₂/g, "2").replace(/[_\s]/g, "");

/**
 * Read "mL", "g NaCl", "kg H2O": the longest leading run of words that parses as a
 * unit, then the rest as a formula or name.
 */
export function unitAndRest(
	text: string,
	fits: (unit: ReturnType<typeof parseUnit>, rest: string) => boolean = () => true,
): { unitText: string; unit: ReturnType<typeof parseUnit>; rest: string } {
	const words = text.trim().split(/\s+/).filter(Boolean);
	if (!words.length) throw new ChemError("Add a unit after the number");
	// "g N2" could be grams times newtons squared; prefer a split whose unit is the kind
	// of quantity expected, so a formula after the unit stays a formula.
	let first: { unitText: string; unit: ReturnType<typeof parseUnit>; rest: string } | null = null;
	for (let n = Math.min(words.length, 3); n >= 1; n--) {
		const unitText = words.slice(0, n).join(" ");
		let unit;
		try {
			unit = parseUnit(unitText);
		} catch {
			continue;
		}
		const split = { unitText, unit, rest: words.slice(n).join(" ") };
		if (fits(unit, split.rest)) return split;
		first ??= split;
	}
	if (first) return first;
	throw new ChemError(`Unknown unit "${words[0]}"`);
}

const sameDims = (a: number[], b: number[]) => a.every((x, i) => x === b[i]);
export const DIMS = {
	volume: [3, 0, 0, 0, 0, 0],
	mass: [0, 1, 0, 0, 0, 0],
	amount: [0, 0, 0, 0, 1, 0],
	pressure: [-1, 1, -2, 0, 0, 0],
	temperature: [0, 0, 0, 1, 0, 0],
	molarity: [-3, 0, 0, 0, 1, 0],
	massPerVolume: [-3, 1, 0, 0, 0, 0],
} as const;
export const hasDims = (unit: { d: number[] }, d: readonly number[]) => sameDims(unit.d, [...d]);

// ---------------------------------------------------------------------------
// Formula-style results
// ---------------------------------------------------------------------------

export interface FormulaRow {
	label: string;
	value: string;
	source: "given" | "calculated" | "constant";
}

/** A table with a column per substance, such as an ICE table. */
export interface GridTable {
	columns: string[];
	rows: { label: string; cells: string[]; calculated?: boolean }[];
}

export interface FormulaResult {
	/** E.g. "Dilution". */
	title: string;
	/** E.g. "M₁V₁ = M₂V₂". */
	relation: string;
	rows: FormulaRow[];
	grid?: GridTable;
	explanation: Explanation;
}

export function formulaMarkdown(r: FormulaResult): string {
	const lines = [`**${r.title}: ${r.relation}**`, "", "| Quantity | Value | |", "|---|---|---|"];
	for (const row of r.rows) lines.push(`| ${row.label} | ${row.value} | ${row.source} |`);
	if (r.grid) {
		lines.push("", `| ${r.grid.columns.join(" | ")} |`, `|${"---|".repeat(r.grid.columns.length)}`);
		for (const row of r.grid.rows) lines.push(`| ${[row.label, ...row.cells].join(" | ")} |`);
	}
	lines.push("", explanationMarkdown(r.explanation));
	return lines.join("\n");
}

/** "The least precise value (V₂ = 250. mL) has 3 significant figures, so ..." */
export function sigFigNote(least: { label: string; text: string; sf: number } | null, extra = ""): string {
	if (!least || !isFinite(least.sf)) return `All the values are exact.${extra ? " " + extra : ""}`;
	return (
		`The least precise value (${least.label} = ${least.text}) has ${least.sf} significant figure${least.sf === 1 ? "" : "s"}, so the answer is rounded to ${least.sf}. ` +
		"Unit conversions and constants are exact, and nothing is rounded until the final answer." +
		(extra ? " " + extra : "")
	);
}

export const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
