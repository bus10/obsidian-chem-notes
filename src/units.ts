import { ChemError, molarMass } from "./chem";
import { sigFigs, formatSig, roundDecimal } from "./stoich";
import { CONSTANTS, PhysicalConstant, constantByName, describeConstant } from "./constants";

// Significant-figure arithmetic and unit conversion.
//
// Every value carries its precision: `sf` (significant figures, used by × and ÷)
// and `lsd` (the power of ten of its last significant digit, used by + and −).
// Exact numbers have sf = Infinity. Nothing is rounded until the final answer.

export interface SigValue {
	v: number;
	sf: number;
	lsd: number;
	/** The rule that set the precision of this value last. */
	rule: Rule;
}

export type Rule = "given" | "multiply" | "add" | "log" | "antilog" | "exact";

export interface CalcResult {
	kind: "count" | "round" | "arithmetic" | "convert";
	/** The answer, rounded, with its unit if any. */
	answer: string;
	/** "input = answer", ready to paste into a note. */
	line: string;
	sigFigs: number | null;
	explanation: string;
}

const SUP_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
const SUP_MAP: Record<string, string> = { "-": "⁻", "+": "" };
[...SUP_DIGITS].forEach((c, i) => (SUP_MAP[String(i)] = c));
const toSuper = (n: number) => [...String(n)].map((c) => SUP_MAP[c] ?? c).join("");
const fromSuper = (s: string) => s.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]/g, (c) => (c === "⁻" ? "-" : c === "⁺" ? "+" : String(SUP_DIGITS.indexOf(c))));

const mag = (x: number) => (x === 0 ? 0 : Math.floor(Math.log10(Math.abs(x))));

// ---------------------------------------------------------------------------
// Rounding and formatting
// ---------------------------------------------------------------------------

/**
 * Round to `sf` significant figures and write it so the sig figs are unambiguous:
 * 100 (3 sf) -> "100.", 1200 (2 sf) -> "1.2 × 10³", very large/small -> scientific.
 */
export const roundSig = formatSig;

/** Round to a decimal place (lsd = -2 means hundredths). */
export function roundPlace(x: number, lsd: number): string {
	if (!isFinite(lsd)) return trimExact(x);
	const r = roundDecimal(x, lsd);
	if (lsd < 0 && lsd >= -100) return r.toFixed(-lsd);
	if (r === 0) return "0";
	return roundSig(r, mag(r) - lsd + 1);
}

function trimExact(x: number): string {
	const s = Number(x.toPrecision(12));
	const e = mag(s);
	if (s !== 0 && (e >= 9 || e <= -6)) {
		const [m, ex] = s.toExponential().split("e");
		return `${m} × 10${toSuper(parseInt(ex, 10))}`;
	}
	return String(s);
}

function formatValue(x: SigValue): string {
	if (x.rule === "exact") return trimExact(x.v);
	if (x.rule === "add" || x.rule === "log") return roundPlace(x.v, x.lsd);
	return roundSig(x.v, x.sf);
}

// ---------------------------------------------------------------------------
// Numbers as typed
// ---------------------------------------------------------------------------

const NUM_RE = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+|\s*[x×*·]\s*10\s*(?:\^\s*[+-]?\d+|[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+))?/;

function normaliseNumber(text: string): string {
	return fromSuper(text.replace(/−/g, "-").replace(/[()\s]/g, ""))
		.replace(/[x×*·]10\^?/i, "e")
		.replace(/,/g, "");
}

/** A number as typed, with its sig figs: "25.0" -> 3 sf, lsd -1. */
export function literal(text: string): SigValue {
	const clean = normaliseNumber(text);
	const v = Number(clean);
	if (!isFinite(v)) throw new ChemError(`"${text}" isn't a number`);
	const [mant, exp = "0"] = clean.split(/e/i);
	const e = parseInt(exp, 10);
	const sf = sigFigs(mant);
	let lsd: number;
	if (mant.includes(".")) lsd = e - (mant.split(".")[1]?.length ?? 0);
	else lsd = e + (/[1-9]/.test(mant) ? (/0*$/.exec(mant)?.[0].length ?? 0) : 0);
	return { v, sf, lsd, rule: "given" };
}

const exact = (v: number): SigValue => ({ v, sf: Infinity, lsd: -Infinity, rule: "exact" });
const withSf = (v: number, sf: number, rule: Rule): SigValue => ({ v, sf, lsd: isFinite(sf) ? mag(v) - sf + 1 : -Infinity, rule });
const withLsd = (v: number, lsd: number, rule: Rule): SigValue => ({ v, lsd, sf: isFinite(lsd) ? Math.max(1, mag(v) - lsd + 1) : Infinity, rule });

// ---------------------------------------------------------------------------
// Expression evaluator: + − × ÷ ^ ( ), log, ln, sqrt, exp
// ---------------------------------------------------------------------------

type Tok = { t: "num"; text: string } | { t: "op"; v: string } | { t: "fn"; v: string } | { t: "const"; c: PhysicalConstant } | { t: "(" } | { t: ")" };

function tokenize(src: string): Tok[] {
	const out: Tok[] = [];
	let s = src.replace(/−/g, "-").replace(/÷/g, "/").trim();
	while (s.length) {
		const ws = /^\s+/.exec(s);
		if (ws) {
			s = s.slice(ws[0].length);
			continue;
		}
		const num = NUM_RE.exec(s);
		if (num) {
			out.push({ t: "num", text: num[0] });
			s = s.slice(num[0].length);
			continue;
		}
		const fn = /^(log|ln|sqrt|exp|√)/i.exec(s);
		if (fn) {
			out.push({ t: "fn", v: fn[0] === "√" ? "sqrt" : fn[0].toLowerCase() });
			s = s.slice(fn[0].length);
			continue;
		}
		const word = /^[A-Za-z_]+/.exec(s);
		if (word && word[0] !== "x") {
			const c = constantByName(word[0]);
			if (!c) throw new ChemError(`Unknown name "${word[0]}". Constants you can use: ${CONSTANTS.map((k) => k.key).join(", ")}`);
			out.push({ t: "const", c });
			s = s.slice(word[0].length);
			continue;
		}
		const sup = /^[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+/.exec(s);
		if (sup) {
			out.push({ t: "op", v: "^" }, { t: "num", text: fromSuper(sup[0]) });
			s = s.slice(sup[0].length);
			continue;
		}
		const c = s[0];
		if ("+-*/^".includes(c)) out.push({ t: "op", v: c });
		else if ("×·x".includes(c)) out.push({ t: "op", v: "*" });
		else if (c === "(" || c === "[") out.push({ t: "(" });
		else if (c === ")" || c === "]") out.push({ t: ")" });
		else throw new ChemError(`I don't understand "${c}" in the expression`);
		s = s.slice(1);
	}
	return out;
}

function evaluate(src: string): SigValue {
	const toks = tokenize(src);
	let i = 0;
	const peek = () => toks[i];
	const isOp = (v: string) => peek()?.t === "op" && (peek() as { v: string }).v === v;

	function expr(): SigValue {
		let left = term();
		while (isOp("+") || isOp("-")) {
			const op = (toks[i++] as { v: string }).v;
			const right = term();
			const v = op === "+" ? left.v + right.v : left.v - right.v;
			left = withLsd(v, Math.max(left.lsd, right.lsd), "add");
			if (!isFinite(left.lsd)) left = exact(v);
		}
		return left;
	}
	function term(): SigValue {
		let left = unary();
		while (isOp("*") || isOp("/") || peek()?.t === "(" || peek()?.t === "fn" || peek()?.t === "const") {
			const op = isOp("*") || isOp("/") ? (toks[i++] as { v: string }).v : "*";
			const right = unary();
			if (op === "/" && right.v === 0) throw new ChemError("Can't divide by zero");
			const v = op === "*" ? left.v * right.v : left.v / right.v;
			const sf = Math.min(left.sf, right.sf);
			left = isFinite(sf) ? withSf(v, sf, "multiply") : exact(v);
		}
		return left;
	}
	function unary(): SigValue {
		if (isOp("-")) {
			i++;
			const x = unary();
			return { ...x, v: -x.v };
		}
		if (isOp("+")) {
			i++;
			return unary();
		}
		return power();
	}
	function power(): SigValue {
		const baseTok = peek();
		const base = atom();
		if (!isOp("^")) return base;
		i++;
		const start = i;
		const ex = unary();
		const expToks = toks.slice(start, i);
		const v = base.v ** ex.v;
		if (!isFinite(v)) throw new ChemError("That number is too big");
		// 10^x: if x is a plain integer it's just notation (exact); otherwise it's an antilog.
		const baseIsTen = baseTok?.t === "num" && baseTok.text === "10";
		const plain = expToks.filter((t) => !(t.t === "op" && (t.v === "-" || t.v === "+")));
		const expIsInt = plain.length === 1 && plain[0].t === "num" && /^\d+$/.test(plain[0].text);
		if (baseIsTen) return expIsInt ? exact(v) : withSf(v, Math.max(1, -ex.lsd), "antilog");
		return isFinite(base.sf) ? withSf(v, base.sf, "multiply") : exact(v);
	}
	function atom(): SigValue {
		const t = toks[i++];
		if (!t) throw new ChemError("The expression ends too soon");
		if (t.t === "num") {
			if (t.text === "10" && isOp("^")) return exact(10);
			return literal(t.text);
		}
		if (t.t === "const") return t.c.exact ? exact(t.c.value) : withSf(t.c.value, t.c.sigFigs, "multiply");
		if (t.t === "(") {
			const x = expr();
			if (toks[i++]?.t !== ")") throw new ChemError("Missing )");
			return x;
		}
		if (t.t === "fn") {
			const x = peek()?.t === "(" ? atom() : power();
			switch (t.v) {
				case "log":
				case "ln": {
					if (x.v <= 0) throw new ChemError("log needs a positive number");
					const v = t.v === "log" ? Math.log10(x.v) : Math.log(x.v);
					return isFinite(x.sf) ? withLsd(v, -x.sf, "log") : exact(v);
				}
				case "exp":
					return isFinite(x.lsd) ? withSf(Math.exp(x.v), Math.max(1, -x.lsd), "antilog") : exact(Math.exp(x.v));
				case "sqrt":
					if (x.v < 0) throw new ChemError("Can't take the square root of a negative number");
					return isFinite(x.sf) ? withSf(Math.sqrt(x.v), x.sf, "multiply") : exact(Math.sqrt(x.v));
			}
		}
		throw new ChemError("The expression isn't complete");
	}

	const result = expr();
	if (!isFinite(result.v)) throw new ChemError("Result exceeds numeric range");
	if (i < toks.length) throw new ChemError("I couldn't read the whole expression");
	return result;
}

const RULES: Record<Rule, string> = {
	given: "",
	exact: "All the numbers are exact, so nothing was rounded.",
	multiply: "× and ÷: the answer keeps as many sig figs as the least precise number.",
	add: "+ and −: the answer keeps as many decimal places as the least precise number.",
	log: "log/ln: the answer has as many decimal places as the number had sig figs.",
	antilog: "10ˣ and eˣ: the answer has as many sig figs as the exponent had decimal places.",
};

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

// ---------------------------------------------------------------------------
// Units
// ---------------------------------------------------------------------------

// Dimensions: length, mass, time, temperature, amount, current
type Dims = [number, number, number, number, number, number];
interface UnitDef {
	f: number; // factor to SI
	d: Dims;
}
const D = (l = 0, m = 0, t = 0, k = 0, n = 0, i = 0): Dims => [l, m, t, k, n, i];

const BASE: Record<string, UnitDef> = {
	m: { f: 1, d: D(1) },
	g: { f: 1e-3, d: D(0, 1) },
	s: { f: 1, d: D(0, 0, 1) },
	K: { f: 1, d: D(0, 0, 0, 1) },
	mol: { f: 1, d: D(0, 0, 0, 0, 1) },
	A: { f: 1, d: D(0, 0, 0, 0, 0, 1) },
	L: { f: 1e-3, d: D(3) },
	l: { f: 1e-3, d: D(3) },
	M: { f: 1e3, d: D(-3, 0, 0, 0, 1) },
	Pa: { f: 1, d: D(-1, 1, -2) },
	bar: { f: 1e5, d: D(-1, 1, -2) },
	J: { f: 1, d: D(2, 1, -2) },
	cal: { f: 4.184, d: D(2, 1, -2) },
	eV: { f: 1.602176634e-19, d: D(2, 1, -2) },
	W: { f: 1, d: D(2, 1, -3) },
	N: { f: 1, d: D(1, 1, -2) },
	C: { f: 1, d: D(0, 0, 1, 0, 0, 1) },
	V: { f: 1, d: D(2, 1, -3, 0, 0, -1) },
	Hz: { f: 1, d: D(0, 0, -1) },
};
const OTHER: Record<string, UnitDef> = {
	atm: { f: 101325, d: D(-1, 1, -2) },
	torr: { f: 101325 / 760, d: D(-1, 1, -2) },
	Torr: { f: 101325 / 760, d: D(-1, 1, -2) },
	mmHg: { f: 101325 / 760, d: D(-1, 1, -2) },
	inHg: { f: 3386.389, d: D(-1, 1, -2) },
	psi: { f: 6894.757293, d: D(-1, 1, -2) },
	Cal: { f: 4184, d: D(2, 1, -2) },
	kWh: { f: 3.6e6, d: D(2, 1, -2) },
	min: { f: 60, d: D(0, 0, 1) },
	h: { f: 3600, d: D(0, 0, 1) },
	hr: { f: 3600, d: D(0, 0, 1) },
	d: { f: 86400, d: D(0, 0, 1) },
	day: { f: 86400, d: D(0, 0, 1) },
	Å: { f: 1e-10, d: D(1) },
	in: { f: 0.0254, d: D(1) },
	ft: { f: 0.3048, d: D(1) },
	yd: { f: 0.9144, d: D(1) },
	mi: { f: 1609.344, d: D(1) },
	lb: { f: 0.45359237, d: D(0, 1) },
	oz: { f: 0.028349523125, d: D(0, 1) },
	gal: { f: 3.785411784e-3, d: D(3) },
	qt: { f: 3.785411784e-3 / 4, d: D(3) },
	cc: { f: 1e-6, d: D(3) },
	u: { f: 1.66053906892e-27, d: D(0, 1) },
	amu: { f: 1.66053906892e-27, d: D(0, 1) },
	Da: { f: 1.66053906892e-27, d: D(0, 1) },
	"°C": { f: 1, d: D(0, 0, 0, 1) },
	"°F": { f: 5 / 9, d: D(0, 0, 0, 1) },
};
const TEMP_ALIASES: Record<string, string> = { "℃": "°C", degC: "°C", oC: "°C", "℉": "°F", degF: "°F", oF: "°F" };
const PREFIX: Record<string, number> = {
	T: 1e12, G: 1e9, M: 1e6, k: 1e3, h: 1e2, da: 10, d: 0.1, c: 1e-2, m: 1e-3, µ: 1e-6, μ: 1e-6, u: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15,
};

interface Unit {
	f: number;
	d: Dims;
	temp: "°C" | "°F" | "K" | null; // a lone temperature unit (for offset conversions)
}

function lookupSymbol(sym: string): UnitDef | null {
	sym = TEMP_ALIASES[sym] ?? sym;
	if (OTHER[sym]) return OTHER[sym];
	if (BASE[sym]) return BASE[sym];
	for (const [p, pf] of Object.entries(PREFIX)) {
		if (sym.startsWith(p) && BASE[sym.slice(p.length)] && sym.length > p.length) {
			const b = BASE[sym.slice(p.length)];
			if (sym.slice(p.length) === "K") continue;
			return { f: pf * b.f, d: b.d };
		}
	}
	return null;
}

/** Parse "g/mL", "J/(mol·K)", "kg m^-3", "cm3", "mol L⁻¹". */
export function parseUnit(text: string): Unit {
	const t = fromSuper(text.trim()).replace(/−/g, "-").replace(/deg ?([CF])/g, "deg$1").replace(/° ([CF])/g, "°$1");
	if (!t) throw new ChemError("Missing unit");
	let f = 1;
	const d: Dims = D();
	const parts = t.split("/");
	let factors = 0;
	parts.forEach((part, pi) => {
		const sign = pi === 0 ? 1 : -1;
		for (const raw of part.replace(/[()]/g, "").split(/[\s*·.×]+/)) {
			if (!raw) continue;
			if (raw === "1" && pi === 0) continue; // "1/s"
			const m = /^(.+?)\^?([+-]?\d+)?$/.exec(raw);
			if (!m) throw new ChemError(`Unknown unit "${raw}"`);
			const def = lookupSymbol(m[1]);
			if (!def) throw new ChemError(`Unknown unit "${m[1]}"`);
			const p = (m[2] ? parseInt(m[2], 10) : 1) * sign;
			f *= def.f ** p;
			for (let k = 0; k < 6; k++) d[k] += def.d[k] * p;
			factors++;
		}
	});
	if (!factors) throw new ChemError("Missing unit");
	const lone = TEMP_ALIASES[t] ?? t;
	const temp = lone === "°C" || lone === "°F" || lone === "K" ? (lone as Unit["temp"]) : null;
	return { f, d, temp };
}

const sameDims = (a: Dims, b: Dims) => a.every((x, i) => x === b[i]);

const DIM_NAMES = ["length", "mass", "time", "temperature", "amount", "current"];
function describeDims(d: Dims): string {
	const known: [Dims, string][] = [
		[D(1), "length"], [D(0, 1), "mass"], [D(0, 0, 1), "time"], [D(0, 0, 0, 1), "temperature"], [D(0, 0, 0, 0, 1), "amount (mol)"],
		[D(3), "volume"], [D(-1, 1, -2), "pressure"], [D(2, 1, -2), "energy"], [D(-3, 0, 0, 0, 1), "concentration"],
		[D(-3, 1), "density"], [D(0, 1, 0, 0, -1), "molar mass"], [D(2, 1, -2, 0, -1), "energy per mole"],
	];
	const k = known.find(([kd]) => sameDims(kd, d));
	if (k) return k[1];
	return d.map((x, i) => (x ? `${DIM_NAMES[i]}${x === 1 ? "" : "^" + x}` : "")).filter(Boolean).join("·") || "no units";
}

/** "25 C to K": a bare C or F next to a temperature unit means degrees. */
function fixTemp(unit: string, other: string): string {
	const o = other.trim().split(/\s+/)[0];
	const isTemp = /^(K|°[CF]|℃|℉|deg ?[CF]|[CF])$/.test(o);
	return isTemp && /^[CF]$/.test(unit.trim()) ? "°" + unit.trim() : unit;
}

/** "25.0 mL to L" -> ["25.0 mL", "L"]. Splits at the last "to" so "12 in to cm" works. */
function splitConversion(text: string): [string, string] | null {
	const t = text.trim().replace(/\s*\?$/, "");
	const seps = [...t.matchAll(/\s+(?:to|into|->|→|=)\s+/g)];
	const sep = seps.length ? seps[seps.length - 1] : /\s+in\s+/.exec(t);
	if (!sep || sep.index === undefined) return null;
	const left = t.slice(0, sep.index).trim();
	const right = t.slice(sep.index + sep[0].length).trim();
	return left && right ? [left, right] : null;
}

function convert(text: string): CalcResult {
	const m = splitConversion(text);
	if (!m) throw new ChemError("Write a conversion like: 25.0 mL to L");
	const left = m[0];
	const toUnitText = m[1];
	const num = /^[+\-−]?/.exec(left)![0];
	const numMatch = NUM_RE.exec(left.slice(num.length));
	if (!numMatch) throw new ChemError(`Start with a number, like "25.0 mL to L"`);
	const value = literal(numMatch[0]);
	if (num === "-" || num === "−") value.v = -value.v;
	const rest = left.slice(num.length + numMatch[0].length).trim();
	if (!rest) throw new ChemError("Add a unit after the number");

	// Units first, then an optional formula ("5.00 g NaCl to mol", "1.0 g Mg to mol")
	const words = rest.split(/\s+/);
	let unitWords = 0;
	let from: Unit | null = null;
	let firstErr: unknown = null;
	for (let uw = 1; uw <= words.length && !from; uw++) {
		try {
			const u = parseUnit(fixTemp(words.slice(0, uw).join(" "), toUnitText));
			if (uw < words.length) molarMass(words.slice(uw).join(" "));
			from = u;
			unitWords = uw;
		} catch (e) {
			firstErr ??= e;
		}
	}
	if (!from) throw firstErr;
	const formula = words.slice(unitWords).join(" ");
	const to = parseUnit(fixTemp(toUnitText, rest));
	const fromText = words.slice(0, unitWords).join(" ");
	const x = value.v;
	let result: number;
	let sf = value.sf;
	let note = "";
	let answer: string;

	if (from.temp && to.temp && (from.temp !== "K" || to.temp !== "K")) {
		const toK = (v: number, u: string) => (u === "°C" ? v + 273.15 : u === "°F" ? (v - 32) * (5 / 9) + 273.15 : v);
		const fromK = (v: number, u: string) => (u === "°C" ? v - 273.15 : u === "°F" ? (v - 273.15) * (9 / 5) + 32 : v);
		result = from.temp === to.temp ? x : fromK(toK(x, from.temp), to.temp);
		// Subtract in hundredths to avoid cancellation near zero Celsius.
		if (from.temp === "K" && to.temp === "°C") {
			const [mantissa, exponent] = x.toExponential().split("e");
			result = (Number(mantissa + "e" + (Number(exponent) + 2)) - 27315) / 100;
		}
		// The 273.15 offset is exact.
		const lsd = value.lsd;
		answer = roundPlace(result, lsd);
		sf = Math.max(1, mag(result) - lsd + 1);
		note = "Temperature scales are offset from each other, so the answer keeps the decimal places of the measurement, not its sig figs.";
	} else {
		let si = x * from.f;
		const diff = from.d.map((v, i) => v - to.d[i]) as Dims;
		if (!sameDims(from.d, to.d)) {
			const k = diff[1];
			const massMole = k !== 0 && diff[4] === -k && diff.every((v, i) => i === 1 || i === 4 || v === 0);
			if (!massMole)
				throw new ChemError(`Can't convert ${describeDims(from.d)} (${fromText}) to ${describeDims(to.d)} (${toUnitText})`);
			if (!formula) throw new ChemError(`To go between grams and moles, add a formula: "${left} NaCl to ${toUnitText}"`);
			const mm = molarMass(formula);
			const kgPerMol = mm.total / 1000;
			si = k > 0 ? si / kgPerMol ** k : si * kgPerMol ** -k;
			note = `Using M(${mm.formula}) = ${mm.total.toFixed(2)} g/mol.`;
		}
		result = si / to.f;
		answer = roundSig(result, sf);
	}
	const fromDisplay = `${num === "-" || num === "−" ? "-" : ""}${numMatch[0]} ${fromText}${formula ? " " + formula : ""}`;
	return {
		kind: "convert",
		answer: `${answer} ${toUnitText}`,
		line: `${fromDisplay} = ${answer} ${toUnitText}`,
		sigFigs: sf,
		explanation: [note || `Conversion factors are exact, so the answer keeps the ${plural(value.sf, "sig fig")} of ${numMatch[0]}.`]
			.filter(Boolean)
			.join(" "),
	};
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

/**
 * One box for everything:
 *   "0.00250"              -> counts sig figs
 *   "123.456 to 3 sf"      -> rounds
 *   "12.0 * 3.456 / 2.1"   -> arithmetic with sig-fig rules
 *   "-log(1.0e-3)"         -> 3.00
 *   "25.0 mL to L"         -> unit conversion; "5.00 g NaCl to mol" uses the molar mass
 */
export function calculate(input: string): CalcResult {
	const text = input.trim().replace(/\s*=\s*\??$/, "");
	if (!text) throw new ChemError("Type a number, a calculation or a conversion");

	const round = /^(.+?)\s+(?:to|in)\s+(\d+)\s*(?:sf|s\.f\.|sig\.? ?figs?|significant figures?|sig figures?)$/i.exec(text);
	if (round) {
		const x = literal(round[1]);
		const n = parseInt(round[2], 10);
		if (n > 15) throw new ChemError("At most 15 significant figures are supported");
		if (n < 1) throw new ChemError("Round to at least 1 significant figure");
		const ans = roundSig(x.v, n);
		return { kind: "round", answer: ans, line: `${round[1].trim()} ≈ ${ans}`, sigFigs: n, explanation: `Rounded to ${plural(n, "significant figure")}.` };
	}

	const single = NUM_RE.exec(text.replace(/^[+-]/, ""));
	if (single && single[0].length === text.replace(/^[+-]/, "").length) {
		const x = literal(single[0]);
		const mant = normaliseNumber(single[0]).split(/e/i)[0];
		const ambiguous = !mant.includes(".") && /[1-9]0+$/.test(mant);
		return {
			kind: "count",
			answer: plural(x.sf, "significant figure"),
			line: `${text} (${plural(x.sf, "sig fig")})`,
			sigFigs: x.sf,
			explanation: ambiguous
				? `Trailing zeros without a decimal point aren't counted. Write ${mant}. or use scientific notation if they're measured.`
				: x.lsd < 0
					? `Precise to the ${placeName(x.lsd)}.`
					: "",
		};
	}

	const conv = splitConversion(text);
	if (conv && /[A-Za-zµμÅ°℃℉]/.test(conv[0].replace(/\b(?:log|ln|sqrt|exp)\b/g, ""))) return convert(text);

	const r = evaluate(text);
	const ans = formatValue(r);
	const used = [...new Map(tokenize(text).flatMap((t) => (t.t === "const" ? [[t.c.key, t.c] as const] : []))).values()];
	const sf = isFinite(r.sf) ? (r.rule === "add" || r.rule === "log" ? sigCount(ans) : r.sf) : null;
	return {
		kind: "arithmetic",
		answer: ans,
		line: `${text} = ${ans}`,
		sigFigs: sf,
		explanation: [
			RULES[r.rule],
			sf && r.rule !== "log" ? `Answer: ${plural(sf, "sig fig")}.` : "",
			r.rule === "multiply" && /(?:^|[^\d.])[1-9]\d?(?![\d.]|\s*[x×*·]\s*10)/.test(text.replace(/\^\s*-?\d+|[eE][+-]?\d+/g, ""))
				? "Whole numbers like 2 count as written (2 = 1 sig fig). If one is exact, like a count or a coefficient, write it as 2.000 so it doesn't limit the answer."
				: "",
			used.length
				? `Constants: ${used.map(describeConstant).join("; ")}. Exact constants don't limit sig figs. Expressions don't carry units, so each constant is in the units shown.`
				: "",
		]
			.filter(Boolean)
			.join(" "),
	};
}

function sigCount(formatted: string): number {
	const t = formatted.replace(/^-/, "").split(" × ")[0];
	return sigFigs(t.endsWith(".") ? t : t);
}

function placeName(lsd: number): string {
	const names: Record<number, string> = { [-1]: "tenths", [-2]: "hundredths", [-3]: "thousandths" };
	return names[lsd] ?? `10${toSuper(lsd)} place`;
}
