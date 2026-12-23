import { ChemError, formatChem, parseSpecies, toSup } from "./chem";
import { AcidSystem, Known, Particle, identify, identifyName } from "./acidtable";
import {
	Assignment,
	BlockIssue,
	BlockType,
	DIMS,
	FormulaResult,
	FormulaRow,
	Measured,
	fmt,
	hasDims,
	isBlank,
	measured,
	minus,
	msg,
	over,
	plus,
	readAssignment,
	scale,
	splitAssignment,
	tempUnit,
	times,
	toKelvin,
} from "./blockkit";
import { Step, guard } from "./steps";
import { parseUnit, roundPlace } from "./units";

// Acid–base blocks: pH/pOH/[H⁺]/[OH⁻] and Ka/Kb/pKa/pKb conversions, the pH of strong
// and weak acids and bases, and buffers. Pure logic only; blockview.ts renders the results.
//
// Every pH is checked against the full charge balance (solved numerically), which
// includes water's own H⁺ and OH⁻ and every ionization step. The worked steps use the
// textbook quadratic, and say so when the full solution gives a different answer.

const KW_25 = measured("1.0e-14");
/** A pH difference that would show at the answer's precision (and never more than two decimals' worth). */
const visible = (sf: number) => 0.5 * 10 ** -Math.max(2, sf);

// ---------------------------------------------------------------------------
// Logs with their precision: a log has as many decimals as its number has sig figs
// ---------------------------------------------------------------------------

export function plog(m: Measured): Measured {
	const v = -Math.log10(m.v);
	const lsd = isFinite(m.sf) ? -m.sf : -Infinity;
	return { v, lsd, sf: isFinite(lsd) ? Math.max(1, (v === 0 ? 0 : Math.floor(Math.log10(Math.abs(v)))) - lsd + 1) : Infinity };
}

export function antilog(m: Measured): Measured {
	const v = 10 ** -m.v;
	const sf = isFinite(m.lsd) ? Math.max(1, -m.lsd) : Infinity;
	return { v, sf, lsd: isFinite(sf) ? Math.floor(Math.log10(v)) - sf + 1 : -Infinity };
}

/** The exponent −pH, without a double minus. */
const tenTo = (text: string) => (text.startsWith("−") ? text.slice(1) : `−${text}`);
const withSf = (v: number, sf: number): Measured => ({ v, sf, lsd: isFinite(sf) ? Math.floor(Math.log10(Math.abs(v))) - sf + 1 : -Infinity });
/** A pH-like value, rounded to its decimal places. */
const fmtP = (m: Measured) => roundPlace(m.v, m.lsd).replace("-", "−");
/** A pH-like value in a worked step: two extra decimals. */
const guardP = (m: Measured) => m.v.toFixed(Math.min(12, Math.max(2, -m.lsd + 2))).replace("-", "−");
const g = (m: Measured) => guard(m.v, m.sf);
/** In brackets when the number would be misread inside a product or quotient. */
const inBrackets = (text: string) => (/[×−]/.test(text) ? `(${text})` : text);
const gb = (m: Measured) => inBrackets(g(m));

// ---------------------------------------------------------------------------
// Full solution
// ---------------------------------------------------------------------------

export interface Component {
	/** Total concentration, mol/L. */
	c: number;
	/** Ka for each step, from the most protonated form. */
	k: number[];
	/** Which form was added (0 is the most protonated). */
	start: number;
	/** H⁺ released completely per formula unit (negative for OH⁻). */
	strong: number;
}

/** Average number of H⁺ lost from the most protonated form at a given [H⁺]. */
export function meanLost(h: number, k: number[]): number {
	// Work with logs so tiny constants don't underflow.
	const logs = [0];
	for (const ka of k) logs.push(logs[logs.length - 1] + Math.log(ka) - Math.log(h));
	const top = Math.max(...logs);
	let sum = 0;
	let lost = 0;
	logs.forEach((l, i) => {
		const w = Math.exp(l - top);
		sum += w;
		lost += i * w;
	});
	return lost / sum;
}

/** [H⁺] from the charge balance: [H⁺] − [OH⁻] = H⁺ released by everything dissolved. */
export function solveH(parts: Component[], kw: number): number {
	// Increasing in h, so bisection on log₁₀[H⁺] always converges.
	const f = (h: number) => h - kw / h - parts.reduce((s, p) => s + p.c * (p.strong + meanLost(h, p.k) - p.start), 0);
	let lo = -30;
	let hi = 5;
	for (let i = 0; i < 200 && hi - lo > 1e-15; i++) {
		const mid = (lo + hi) / 2;
		if (f(10 ** mid) > 0) hi = mid;
		else lo = mid;
	}
	return 10 ** ((lo + hi) / 2);
}

/** Positive root of x² + bx − c = 0, in the form that doesn't lose digits when x is small. */
export const positiveRoot = (b: number, c: number) => (2 * c) / (b + Math.sqrt(b * b + 4 * c));

// ---------------------------------------------------------------------------
// Reading the block
// ---------------------------------------------------------------------------

type PName = "pH" | "pOH" | "H" | "OH";
type KName = "Ka" | "Kb" | "pKa" | "pKb";
type Quantity = { q: PName | "Kw" | "percent" | "T"; n: 0 } | { q: KName; n: number };

const P_NAMES: PName[] = ["pH", "pOH", "H", "OH"];
const LABEL: Record<PName | KName | "Kw", string> = { pH: "pH", pOH: "pOH", H: "[H⁺]", OH: "[OH⁻]", Ka: "Kₐ", Kb: "Kb", pKa: "pKₐ", pKb: "pKb", Kw: "Kw" };

function quantity(name: string): Quantity | null {
	const n = name.replace(/\s+/g, "").replace(/ₐ/g, "a").replace(/ᵦ/g, "b").replace(/_/g, "").replace(/[₀-₉]/g, (c) => String(c.charCodeAt(0) - 0x2080));
	if (/^pOH$/i.test(n)) return { q: "pOH", n: 0 };
	if (/^pH$/i.test(n)) return { q: "pH", n: 0 };
	if (/^\[?(?:H|H3O)(?:\^?\+|⁺)\]?$/.test(n)) return { q: "H", n: 0 };
	if (/^\[?(?:OH|HO)(?:\^?[-−]|⁻)\]?$/.test(n)) return { q: "OH", n: 0 };
	if (/^Kw$/.test(n)) return { q: "Kw", n: 0 };
	if (/^T$/.test(n)) return { q: "T", n: 0 };
	if (/^(?:%|percent)(?:ioni[sz]ation|dissociation|ioni[sz]ed)$/i.test(n)) return { q: "percent", n: 0 };
	const k = /^(p?)K([ab])([1-9]?)$/.exec(n);
	return k ? { q: `${k[1]}K${k[2]}` as KName, n: Number(k[3] || 0) } : null;
}

const GENERIC_ACID = /^(?:weak acid|conjugate acid|acid|HA|BH\^?\+|BH⁺)$/i;
const GENERIC_BASE = /^(?:weak base|conjugate base|base|B|A\^?[-−]|A⁻)$/i;

const bare = (name: string) => name.trim().replace(/^\[(.*)\]$/, "$1").trim();

function isFindable(name: string): boolean {
	if (quantity(name) || GENERIC_ACID.test(bare(name)) || GENERIC_BASE.test(bare(name))) return true;
	try {
		parseSpecies(bare(name));
		return true;
	} catch {
		return identifyName(bare(name)) !== null;
	}
}

interface Dissolved {
	a: Assignment;
	/** As shown in results. */
	label: string;
	what: Known | { type: "generic"; side: "acid" | "base" };
	/** mol/L, or mol when the amount was given in moles. */
	c: Measured | null;
	unit: string;
	typed: string;
	moles: boolean;
}

interface Input {
	dissolved: Dissolved[];
	/** Given values by name; Ka values are stored as Ka or Kb. */
	p: { q: PName; value: Measured; typed: string; line: number } | null;
	k: { kind: "Ka" | "Kb"; n: number; value: Measured; typed: string; line: number }[];
	kw: { value: Measured; typed: string } | null;
	temperature: string | null;
	asked: Quantity[];
}

function readLine(line: number, text: string, input: Input, issues: BlockIssue[]): void {
	const a = readAssignment(line, text);
	if (!a) throw new ChemError("Write each line as a name and a value, like: CH3COOH = 0.100 M");
	const q = quantity(a.name);
	if (!q) {
		input.dissolved.push(readDissolved(a));
		return;
	}
	if (a.unknown) {
		if (q.q === "T" || q.q === "Kw") throw new ChemError(`This block can't solve for ${q.q}`);
		if (a.rest && !(q.q === "H" || q.q === "OH")) throw new ChemError(`${a.name} has no unit`);
		if (a.rest) molarUnit(a.rest);
		input.asked.push(q);
		return;
	}
	const v = a.value!;
	const name = q.q;
	if (name === "T") {
		const unit = tempUnit(a.rest);
		if (!unit) throw new ChemError("Give the temperature in °C, K or °F");
		const k = toKelvin(v, unit);
		if (k.v <= 0) throw new ChemError("T is at or below absolute zero");
		if (Math.abs(k.v - 298.15) > 0.6) input.temperature = `${a.numText} ${unit}`;
		return;
	}
	if (name === "percent") throw new ChemError("Percent ionization is worked out by the block. Give the concentration and Ka instead");
	if (name === "H" || name === "OH") {
		const f = a.rest ? molarUnit(a.rest) : 1;
		if (v.v <= 0) throw new ChemError(`${LABEL[name]} must be greater than zero`);
		setP(input, { q: name, value: scale(v, f), typed: `${a.numText} ${a.rest || "M"}`, line });
		return;
	}
	if (a.rest) throw new ChemError(`I don't understand "${a.rest}" after the number (${a.name} has no unit)`);
	if (name === "pH" || name === "pOH") {
		if (v.v < -3 || v.v > 18) throw new ChemError(`A ${name} of ${a.numText} isn't possible in water`);
		setP(input, { q: name, value: v, typed: a.numText, line });
		return;
	}
	if (name === "Kw") {
		if (v.v <= 0) throw new ChemError("Kw must be greater than zero");
		input.kw = { value: v, typed: a.numText };
		return;
	}
	const isLog = name.startsWith("p");
	if (!isLog && v.v <= 0) throw new ChemError(`${LABEL[name]} must be greater than zero`);
	if (isLog && Math.abs(v.v) > 60) throw new ChemError(`A ${LABEL[name]} of ${a.numText} is out of range`);
	const kind = name.endsWith("a") ? "Ka" : "Kb";
	if (input.k.some((x) => x.kind === kind && x.n === q.n)) throw new ChemError(`${LABEL[kind]} is given more than once`);
	input.k.push({ kind, n: q.n, value: isLog ? antilog(v) : v, typed: `${LABEL[name]}${q.n ? toSubDigits(q.n) : ""} = ${isLog ? a.numText : fmt(v)}`, line });
	if (!isLog && v.v > 1) issues.push({ line, message: `${LABEL[name]} is above 1, which means a strong ${kind === "Ka" ? "acid" : "base"}. Check that it isn't a ${LABEL[`p${kind}`]}`, level: "warning" });
}

function setP(input: Input, p: NonNullable<Input["p"]>): void {
	if (input.p) throw new ChemError(`Give only one of pH, pOH, [H⁺] and [OH⁻]; the others follow from it`);
	input.p = p;
}

function molarUnit(text: string): number {
	let u;
	try {
		u = parseUnit(text);
	} catch {
		throw new ChemError(`Unknown unit "${text}" (use M, mM or mol/L)`);
	}
	if (!hasDims(u, DIMS.molarity)) throw new ChemError(`"${text}" isn't a molar concentration (use M, mM or mol/L)`);
	return u.f / 1e3;
}

function readDissolved(a: Assignment): Dissolved {
	const name = bare(a.name);
	const side = GENERIC_ACID.test(name) ? "acid" : GENERIC_BASE.test(name) ? "base" : null;
	const what: Dissolved["what"] = side ? { type: "generic", side } : identify(name);
	const letters = /^(?:HA|BH.*|B|A.)$/.test(name);
	const label = side ? (letters ? formatChem(name) : name.toLowerCase()) : "particle" in what && /[A-Z]/.test(name) ? formatChem(name) : name;
	if (a.unknown) {
		if (a.rest) molarUnit(a.rest);
		return { a, label, what, c: null, unit: a.rest || "M", typed: "?", moles: false };
	}
	if (a.value!.v <= 0) throw new ChemError("The concentration must be greater than zero");
	if (!a.rest) throw new ChemError(`Add a unit, like: ${a.name} = ${a.numText} M`);
	let u;
	try {
		u = parseUnit(a.rest);
	} catch {
		throw new ChemError(`Unknown unit "${a.rest}" (use M, mM or mol/L)`);
	}
	const moles = hasDims(u, DIMS.amount);
	return { a, label, what, c: scale(a.value!, moles ? u.f : molarUnit(a.rest)), unit: a.rest, typed: `${a.numText} ${a.rest}`, moles };
}

// ---------------------------------------------------------------------------
// The block
// ---------------------------------------------------------------------------

export const acidBlock: BlockType<FormulaResult> = {
	id: "acid-base",
	detect(lines) {
		const parts = lines.filter((l) => !isBlank(l)).map((l) => splitAssignment(l));
		if (parts.length < 2 || !parts.every((a) => a !== null)) return false;
		const known = parts.map((a) => quantity(a.name)?.q);
		// Needs a pH or K line and something to find; Kw or T alone don't make it acid–base.
		// "x = ?" is somebody's own note, so the thing to find has to be a quantity or a substance.
		return parts.some((a) => a.rhs.startsWith("?") && isFindable(a.name)) && known.some((q) => q !== undefined && q !== "Kw" && q !== "T");
	},
	run(lines) {
		const issues: BlockIssue[] = [];
		const input: Input = { dissolved: [], p: null, k: [], kw: null, temperature: null, asked: [] };
		lines.forEach((text, i) => {
			if (isBlank(text)) return;
			try {
				readLine(i, text, input, issues);
			} catch (e) {
				issues.push({ line: i, message: msg(e), level: "error" });
			}
		});
		if (issues.some((x) => x.level === "error")) return { result: null, issues };
		try {
			const ctx = new Context(input, issues);
			const result = input.dissolved.length === 0 ? convert(ctx) : input.dissolved.length === 1 ? single(ctx, input.dissolved[0]) : buffer(ctx);
			return { result, issues };
		} catch (e) {
			return { result: null, issues: [...issues, { line: null, message: msg(e), level: "error" }] };
		}
	},
};

/** What every kind of calculation shares: Kw, the rows, the steps and the answers. */
class Context {
	readonly kw: Measured;
	readonly kwText: string;
	readonly rows: FormulaRow[] = [];
	readonly given: string[] = [];
	readonly steps: Step[] = [];
	private readonly values = new Map<string, { label: string; text: string }>();
	usedKw = false;

	constructor(
		readonly input: Input,
		readonly issues: BlockIssue[],
	) {
		this.kw = input.kw?.value ?? KW_25;
		this.kwText = fmt(this.kw);
		if (input.temperature && !input.kw) this.warn(`Kw = 1.0 × 10⁻¹⁴ is for 25 °C, not ${input.temperature}. Add a line with Kw at your temperature, and use a Kₐ or Kb for that temperature`);
	}

	warn(message: string): void {
		this.issues.push({ line: null, message, level: "warning" });
	}

	addGiven(label: string, value: string): void {
		this.given.push(`${label} = ${value}`);
		this.rows.push({ label, value, source: "given" });
	}

	/** Mark that Kw was used, so it's listed with the values. */
	useKw(): Measured {
		this.usedKw = true;
		return this.kw;
	}

	record(key: string, label: string, text: string): void {
		this.values.set(key, { label, text });
	}

	/** All four of pH, pOH, [H⁺] and [OH⁻] from one of them. */
	fromP(q: PName, m: Measured): Record<PName, Measured> {
		const pkw = plog(this.useKw());
		const out = { [q]: m } as Record<PName, Measured>;
		const isLog = q === "pH" || q === "pOH";
		const acidic = q === "pH" || q === "H";
		const [p, c, p2, c2]: PName[] = acidic ? ["pH", "H", "pOH", "OH"] : ["pOH", "OH", "pH", "H"];
		if (isLog) {
			out[c] = antilog(m);
			this.steps.push({ title: `${LABEL[c]} from ${p}`, formula: `${LABEL[c]} = 10^(−${p})`, work: [`${LABEL[c]} = 10^(${tenTo(this.input.p?.value === m ? fmtP(m) : guardP(m))}) = ${g(out[c])} M`] });
		} else {
			out[p] = plog(m);
			this.steps.push({ title: p, formula: `${p} = −log ${LABEL[c]}`, work: [`${p} = −log(${g(m)}) = ${guardP(out[p])}`] });
		}
		out[p2] = minus(pkw, out[p]);
		out[c2] = isLog ? antilog(out[p2]) : over(this.kw, m);
		this.steps.push({
			title: `${p2} and ${LABEL[c2]}`,
			formula: `pH + pOH = pKw; [H⁺][OH⁻] = Kw`,
			work: [`${p2} = ${fmtP(pkw)} − ${inBrackets(guardP(out[p]))} = ${guardP(out[p2])}`, `${LABEL[c2]} = ${this.kwText} ÷ ${gb(out[c])} = ${g({ ...out[c2], v: this.kw.v / out[c].v })} M`],
		});
		for (const n of P_NAMES) this.record(n, LABEL[n], n === "pH" || n === "pOH" ? fmtP(out[n]) : `${fmt(out[n])} M`);
		return out;
	}

	recordK(ka: Measured, kb: Measured, suffix = ""): void {
		this.record("Ka" + suffix, LABEL.Ka + suffix, fmt(ka));
		this.record("Kb" + suffix, LABEL.Kb + suffix, fmt(kb));
		this.record("pKa" + suffix, LABEL.pKa + suffix, fmtP(plog(ka)));
		this.record("pKb" + suffix, LABEL.pKb + suffix, fmtP(plog(kb)));
	}

	finish(title: string, relation: string, sigFigs: string, extra: { always?: string[]; answers?: string[]; hide?: string[] } = {}): FormulaResult {
		const key = (q: Quantity) => q.q + (q.n || "");
		const answers: string[] = [];
		const wanted = [...(extra.always ?? []), ...this.input.asked.map(key)];
		for (const k of new Set(wanted)) {
			const v = this.values.get(k);
			if (!v) throw new ChemError(k === "percent" ? "Percent ionization is for a weak acid or base with a known concentration" : `There isn't enough here to find ${LABEL[k.replace(/\d/, "") as KName] ?? k}${/\d$/.exec(k)?.[0] ?? ""}. ${needs(k)}`);
			answers.push(`${v.label} = ${v.text}`);
		}
		const kwRow: FormulaRow = { label: "Kw", value: this.kwText + (this.input.kw ? "" : " (25 °C)"), source: this.input.kw ? "given" : "constant" };
		if (this.usedKw || this.input.kw) this.rows.push(kwRow);
		if (this.input.kw) this.given.push(`Kw = ${this.kwText}`);
		for (const [k, v] of this.values) if (!extra.hide?.includes(k) || wanted.includes(k)) this.rows.push({ label: v.label, value: v.text, source: "calculated" });
		return { title, relation, rows: this.rows, explanation: { given: this.given, steps: this.steps, answers: [...answers, ...(extra.answers ?? [])], sigFigs } };
	}
}

const needs = (k: string) =>
	/^p?K/.test(k) ? "Give Kₐ, Kb, pKₐ or pKb, or a concentration together with a pH" : "Give pH, pOH, [H⁺] or [OH⁻], or an acid or base with its concentration, like: HCl = 0.100 M";

const LOG_RULE = "A pH or pK has as many decimal places as its concentration or K has significant figures (the digits before the decimal point only give the power of ten).";
const KW_RULE = "Kw = 1.0 × 10⁻¹⁴ has 2 significant figures, so values worked out through it have at most 2.";
const sigNote = (ctx: Context, extra = "") => [LOG_RULE, ctx.usedKw && !ctx.input.kw ? KW_RULE : "", extra, "Nothing is rounded until the final answer."].filter(Boolean).join(" ");

// ---------------------------------------------------------------------------
// Conversions
// ---------------------------------------------------------------------------

function convert(ctx: Context): FormulaResult {
	const { p, k } = ctx.input;
	if (!p && !k.length) throw new ChemError("Give a value to work from, like: pH = 3.50");
	if (p) {
		ctx.given.push(`${LABEL[p.q]} = ${p.typed}`);
		ctx.rows.push({ label: LABEL[p.q], value: p.typed, source: "given" });
		ctx.fromP(p.q, p.value);
	}
	if (k.length) {
		if (k.length > 1) throw new ChemError("Give one of Kₐ, Kb, pKₐ and pKb; the others follow from it");
		const from = k[0];
		if (from.n) throw new ChemError(`Leave out the number: write ${from.kind} for a single conversion`);
		const [label, value] = from.typed.split(" = ");
		ctx.addGiven(label, value);
		const other = over(ctx.useKw(), from.value);
		const [a, b] = from.kind === "Ka" ? [from.value, other] : [other, from.value];
		const o = from.kind === "Ka" ? "Kb" : "Ka";
		ctx.steps.push(
			label.startsWith("p")
				? { title: `${LABEL[from.kind]} from ${label}`, formula: `${LABEL[from.kind]} = 10^(−${label})`, work: [`${LABEL[from.kind]} = 10^(−${value}) = ${g(from.value)}`] }
				: { title: LABEL[`p${from.kind}`], formula: `${LABEL[`p${from.kind}`]} = −log ${label}`, work: [`${LABEL[`p${from.kind}`]} = −log(${value}) = ${guardP(plog(from.value))}`] },
			{
				title: `${LABEL[o]} of the conjugate ${o === "Kb" ? "base" : "acid"}`,
				formula: "Kₐ × Kb = Kw",
				work: [`${LABEL[o]} = ${ctx.kwText} ÷ ${gb(from.value)} = ${g(other)}`, `${LABEL[`p${o}`]} = −log(${g(other)}) = ${guardP(plog(other))}`],
				note: "Kₐ is for the acid and Kb is for its conjugate base",
			},
		);
		ctx.recordK(a, b);
	}
	const hide = [p ? p.q : "", k.length ? (k[0].typed.startsWith("p") ? `p${k[0].kind}` : k[0].kind) : ""];
	const title = p && k.length ? "pH and K conversions" : p ? "pH and pOH" : "Kₐ and Kb";
	return ctx.finish(title, [p ? "pH + pOH = pKw" : "", k.length ? "Kₐ × Kb = Kw" : ""].filter(Boolean).join(", "), sigNote(ctx), { hide });
}

// ---------------------------------------------------------------------------
// One acid or base
// ---------------------------------------------------------------------------

/** An acid or base with its constants, ready to solve. */
interface Weak {
	side: "acid" | "base" | "both";
	/** Labels of the forms, from most to least protonated. */
	forms: string[];
	/** Ka of each step. */
	ka: Measured[];
	start: number;
	/** Where the constants came from. */
	source: string | null;
}

const showParticle = (formula: string, charge: number) => formatChem(formula) + (charge === 0 ? "" : toSup(`${Math.abs(charge) === 1 ? "" : Math.abs(charge)}${charge > 0 ? "+" : "-"}`));
const systemForms = (s: AcidSystem) => s.forms.map((f, i) => showParticle(f.formulas[0], s.charge - i));

/** Ka of every step, with any values given in the block replacing the table's. */
function constants(ctx: Context, s: AcidSystem, index: number): { ka: Measured[]; overridden: boolean } {
	const ka = s.k.map((x) => (x.kind === "Ka" ? x.value : over(ctx.kw, x.value)));
	const side = index === 0 ? "acid" : index === s.k.length ? "base" : "both";
	for (const k of ctx.input.k) {
		if (k.n && k.kind === "Kb") throw new ChemError("Number the acid's steps (Ka1, Ka2, ...) rather than Kb");
		if (k.n > ka.length) throw new ChemError(`${systemForms(s)[0]} has only ${ka.length} ionization step${ka.length === 1 ? "" : "s"}`);
		if (!k.n && side === "both") throw new ChemError(`${systemForms(s)[index]} can lose or gain H⁺, so say which step: Ka1, Ka2, ...`);
		const step = k.n ? k.n - 1 : side === "acid" ? index : index - 1;
		ka[step] = k.kind === "Ka" ? k.value : over(ctx.useKw(), k.value);
	}
	return { ka, overridden: ctx.input.k.length >= ka.length };
}

/**
 * HSO₄⁻'s only step is sulfuric acid's second, so it's written Ka2. Number it within
 * the system, which starts at HSO₄⁻.
 */
function renumber(input: Input, s: AcidSystem): void {
	const done = Math.max(0, -s.charge);
	if (!done) return;
	for (const k of input.k) {
		if (!k.n) continue;
		if (k.n <= done) throw new ChemError(`Sulfuric acid's first step is complete, so it needs no Kₐ₁. Give Ka2 for ${systemForms(s)[0]}`);
		k.n -= done;
	}
}

function resolveWeak(ctx: Context, d: Dissolved): Weak {
	const w = d.what;
	if (w.type === "strong") throw new ChemError("Not a weak acid or base");
	if (w.type === "weak") {
		const { ka, overridden } = constants(ctx, w.system, w.index);
		const last = w.system.k.length;
		return { side: w.index === 0 ? "acid" : w.index === last ? "base" : "both", forms: systemForms(w.system), ka, start: w.index, source: overridden ? null : w.system.source };
	}
	const ks = ctx.input.k;
	const name = d.label;
	if (!ks.length) throw new ChemError(`${name} isn't in the Kₐ table. Add its constant, like: Ka = 1.8e-5 (or Kb for a base)`);
	const numbered = ks.filter((k) => k.n).sort((x, y) => x.n - y.n);
	if (numbered.length && (numbered.length !== ks.length || numbered.some((k, i) => k.n !== i + 1 || k.kind !== "Ka"))) throw new ChemError("Give the steps in full: Ka1, Ka2, ... with none missing");
	if (!numbered.length && ks.length > 1) throw new ChemError("Give one of Kₐ, Kb, pKₐ and pKb; the others follow from it");
	let side: "acid" | "base";
	if (w.type === "generic") side = w.side;
	else {
		// The charge settles it for ions; for a neutral formula, the kind of constant does.
		side = w.particle.charge < 0 ? "base" : w.particle.charge > 0 ? "acid" : ks[0].kind === "Ka" ? "acid" : "base";
		ctx.warn(`${name} isn't in the Kₐ table. It's treated as a weak ${side}${w.particle.charge === 0 ? ` because you gave ${LABEL[ks[0].kind]}` : ""}`);
	}
	const ka = ks.map((k) => (k.kind === "Ka" ? k.value : over(ctx.useKw(), k.value)));
	if (numbered.length) {
		const count = numbered.length;
		if (side === "base") throw new ChemError("For a base, give one Kb (or the Kₐ of its conjugate acid)");
		const forms = Array.from({ length: count + 1 }, (_, i) => showParticle(`${count - i ? `H${count - i > 1 ? count - i : ""}` : ""}A`, -i));
		return { side, forms, ka: numbered.map((k) => k.value), start: 0, source: null };
	}
	// Name the partner form when it's just one H⁺ away; otherwise use letters.
	const own = w.type === "generic" ? null : showParticle(w.particle.formula, w.particle.charge);
	const forms = side === "acid" ? [own ?? "HA", own ? "conjugate base" : "A⁻"] : [own ? "conjugate acid" : "BH⁺", own ?? "B"];
	return { side, forms, ka, start: side === "acid" ? 0 : 1, source: null };
}

const brackets = (s: string) => `[${s}]`;

function commonWarnings(ctx: Context, c: number): void {
	if (c > 1) ctx.warn("Above about 1 M, ions no longer behave ideally, so a measured pH will differ from this one");
}

const reaction = (w: Weak, side: "acid" | "base", i: number) =>
	side === "acid" ? `${w.forms[i]} ⇌ H⁺ + ${w.forms[i + 1]}` : `${w.forms[i]} + H₂O ⇌ ${w.forms[i - 1]} + OH⁻`;

function single(ctx: Context, d: Dissolved): FormulaResult {
	if (d.moles) throw new ChemError("Give a concentration, like 0.100 M. The pH depends on the volume too");
	const { p } = ctx.input;
	if (d.c && p) return findK(ctx, d);
	if (!d.c && !p) throw new ChemError(`Give the pH to find the concentration of ${d.label}`);
	if (d.c) ctx.addGiven(brackets(d.label), d.typed);
	if (p) ctx.addGiven(LABEL[p.q], p.typed);
	if (d.what.type === "weak") renumber(ctx.input, d.what.system);
	if (d.what.type === "strong" && d.what.then) renumber(ctx.input, d.what.then);
	if (d.what.type === "strong") return d.c ? strong(ctx, d, d.what) : findConcentration(ctx, d, null);
	const w = resolveWeak(ctx, d);
	return d.c ? weak(ctx, d, w) : findConcentration(ctx, d, w);
}

/** List the constants used, as given or from the table. */
function showConstants(ctx: Context, d: Dissolved, w: Weak, steps: number[]): void {
	const many = w.ka.length > 1;
	for (const i of steps) {
		const typed = ctx.input.k.find((k) => (k.n || steps[0] + 1) === i + 1);
		if (typed) {
			const [label, value] = typed.typed.split(" = ");
			ctx.addGiven(label, value);
		} else if (tableKb(d, i)) ctx.rows.push({ label: LABEL.Kb, value: `${fmt(tableKb(d, i)!)} (table)`, source: "constant" });
		else ctx.rows.push({ label: LABEL.Ka + (many ? toSubDigits(i + 1) : ""), value: `${fmt(w.ka[i])}${w.source ? " (table)" : ""}`, source: "constant" });
	}
	if (w.source) ctx.given.push(`${tableKb(d, steps[0]) ? "Kb" : "Kₐ"} from ${w.source}`);
}
/** The table's Kb, for weak bases listed by Kb. */
const tableKb = (d: Dissolved, i: number): Measured | null => (d.what.type === "weak" && d.what.system.k[i]?.kind === "Kb" ? d.what.system.k[i].value : null);
const toSubDigits = (n: number) => String.fromCharCode(0x2080 + n);

type StrongKnown = Extract<Known, { type: "strong" }>;

function strong(ctx: Context, d: Dissolved, s: StrongKnown): FormulaResult {
	const c = d.c!;
	commonWarnings(ctx, c.v);
	const ion = s.side === "acid" ? "H⁺" : "OH⁻";
	const q: PName = s.side === "acid" ? "H" : "OH";
	const kw = ctx.kw.v;
	if (!s.then && ctx.input.k.length) throw new ChemError(`${d.label} is a strong ${s.side}, so it ionizes completely and needs no ${LABEL[ctx.input.k[0].kind]}`);
	if (/^Ca/.test(s.particle.formula) && c.v > 0.025) ctx.warn("Ca(OH)₂ is only slightly soluble: a saturated solution is about 0.02 M at 25 °C");
	let x = scale(c, s.count);
	ctx.steps.push({
		title: s.then ? `${d.label} loses its first H⁺ completely` : `${d.label} ionizes completely`,
		formula: `[${ion}] = ${s.count === 1 ? "" : `${s.count} × `}[${d.label}]`,
		work: [`[${ion}] = ${s.count === 1 ? "" : `${s.count} × `}${g(c)} M${s.count === 1 ? "" : ` = ${g(x)} M`}`],
	});
	let relation = `strong ${s.side}`;
	if (s.then) {
		// H₂SO₄: the second H⁺ comes off a weak acid, with [H⁺] = C already there.
		const { ka } = constants(ctx, s.then, 0);
		ctx.given.push(ctx.input.k.length ? `Kₐ₂ = ${fmt(ka[0])}` : `Kₐ₂ from ${s.then.source}`);
		const forms = systemForms(s.then);
		ctx.rows.push({ label: "Kₐ₂", value: fmt(ka[0]) + (ctx.input.k.length ? "" : " (table)"), source: ctx.input.k.length ? "given" : "constant" });
		const y = positiveRoot(c.v + ka[0].v, ka[0].v * c.v);
		const sf = Math.min(c.sf, ka[0].sf);
		const total = plus(c, withSf(y, sf));
		ctx.steps.push({
			title: "The second H⁺ is only partly released",
			formula: `${forms[0]} ⇌ H⁺ + ${forms[1]}; Kₐ₂ = (C + y)y ÷ (C − y)`,
			work: [`y = ${guard(y, sf)} M`, `[H⁺] = ${g(c)} + ${guard(y, sf)} = ${g(total)} M`],
			note: "The H⁺ from the first step pushes this one back, so y is smaller than it would be on its own",
		});
		x = total;
		relation = "strong first step, weak second step";
	}
	const parts: Component[] = [{ c: c.v, k: s.then ? [ka2(ctx, s.then)] : [], start: 0, strong: s.side === "acid" ? s.count : -s.count }];
	const h = solveH(parts, kw);
	const full = s.side === "acid" ? h : kw / h;
	x = waterStep(ctx, x, full, ion, s.then ? null : scale(c, s.count));
	const all = ctx.fromP(q, x);
	checkSide(ctx, d, s.side, all);
	return ctx.finish(`pH of ${d.label}`, relation, sigNote(ctx), { hide: [] });
}

const ka2 = (ctx: Context, s: AcidSystem) => constants(ctx, s, 0).ka[0].v;

function checkSide(ctx: Context, d: Dissolved, side: "acid" | "base", all: Record<PName, Measured>): void {
	const drift = Math.abs(all.pH.v - -Math.log10(ctx.kw.v) / 2);
	if (drift < 0.1) ctx.warn(`This solution is so dilute${side === "acid" ? "" : " in OH⁻"} that ${d.label} hardly changes the pH of pure water`);
}

/**
 * The full answer, which is always the one reported. When the textbook steps would
 * give a visibly different pH, add a step that explains why.
 */
function waterStep(ctx: Context, x: Measured, full: number, ion: "H⁺" | "OH⁻", strongTotal: Measured | null): Measured {
	const kw = ctx.useKw().v;
	const result = withSf(full, x.sf);
	if (Math.abs(Math.log10(x.v / full)) < visible(x.sf)) return result;
	const other = ion === "H⁺" ? "OH⁻" : "H⁺";
	ctx.steps.push(
		strongTotal
			? {
					title: "Include the ions from water",
					formula: `[${ion}] = C + [${other}] and [H⁺][OH⁻] = Kw, so [${ion}]² − C[${ion}] − Kw = 0`,
					work: [`[${ion}] = (${g(strongTotal)} + √(${gb(strongTotal)}² + 4 × ${ctx.kwText})) ÷ 2 = ${g(result)} M`],
					note: `On its own, ${g(strongTotal)} M would give p${ion === "H⁺" ? "H" : "OH"} ${(-Math.log10(strongTotal.v)).toFixed(2)}. Water's own ${ion} matters here because the solution is so dilute`,
				}
			: {
					title: "Solve the full charge balance",
					formula: "[H⁺] − [OH⁻] = H⁺ released − H⁺ taken up, counting water and every ionization step",
					work: [`[${ion}] = ${g(result)} M`],
					note: `The simpler steps above give ${guard(x.v, x.sf)} M. ${Math.sqrt(kw) > full / 20 ? "Water's own ions matter here, so the full answer is used" : "The ionization steps affect each other here, so the full answer is used"}`,
				},
	);
	return result;
}

function weak(ctx: Context, d: Dissolved, w: Weak): FormulaResult {
	const c = d.c!;
	commonWarnings(ctx, c.v);
	const h = solveH([{ c: c.v, k: w.ka.map((k) => k.v), start: w.start, strong: 0 }], ctx.kw.v);
	if (w.side === "both") return amphiprotic(ctx, d, w, h);
	const side = w.side;
	const ion = side === "acid" ? "H⁺" : "OH⁻";
	const K = side === "acid" ? "Kₐ" : "Kb";
	const poly = w.ka.length > 1;
	// Steps in the order they happen: the acid loses H⁺ from the first form, a base gains H⁺ from the last.
	const order = w.ka.map((_, i) => i).filter((i) => (side === "acid" ? i >= w.start : i < w.start));
	if (side === "base") order.reverse();
	showConstants(ctx, d, w, order);
	const first = order[0];
	const typedKb = ctx.input.k.find((k) => k.kind === "Kb");
	/** Kb as given or listed, when there is one; otherwise it comes from Kₐ. */
	const kbValue = typedKb?.value ?? (w.source ? tableKb(d, first) : null);
	const constant = (i: number): Measured => {
		if (side === "acid") return w.ka[i];
		// A Kb belongs to the first step; later steps have their own.
		if (kbValue && i === first) return kbValue;
		return over(ctx.useKw(), w.ka[i]);
	};
	const k = constant(first);
	const name = (j: number) => K + (poly ? toSubDigits(j + 1) : "");
	const fromKa = order.map((i, j) => ({ i, j })).filter(({ i }) => !(kbValue && i === first));
	if (side === "base" && fromKa.length)
		ctx.steps.push({ title: `Kb from Kₐ`, formula: "Kb = Kw ÷ Kₐ", work: fromKa.map(({ i, j }) => `${name(j)} = ${ctx.kwText} ÷ ${gb(w.ka[i])} = ${g(constant(i))}`), note: poly ? fromKa.map(({ i, j }) => `${name(j)} uses Kₐ${toSubDigits(i + 1)}, the Kₐ of ${w.forms[i]}`).join("; ") : `Kₐ is for the conjugate acid, ${w.forms[first]}` });
	else if (side === "acid" && kbValue) ctx.steps.push({ title: "Kₐ from Kb", formula: "Kₐ = Kw ÷ Kb", work: [`Kₐ = ${ctx.kwText} ÷ ${gb(kbValue)} = ${g(k)}`], note: `Kb is for the conjugate base, ${w.forms[first + 1]}` });

	const sf = Math.min(c.sf, k.sf);
	const x = withSf(positiveRoot(k.v, k.v * c.v), sf);
	const own = w.forms[w.start];
	const partner = side === "acid" ? w.forms[w.start + 1] : w.forms[w.start - 1];
	ctx.steps.push(
		{
			title: poly ? "First ionization" : "Set up the equilibrium",
			formula: reaction(w, side, w.start),
			work: [`${name(0)} = [${ion}][${partner}] ÷ [${own}] = x² ÷ (C − x)`],
			note: `x is the ${ion} formed per litre, and C = ${g(c)} M`,
		},
		{
			title: "Solve the quadratic",
			formula: `x² + ${name(0)}·x − ${name(0)}·C = 0`,
			work: [`x = (−${g(k)} + √(${gb(k)}² + 4 × ${g(k)} × ${g(c)})) ÷ 2 = ${g(x)} M`],
		},
	);
	const approx = Math.sqrt(k.v * c.v);
	const share = (approx / c.v) * 100;
	const good = share <= 5;
	ctx.steps.push({
		title: "Check the shortcut (5% rule)",
		formula: `If x ≪ C, then x ≈ √(${name(0)} × C)`,
		work: [`x ≈ √(${g(k)} × ${g(c)}) = ${guard(approx, sf)} M`, `x ÷ C × 100% = ${guard(share, 2)}%`],
		note: good
			? "That's under 5%, so the shortcut would be acceptable here. The answer still uses the quadratic"
			: `That's over 5%, so the shortcut isn't good enough here (it would give p${side === "acid" ? "H" : "OH"} ${(-Math.log10(approx)).toFixed(2)}). The answer uses the quadratic`,
	});

	let total = x;
	let prev = x.v;
	order.slice(1).forEach((i, j) => {
		const kj = constant(i);
		const y = positiveRoot(total.v + kj.v, kj.v * prev);
		const from = side === "acid" ? i : i + 1;
		ctx.steps.push({
			title: `${["Second", "Third", "Fourth"][j] ?? "Next"} ionization`,
			formula: `${reaction(w, side, from)}; ${name(j + 1)} = ([${ion}] + y)y ÷ ([${w.forms[from]}] − y)`,
			work: [`with [${ion}] = ${g(total)} M and [${w.forms[from]}] = ${guard(prev, sf)} M, y = ${guard(y, sf)} M`],
			note: y / total.v < 0.01 ? `This adds less than 1% to [${ion}], so the first step decides the pH` : `This adds ${guard((y / total.v) * 100, 1)}% to [${ion}]`,
		});
		total = withSf(total.v + y, sf);
		prev = y;
	});
	const full = side === "acid" ? h : ctx.kw.v / h;
	const final = waterStep(ctx, total, full, ion, null);
	const ionized = fractionReacted(h, w) * c.v;
	const all = ctx.fromP(side === "acid" ? "H" : "OH", final);
	checkSide(ctx, d, side, all);
	const pct = withSf((ionized / c.v) * 100, sf);
	ctx.steps.push({ title: "Percent ionization", formula: "ionized ÷ C × 100%", work: [`${guard(ionized, sf)} ÷ ${gb(c)} × 100% = ${g(pct)}%`] });
	ctx.record("percent", "Percent ionization", `${fmt(pct)}%`);
	recordKs(ctx, w, first);
	return ctx.finish(`pH of ${d.label}`, poly ? `weak ${side}, ${order.length} steps` : `${K} = x² ÷ (C − x)`, sigNote(ctx, `Here the least precise value has ${sf}.`), { hide: ["Ka", "Kb", "pKa", "pKb"] });
}

/** Share of the dissolved acid or base that isn't in its original form. */
function fractionReacted(h: number, w: Weak): number {
	const logs = [0];
	for (const k of w.ka) logs.push(logs[logs.length - 1] + Math.log(k.v) - Math.log(h));
	const top = Math.max(...logs);
	const terms = logs.map((l) => Math.exp(l - top));
	const own = terms[w.start];
	const sum = terms.reduce((a, b) => a + b, 0);
	return (sum - own) / sum;
}

function recordKs(ctx: Context, w: Weak, i: number): void {
	const typed = ctx.input.k.find((k) => !k.n && k.kind === "Kb");
	ctx.recordK(w.ka[i], typed ? typed.value : over(ctx.kw, w.ka[i]));
}

function amphiprotic(ctx: Context, d: Dissolved, w: Weak, h: number): FormulaResult {
	const c = d.c!;
	const [k1, k2] = [w.ka[w.start - 1], w.ka[w.start]];
	showConstants(ctx, d, w, [w.start - 1, w.start]);
	const own = w.forms[w.start];
	const n = [toSubDigits(w.start), toSubDigits(w.start + 1)];
	const sf = Math.min(c.sf, k1.sf, k2.sf);
	const approx = withSf(Math.sqrt((k1.v * k2.v * c.v + k1.v * ctx.useKw().v) / (k1.v + c.v)), sf);
	ctx.steps.push(
		{ title: `${own} can lose or gain H⁺`, work: [reaction(w, "acid", w.start), `${own} + H⁺ ⇌ ${w.forms[w.start - 1]}`], note: `Kₐ${n[0]} is for ${w.forms[w.start - 1]} and Kₐ${n[1]} is for ${own}` },
		{
			title: "Balance the two reactions",
			formula: `[H⁺] = √((Kₐ${n[0]}Kₐ${n[1]}C + Kₐ${n[0]}Kw) ÷ (Kₐ${n[0]} + C))`,
			work: [`[H⁺] = √((${g(k1)} × ${g(k2)} × ${g(c)} + ${g(k1)} × ${ctx.kwText}) ÷ (${g(k1)} + ${g(c)})) = ${g(approx)} M`],
			note: `The shortcut pH ≈ ½(pKₐ${n[0]} + pKₐ${n[1]}) gives ${((plog(k1).v + plog(k2).v) / 2).toFixed(2)}`,
		},
	);
	const final = waterStep(ctx, approx, h, "H⁺", null);
	ctx.fromP("H", final);
	return ctx.finish(`pH of ${d.label}`, "can act as an acid or a base", sigNote(ctx, `Here the least precise value has ${sf}.`));
}

// ---------------------------------------------------------------------------
// Working back from a pH
// ---------------------------------------------------------------------------

function sideOf(d: Dissolved, w: Weak | null): "acid" | "base" {
	if (d.what.type === "strong") return d.what.side;
	if (!w || w.side === "both" || w.ka.length > 1) throw new ChemError(`Working back from a pH isn't available yet for ${d.label}, because it has more than one ionization step`);
	return w.side;
}

/** Ka or Kb of a weak acid or base from its concentration and pH. */
function findK(ctx: Context, d: Dissolved): FormulaResult {
	const p = ctx.input.p!;
	const c = d.c!;
	if (d.what.type === "strong") throw new ChemError(`${d.label} is strong, so its pH follows from the concentration. Give one or the other`);
	if (ctx.input.k.length) throw new ChemError("Give two of the concentration, the pH and the constant, and mark what you want with ?");
	const askedKb = ctx.input.asked.some((q) => q.q === "Kb" || q.q === "pKb");
	const askedKa = ctx.input.asked.some((q) => q.q === "Ka" || q.q === "pKa");
	if (!askedKa && !askedKb) throw new ChemError("With both a concentration and a pH, ask for Ka, Kb, pKa or pKb");
	let side: "acid" | "base";
	if (d.what.type === "generic") side = d.what.side;
	else if (d.what.type === "weak") {
		if (d.what.system.k.length > 1) throw new ChemError(`Finding a constant from the pH isn't available yet for ${d.label}, because it has more than one ionization step`);
		side = d.what.index === 0 ? "acid" : "base";
	} else side = d.what.particle.charge < 0 ? "base" : d.what.particle.charge > 0 ? "acid" : askedKa ? "acid" : "base";
	ctx.addGiven(brackets(d.label), d.typed);
	ctx.addGiven(LABEL[p.q], p.typed);
	const all = ctx.fromP(p.q, p.value);
	const [ion, x, water] = side === "acid" ? (["H⁺", all.H, all.OH] as const) : (["OH⁻", all.OH, all.H] as const);
	const K = side === "acid" ? "Kₐ" : "Kb";
	const reacted = x.v - water.v;
	if (reacted <= 0) throw new ChemError(`A solution of ${d.label} should be ${side === "acid" ? "acidic" : "basic"}, but this pH isn't`);
	if (reacted >= c.v) throw new ChemError(`This pH needs more ${ion} than ${d.typed} of ${d.label} can give. Check the pH and the concentration`);
	const k = withSf((x.v * reacted) / (c.v - reacted), Math.min(x.sf, c.sf));
	const matters = water.v / x.v > 0.005;
	ctx.steps.push({
		title: `${K} from the equilibrium concentrations`,
		formula: matters ? `${K} = [${ion}]·x ÷ (C − x), with x = [${ion}] − [${side === "acid" ? "OH⁻" : "H⁺"}] because water adds some too` : `${K} = x² ÷ (C − x), with x = [${ion}]`,
		work: [`${K} = ${g(x)} × ${guard(reacted, x.sf)} ÷ (${g(c)} − ${guard(reacted, x.sf)}) = ${g(k)}`],
	});
	const other = over(ctx.kw, k);
	ctx.recordK(side === "acid" ? k : other, side === "acid" ? other : k);
	ctx.steps.push({ title: `p${K} and the conjugate ${side === "acid" ? "base" : "acid"}`, formula: "pK = −log K; Kₐ × Kb = Kw", work: [`p${K} = −log(${g(k)}) = ${guardP(plog(k))}`, `${side === "acid" ? "Kb" : "Kₐ"} = ${ctx.kwText} ÷ ${gb(k)} = ${g(other)}`] });
	const pct = withSf((reacted / c.v) * 100, Math.min(x.sf, c.sf));
	ctx.record("percent", "Percent ionization", `${fmt(pct)}%`);
	return ctx.finish(`${K} of ${d.label}`, `${K} = x² ÷ (C − x)`, sigNote(ctx), { hide: [p.q] });
}

/** Concentration of an acid or base that gives a pH. */
function findConcentration(ctx: Context, d: Dissolved, w: Weak | null): FormulaResult {
	const p = ctx.input.p!;
	if (d.what.type === "strong" && d.what.then) throw new ChemError("Working back from a pH isn't available yet for H₂SO₄, because it has more than one ionization step");
	const side = sideOf(d, w);
	if (w) showConstants(ctx, d, w, [0]);
	const all = ctx.fromP(p.q, p.value);
	const [ion, x, water] = side === "acid" ? (["H⁺", all.H, all.OH] as const) : (["OH⁻", all.OH, all.H] as const);
	const reacted = x.v - water.v;
	if (reacted <= 0) throw new ChemError(`A solution of ${d.label} should be ${side === "acid" ? "acidic" : "basic"}, but this pH isn't`);
	const matters = water.v / x.v > 0.005;
	const other = side === "acid" ? "OH⁻" : "H⁺";
	const xText = matters ? `x = [${ion}] − [${other}], because water adds some too` : `x = [${ion}]`;
	let c: Measured;
	if (!w) {
		const count = d.what.type === "strong" ? d.what.count : 1;
		c = withSf(reacted / count, x.sf);
		ctx.steps.push({ title: "Concentration", formula: `C = x${count > 1 ? ` ÷ ${count}` : ""}, with ${xText}`, work: [`C = ${guard(reacted, x.sf)}${count > 1 ? ` ÷ ${count}` : ""} = ${g(c)} M`] });
	} else {
		const typedKb = ctx.input.k.find((k) => k.kind === "Kb");
		const k = side === "acid" ? w.ka[0] : (typedKb?.value ?? (w.source ? tableKb(d, 0) : null) ?? over(ctx.kw, w.ka[0]));
		const K = side === "acid" ? "Kₐ" : "Kb";
		c = withSf(reacted + (x.v * reacted) / k.v, Math.min(x.sf, k.sf));
		ctx.steps.push({
			title: "Concentration",
			formula: `${K} = [${ion}]·x ÷ (C − x), so C = x + [${ion}]·x ÷ ${K}, with ${xText}`,
			work: [`C = ${guard(reacted, x.sf)} + ${g(x)} × ${guard(reacted, x.sf)} ÷ ${gb(k)} = ${g(c)} M`],
		});
	}
	const f = molarUnit(d.unit);
	ctx.record("C", brackets(d.label), `${fmt(scale(c, 1 / f))} ${d.unit}`);
	commonWarnings(ctx, c.v);
	return ctx.finish(`Concentration of ${d.label}`, w ? "from the pH and the constant" : `strong ${side}`, sigNote(ctx), { always: ["C"], hide: [p.q] });
}

// ---------------------------------------------------------------------------
// Buffers
// ---------------------------------------------------------------------------

/** Atom counts and charge, to check that two formulas differ by one H⁺. */
function isPair(acid: Particle, base: Particle): boolean {
	if (acid.charge - base.charge !== 1) return false;
	const text = (p: Particle) => (p.charge ? `${p.formula}^${Math.abs(p.charge)}${p.charge > 0 ? "+" : "-"}` : p.formula);
	const a = parseSpecies(text(acid)).atoms;
	const b = parseSpecies(text(base)).atoms;
	return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((el) => (a[el] ?? 0) - (b[el] ?? 0) === (el === "H" ? 1 : 0));
}

interface Pair {
	acid: Dissolved;
	base: Dissolved;
	/** Table entry and the step the pair belongs to. */
	system: AcidSystem | null;
	step: number;
}

function findPair(ds: Dissolved[]): Pair {
	if (ds.length > 2) throw new ChemError("Give one acid and its conjugate base for a buffer. Mixtures of other acids and bases aren't available yet");
	const [x, y] = ds;
	const strongOne = ds.find((d) => d.what.type === "strong");
	if (strongOne) throw new ChemError(`${strongOne.label} is strong, so this isn't a buffer yet. Work out what's left after it reacts, and give the weak acid and its conjugate base`);
	const order = (acid: Dissolved, base: Dissolved): Pair | null => {
		const [a, b] = [acid.what, base.what];
		if (a.type === "generic" || b.type === "generic") {
			if (a.type === "generic" && a.side !== "acid") return null;
			if (b.type === "generic" && b.side !== "base") return null;
			// "acid = ..." next to a formula: the formula says which pair it is.
			if (a.type === "weak") return a.index < a.system.k.length ? { acid, base, system: a.system, step: a.index } : null;
			if (b.type === "weak") return b.index > 0 ? { acid, base, system: b.system, step: b.index - 1 } : null;
			return { acid, base, system: null, step: 0 };
		}
		if (a.type === "strong" || b.type === "strong") return null;
		if (a.type === "weak" && b.type === "weak" && a.system === b.system && b.index === a.index + 1) return { acid, base, system: a.system, step: a.index };
		if (a.type === "other" && b.type === "other" && isPair(a.particle, b.particle)) return { acid, base, system: null, step: 0 };
		return null;
	};
	const pair = order(x, y) ?? order(y, x);
	if (!pair) throw new ChemError(`${x.label} and ${y.label} aren't an acid and its conjugate base (they have to differ by one H⁺), so they don't make a buffer`);
	return pair;
}

function buffer(ctx: Context): FormulaResult {
	const { input } = ctx;
	const { acid, base, system, step } = findPair(input.dissolved);
	const unknown = [acid, base].filter((d) => !d.c);
	if (unknown.length > 1) throw new ChemError("Give the concentration of the acid or the base");
	const [A, B] = [brackets(acid.label), brackets(base.label)];
	if (!unknown.length && acid.moles !== base.moles) throw new ChemError("Give both amounts in moles, or both as concentrations");
	for (const d of [acid, base]) if (d.c) ctx.addGiven(d.moles ? `n(${d.label})` : brackets(d.label), d.typed);
	if (input.p) ctx.addGiven(LABEL[input.p.q], input.p.typed);

	// pKa: given, from the table, or the value to find.
	const wantsK = input.asked.some((q) => /K/.test(q.q)) && !input.k.length && input.p !== null && !unknown.length;
	let ka: Measured | null = null;
	let pka: Measured | null = null;
	if (input.k.length > 1) throw new ChemError("Give one of Kₐ, Kb, pKₐ and pKb; the others follow from it");
	if (system) renumber(input, system);
	const typedK = input.k[0];
	if (typedK) {
		if (typedK.n && typedK.n !== step + 1) throw new ChemError(`This pair is step ${step + 1}, so give Ka${step + 1}`);
		const [label, value] = typedK.typed.split(" = ");
		ctx.addGiven(label, value);
		ka = typedK.kind === "Ka" ? typedK.value : over(ctx.useKw(), typedK.value);
	} else if (!wantsK) {
		if (!system) throw new ChemError(`${acid.label} isn't in the Kₐ table. Add its constant, like: pKa = 4.75`);
		const k = system.k[step];
		ka = k.kind === "Ka" ? k.value : over(ctx.useKw(), k.value);
		const n = system.k.length > 1 ? toSubDigits(step + 1) : "";
		ctx.rows.push({ label: (k.kind === "Ka" ? "Kₐ" : "Kb") + n, value: `${fmt(k.value)} (table)`, source: "constant" });
		ctx.given.push(`${k.kind === "Ka" ? "Kₐ" : "Kb"} from ${system.source}`);
	}
	if (ka) {
		pka = plog(ka);
		if (!typedK?.typed.startsWith("pKₐ")) {
			const fromKb = typedK ? typedK.kind === "Kb" : system!.k[step].kind === "Kb";
			ctx.steps.push({
				title: "pKₐ of the acid",
				formula: fromKb ? "Kₐ = Kw ÷ Kb; pKₐ = −log Kₐ" : "pKₐ = −log Kₐ",
				work: [...(fromKb ? [`Kₐ = ${ctx.kwText} ÷ ${gb(typedK ? typedK.value : system!.k[step].value)} = ${g(ka)}`] : []), `pKₐ = −log(${g(ka)}) = ${guardP(pka)}`],
			});
		}
	}

	const HH = `pH = pKₐ + log(${B} ÷ ${A})`;
	let c1 = acid.c;
	let c2 = base.c;
	let ph: Measured;
	const always: string[] = [];
	if (!input.p) {
		if (unknown.length) throw new ChemError(`Give the pH to find ${brackets(unknown[0].label)}`);
		const ratio = over(c2!, c1!);
		const lg = plog(ratio);
		ph = minus(pka!, lg);
		ctx.steps.push({ title: "Henderson–Hasselbalch", formula: HH, work: [`${B} ÷ ${A} = ${g(c2!)} ÷ ${gb(c1!)} = ${g(ratio)}`, `pH = ${guardP(pka!)} + log(${g(ratio)}) = ${guardP(ph)}`] });
	} else {
		ph = pOf(ctx, input.p);
		if (wantsK) {
			const ratio = over(c2!, c1!);
			pka = plus(ph, plog(ratio));
			ka = antilog(pka);
			ctx.steps.push({ title: "Solve for pKₐ", formula: `pKₐ = pH − log(${B} ÷ ${A})`, work: [`${B} ÷ ${A} = ${g(ratio)}`, `pKₐ = ${guardP(ph)} − log(${g(ratio)}) = ${guardP(pka)}`, `Kₐ = 10^(−pKₐ) = ${g(ka)}`] });
			ctx.recordK(ka, over(ctx.useKw(), ka));
		} else if (unknown.length) {
			const ratio = antilog(minus(pka!, ph));
			const x = unknown[0];
			const other = x === acid ? c2! : c1!;
			const known = x === acid ? base : acid;
			const found = x === acid ? over(other, ratio) : times(other, ratio);
			if (x === acid) c1 = found;
			else c2 = found;
			ctx.steps.push(
				{ title: "Ratio of base to acid", formula: `${B} ÷ ${A} = 10^(pH − pKₐ)`, work: [`${B} ÷ ${A} = 10^(${guardP(ph)} − ${guardP(pka!)}) = ${g(ratio)}`] },
				{ title: `Solve for ${brackets(x.label)}`, work: [`${brackets(x.label)} = ${g(other)} ${x === acid ? "÷" : "×"} ${g(ratio)} = ${g(found)} ${known.moles ? "mol" : "M"}`] },
			);
			if (known.moles && x.a.rest) throw new ChemError(`Ask for ${brackets(x.label)} without a unit, because the other amount is in moles`);
			const f = known.moles ? 1 : molarUnit(x.unit);
			ctx.record("C", known.moles ? `n(${x.label})` : brackets(x.label), `${fmt(scale(found, 1 / f))} ${known.moles ? "mol" : x.unit}`);
			always.push("C");
		} else throw new ChemError("Mark the value to find with ? and leave it out of the given values");
	}

	// Where the approximation holds.
	const ratio = c2!.v / c1!.v;
	if (ratio > 10 * (1 + 1e-9) || ratio < 0.1 * (1 - 1e-9))
		ctx.warn(`The base-to-acid ratio is ${guard(ratio, 1)}, outside 0.1 to 10, so this is a poor buffer: a little acid or base changes its pH a lot`);
	const moles = acid.moles || base.moles;
	if (moles) {
		ctx.steps.push({ title: "Why moles are enough", work: ["Both are in the same volume, so the volume cancels in the ratio"], note: "In a very dilute buffer the pH would shift a little toward 7" });
	} else {
		commonWarnings(ctx, Math.max(c1!.v, c2!.v));
		const k = system && !wantsK ? system.k.map((x, i) => (i === step ? ka!.v : x.kind === "Ka" ? x.value.v : ctx.kw.v / x.value.v)) : [ka!.v];
		const s = system && !wantsK ? step : 0;
		const h = solveH([{ c: c1!.v, k, start: s, strong: 0 }, { c: c2!.v, k, start: s + 1, strong: 0 }], ctx.kw.v);
		const exact = -Math.log10(h);
		if (Math.abs(exact - ph.v) > 0.02) {
			ctx.steps.push({
				title: "Check the approximation",
				formula: "Henderson–Hasselbalch assumes the concentrations you mix are the ones at equilibrium",
				work: [`Solving the full equilibrium${input.p ? " with these amounts" : ""} gives pH ${exact.toFixed(2)}, not ${ph.v.toFixed(2)}`],
			});
			ctx.warn(`Henderson–Hasselbalch isn't accurate here: the full equilibrium gives pH ${exact.toFixed(2)}, not ${ph.v.toFixed(2)}. The solution is too dilute, or the acid too strong or too weak, for the approximation`);
		}
	}
	if (!input.p) ctx.fromP("pH", ph);
	if (ka && !wantsK) ctx.recordK(ka, over(ctx.kw, ka));
	const hide = [input.p?.q ?? "", ...(wantsK ? [] : ["Ka", "Kb", "pKb"]), ...(typedK?.typed.startsWith("pKₐ") ? ["pKa"] : [])];
	return ctx.finish("Buffer", HH, sigNote(ctx), { always, hide });
}

/** The pH from whichever of the four was given. */
function pOf(ctx: Context, p: NonNullable<Input["p"]>): Measured {
	if (p.q === "pH") {
		ctx.record("H", LABEL.H, `${fmt(antilog(p.value))} M`);
		return p.value;
	}
	return ctx.fromP(p.q, p.value).pH;
}
