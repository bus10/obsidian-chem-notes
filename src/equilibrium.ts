import { ChemError, Species, balance, formatChem, molarMass, parseSpecies, toSup } from "./chem";
import {
	Assignment,
	BlockIssue,
	BlockType,
	DIMS,
	FormulaResult,
	FormulaRow,
	GridTable,
	Measured,
	REACTION_ARROW,
	exactly,
	fmt,
	hasDims,
	isBlank,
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
	unitAndRest,
} from "./blockkit";
import { constantByName, constantValueText } from "./constants";
import { Category, ELEMENT_BY_SYMBOL } from "./elements";
import { Step, guard } from "./steps";
import { parseUnit } from "./units";

// Equilibrium blocks: ICE tables, Q against K, and Kc ⇄ Kp. Pure logic only;
// blockview.ts renders the result.
//
//   N2 + 3H2 <=> 2NH3         H2 + I2 <=> 2HI
//   [N2] = 0.100 M            [H2] = 0.100 M
//   [H2] = 0.200 M            [I2] = 0.100 M
//   Kc = 0.50                 [HI]eq = 0.158 M
//   [NH3] = ?                 Kc = ?
//
// The extent of reaction is found numerically between the points where something runs
// out, so any stoichiometry is solved exactly. K belongs to the equation as written, so
// typed coefficients (including fractions) are kept when they balance.

// ---------------------------------------------------------------------------
// Solver
// ---------------------------------------------------------------------------

export interface Term {
	/** Signed coefficient: negative for reactants. */
	nu: number;
	/** Starting concentration or pressure. */
	c0: number;
}

/**
 * The extent ξ at which Π(c₀ + νξ)^ν = K, with the equilibrium amounts. ln Q rises
 * steadily with ξ, from −∞ where a product runs out to +∞ where a reactant does, so
 * there's exactly one root. The search measures from whichever end is nearer, which
 * keeps tiny leftovers accurate when K is very large or very small.
 */
export function solveExtent(terms: Term[], k: number): { extent: number; amounts: number[] } {
	const limit = (sign: 1 | -1) => Math.min(...terms.filter((t) => Math.sign(t.nu) === sign).map((t) => t.c0 / Math.abs(t.nu)));
	const lo = -limit(1);
	let hi = limit(-1);
	if (!isFinite(lo) && !isFinite(hi)) throw new ChemError("Nothing in this reaction has a concentration or pressure that can change");
	if (lo === 0 && hi === 0) throw new ChemError("Nothing can react: something is missing on both sides");
	const lnK = Math.log(k);
	/** Amounts at a distance d from an end, with whatever runs out there exactly 0 at d = 0. */
	const from = (end: number, dir: 1 | -1) => {
		const base = terms.map((t) => {
			const c = t.c0 + t.nu * end;
			return Math.abs(c) <= 1e-14 * t.c0 ? 0 : c;
		});
		return (d: number) => base.map((c, i) => c + terms[i].nu * dir * d);
	};
	const lnQ = (amounts: number[]) => amounts.reduce((s, c, i) => s + terms[i].nu * Math.log(Math.max(c, 0)), 0);
	const search = (at: (d: number) => number[], width: number, rising: boolean) => {
		// Bisect on log d, which finds a root of any size.
		let a = -320;
		let b = Math.log10(width);
		for (let i = 0; i < 200 && b - a > 1e-16 * Math.max(1, Math.abs(b)); i++) {
			const mid = (a + b) / 2;
			if (lnQ(at(10 ** mid)) > lnK === rising) b = mid;
			else a = mid;
		}
		return 10 ** ((a + b) / 2);
	};
	if (isFinite(lo)) {
		const at = from(lo, 1);
		// With only products in K, there's no upper end; go up until Q passes K.
		let width = (hi - lo) / 2;
		if (!isFinite(hi)) {
			width = 1;
			while (lnQ(at(width)) < lnK) width *= 2;
			hi = Infinity;
		}
		if (hi === Infinity || lnQ(at(width)) >= lnK) {
			const d = search(at, width, true);
			return { extent: lo + d, amounts: at(d) };
		}
	}
	const at = from(hi, -1);
	let width = (hi - lo) / 2;
	if (!isFinite(width)) {
		width = 1;
		while (lnQ(at(width)) > lnK) width *= 2;
	}
	const d = search(at, width, false);
	return { extent: hi - d, amounts: at(d) };
}

// ---------------------------------------------------------------------------
// Reading the reaction
// ---------------------------------------------------------------------------

/** A coefficient as typed: 3, 1/2 or 0.5. */
const COEF = /^(\d+\s*\/\s*\d+|\d*\.\d+|\d+|[½⅓⅔¼¾])\s*(?=[A-Za-z([])/;
const FRACTIONS: Record<string, string> = { "½": "1/2", "⅓": "1/3", "⅔": "2/3", "¼": "1/4", "¾": "3/4" };

interface Part {
	/** Formatted, with its state, e.g. "NH₃(g)". */
	label: string;
	/** Without the state. */
	name: string;
	/** null for placeholders such as A and B. */
	sp: Species | null;
	state: string;
	nu: number;
	/** |ν| as shown, e.g. "3" or "1/2". */
	coef: string;
	/** Pure solids, pure liquids and the solvent don't appear in K. */
	pure: boolean;
}

interface Reaction {
	text: string;
	parts: Part[];
}

const coefValue = (text: string) => {
	const [a, b] = text.split("/").map(Number);
	return b === undefined ? a : a / b;
};

const stateOf = (text: string) => /\(\s*(s|l|g|aq)\s*\)\s*$/i.exec(text)?.[1].toLowerCase() ?? "";

function conserves(parts: { sp: Species; nu: number }[]): boolean {
	const totals: Record<string, number> = {};
	for (const { sp, nu } of parts) {
		totals.charge = (totals.charge ?? 0) + sp.charge * nu;
		for (const [el, n] of Object.entries(sp.atoms)) totals[el] = (totals[el] ?? 0) + n * nu;
	}
	return Object.values(totals).every((x) => Math.abs(x) < 1e-9);
}

function readReaction(line: number, text: string, issues: BlockIssue[]): Reaction {
	const m = REACTION_ARROW.exec(text)!;
	const sides = [text.slice(0, m.index), text.slice(m.index + m[0].length)].map((side) => side.split(/\s+\+\s+/).map((t) => t.trim()).filter(Boolean));
	if (!sides[0].length || !sides[1].length) throw new ChemError("Both sides of the arrow need at least one species");
	const terms = sides.flatMap((side, i) =>
		side.map((t) => {
			const c = COEF.exec(t);
			const typed = c ? (FRACTIONS[c[1]] ?? c[1].replace(/\s/g, "")) : "1";
			if (!(coefValue(typed) > 0) || !isFinite(coefValue(typed))) throw new ChemError(`"${typed}" isn't a coefficient`);
			return { body: c ? t.slice(c[0].length) : t, coef: typed, hasCoef: c !== null, sign: i === 0 ? -1 : 1 };
		}),
	);
	const letter = /^[A-Z](?:\s*\((?:s|l|g|aq)\))?$/i;
	const letters = terms.every((t) => letter.test(t.body));
	let species: (Species | null)[];
	try {
		species = terms.map((t) => parseSpecies(t.body));
	} catch (e) {
		// "A + 2B <=> C": placeholders, so the coefficients are taken as typed.
		if (!letters) throw e;
		species = terms.map(() => null);
	}
	let coefs = terms.map((t) => t.coef);
	const known = species.filter((s): s is Species => s !== null);
	if (known.length === terms.length && !conserves(known.map((sp, i) => ({ sp, nu: terms[i].sign * coefValue(coefs[i]) })))) {
		let bal;
		try {
			bal = balance(`${terms.filter((t) => t.sign < 0).map((t) => t.body).join(" + ")} <=> ${terms.filter((t) => t.sign > 0).map((t) => t.body).join(" + ")}`);
		} catch (e) {
			// FeSCN2+ is read as Fe(SCN₂)⁺, so point at the way out when a charge has digits before it.
			const bare = terms.find((t) => /[A-Za-z)\]]\d+[+\-−]$/.test(t.body) && !t.body.includes("^"));
			if (!letters) throw bare ? new ChemError(`${msg(e)}. ${bare.body} is read as ${formatChem(bare.body)}. If that's not what you meant, write its charge with ^, like FeSCN^2+`) : e;
		}
		if (bal) {
			coefs = bal.coefficients.map(String);
			issues.push({ line, message: `This equation isn't balanced as written. Using ${bal.text}, and taking K to be for that equation`, level: "warning" });
		} else species = terms.map(() => null);
	}
	for (const n of new Set(known.flatMap((s) => (s.note ? [s.note] : [])))) issues.push({ line, message: n, level: "warning" });

	const states = terms.map((t) => stateOf(t.body));
	const inWater = states.includes("aq") || species.some((s) => s !== null && s.charge !== 0);
	const parts = terms.map((t, i): Part => {
		const sp = species[i];
		const label = formatChem(t.body);
		const water = sp !== null && sp.charge === 0 && sp.formula === "H2O" && !states[i] && inWater;
		if (water) issues.push({ line, message: "H₂O is the solvent here, so it's left out of K. Write H2O(g) if it's a gas", level: "warning" });
		return {
			label,
			name: label.replace(/\((?:s|l|g|aq)\)$/i, ""),
			sp,
			state: states[i],
			nu: t.sign * coefValue(coefs[i]),
			coef: coefs[i],
			pure: states[i] === "s" || states[i] === "l" || water,
		};
	});
	const seen = new Set<string>();
	for (const p of parts) {
		if (seen.has(p.label)) throw new ChemError(`${p.label} is in the equation more than once. Combine or cancel it first`);
		seen.add(p.label);
	}
	const side = (sign: number) => parts.filter((p) => Math.sign(p.nu) === sign).map((p) => (p.coef === "1" ? "" : p.coef.includes("/") ? `${p.coef} ` : p.coef) + p.label).join(" + ");
	return { text: `${side(-1)} ⇌ ${side(1)}`, parts };
}

const METALS = new Set<Category>(["alkali-metal", "alkaline-earth", "transition-metal", "post-transition", "lanthanide", "actinide"]);

/** Neutral formulas that are usually solids: metal compounds, metals, carbon, sulfur. */
function looksSolid(p: Part): boolean {
	if (!p.sp || p.state || p.pure || p.sp.charge !== 0) return false;
	const els = Object.keys(p.sp.atoms);
	return els.some((el) => METALS.has(ELEMENT_BY_SYMBOL[el]?.category)) || /^(?:C|S|S8|P|P4|Si|B)$/.test(p.sp.formula);
}

// ---------------------------------------------------------------------------
// Reading the other lines
// ---------------------------------------------------------------------------

type KKind = "Kc" | "Kp";

/** "Kc", "K_p", "Kₛₚ", "Keq", "Q": which constant a name means. */
function constantName(name: string): { q: "K" | "Q"; kind: KKind | null; label: string } | null {
	const n = name.replace(/[\s_{}]/g, "").replace(/ₚ/g, "p").replace(/ₛ/g, "s").replace(/ₐ/g, "a").replace(/ₑ/g, "e");
	const m = /^([KQ])(c|p|eq|sp|a|b|f|d)?$/.exec(n);
	if (!m) return null;
	const q = m[1] as "K" | "Q";
	if (q === "Q" && m[2] && !/^[cp]$|^sp$/.test(m[2])) return null;
	const label = q + ({ p: "ₚ", sp: "ₛₚ", a: "ₐ" }[m[2] ?? ""] ?? m[2] ?? "");
	return { q, kind: m[2] === "p" ? "Kp" : !m[2] || m[2] === "eq" ? null : "Kc", label };
}

const EXTENT_NAME = /^x$/i;
const SOLUBILITY_NAME = /^(?:s|(?:molar )?solubility)$/i;

interface NameReading {
	species: string;
	when: "initial" | "eq" | null;
	/** Written P(X), so it's a pressure. */
	pressure: boolean;
}

/** Every way to read "[N2]eq", "P(N2)0", "initial N2" or "P_N2" as a species and a moment. */
function nameReadings(name: string): NameReading[] {
	let text = name.trim();
	let when: NameReading["when"] = null;
	const before = /^(initial|start(?:ing)?|equilibrium|eq\.?)\s+/i.exec(text);
	if (before) {
		when = /^e/i.test(before[1]) ? "eq" : "initial";
		text = text.slice(before[0].length);
	}
	const out: NameReading[] = [];
	const add = (t: string, w: NameReading["when"]) => {
		out.push({ species: t, when: w, pressure: false });
		const wrapped = /^\[(.+)\]$/.exec(t);
		if (wrapped) out.push({ species: wrapped[1], when: w, pressure: false });
		const p = /^[Pp]\s*(?:_?\((.+)\)|_\{(.+)\}|_(.+))$/.exec(t);
		if (p) out.push({ species: p[1] ?? p[2] ?? p[3], when: w, pressure: true });
	};
	add(text, when);
	const after = /^(.*[\])}])\s*_?\{?(0|₀|i|init|initial|o|eq|ₑq|e|ₑ|equilibrium)\}?$/i.exec(text) ?? /^(.+?)(?:\s+|_)\(?(initial|init|eq|equilibrium)\)?$/i.exec(text);
	if (after && !when) add(after[1], /^(?:e|ₑ)/i.test(after[2]) ? "eq" : "initial");
	return out;
}

const looksLikeSpecies = (name: string) =>
	nameReadings(name).some((r) => {
		if (/^[A-Z]$/.test(r.species)) return true;
		try {
			parseSpecies(r.species);
			return true;
		} catch {
			return false;
		}
	});

interface Match {
	index: number;
	when: NameReading["when"];
	pressure: boolean;
}

function findPart(name: string, parts: Part[]): Match | null {
	const key = (sp: Species) => JSON.stringify([Object.entries(sp.atoms).sort(), sp.charge]);
	for (const r of nameReadings(name)) {
		const state = stateOf(r.species);
		let hits: number[];
		if (parts.some((p) => p.sp === null)) {
			const bare = r.species.replace(/\((?:s|l|g|aq)\)$/i, "").trim();
			hits = parts.flatMap((p, i) => (p.name === bare ? [i] : []));
		} else {
			let sp: Species;
			try {
				sp = parseSpecies(r.species);
			} catch {
				continue;
			}
			hits = parts.flatMap((p, i) => (p.sp && key(p.sp) === key(sp) ? [i] : []));
		}
		if (hits.length > 1) {
			// H2O(l) and H2O(g): the state decides, or the only one that appears in K.
			const exact = hits.filter((i) => parts[i].state === state);
			const active = hits.filter((i) => !parts[i].pure);
			hits = exact.length === 1 ? exact : active.length === 1 ? active : hits;
			if (hits.length > 1) throw new ChemError(`${formatChem(r.species)} is in the equation more than once; add its state, like ${formatChem(r.species)}(g)`);
		}
		if (hits.length) return { index: hits[0], when: r.when, pressure: r.pressure };
	}
	return null;
}

type AmountKind = "conc" | "pressure" | "mol" | "mass" | "zero";

interface Amount {
	line: number;
	index: number;
	when: Match["when"];
	kind: AmountKind;
	/** M, Pa, mol or g. */
	value: Measured;
	typed: string;
	unitText: string;
	numText: string;
}

function readAmount(a: Assignment, m: Match, part: Part): Amount {
	const base = { line: a.line, index: m.index, when: m.when, numText: a.numText };
	const v = a.value!;
	if (v.v < 0) throw new ChemError("An amount can't be negative");
	if (!a.rest) {
		if (v.v === 0) return { ...base, kind: "zero", value: exactly(0), typed: "0", unitText: "" };
		throw new ChemError(`Add a unit, like: ${a.name} = ${a.numText} ${m.pressure ? "atm" : "M"}`);
	}
	const { unitText, unit, rest } = unitAndRest(a.rest);
	if (rest && formatChem(rest) !== part.name) throw new ChemError(`I don't understand "${rest}" after the unit`);
	const typed = `${a.numText} ${unitText}`;
	const kind: AmountKind | null = hasDims(unit, DIMS.molarity) ? "conc" : hasDims(unit, DIMS.pressure) ? "pressure" : hasDims(unit, DIMS.amount) ? "mol" : hasDims(unit, DIMS.mass) ? "mass" : null;
	if (!kind) throw new ChemError(`"${unitText}" isn't a concentration, pressure or amount (use M, atm, bar, mol or g)`);
	if (m.pressure && kind !== "pressure") throw new ChemError(`"${unitText}" isn't a unit of pressure (use atm, bar, kPa or torr)`);
	if (v.v === 0) return { ...base, kind: "zero", value: exactly(0), typed, unitText };
	const factor = kind === "conc" ? unit.f / 1e3 : kind === "mass" ? unit.f * 1e3 : unit.f;
	return { ...base, kind, value: scale(v, factor), typed, unitText };
}

interface Asked {
	what: "K" | "Q" | "x" | "s" | "amount";
	kind: KKind | null;
	label: string;
	index: number;
	unit: string;
	line: number;
	/** Written [X], so a concentration is wanted. */
	conc?: boolean;
}

interface Input {
	k: { kind: KKind | null; label: string; value: Measured; typed: string } | null;
	t: { value: Measured; typed: string; converted: boolean } | null;
	/** Litres. */
	v: { value: Measured; typed: string } | null;
	amounts: Amount[];
	asked: Asked[];
}

function readLine(line: number, text: string, r: Reaction, input: Input, issues: BlockIssue[]): void {
	const split = splitAssignment(text);
	const note = (why: string) => issues.push({ line, message: `Not used in the calculation: ${why}`, level: "warning" });
	if (!split) return void note("write lines like [N2] = 0.100 M");
	const k = constantName(split.name);
	const match = findPart(split.name, r.parts);
	const isT = split.name === "T";
	const isV = split.name === "V" && !match;
	const extent = !match && EXTENT_NAME.test(split.name);
	const solubility = !match && SOLUBILITY_NAME.test(split.name);
	if (!(k && !match) && !match && !isT && !isV && !extent && !solubility) {
		// "ΔH = −92 kJ" is a note; "[N3] = 0.1 M" is a slip worth stopping for.
		let unit = "";
		try {
			unit = readAssignment(line, text)?.rest ?? "";
		} catch {
			return void note("it isn't a number");
		}
		if (looksLikeSpecies(split.name) && (split.rhs.startsWith("?") || isAmountUnit(unit))) throw new ChemError(`${formatChem(split.name)} isn't in the equation`);
		return void note(`${split.name} isn't part of an equilibrium calculation`);
	}
	const a = readAssignment(line, text)!;
	if (match) {
		const part = r.parts[match.index];
		if (a.unknown) {
			if (part.pure) throw new ChemError(`${part.label} is a pure solid or liquid, so it has no equilibrium concentration to find`);
			if (match.when === "initial") throw new ChemError("This block can't solve for a starting amount yet");
			input.asked.push({ what: "amount", kind: null, label: part.label, index: match.index, unit: a.rest, line, conc: split.name.includes("[") });
			return;
		}
		const amount = readAmount(a, match, part);
		if (input.amounts.some((x) => x.index === amount.index && (x.when === "eq") === (amount.when === "eq"))) throw new ChemError(`${part.label} has more than one ${amount.when === "eq" ? "equilibrium" : "starting"} amount`);
		input.amounts.push(amount);
		return;
	}
	if (k) {
		if (a.unknown) {
			input.asked.push({ what: k.q, kind: k.kind, label: k.label, index: -1, unit: "", line });
			return;
		}
		if (k.q === "Q") throw new ChemError("Q is worked out from the amounts. Write Q = ? to ask for it");
		if (input.k) throw new ChemError("Give one equilibrium constant; the other follows from it");
		if (a.value!.v <= 0) throw new ChemError(`${k.label} must be greater than zero`);
		if (a.rest) {
			try {
				parseUnit(a.rest);
			} catch {
				throw new ChemError(`I don't understand "${a.rest}" after the number (${k.label} has no unit)`);
			}
			issues.push({ line, message: `${k.label} is used without a unit, for amounts in ${k.kind === "Kp" ? "atm (or bar, if the pressures are in bar)" : "mol/L"}`, level: "warning" });
		}
		input.k = { kind: k.kind, label: k.label, value: a.value!, typed: fmt(a.value!) };
		return;
	}
	if (a.unknown) {
		if (isT || isV) throw new ChemError(`This block can't solve for ${split.name}`);
		input.asked.push({ what: solubility ? "s" : "x", kind: null, label: split.name, index: -1, unit: a.rest, line });
		return;
	}
	if (isT) {
		const unit = tempUnit(a.rest);
		if (!unit) throw new ChemError("Give the temperature in K, °C or °F");
		const value = toKelvin(a.value!, unit);
		if (value.v <= 0) throw new ChemError("T is at or below absolute zero");
		input.t = { value, typed: `${a.numText} ${unit}`, converted: unit !== "K" };
		return;
	}
	if (isV) {
		const { unitText, unit, rest } = unitAndRest(a.rest);
		if (rest || !hasDims(unit, DIMS.volume)) throw new ChemError(`"${a.rest}" isn't a unit of volume`);
		if (a.value!.v <= 0) throw new ChemError("V must be greater than zero");
		input.v = { value: scale(a.value!, unit.f * 1e3), typed: `${a.numText} ${unitText}` };
		return;
	}
	throw new ChemError(`${split.name} is worked out by the block. Write ${split.name} = ? to ask for it`);
}

function isAmountUnit(text: string): boolean {
	try {
		const { unit } = unitAndRest(text);
		return [DIMS.molarity, DIMS.pressure, DIMS.amount, DIMS.mass].some((d) => hasDims(unit, d));
	} catch {
		return false;
	}
}

// ---------------------------------------------------------------------------
// The block
// ---------------------------------------------------------------------------

export const equilibriumBlock: BlockType<FormulaResult> = {
	id: "equilibrium",
	detect(lines) {
		const content = lines.filter((l) => !isBlank(l));
		if (!content.some((l) => REACTION_ARROW.test(l))) return false;
		const assigned = content.filter((l) => !REACTION_ARROW.test(l)).flatMap((l) => splitAssignment(l) ?? []);
		const numeric = (rhs: string) => /^[+\-−]?\.?\d/.test(rhs);
		// "Ksp = [Ag⁺][Cl⁻]" is a formula, not a value.
		if (!assigned.some((a) => constantName(a.name) && (numeric(a.rhs) || a.rhs.startsWith("?")))) return false;
		if (!assigned.some((a) => numeric(a.rhs))) return false;
		// Something to find, or amounts that only an equilibrium uses. Grams and a K on their
		// own stay a stoichiometry block.
		return assigned.some((a) => {
			if (a.rhs.startsWith("?")) return constantName(a.name) !== null || EXTENT_NAME.test(a.name) || SOLUBILITY_NAME.test(a.name) || looksLikeSpecies(a.name);
			if (!numeric(a.rhs) || constantName(a.name)) return false;
			let unit = "";
			try {
				unit = readAssignment(0, `x = ${a.rhs}`)?.rest ?? "";
				if (!unit) return false;
				const u = unitAndRest(unit).unit;
				return looksLikeSpecies(a.name) && (hasDims(u, DIMS.molarity) || hasDims(u, DIMS.pressure));
			} catch {
				return false;
			}
		});
	},
	run(lines) {
		const issues: BlockIssue[] = [];
		const eqLine = lines.findIndex((l) => !isBlank(l) && REACTION_ARROW.test(l));
		if (eqLine === -1) return { result: null, issues: [{ line: null, message: "Add a reaction line, like: N2 + 3H2 <=> 2NH3", level: "error" }] };
		let reaction: Reaction;
		try {
			reaction = readReaction(eqLine, lines[eqLine], issues);
		} catch (e) {
			return { result: null, issues: [{ line: eqLine, message: msg(e), level: "error" }] };
		}
		const input: Input = { k: null, t: null, v: null, amounts: [], asked: [] };
		lines.forEach((text, i) => {
			if (isBlank(text) || i === eqLine) return;
			try {
				if (REACTION_ARROW.test(text)) throw new ChemError("Use one reaction in a block");
				readLine(i, text, reaction, input, issues);
			} catch (e) {
				issues.push({ line: i, message: msg(e), level: "error" });
			}
		});
		if (issues.some((x) => x.level === "error")) return { result: null, issues };
		try {
			return { result: new Calculation(reaction, input, issues, eqLine).run(), issues };
		} catch (e) {
			return { result: null, issues: [...issues, { line: null, message: msg(e), level: "error" }] };
		}
	},
};

const ATM = parseUnit("atm").f;
const BAR = parseUnit("bar").f;
const ROUND_RULE = "Nothing is rounded until the final answer, and coefficients count as exact.";

const g = (m: Measured) => guard(m.v, isFinite(m.sf) ? m.sf : 4);
const inBrackets = (text: string) => (/[×−]/.test(text) ? `(${text})` : text);
const minSf = (xs: Measured[]) => Math.min(...xs.map((x) => x.sf));

/** [NH₃]², P(N₂) or [A]^(1/2). */
const power = (base: string, coef: string) => base + (coef === "1" ? "" : /^\d+$/.test(coef) ? toSup(coef) : `^${coef.includes("/") ? `(${coef})` : coef}`);
/** 2x, x or (1/2)x. */
const multiple = (coef: string, x = "x") => (coef === "1" ? x : coef.includes("/") ? `(${coef})${x}` : `${coef}${x}`);

class Calculation {
	private readonly rows: FormulaRow[] = [];
	private readonly given: string[] = [];
	private readonly steps: Step[] = [];
	private readonly answers: string[] = [];
	private readonly active: Part[];
	private grid: GridTable | undefined;
	private basis: "conc" | "pressure" = "conc";
	private unit = "M";
	/** Pa per unit of pressure. */
	private pa = ATM;
	private note = "";
	/** Which way the reaction goes; the last answer. */
	private direction = "";

	constructor(
		private readonly r: Reaction,
		private readonly input: Input,
		private readonly issues: BlockIssue[],
		private readonly eqLine: number,
	) {
		this.active = r.parts.filter((p) => !p.pure);
		if (!this.active.length) throw new ChemError("Everything here is a pure solid or liquid, so K has nothing in it");
	}

	private warn(message: string, line: number | null = null): void {
		this.issues.push({ line, message, level: "warning" });
	}

	/** Kc or Kp: the constant this block's amounts go with. */
	private get kind(): KKind {
		return this.basis === "conc" ? "Kc" : "Kp";
	}
	private kLabel(): string {
		const k = this.input.k ?? this.input.asked.find((a) => a.what === "K" && a.kind === this.kind);
		if (k?.kind === this.kind || (k && k.kind === null)) return k.label;
		return this.kind === "Kc" ? "Kc" : "Kₚ";
	}
	private sym(p: Part): string {
		return this.basis === "conc" ? `[${p.name}]` : `P(${p.name})`;
	}
	private expression(value?: (p: Part) => string): string {
		const side = (sign: number) =>
			this.active
				.filter((p) => Math.sign(p.nu) === sign)
				.map((p) => power(value ? value(p) : this.sym(p), p.coef));
		const [top, bottom] = [side(1), side(-1)];
		const join = (xs: string[]) => xs.join(value ? " × " : "");
		if (!bottom.length) return join(top);
		const under = bottom.length > 1 ? `(${join(bottom)})` : join(bottom);
		return `${top.length ? (value && top.length > 1 ? `(${join(top)})` : join(top)) : "1"} ÷ ${under}`;
	}

	run(): FormulaResult {
		const { input } = this;
		this.checkStates();
		this.chooseBasis();
		const asksK = input.asked.filter((a) => a.what === "K");
		const others = input.asked.filter((a) => a.what !== "K");
		let title = "Equilibrium";
		if (!input.amounts.length && input.k && asksK.length && !others.length) {
			title = "Kc and Kₚ";
			this.basis = input.k.kind === "Kp" ? "pressure" : "conc";
			this.unit = this.basis === "conc" ? "M" : "atm";
			this.giveK();
			this.convertAsked(input.k.value, asksK);
			return this.finish(title);
		}
		const start = this.amountsAt("initial");
		const eq = this.amountsAt("eq");
		const every = this.active.every((p) => start.has(p));
		const isK = asksK.length > 0 && !input.k;
		if (isK && !eq.size && every && !others.length) {
			// "What is K?" with one value for everything: they can only be equilibrium values.
			this.warn("These are read as the equilibrium amounts. If they're starting amounts, add an equilibrium one, like [X]eq = 0.10 M");
			start.forEach((v, p) => eq.set(p, v));
			start.clear();
		}
		if (input.k && asksK.length && asksK.every((a) => a.kind === (input.k!.kind ?? this.kind))) throw new ChemError(`${input.k.label} is already given`);
		if (!input.k && !isK && !input.asked.some((a) => a.what === "Q")) throw new ChemError("Give K, or ask for it with a line like: Kc = ?");
		this.giveAmounts(start, eq);
		this.steps.push({
			title: "Write the equilibrium expression",
			formula: `${this.kLabel()} = products ÷ reactants, each raised to its coefficient`,
			work: [this.r.text, `${this.kLabel()} = ${this.expression()}`],
			...(this.r.parts.some((p) => p.pure) ? { note: `${this.r.parts.filter((p) => p.pure).map((p) => p.label).join(" and ")} ${this.r.parts.filter((p) => p.pure).length === 1 ? "isn't" : "aren't"} in it, because solids, pure liquids and the solvent have a constant concentration` } : {}),
		});

		let k: Measured | null = null;
		if (input.k) {
			k = this.giveK();
			if (eq.size && start.size) throw new ChemError("Give K or an equilibrium amount with the starting amounts, not both");
			if (eq.size) this.missing(k, eq);
			else {
				const q = this.quotient(start, k);
				if (input.asked.length === 0 || input.asked.some((a) => a.what !== "Q")) this.solveFromK(k, start, q);
			}
		} else {
			if (isK) k = eq.size === this.active.length && !start.size ? this.fromEquilibrium(eq) : this.fromChange(start, eq);
			if (input.asked.some((a) => a.what === "Q")) {
				if (!start.size) throw new ChemError("Q needs the amounts at some moment, like [N2] = 0.10 M");
				this.quotient(start, k);
			}
		}
		if (k && input.k === null) {
			const same = asksK.filter((a) => (a.kind ?? this.kind) === this.kind);
			if (same.length) this.answers.unshift(`${same[0].label} = ${fmt(k)}`);
			this.rows.push({ label: this.kLabel(), value: fmt(k), source: "calculated" });
		}
		const convert = asksK.filter((a) => a.kind !== null && a.kind !== this.kind);
		if (k && convert.length) this.convertAsked(k, convert);
		return this.finish(title);
	}

	private finish(title: string): FormulaResult {
		if (this.direction) this.answers.push(this.direction);
		if (!this.answers.length) throw new ChemError("There's nothing to work out here. Mark what you want with ?, like: [NH3] = ?");
		return {
			title,
			relation: this.r.text,
			rows: this.rows,
			grid: this.grid,
			explanation: { given: this.given, steps: this.steps, answers: this.answers, sigFigs: [this.note, ROUND_RULE].filter(Boolean).join(" ") },
		};
	}

	// -- Setting up -----------------------------------------------------------

	private checkStates(): void {
		const { parts } = this.r;
		// A solubility product always starts from a solid.
		const left = parts.filter((p) => p.nu < 0);
		if ((this.input.k?.label === "Kₛₚ" || this.input.asked.some((a) => a.label === "Kₛₚ")) && left.length === 1 && !left[0].pure && !left[0].state) {
			left[0].pure = true;
			this.active.splice(this.active.indexOf(left[0]), 1);
			this.warn(`${left[0].label} is taken to be the solid, because Kₛₚ is for a solid dissolving`, this.eqLine);
		}
		const solids = parts.filter(looksSolid);
		if (solids.length) this.warn(`${solids.map((p) => p.label).join(" and ")} ${solids.length === 1 ? "is" : "are"} counted in K. If ${solids.length === 1 ? "it's a solid, write" : "they're solids, write"} ${solids.map((p) => `${p.name}(s)`).join(" and ")}`, this.eqLine);
	}

	private chooseBasis(): void {
		const { input } = this;
		const kinds = new Set(input.amounts.filter((a) => !this.r.parts[a.index].pure).map((a) => a.kind));
		const conc = kinds.has("conc") || kinds.has("mol") || kinds.has("mass") || (!kinds.has("pressure") && input.t !== null && input.asked.some((a) => a.conc));
		if (conc && kinds.has("pressure")) throw new ChemError("Give all the amounts as concentrations or all as pressures");
		const askedUnits = input.asked.filter((a) => a.what === "amount" && a.unit).map((a) => parseUnitOr(a.unit));
		const wantsPressure = askedUnits.some((u) => hasDims(u, DIMS.pressure));
		const wantedK = input.k?.kind ?? (input.k ? null : input.asked.find((a) => a.what === "K")?.kind);
		this.basis = kinds.has("pressure") || (!conc && (wantsPressure || wantedK === "Kp")) ? "pressure" : "conc";
		if (this.basis === "conc") return;
		const wrong = this.active.find((p) => p.state === "aq" || (p.sp && p.sp.charge !== 0));
		if (wrong) throw new ChemError(`${wrong.label} is dissolved, so it has a concentration rather than a pressure`);
		const units = input.amounts.filter((a) => a.kind === "pressure").map((a) => a.unitText);
		const bar = units[0] === "bar" || (!units.length && input.asked.some((a) => a.unit === "bar"));
		this.unit = bar ? "bar" : "atm";
		this.pa = bar ? BAR : ATM;
		const odd = units.find((u) => u !== this.unit);
		if (odd) this.warn(`Pressures are converted to ${this.unit}, and Kₚ is taken to be for pressures in ${this.unit}`);
	}

	/** Amounts at one moment, in this block's unit. */
	private amountsAt(when: "initial" | "eq"): Map<Part, Measured> {
		const out = new Map<Part, Measured>();
		for (const a of this.input.amounts) {
			if ((a.when === "eq") !== (when === "eq")) continue;
			const p = this.r.parts[a.index];
			if (!p.pure) out.set(p, this.toBasis(a, p));
		}
		return out;
	}

	private moles(a: Amount, p: Part): Measured {
		if (a.kind !== "mass") return a.value;
		if (!p.sp) throw new ChemError(`${p.label} has no molar mass, so give its amount in mol or M`);
		return scale(a.value, 1 / molarMass(p.name).total);
	}

	private toBasis(a: Amount, p: Part): Measured {
		if (a.kind === "zero") return a.value;
		if (a.kind === "conc") return a.value;
		if (a.kind === "pressure") return scale(a.value, 1 / this.pa);
		if (!this.input.v) throw new ChemError("Add the volume of the container, like: V = 2.00 L. K uses concentrations, not amounts in moles");
		return over(this.moles(a, p), this.input.v.value);
	}

	private giveAmounts(start: Map<Part, Measured>, eq: Map<Part, Measured>): void {
		const { input } = this;
		const work: string[] = [];
		for (const a of input.amounts) {
			const p = this.r.parts[a.index];
			const isEq = eq.has(p) && (a.when === "eq" || !start.has(p));
			const sym = a.kind === "mol" || a.kind === "mass" ? (a.kind === "mol" ? `n(${p.name})` : `m(${p.name})`) : this.sym(p);
			if (p.pure) {
				this.given.push(`${p.label}: ${a.typed}`);
				continue;
			}
			this.given.push(`${isEq ? "Equilibrium" : "Starting"} ${sym} = ${a.typed}`);
			const m = this.toBasis(a, p);
			if (a.kind === "mol" || a.kind === "mass") {
				const n = this.moles(a, p);
				work.push(`${this.sym(p)} = ${a.kind === "mass" ? `(${a.typed} ÷ ${Number(molarMass(p.name).total.toFixed(4))} g/mol = ${g(n)} mol)` : a.typed} ÷ ${input.v!.typed} = ${g(m)} M`);
			} else if (a.kind !== "zero" && a.unitText !== this.unit && !(this.unit === "M" && /^mol[ /]/.test(a.unitText))) work.push(`${this.sym(p)} = ${a.typed} = ${g(m)} ${this.unit}`);
		}
		if (input.v) {
			this.rows.push({ label: "V", value: input.v.typed, source: "given" });
			this.given.push(`V = ${input.v.typed}`);
			if (!input.asked.some((a) => a.unit) && !input.amounts.some((a) => a.kind === "mol" || a.kind === "mass")) this.warn("V isn't needed, because the amounts are already concentrations or pressures");
		}
		if (input.t && !input.k) {
			this.rows.push({ label: "T", value: input.t.typed, source: "given" });
			this.given.push(`T = ${input.t.typed}`);
		}
		if (work.length) this.steps.push({ title: this.basis === "conc" ? "Convert to concentrations" : "Convert the pressures", ...(input.v ? { formula: "[X] = n ÷ V" } : {}), work });
	}

	/** The given K, converted to go with this block's amounts. */
	private giveK(): Measured {
		const { k, t } = this.input;
		this.rows.push({ label: k!.label, value: k!.typed, source: "given" });
		this.given.push(`${k!.label} = ${k!.typed}`);
		if (t) {
			this.rows.push({ label: "T", value: t.typed, source: "given" });
			this.given.push(`T = ${t.typed}`);
		}
		if (k!.kind === null) {
			if (this.basis === "pressure") this.warn(`${k!.label} is taken to be Kₚ, because the amounts are pressures`);
			return k!.value;
		}
		if (k!.kind === this.kind) return k!.value;
		return this.convert(k!.value, k!.kind, this.kind);
	}

	// -- Kc and Kp ------------------------------------------------------------

	private convert(k: Measured, from: KKind, to: KKind): Measured {
		const dissolved = this.active.find((p) => p.state === "aq" || (p.sp && p.sp.charge !== 0));
		if (dissolved) throw new ChemError(`Kₚ is for gases, and ${dissolved.label} is dissolved`);
		const dn = this.active.reduce((s, p) => s + p.nu, 0);
		const sums = [1, -1].map((s) => this.active.filter((p) => Math.sign(p.nu) === s).reduce((n, p) => n + Math.abs(p.nu), 0));
		const show = (x: number) => String(Number(x.toFixed(4))).replace("-", "−");
		const delta = `Δn = ${show(sums[0])} − ${show(sums[1])} = ${show(Math.abs(dn) < 1e-12 ? 0 : dn)}`;
		const label = (kind: KKind) => (kind === "Kc" ? "Kc" : "Kₚ");
		if (Math.abs(dn) < 1e-12) {
			this.steps.push({ title: `${label(to)} from ${label(from)}`, formula: "Kₚ = Kc(RT)^Δn, with Δn = moles of gas formed − moles of gas used", work: [delta, `${label(to)} = ${label(from)} = ${g(k)}`], note: "The moles of gas don't change, so the two constants are equal" });
			this.rows.push({ label: label(to), value: fmt(k), source: "calculated" });
			return k;
		}
		const t = this.input.t;
		if (!t) throw new ChemError(`Add the temperature, like: T = 500. K. Converting between Kc and Kₚ needs it`);
		const R = constantByName(this.pa === BAR ? "Rbar" : "Ratm")!;
		const rt = R.value * t.value.v;
		const sign = to === "Kp" ? 1 : -1;
		const v = k.v * rt ** (sign * dn);
		if (!isFinite(v) || v === 0) throw new ChemError("That constant is outside the range this block can work with");
		const sf = Math.min(k.sf, t.value.sf);
		const out: Measured = { v, sf, lsd: Math.floor(Math.log10(v)) - sf + 1 };
		this.steps.push({
			title: `${label(to)} from ${label(from)}`,
			formula: `${to === "Kp" ? "Kₚ = Kc(RT)^Δn" : "Kc = Kₚ ÷ (RT)^Δn"}, with Δn = moles of gas formed − moles of gas used`,
			work: [
				...(t.converted ? [`T = ${t.typed} = ${g(t.value)} K`] : []),
				delta,
				`RT = ${constantValueText(R, 7)} ${R.unit} × ${g(t.value)} K = ${guard(rt, t.value.sf)}`,
				`${label(to)} = ${g(k)} ${to === "Kp" ? "×" : "÷"} ${guard(rt, t.value.sf)}${dn === 1 ? "" : `^${dn < 0 || !Number.isInteger(dn) ? `(${show(dn)})` : show(dn)}`} = ${g(out)}`,
			],
			note: `Kₚ is for pressures in ${this.pa === BAR ? "bar" : "atm"}${this.r.parts.some((p) => p.pure) ? ". Only gases count in Δn" : ""}`,
		});
		this.rows.push({ label: label(to), value: fmt(out), source: "calculated" });
		return out;
	}

	private convertAsked(k: Measured, asked: Asked[]): void {
		const from = this.kind;
		for (const a of asked) {
			const to = a.kind ?? (from === "Kc" ? "Kp" : "Kc");
			if (to === from) throw new ChemError(`${a.label} is already given`);
			if (to === "Kc" && a.label !== "Kc") throw new ChemError(`Ask for Kc or Kp; ${a.label} isn't a conversion of ${this.input.k?.label ?? "K"}`);
			const out = this.convert(k, from, to);
			this.answers.push(`${a.label} = ${fmt(out)}`);
		}
		if (this.input.k) this.note ||= `The least precise value has ${Math.min(k.sf, this.input.t?.value.sf ?? Infinity)} significant figures. R is exact.`;
	}

	// -- Q --------------------------------------------------------------------

	private startOf(start: Map<Part, Measured>, p: Part): Measured {
		return start.get(p) ?? exactly(0);
	}

	/**
	 * Amounts that aren't given start at 0. That's the usual way to write "no product yet",
	 * but a gap next to amounts that are given may be a forgotten line, so point it out.
	 */
	private assumeZero(start: Map<Part, Measured>): void {
		const missing = this.active.filter((p) => !start.has(p));
		for (const p of missing) this.given.push(`Starting ${this.sym(p)} = 0 (not given)`);
		const gaps = missing.filter((p) => this.active.some((q) => start.has(q) && Math.sign(q.nu) === Math.sign(p.nu)));
		if (gaps.length) this.warn(`No starting amount is given for ${gaps.map((p) => p.label).join(" or ")}, so ${gaps.length === 1 ? "it starts" : "they start"} at 0`);
	}

	/** Work out Q and which way the reaction goes. Returns −1, 0 or 1 for left, neither, right. */
	private quotient(start: Map<Part, Measured>, k: Measured | null): -1 | 0 | 1 {
		const label = this.basis === "conc" ? "Qc" : "Qₚ";
		const asked = this.input.asked.find((a) => a.what === "Q");
		if (asked?.kind && asked.kind !== this.kind) throw new ChemError(`Ask for ${label}, because the amounts are ${this.basis === "conc" ? "concentrations" : "pressures"}`);
		this.assumeZero(start);
		const zero = (sign: number) => this.active.filter((p) => Math.sign(p.nu) === sign && this.startOf(start, p).v === 0);
		const [noProduct, noReactant] = [zero(1), zero(-1)];
		if (noProduct.length && noReactant.length) throw new ChemError(`${noReactant[0].label} and ${noProduct[0].label} both start at 0, so the reaction can't go either way. Give a starting amount for one side`);
		const title = `Compare Q with ${k ? this.kLabel() : "K"}`;
		const formula = `${label} = ${this.expression()}, with the starting amounts`;
		let dir: -1 | 0 | 1;
		let text: string;
		let work: string[];
		const kText = k ? `${this.kLabel()} = ${g(k)}` : "";
		if (noReactant.length) {
			dir = -1;
			text = "undefined (division by 0)";
			work = [`There's no ${noReactant.map((p) => p.label).join(" or ")} at the start, so Q is infinitely large`];
		} else {
			const values = this.active.map((p) => this.startOf(start, p));
			const lnQ = noProduct.length ? -Infinity : this.active.reduce((s, p, i) => s + p.nu * Math.log(values[i].v), 0);
			const qv = Math.exp(lnQ);
			const sf = minSf(values);
			const q: Measured = qv === 0 ? exactly(0) : { v: qv, sf, lsd: 0 };
			text = qv === 0 ? "0" : fmt(q);
			const sub = this.expression((p) => inBrackets(this.showStart(start, p)));
			work = [`${label} = ${sub === "0" ? "" : `${sub} = `}${qv === 0 ? "0" : g(q)}`];
			dir = k === null ? 0 : Math.abs(lnQ - Math.log(k.v)) < 1e-9 ? 0 : lnQ < Math.log(k.v) ? 1 : -1;
		}
		const direction = dir === 1 ? "right, making more products" : dir === -1 ? "left, making more reactants" : "";
		if (k) work.push(dir === 0 ? `${label} = ${kText}, so it's already at equilibrium` : `${label} ${dir === 1 ? "<" : ">"} ${kText}, so the reaction goes to the ${direction}`);
		this.steps.push({ title: k ? title : "Work out Q", formula, work });
		this.rows.push({ label, value: text, source: "calculated" });
		if (asked) {
			this.answers.push(`${asked.label} = ${text}`);
			const sf = minSf(this.active.map((p) => this.startOf(start, p)));
			if (isFinite(sf)) this.note ||= `The least precise amount has ${sf} significant figure${sf === 1 ? "" : "s"}.`;
		}
		if (k) this.direction = (dir === 0 ? "Already at equilibrium (Q = K)" : `Q ${dir === 1 ? "<" : ">"} K, so the reaction goes to the ${direction}`);
		return dir;
	}

	private showStart(start: Map<Part, Measured>, p: Part): string {
		const m = this.startOf(start, p);
		return m.v === 0 ? "0" : fmt(m);
	}

	// -- ICE table ------------------------------------------------------------

	/** The table, with x counted as positive in the direction the reaction goes. */
	private table(start: Map<Part, Measured>, dir: 1 | -1, values: Map<Part, string>): void {
		const change = (p: Part) => `${p.nu * dir > 0 ? "+" : "−"}${multiple(p.coef)}`;
		const cell = (f: (p: Part) => string) => this.r.parts.map((p) => (p.pure ? "–" : f(p)));
		this.grid = {
			columns: ["", ...this.r.parts.map((p) => p.label)],
			rows: [
				{ label: `Initial (${this.unit})`, cells: cell((p) => this.showStart(start, p)) },
				{ label: `Change (${this.unit})`, cells: cell(change) },
				{ label: `Equilibrium (${this.unit})`, cells: cell((p) => this.symbolic(start, p, dir)) },
				{ label: `Value (${this.unit})`, cells: cell((p) => values.get(p)!), calculated: true },
			],
		};
	}

	/** "0.100 − 3x" or "2x". */
	private symbolic(start: Map<Part, Measured>, p: Part, dir: number): string {
		const m = multiple(p.coef);
		const up = p.nu * dir > 0;
		if (this.startOf(start, p).v === 0) return up ? m : `−${m}`;
		return `${this.showStart(start, p)} ${up ? "+" : "−"} ${m}`;
	}

	private solveFromK(k: Measured, start: Map<Part, Measured>, dir: -1 | 0 | 1): void {
		const c0 = this.active.map((p) => this.startOf(start, p));
		const sf = minSf([k, ...c0]);
		const go = dir === -1 ? -1 : 1;
		const solved = dir === 0 ? { extent: 0, amounts: c0.map((c) => c.v) } : solveExtent(this.active.map((p, i) => ({ nu: p.nu, c0: c0[i].v })), k.v);
		if (!solved.amounts.every((v) => isFinite(v) && v > 0)) throw new ChemError("That constant is outside the range this block can work with");
		const xv = Math.abs(solved.extent);
		const x: Measured = { v: xv, sf, lsd: xv === 0 ? -Infinity : Math.floor(Math.log10(xv)) - sf + 1 };
		// An amount that barely changes keeps its own decimal places; one that nearly runs out
		// is fixed by K, so it keeps the general precision.
		const eq = new Map<Part, Measured>();
		this.active.forEach((p, i) => {
			const v = solved.amounts[i];
			const place = Math.max(c0[i].lsd, xv === 0 ? -Infinity : Math.floor(Math.log10(xv * Math.abs(p.nu))) - sf + 1);
			const own = isFinite(place) ? Math.floor(Math.log10(v)) - place + 1 : sf;
			const digits = Math.max(sf, own);
			eq.set(p, { v, sf: digits, lsd: Math.floor(Math.log10(v)) - digits + 1 });
		});
		this.table(start, go, new Map([...eq].map(([p, m]) => [p, fmt(m)])));

		const line = `${this.kLabel()} = ${this.expression((p) => this.bracketed(this.symbolic(start, p, go)))}`;
		this.steps.push({ title: "Fill in the ICE table", formula: "equilibrium = initial + change; each change is x times the coefficient", work: this.active.map((p) => `${this.sym(p)} = ${this.symbolic(start, p, go)}`), note: `x is counted in the direction the reaction goes (to the ${go === 1 ? "right" : "left"})` });
		if (dir !== 0) {
			const limit = Math.min(...this.active.map((p, i) => (p.nu * go < 0 ? c0[i].v / Math.abs(p.nu) : Infinity)));
			const poly = this.polynomial(k.v, c0.map((c) => c.v), go);
			const work = [line.replace(`${this.kLabel()} =`, `${g(k)} =`)];
			if (poly) work.push(...poly.lines);
			work.push(`x = ${g(x)} ${this.unit}`);
			this.steps.push({
				title: poly ? (poly.degree === 2 ? "Solve the quadratic" : "Solve for x") : "Solve for x",
				work,
				note: poly
					? poly.degree === 2
						? `The other root is left out, because x has to be ${isFinite(limit) ? `between 0 and ${guard(limit, sf)}, where something runs out` : "positive"}`
						: undefined
					: `Solved numerically, with no approximation${isFinite(limit) ? `. x has to be between 0 and ${guard(limit, sf)}, where something runs out, and only one value in that range fits` : ""}`,
			});
			this.shortcut(k, start, go, xv, sf);
		}
		const amounts = this.active.map((p) => `${this.sym(p)} = ${this.symbolic(start, p, go)} = ${g(eq.get(p)!)} ${this.unit}`);
		this.steps.push({ title: "Equilibrium amounts", work: amounts });
		this.steps.push({ title: "Check", formula: `Put the results back into the expression for ${this.kLabel()}`, work: [`${this.expression((p) => inBrackets(g(eq.get(p)!)))} = ${g(k)}`] });
		this.rows.push({ label: "x", value: xv === 0 ? "0" : `${fmt(x)} ${this.unit}`, source: "calculated" });
		this.checkSolids(xv, go);
		this.answerAmounts(eq, x, go);
		this.waterWarning(eq);
		this.note = `The least precise value has ${sf} significant figure${sf === 1 ? "" : "s"}, so the answers are rounded to ${sf}. An amount that hardly changes keeps the decimal places it started with.`;
	}

	private readonly bracketed = (text: string) => (/^(?:x|\d+(?:\.\d+)?)$/.test(text) ? text : `(${text})`);

	/** ax² + bx + c = 0 when the expression comes to a quadratic (or simpler). */
	private polynomial(k: number, c0: number[], dir: number): { degree: number; lines: string[] } | null {
		if (!this.active.every((p) => Number.isInteger(p.nu))) return null;
		const orders = [1, -1].map((s) => this.active.filter((p) => Math.sign(p.nu) === s).reduce((n, p) => n + Math.abs(p.nu), 0));
		if (Math.max(...orders) > 2) return null;
		const product = (sign: number) => {
			let out = [1];
			this.active.forEach((p, i) => {
				if (Math.sign(p.nu) !== sign) return;
				for (let n = 0; n < Math.abs(p.nu); n++) {
					const next = Array<number>(out.length + 1).fill(0);
					out.forEach((c, j) => {
						next[j] += c * c0[i];
						next[j + 1] += c * p.nu * dir;
					});
					out = next;
				}
			});
			return [0, 1, 2].map((j) => out[j] ?? 0);
		};
		const [top, bottom] = [product(1), product(-1)];
		let [c, b, a] = top.map((t, j) => t - k * bottom[j]);
		const size = Math.max(...top.map(Math.abs), ...bottom.map((x) => Math.abs(k * x)));
		const nil = (x: number) => Math.abs(x) < 1e-12 * size;
		if (nil(a)) {
			if (nil(b)) return null;
			return { degree: 1, lines: [] };
		}
		if (a < 0) [a, b, c] = [-a, -b, -c];
		if (nil(b)) return { degree: 1, lines: [] };
		const n = (x: number) => guard(Math.abs(x), 4);
		const coef = Math.abs(a - 1) < 1e-12 ? "" : inBrackets(n(a));
		const signed = (x: number, tail: string) => (nil(x) && x === 0 ? "" : ` ${x < 0 ? "−" : "+"} ${tail ? inBrackets(n(x)) : n(x)}${tail}`);
		return { degree: 2, lines: [`${coef}x²${signed(b, "x")}${signed(c, "")} = 0`, "x = (−b ± √(b² − 4ac)) ÷ 2a"] };
	}

	/** The textbook "x is small" shortcut, shown for comparison when it could apply. */
	private shortcut(k: Measured, start: Map<Part, Measured>, dir: 1 | -1, x: number, sf: number): void {
		const from = this.active.filter((p) => this.startOf(start, p).v > 0);
		const empty = this.active.filter((p) => this.startOf(start, p).v === 0);
		const kEff = dir === 1 ? k.v : 1 / k.v;
		if (!from.length || !empty.length || kEff > 0.01) return;
		// K = Π(νx)^ν × Π c₀^ν, going the way the reaction goes.
		const order = empty.reduce((s, p) => s + p.nu * dir, 0);
		const ln = (Math.log(kEff) - from.reduce((s, p) => s + p.nu * dir * Math.log(this.startOf(start, p).v), 0) - empty.reduce((s, p) => s + p.nu * dir * Math.log(Math.abs(p.nu)), 0)) / order;
		const approx = Math.exp(ln);
		const share = Math.max(...from.map((p) => (Math.abs(p.nu) * approx) / this.startOf(start, p).v)) * 100;
		const ok = share <= 5;
		this.steps.push({
			title: "Check the shortcut (5% rule)",
			formula: "If x is small, treat the amounts that start above 0 as unchanged",
			work: [`x ≈ ${guard(approx, sf)} ${this.unit}, against ${guard(x, sf)} ${this.unit} from the full solution`, `Largest change ÷ starting amount × 100% = ${guard(share, 2)}%`],
			note: ok ? "That's under 5%, so the shortcut would be acceptable here. The answer still uses the full solution" : "That's over 5%, so the shortcut isn't good enough here. The answer uses the full solution",
		});
	}

	private answerAmounts(eq: Map<Part, Measured>, x: Measured | null, dir: number): void {
		const wanted = this.input.asked.filter((a) => a.what === "amount");
		const special = this.input.asked.filter((a) => a.what === "x" || a.what === "s");
		const list = wanted.length || special.length ? wanted.map((a) => ({ p: this.r.parts[a.index], unit: a.unit })) : [...eq.keys()].map((p) => ({ p, unit: "" }));
		for (const { p, unit } of list) this.answers.push(this.inUnit(p, eq.get(p)!, unit));
		for (const a of special) {
			if (!x) throw new ChemError(`${a.label} needs K and the starting amounts`);
			if (a.what === "x") {
				if (a.unit) throw new ChemError("Leave out the unit after x = ?");
				this.answers.push(`x = ${x.v === 0 ? "0" : `${fmt(x)} ${this.unit}`}`);
				continue;
			}
			const solid = this.r.parts.find((p) => p.nu < 0 && p.pure);
			if (!solid || this.basis !== "conc") throw new ChemError("Solubility is for a solid dissolving, like: AgCl(s) <=> Ag+ + Cl-");
			if (dir < 0) throw new ChemError(`${solid.label} forms here instead of dissolving, so there's no solubility to give`);
			const s = scale(x, Math.abs(solid.nu));
			const u = a.unit ? parseUnitOr(a.unit) : null;
			if (u && hasDims(u, DIMS.massPerVolume) && solid.sp) {
				const mm = molarMass(solid.name).total;
				const grams = scale(s, mm);
				this.steps.push({ title: "Solubility in grams", formula: "solubility = molar solubility × M", work: [`${g(s)} mol/L × ${Number(mm.toFixed(4))} g/mol = ${g(grams)} g/L`] });
				this.answers.push(`Solubility of ${solid.name} = ${fmt(scale(grams, 1 / u.f))} ${a.unit}`);
			} else if (u && !hasDims(u, DIMS.molarity)) throw new ChemError(`"${a.unit}" isn't a unit of solubility (use M or g/L)`);
			else this.answers.push(`Molar solubility of ${solid.name} = ${fmt(scale(s, u ? 1e3 / u.f : 1))} ${a.unit || "M"}`);
		}
	}

	/** An equilibrium amount in the unit asked for. */
	private inUnit(p: Part, m: Measured, unit: string): string {
		if (!unit) return `${this.sym(p)} = ${fmt(m)} ${this.unit}`;
		const u = parseUnitOr(unit);
		if (this.basis === "conc" && hasDims(u, DIMS.molarity)) return `${this.sym(p)} = ${fmt(scale(m, 1e3 / u.f))} ${unit}`;
		if (this.basis === "pressure" && hasDims(u, DIMS.pressure)) return `${this.sym(p)} = ${fmt(scale(m, this.pa / u.f))} ${unit}`;
		const mass = hasDims(u, DIMS.mass);
		if (this.basis === "conc" && (mass || hasDims(u, DIMS.amount))) {
			if (!this.input.v) throw new ChemError(`Add the volume, like V = 2.00 L, to get ${p.label} in ${unit}`);
			if (mass && !p.sp) throw new ChemError(`${p.label} has no molar mass, so ask for it in mol or M`);
			const n = times(m, this.input.v.value);
			const mm = mass ? molarMass(p.name).total : 1;
			const out = scale(n, mass ? mm / (u.f * 1e3) : 1 / u.f);
			this.steps.push({ title: `Amount of ${p.name}`, formula: mass ? "n = [X] × V; m = n × M" : "n = [X] × V", work: [`${g(m)} M × ${g(this.input.v.value)} L = ${g(n)} mol${mass ? `; × ${Number(mm.toFixed(4))} g/mol = ${g(scale(n, mm))} g` : ""}`] });
			return `${mass ? "m" : "n"}(${p.name}) = ${fmt(out)} ${unit}`;
		}
		throw new ChemError(`Can't give ${p.label} in ${unit} here (use ${this.basis === "conc" ? "M, mol or g" : "atm, bar, kPa or torr"})`);
	}

	/** A solid that's used up before K is reached means there's no equilibrium. */
	private checkSolids(x: number, dir: number): void {
		const used = this.r.parts.filter((p) => p.state === "s" && p.nu * dir < 0);
		const unknown: string[] = [];
		for (const p of this.r.parts.filter((q) => q.pure)) {
			const a = this.input.amounts.find((y) => this.r.parts[y.index] === p);
			if (a && !used.includes(p)) this.warn(`The amount of ${p.label} doesn't affect the equilibrium, so it isn't used`, a.line);
			if (!used.includes(p) || x === 0) continue;
			if (a && a.kind === "zero") throw new ChemError(`There's no ${p.label} to react, so the reaction can't go that way`);
			// x in mol/L: a pressure change needs the temperature too (n/V = P/RT).
			const { v, t } = this.input;
			const perLitre = this.basis === "conc" ? x : t ? (x * this.pa) / (constantByName("R")!.value * t.value.v * 1e3) : null;
			if (a && (a.kind === "mol" || a.kind === "mass") && v && perLitre !== null) {
				const needed = perLitre * Math.abs(p.nu) * v.value.v;
				if (needed > this.moles(a, p).v) throw new ChemError(`All the ${p.label} is used up before K is reached, so there's no equilibrium. It would take ${guard(needed, 2)} mol`);
			} else {
				unknown.push(p.label);
				if (a) this.warn(`Add ${this.basis === "conc" || v ? "" : "V and "}${this.basis === "conc" ? "V" : "T"} to check that there's enough ${p.label} to reach equilibrium`, a.line);
			}
		}
		if (unknown.length) {
			const last = this.steps[this.steps.length - 1];
			last.note = `This assumes there's enough ${unknown.join(" and ")} that some is left at equilibrium`;
		}
	}

	private waterWarning(eq: Map<Part, Measured>): void {
		for (const [p, m] of eq) {
			if (this.basis !== "conc" || !p.sp || !((/^(?:H|H3O)$/.test(p.sp.formula) && p.sp.charge === 1) || (p.sp.formula === "OH" && p.sp.charge === -1))) continue;
			if (this.r.parts.filter((q) => q.sp && /^(?:H|H3O|OH)$/.test(q.sp.formula) && q.sp.charge !== 0).length > 1) continue;
			if (m.v < 1e-6) this.warn(`This doesn't include the ${p.name} from water itself, which matters when [${p.name}] is this small`);
		}
	}

	// -- K from amounts -------------------------------------------------------

	/** K from a full set of equilibrium amounts. */
	private fromEquilibrium(eq: Map<Part, Measured>): Measured {
		const zero = this.active.find((p) => eq.get(p)!.v <= 0);
		if (zero) throw new ChemError(`${zero.label} can't be 0 at equilibrium`);
		const v = Math.exp(this.active.reduce((s, p) => s + p.nu * Math.log(eq.get(p)!.v), 0));
		if (!isFinite(v) || v === 0) throw new ChemError("That constant is outside the range this block can work with");
		const sf = minSf([...eq.values()]);
		const k: Measured = { v, sf, lsd: Math.floor(Math.log10(v)) - sf + 1 };
		this.steps.push({ title: `Work out ${this.kLabel()}`, formula: `${this.kLabel()} = ${this.expression()}`, work: [`${this.kLabel()} = ${this.expression((p) => inBrackets(g(eq.get(p)!)))} = ${g(k)}`] });
		this.note = `The least precise equilibrium amount has ${sf} significant figure${sf === 1 ? "" : "s"}, so ${this.kLabel()} is rounded to ${sf}.`;
		return k;
	}

	/** K from starting amounts and at least one equilibrium amount. */
	private fromChange(start: Map<Part, Measured>, known: Map<Part, Measured>): Measured {
		if (!known.size) throw new ChemError(`Give at least one equilibrium amount, like: ${this.basis === "conc" ? `[${this.active[this.active.length - 1].name}]eq = 0.10 M` : `P(${this.active[this.active.length - 1].name})eq = 0.10 atm`}`);
		if (!start.size) throw new ChemError(`Give the equilibrium amount of ${this.active.filter((p) => !known.has(p)).map((p) => p.label).join(" and ")} too, or the starting amounts`);
		this.assumeZero(start);
		// The measurement that pins x down best sets it; the others are checked against it.
		const options = [...known].map(([p, m]) => {
			const change = minus(m, this.startOf(start, p));
			return { p, m, change, extent: scale(change, 1 / p.nu) };
		});
		const best = options.reduce((a, b) => (b.extent.sf > a.extent.sf ? b : a));
		const xi = best.extent.v;
		if (Math.abs(best.change.v) < 1e-12 * best.m.v) throw new ChemError(`${best.p.label} doesn't change, so nothing reacted. If these are all equilibrium amounts, mark each one, like [${best.p.name}]eq`);
		const dir = xi > 0 ? 1 : -1;
		const x: Measured = { ...best.extent, v: Math.abs(xi) };
		const eq = new Map<Part, Measured>();
		for (const p of this.active) {
			const m = known.get(p);
			const c0 = this.startOf(start, p);
			const change = scale(x, Math.abs(p.nu));
			const worked = p.nu * dir > 0 ? plus(c0, change) : minus(c0, change);
			if (worked.v <= 1e-12 * c0.v) throw new ChemError(`This needs more ${p.label} than there is at the start (${this.showStart(start, p)} ${this.unit}). Check the amounts`);
			if (m && p !== best.p && Math.abs(m.v - worked.v) > 1.01 * 10 ** Math.max(m.lsd, worked.lsd))
				this.warn(`The equilibrium amount of ${p.label} should be ${fmt(worked)} ${this.unit} by the stoichiometry, not ${fmt(m)} ${this.unit}. Check the amounts`);
			eq.set(p, m ?? worked);
		}
		this.table(start, dir, new Map([...eq].map(([p, m]) => [p, fmt(m)])));
		const c0 = this.startOf(start, best.p);
		this.steps.push(
			{ title: "Find x from the change", formula: "change = equilibrium − initial = coefficient × x", work: [`${this.sym(best.p)} changes by ${g(best.m)} − ${c0.v === 0 ? "0" : g(c0)} = ${g(best.change).replace("-", "−")} ${this.unit}`, `x = ${best.p.coef === "1" ? "" : `${guard(Math.abs(best.change.v), best.change.sf)} ÷ ${best.p.coef.includes("/") ? `(${best.p.coef})` : best.p.coef} = `}${g(x)} ${this.unit}`], note: `The reaction goes to the ${dir === 1 ? "right" : "left"}` },
			{ title: "Fill in the ICE table", formula: "equilibrium = initial + change", work: this.active.map((p) => `${this.sym(p)} = ${known.has(p) ? `${g(eq.get(p)!)} ${this.unit} (given)` : `${this.symbolic(start, p, dir)} = ${g(eq.get(p)!)} ${this.unit}`}`) },
		);
		this.rows.push({ label: "x", value: `${fmt(x)} ${this.unit}`, source: "calculated" });
		const k = this.fromEquilibrium(eq);
		this.note += " Subtracting keeps decimal places, so a small difference can have fewer significant figures than the amounts it came from.";
		if (this.input.asked.some((a) => a.what === "amount" || a.what === "x" || a.what === "s")) this.answerAmounts(eq, x, dir);
		return k;
	}

	/** The one equilibrium amount that isn't given, from K and the rest. */
	private missing(k: Measured, eq: Map<Part, Measured>): void {
		const left = this.active.filter((p) => !eq.has(p));
		if (!left.length) throw new ChemError("K and every equilibrium amount are given, so there's nothing left to find. To compare Q with K, leave out the eq");
		if (left.length > 1) throw new ChemError(`Give all the equilibrium amounts but one (${left.map((p) => p.label).join(" and ")} are missing), or give starting amounts`);
		const zero = [...eq].find(([, m]) => m.v <= 0);
		if (zero) throw new ChemError(`${zero[0].label} can't be 0 at equilibrium`);
		const p = left[0];
		const rest = this.active.filter((q) => q !== p);
		const v = Math.exp((Math.log(k.v) - rest.reduce((s, q) => s + q.nu * Math.log(eq.get(q)!.v), 0)) / p.nu);
		if (!isFinite(v) || v === 0) throw new ChemError("That's outside the range this block can work with");
		const sf = minSf([k, ...eq.values()]);
		const m: Measured = { v, sf, lsd: Math.floor(Math.log10(v)) - sf + 1 };
		eq.set(p, m);
		this.steps.push({
			title: `Solve for ${this.sym(p)}`,
			formula: `${this.kLabel()} = ${this.expression()}`,
			work: [`${g(k)} = ${this.expression((q) => (q === p ? this.sym(p) : inBrackets(g(eq.get(q)!))))}`, ...(p.coef === "1" ? [] : [`${power(this.sym(p), p.coef)} = ${guard(v ** Math.abs(p.nu), sf)}`]), `${this.sym(p)} = ${g(m)} ${this.unit}`],
		});
		for (const [q, value] of eq) this.rows.push({ label: this.sym(q), value: `${fmt(value)} ${this.unit}`, source: q === p ? "calculated" : "given" });
		this.answerAmounts(this.input.asked.some((a) => a.what === "amount") ? eq : new Map([[p, m]]), null, 1);
		this.note = `The least precise value has ${sf} significant figure${sf === 1 ? "" : "s"}, so the answer is rounded to ${sf}.`;
	}
}

function parseUnitOr(text: string): ReturnType<typeof parseUnit> {
	try {
		return parseUnit(text);
	} catch {
		throw new ChemError(`Unknown unit "${text}" (use M, atm, bar, mol or g)`);
	}
}
