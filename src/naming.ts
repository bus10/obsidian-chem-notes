import { ChemError, formatChem, parseSpecies, readBareCharge, unformatChem } from "./chem";
import { ELEMENTS, ELEMENT_BY_SYMBOL } from "./elements";

// Formula <-> name for the compounds met in general chemistry: ionic compounds
// (with Stock-system Roman numerals and polyatomic ions), acids, binary molecular
// compounds (Greek prefixes), hydrates, single ions, elements and a few common names.

/** A valid formula that this converter doesn't know how to name (organic, complex ions...). */
export class UnsupportedNameError extends ChemError {}

export interface NameResult {
	/** What we produced: a name, or a Unicode formula. */
	result: string;
	kind: "name" | "formula";
	/** Other accepted names/formulas, e.g. "ferric sulfate" or "hydrochloric acid". */
	alternatives: string[];
	note?: string;
}

// ---------------------------------------------------------------------------
// Data
// ---------------------------------------------------------------------------

interface Anion {
	formula: string; // ASCII, canonical
	charge: number; // magnitude
	name: string;
	alt?: string[]; // other ASCII formulas for the same ion
	altNames?: string[];
}

const POLYATOMIC: Anion[] = [
	{ formula: "OH", charge: 1, name: "hydroxide" },
	{ formula: "CN", charge: 1, name: "cyanide" },
	{ formula: "NO3", charge: 1, name: "nitrate" },
	{ formula: "NO2", charge: 1, name: "nitrite" },
	{ formula: "SO4", charge: 2, name: "sulfate" },
	{ formula: "SO3", charge: 2, name: "sulfite" },
	{ formula: "HSO4", charge: 1, name: "hydrogen sulfate", altNames: ["bisulfate"] },
	{ formula: "HSO3", charge: 1, name: "hydrogen sulfite", altNames: ["bisulfite"] },
	{ formula: "PO4", charge: 3, name: "phosphate" },
	{ formula: "HPO4", charge: 2, name: "hydrogen phosphate" },
	{ formula: "H2PO4", charge: 1, name: "dihydrogen phosphate" },
	{ formula: "PO3", charge: 3, name: "phosphite" },
	{ formula: "CO3", charge: 2, name: "carbonate" },
	{ formula: "HCO3", charge: 1, name: "hydrogen carbonate", altNames: ["bicarbonate"] },
	{ formula: "ClO", charge: 1, name: "hypochlorite", alt: ["OCl"] },
	{ formula: "ClO2", charge: 1, name: "chlorite" },
	{ formula: "ClO3", charge: 1, name: "chlorate" },
	{ formula: "ClO4", charge: 1, name: "perchlorate" },
	{ formula: "BrO", charge: 1, name: "hypobromite", alt: ["OBr"] },
	{ formula: "BrO2", charge: 1, name: "bromite" },
	{ formula: "BrO3", charge: 1, name: "bromate" },
	{ formula: "BrO4", charge: 1, name: "perbromate" },
	{ formula: "IO", charge: 1, name: "hypoiodite", alt: ["OI"] },
	{ formula: "IO2", charge: 1, name: "iodite" },
	{ formula: "IO3", charge: 1, name: "iodate" },
	{ formula: "IO4", charge: 1, name: "periodate" },
	{ formula: "MnO4", charge: 1, name: "permanganate" },
	{ formula: "CrO4", charge: 2, name: "chromate" },
	{ formula: "Cr2O7", charge: 2, name: "dichromate" },
	{ formula: "CH3COO", charge: 1, name: "acetate", alt: ["C2H3O2", "CH3CO2", "OAc"], altNames: ["ethanoate"] },
	{ formula: "C2O4", charge: 2, name: "oxalate" },
	{ formula: "SCN", charge: 1, name: "thiocyanate" },
	{ formula: "OCN", charge: 1, name: "cyanate" },
	{ formula: "S2O3", charge: 2, name: "thiosulfate" },
	{ formula: "O2", charge: 2, name: "peroxide" },
	{ formula: "N3", charge: 1, name: "azide" },
	{ formula: "HS", charge: 1, name: "hydrogen sulfide" },
	{ formula: "SiO3", charge: 2, name: "silicate" },
	{ formula: "AsO4", charge: 3, name: "arsenate" },
	{ formula: "BO3", charge: 3, name: "borate" },
	{ formula: "MoO4", charge: 2, name: "molybdate" },
];

/** O₂⁻, only for the alkali metals (KO₂ potassium superoxide). */
const SUPEROXIDE: Anion = { formula: "O2", charge: 1, name: "superoxide" };

/** Monatomic anions: symbol -> [root, charge]. The name is root + "ide". */
const IDE: Record<string, [string, number]> = {
	H: ["hydr", 1],
	B: ["bor", 3],
	C: ["carb", 4],
	N: ["nitr", 3],
	O: ["ox", 2],
	F: ["fluor", 1],
	Si: ["silic", 4],
	P: ["phosph", 3],
	S: ["sulf", 2],
	Cl: ["chlor", 1],
	As: ["arsen", 3],
	Se: ["selen", 2],
	Br: ["brom", 1],
	Te: ["tellur", 2],
	I: ["iod", 1],
	At: ["astat", 1],
};

/** Elements named like nonmetals in binary molecular compounds (prefix system). */
const NONMETALS = new Set(["H", "B", "C", "N", "O", "F", "Si", "P", "S", "Cl", "As", "Se", "Br", "Te", "I", "At", "He", "Ne", "Ar", "Kr", "Xe", "Rn"]);

/** Metals that only form one common cation, so no Roman numeral. */
const FIXED_CHARGE: Record<string, number> = {
	Li: 1, Na: 1, K: 1, Rb: 1, Cs: 1, Fr: 1,
	Be: 2, Mg: 2, Ca: 2, Sr: 2, Ba: 2, Ra: 2,
	Al: 3, Ga: 3, Sc: 3, Zn: 2, Cd: 2, Ag: 1,
};

/** Older -ous/-ic cation names: [symbol, charge, name]. */
const CLASSICAL: [string, number, string][] = [
	["Fe", 2, "ferrous"], ["Fe", 3, "ferric"],
	["Cu", 1, "cuprous"], ["Cu", 2, "cupric"],
	["Sn", 2, "stannous"], ["Sn", 4, "stannic"],
	["Pb", 2, "plumbous"], ["Pb", 4, "plumbic"],
	["Co", 2, "cobaltous"], ["Co", 3, "cobaltic"],
	["Hg", 1, "mercurous"], ["Hg", 2, "mercuric"],
	["Cr", 2, "chromous"], ["Cr", 3, "chromic"],
	["Au", 1, "aurous"], ["Au", 3, "auric"],
	["Mn", 2, "manganous"], ["Mn", 3, "manganic"],
];

/** Common names, ASCII formula -> name (first formula is used for name -> formula). */
const COMMON: [string[], string, string[]?][] = [
	[["H2O"], "water", ["dihydrogen monoxide"]],
	[["H2O2"], "hydrogen peroxide"],
	[["NH3"], "ammonia"],
	[["CH4"], "methane"],
	[["C2H6"], "ethane"],
	[["C3H8"], "propane"],
	[["C4H10"], "butane"],
	[["C8H18"], "octane"],
	[["C2H4"], "ethene", ["ethylene"]],
	[["C2H2"], "ethyne", ["acetylene"]],
	[["CH3OH", "CH4O"], "methanol"],
	[["C2H5OH", "CH3CH2OH", "C2H6O"], "ethanol"],
	[["C6H12O6"], "glucose"],
	[["C12H22O11"], "sucrose"],
	[["C6H6"], "benzene"],
	[["CH3COOH", "HC2H3O2", "HCH3COO", "CH3CO2H"], "acetic acid", ["ethanoic acid"]],
	[["N2H4"], "hydrazine"],
	[["O3"], "ozone"],
	[["NO"], "nitrogen monoxide", ["nitric oxide"]],
	[["N2O"], "dinitrogen monoxide", ["nitrous oxide"]],
	[["H3O^+"], "hydronium ion"],
];

const PREFIXES = ["", "mono", "di", "tri", "tetra", "penta", "hexa", "hepta", "octa", "nona", "deca"];
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
const DIATOMIC = new Set(["H", "N", "O", "F", "Cl", "Br", "I"]);

const lower = (s: string) => s.toLowerCase();
const elName = (sym: string) => {
	const n = lower(ELEMENT_BY_SYMBOL[sym].name);
	return n === "aluminum" ? "aluminum" : n;
};
const ELEMENT_BY_NAME: Record<string, string> = Object.fromEntries(ELEMENTS.map((e) => [lower(e.name), e.symbol]));
Object.assign(ELEMENT_BY_NAME, { aluminium: "Al", caesium: "Cs", sulphur: "S" });

const isMetal = (sym: string) => !NONMETALS.has(sym);
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
const lcm = (a: number, b: number) => (a * b) / gcd(a, b);

function anionByFormula(f: string): Anion | null {
	return POLYATOMIC.find((a) => a.formula === f || a.alt?.includes(f)) ?? null;
}

function ideName(sym: string): string | null {
	return IDE[sym] ? IDE[sym][0] + "ide" : null;
}

/** "sulfate" -> "sulfuric acid", "chloride" -> "hydrochloric acid". */
function acidName(anionName: string): string | null {
	const fixRoot = (r: string) => (r === "sulf" ? "sulfur" : r === "phosph" ? "phosphor" : r);
	if (anionName.includes(" ")) return null;
	if (anionName.endsWith("ate")) return fixRoot(anionName.slice(0, -3)) + "ic acid";
	if (anionName.endsWith("ite")) return fixRoot(anionName.slice(0, -3)) + "ous acid";
	if (["chloride", "fluoride", "bromide", "iodide", "sulfide", "cyanide", "selenide"].includes(anionName))
		return "hydro" + fixRoot(anionName.slice(0, -3)) + "ic acid";
	return null;
}

function cationName(sym: string, charge: number): { name: string; alt: string[]; note?: string } {
	const base = elName(sym);
	const fixed = FIXED_CHARGE[sym];
	if (fixed !== undefined) {
		if (fixed !== charge)
			throw new ChemError(`${ELEMENT_BY_SYMBOL[sym].name} is always ${fixed}+ in compounds, so the charges in this formula don't balance`);
		return { name: base, alt: [] };
	}
	if (charge < 1 || charge >= ROMAN.length) throw new ChemError(`That would make ${sym} ${charge}+, which doesn't look right`);
	const alt = CLASSICAL.filter(([s, c]) => s === sym && c === charge).map(([, , n]) => n);
	const known = ELEMENT_BY_SYMBOL[sym].charges;
	const note = known.length && !known.includes(charge) ? `${sym}${charge}+ is an unusual charge for ${base}; check the formula` : undefined;
	return { name: `${base}(${ROMAN[charge]})`, alt, note };
}

// ---------------------------------------------------------------------------
// Formula -> name
// ---------------------------------------------------------------------------

function hydratePrefix(n: number): string {
	if (n === 0.5) return "hemi";
	if (n === 1.5) return "sesqui";
	return PREFIXES[n] ?? `${n}-`;
}

export function formulaToName(input: string): NameResult {
	let s = unformatChem(input).replace(/−/g, "-").replace(/\s+/g, "");
	if (!s) throw new ChemError("Type a formula like Fe2(SO4)3");
	// Anything that isn't a valid formula is reported as such, before naming is tried.
	try {
		parseSpecies(input);
	} catch (e) {
		throw new ChemError(`That isn't a valid formula: ${e instanceof Error ? e.message : String(e)}`);
	}
	let state = "";
	const st = /\((s|l|g|aq)\)$/i.exec(s);
	if (st) {
		state = lower(st[1]);
		s = s.slice(0, -st[0].length);
	}

	// Hydrates: CuSO4*5H2O
	const hyd = /^(.+?)[*·.](\d*\.?\d*)H2O$/.exec(s);
	if (hyd) {
		const base = formulaToName(hyd[1]);
		const n = hyd[2] ? parseFloat(hyd[2]) : 1;
		const name = `${base.result} ${hydratePrefix(n)}hydrate`;
		return { result: name, kind: "name", alternatives: base.alternatives.map((a) => `${a} ${hydratePrefix(n)}hydrate`), note: base.note };
	}

	const common = COMMON.find(([fs]) => fs.includes(s));
	if (common) return { result: common[1], kind: "name", alternatives: common[2] ?? [] };

	// Ions: Fe^3+, SO4^2-, NH4+, Fe2+ (read the same way as everywhere else)
	const ch = /\^\{?(?:(\d*)([+-])|([+-])(\d+))\}?$/.exec(s);
	if (ch) {
		const digits = ch[1] ?? ch[4];
		return ionName(s.slice(0, -ch[0].length), (digits ? parseInt(digits, 10) : 1) * ((ch[2] ?? ch[3]) === "+" ? 1 : -1));
	}
	const bare = readBareCharge(s);
	if (bare) {
		const r = ionName(bare.body, bare.charge);
		return bare.note ? { ...r, note: r.note ? `${r.note} ${bare.note}` : bare.note } : r;
	}

	// Elements: Fe, O2, P4
	const elem = /^([A-Z][a-z]?)(\d*)$/.exec(s);
	if (elem && ELEMENT_BY_SYMBOL[elem[1]]) return { result: elName(elem[1]), kind: "name", alternatives: [] };

	// Cation part
	let cat: { sym: string; count: number } | null = null;
	let rest = "";
	let m: RegExpExecArray | null;
	if ((m = /^\(NH4\)(\d+)(.+)$/.exec(s)) || (m = /^NH4()(.+)$/.exec(s))) {
		cat = { sym: "NH4", count: m[1] ? parseInt(m[1], 10) : 1 };
		rest = m[2];
	} else if ((m = /^([A-Z][a-z]?)(\d*)(.+)$/.exec(s)) && ELEMENT_BY_SYMBOL[m[1]]) {
		cat = { sym: m[1], count: m[2] ? parseInt(m[2], 10) : 1 };
		rest = m[3];
	}
	if (!cat) throw new ChemError(`I can't read "${input}" as a formula`);

	// Anion part
	const anions: { a: Anion; count: number }[] = [];
	if ((m = /^\((.+)\)(\d+)$/.exec(rest))) {
		const a = anionByFormula(m[1]);
		if (a) anions.push({ a, count: parseInt(m[2], 10) });
	} else {
		const poly = anionByFormula(rest);
		const mono = /^([A-Z][a-z]?)(\d*)$/.exec(rest);
		if (mono && IDE[mono[1]]) {
			const [root, charge] = IDE[mono[1]];
			anions.push({ a: { formula: mono[1], charge, name: root + "ide" }, count: mono[2] ? parseInt(mono[2], 10) : 1 });
		}
		if (poly) anions.push({ a: poly, count: 1 });
		// Na2O2: peroxide written without parentheses
		if (mono && mono[1] === "O" && mono[2] && parseInt(mono[2], 10) % 2 === 0) {
			anions.push({ a: anionByFormula("O2")!, count: parseInt(mono[2], 10) / 2 });
			// KO2: superoxide (alkali metals only)
			if (FIXED_CHARGE[cat.sym] === 1 && cat.sym !== "Ag") anions.push({ a: SUPEROXIDE, count: parseInt(mono[2], 10) / 2 });
		}
	}

	const metalCation = cat.sym === "NH4" || isMetal(cat.sym);

	// Acids and hydrogen compounds: HCl, H2SO4, HNO3
	if (cat.sym === "H" && anions.length) {
		const { a, count } = anions[0];
		if (count !== 1 || cat.count !== a.charge) throw new ChemError(`The charges in ${formatChem(s)} don't balance`);
		const acid = acidName(a.name);
		const hydrogenName = `hydrogen ${a.name}`;
		if (!acid) return { result: hydrogenName, kind: "name", alternatives: [] };
		if (a.name.endsWith("ide") && state !== "aq")
			return { result: hydrogenName, kind: "name", alternatives: [acid], note: `Dissolved in water (aq) it's ${acid}` };
		return { result: acid, kind: "name", alternatives: a.name.endsWith("ide") ? [hydrogenName] : [] };
	}

	if (metalCation && anions.length) {
		let lastErr: Error | null = null;
		for (const { a, count } of anions) {
			const total = a.charge * count;
			if (total % cat.count !== 0) continue;
			const charge = total / cat.count;
			try {
				if (cat.sym === "NH4") {
					if (charge !== 1) continue;
					return { result: `ammonium ${a.name}`, kind: "name", alternatives: [] };
				}
				const c = cationName(cat.sym, charge);
				return {
					result: `${c.name} ${a.name}`,
					kind: "name",
					alternatives: [...c.alt.map((n) => `${n} ${a.name}`), ...(a.altNames ?? []).map((n) => `${c.name} ${n}`)],
					note: c.note,
				};
			} catch (e) {
				lastErr = e instanceof Error ? e : new ChemError(String(e));
			}
		}
		// Mixed oxidation states: Fe3O4 = iron(II,III) oxide, Pb3O4 = lead(II,IV) oxide
		if (cat.sym !== "NH4" && FIXED_CHARGE[cat.sym] === undefined) {
			for (const { a, count } of anions) {
				const mixed = mixedValence(cat.sym, cat.count, a.charge * count);
				if (!mixed) continue;
				const [lo, nLo, hi, nHi] = mixed;
				return {
					result: `${elName(cat.sym)}(${ROMAN[lo]},${ROMAN[hi]}) ${a.name}`,
					kind: "name",
					alternatives: [],
					note: `Mixed oxidation states: ${nLo} ${cat.sym} at +${lo} and ${nHi} at +${hi}`,
				};
			}
		}
		if (lastErr) throw lastErr;
		const known = ELEMENT_BY_SYMBOL[cat.sym]?.charges.filter((c) => c > 0) ?? [];
		throw new ChemError(
			`The charges in ${formatChem(s)} don't balance` +
				(known.length ? ` with any common charge of ${elName(cat.sym)} (${known.map((c) => `+${c}`).join(", ")})` : ""),
		);
	}

	// Binary molecular: N2O4, PCl5, CO
	const bin = /^([A-Z][a-z]?)(\d*)([A-Z][a-z]?)(\d*)$/.exec(s);
	if (bin && NONMETALS.has(bin[1]) && IDE[bin[3]] && bin[1] !== bin[3]) {
		const n1 = bin[2] ? parseInt(bin[2], 10) : 1;
		const n2 = bin[4] ? parseInt(bin[4], 10) : 1;
		if (n1 > 10 || n2 > 10) throw new ChemError("Prefixes only go up to deca- (10)");
		const first = (n1 > 1 ? PREFIXES[n1] : "") + elName(bin[1]);
		let second = PREFIXES[n2] + ideName(bin[3]);
		second = second.replace(/([ao])oxide$/, "oxide");
		return { result: `${first} ${second}`, kind: "name", alternatives: [] };
	}

	if (anions.length === 0)
		throw new UnsupportedNameError(
			`${formatChem(s)} looks like a valid formula, but I can't name it: I don't recognise the ion "${formatChem(rest)}". I can name ionic compounds, acids, binary molecular compounds, hydrates and some common molecules.`,
		);
	throw new UnsupportedNameError(`${formatChem(s)} looks like a valid formula, but naming this kind of compound isn't supported yet`);
}

function ionName(body: string, charge: number): NameResult {
	if (charge > 0) {
		if (body === "NH4" && charge === 1) return { result: "ammonium ion", kind: "name", alternatives: [] };
		if (body === "H3O" && charge === 1) return { result: "hydronium ion", kind: "name", alternatives: [] };
		if (body === "Hg2" && charge === 2) return { result: "mercury(I) ion", kind: "name", alternatives: ["mercurous ion"] };
		if (body === "H" && charge === 1) return { result: "hydrogen ion", kind: "name", alternatives: ["proton"] };
		if (ELEMENT_BY_SYMBOL[body]) {
			const c = cationName(body, charge);
			return { result: `${c.name} ion`, kind: "name", alternatives: c.alt.map((n) => `${n} ion`), note: c.note };
		}
	} else {
		const poly = anionByFormula(body);
		if (poly && poly.charge === -charge) return { result: `${poly.name} ion`, kind: "name", alternatives: (poly.altNames ?? []).map((n) => `${n} ion`) };
		if (IDE[body] && IDE[body][1] === -charge) return { result: `${ideName(body)} ion`, kind: "name", alternatives: [] };
	}
	throw new UnsupportedNameError(`I don't recognise the ion ${formatChem(`${body}^${Math.abs(charge)}${charge > 0 ? "+" : "-"}`)}`);
}

/**
 * Two common charges of a metal that together balance the anions, e.g. Fe₃O₄:
 * 3 Fe share +8 -> one Fe²⁺ and two Fe³⁺. Returns [low, nLow, high, nHigh] with the
 * closest pair of charges, or null.
 */
function mixedValence(sym: string, count: number, total: number): [number, number, number, number] | null {
	if (count < 2) return null;
	const charges = (ELEMENT_BY_SYMBOL[sym]?.charges ?? []).filter((c) => c > 0).sort((a, b) => a - b);
	let best: [number, number, number, number] | null = null;
	for (let i = 0; i < charges.length; i++)
		for (let j = i + 1; j < charges.length; j++) {
			const [lo, hi] = [charges[i], charges[j]];
			// nLo + nHi = count, lo*nLo + hi*nHi = total
			const nHi = (total - lo * count) / (hi - lo);
			const nLo = count - nHi;
			if (!Number.isInteger(nHi) || nHi < 1 || nLo < 1) continue;
			if (!best || hi - lo < best[2] - best[0]) best = [lo, nLo, hi, nHi];
		}
	return best;
}

// ---------------------------------------------------------------------------
// Name -> formula
// ---------------------------------------------------------------------------

interface CationSpec {
	formula: string; // "Fe", "NH4", "Hg2"
	charge: number;
	poly: boolean; // needs parentheses when count > 1
}
interface AnionSpec {
	formula: string;
	charge: number;
	poly: boolean;
}

const ROMAN_VALUE: Record<string, number> = Object.fromEntries(ROMAN.map((r, i) => [lower(r), i] as const).filter(([r]) => r));

function parseCation(word: string): CationSpec | null {
	if (word === "ammonium") return { formula: "NH4", charge: 1, poly: true };
	if (word === "hydronium") return { formula: "H3O", charge: 1, poly: true };
	if (word === "hydrogen") return { formula: "H", charge: 1, poly: false };
	const cl = CLASSICAL.find(([, , n]) => n === word);
	if (cl) return cl[0] === "Hg" && cl[1] === 1 ? { formula: "Hg2", charge: 2, poly: true } : { formula: cl[0], charge: cl[1], poly: false };
	const m = /^([a-z]+)(?:\(([ivx]+|\d)\))?$/.exec(word);
	if (!m) return null;
	const sym = ELEMENT_BY_NAME[m[1]];
	if (!sym || !isMetal(sym)) return null;
	const fixed = FIXED_CHARGE[sym];
	if (!m[2]) {
		if (fixed === undefined) {
			const charges = ELEMENT_BY_SYMBOL[sym].charges.filter((c) => c > 0).sort((a, b) => a - b);
			if (charges.length === 1) return { formula: sym, charge: charges[0], poly: false };
			const eg = charges.length >= 2 ? charges.slice(0, 2) : [2, 3];
			throw new ChemError(`${m[1]} can have more than one charge, so the name needs a Roman numeral, like ${eg.map((c) => `${m[1]}(${ROMAN[c]})`).join(" or ")}`);
		}
		return { formula: sym, charge: fixed, poly: false };
	}
	const charge = /\d/.test(m[2]) ? parseInt(m[2], 10) : ROMAN_VALUE[m[2]];
	if (!charge) throw new ChemError(`"${m[2]}" isn't a Roman numeral I'm expecting`);
	if (fixed !== undefined && fixed !== charge) throw new ChemError(`${m[1]} is always ${fixed}+, so it doesn't take (${m[2].toUpperCase()})`);
	if (sym === "Hg" && charge === 1) return { formula: "Hg2", charge: 2, poly: true };
	return { formula: sym, charge, poly: false };
}

function parseAnion(text: string): AnionSpec | null {
	if (text === "superoxide") return { formula: "O2", charge: 1, poly: true };
	const poly = POLYATOMIC.find((a) => a.name === text || a.altNames?.includes(text));
	if (poly) return { formula: poly.formula, charge: poly.charge, poly: true };
	for (const [sym, [root, charge]] of Object.entries(IDE)) if (text === root + "ide") return { formula: sym, charge, poly: false };
	return null;
}

function combine(c: CationSpec, a: AnionSpec): string {
	const l = lcm(c.charge, a.charge);
	const nc = l / c.charge;
	const na = l / a.charge;
	const part = (f: string, poly: boolean, n: number) => (n === 1 ? f : poly ? `(${f})${n}` : f + n);
	return part(c.formula, c.poly, nc) + part(a.formula, a.poly, na);
}

function stripPrefix(word: string): { n: number; rest: string }[] {
	const out: { n: number; rest: string }[] = [{ n: 1, rest: word }];
	for (let i = PREFIXES.length - 1; i >= 1; i--) {
		const p = PREFIXES[i];
		if (word.startsWith(p)) out.push({ n: i, rest: word.slice(p.length) });
		// tetroxide, pentoxide, monoxide
		if (word.startsWith(p.slice(0, -1)) && word.slice(p.length - 1).startsWith("ox")) out.push({ n: i, rest: word.slice(p.length - 1) });
	}
	return out;
}

const fmt = (ascii: string) => formatChem(ascii);

export function nameToFormula(input: string): NameResult {
	let n = lower(input).trim().replace(/\s+/g, " ").replace(/\s*\(\s*/g, "(").replace(/\s*\)/g, ")");
	if (!n) throw new ChemError("Type a name like iron(III) sulfate");
	let ion = false;
	if (/ ion$/.test(n)) {
		ion = true;
		n = n.slice(0, -4);
	}

	const common = COMMON.find(([, name, alts]) => name === n || name === n + " ion" || alts?.includes(n));
	if (common) return { result: fmt(common[0][0]), kind: "formula", alternatives: [] };

	// Hydrates
	const hyd = /^(.+) (mono|di|tri|tetra|penta|hexa|hepta|octa|nona|deca|hemi|sesqui)?hydrate$/.exec(n);
	if (hyd) {
		const base = nameToFormula(hyd[1]);
		const k = hyd[2] === "hemi" ? "0.5" : hyd[2] === "sesqui" ? "1.5" : String(hyd[2] ? PREFIXES.indexOf(hyd[2]) : 1);
		const water = k === "1" ? "H₂O" : `${k}H₂O`;
		return { result: `${base.result}·${water}`, kind: "formula", alternatives: [] };
	}

	// Elements
	const sym = ELEMENT_BY_NAME[n];
	if (sym) {
		if (ion) {
			// "iron ion" throws asking for a Roman numeral rather than quietly giving Fe
			const c = parseCation(n);
			if (c) return { result: fmt(`${c.formula}^${c.charge === 1 ? "" : c.charge}+`), kind: "formula", alternatives: [] };
		}
		const f = DIATOMIC.has(sym) ? sym + "2" : sym;
		return { result: fmt(f), kind: "formula", alternatives: [], note: DIATOMIC.has(sym) ? `${n} exists as ${fmt(f)} molecules` : undefined };
	}

	// Acids
	if (n.endsWith(" acid")) {
		for (const a of POLYATOMIC) {
			if (acidName(a.name) === n) return { result: fmt("H" + (a.charge > 1 ? a.charge : "") + a.formula), kind: "formula", alternatives: [] };
		}
		for (const [s, [root, charge]] of Object.entries(IDE)) {
			if (acidName(root + "ide") === n) return { result: fmt("H" + (charge > 1 ? charge : "") + s) + "(aq)", kind: "formula", alternatives: [] };
		}
		if (n === "hydrocyanic acid") return { result: "HCN(aq)", kind: "formula", alternatives: [] };
		throw new ChemError(`I don't know "${input}"`);
	}

	// Single ions: "sulfate", "iron(iii)"
	if (!n.includes(" ") || ion) {
		const a = parseAnion(n);
		if (a) return { result: fmt(`${a.formula}^${a.charge === 1 ? "" : a.charge}-`), kind: "formula", alternatives: [] };
		const c = parseCation(n);
		if (c) return { result: fmt(`${c.formula}^${c.charge === 1 ? "" : c.charge}+`), kind: "formula", alternatives: [] };
	}

	const sp = n.indexOf(" ");
	if (sp > 0) {
		const first = n.slice(0, sp);
		const rest = n.slice(sp + 1);

		// Ionic: cation + anion
		const a = parseAnion(rest);
		let c: CationSpec | null = null;
		let cationErr: Error | null = null;
		try {
			c = parseCation(first);
		} catch (e) {
			cationErr = e instanceof Error ? e : new ChemError(String(e));
		}
		// Mixed oxidation states: iron(ii,iii) oxide
		const mixed = /^([a-z]+)\(([ivx]+),([ivx]+)\)$/.exec(first);
		if (a && mixed && ELEMENT_BY_NAME[mixed[1]]) {
			const sym = ELEMENT_BY_NAME[mixed[1]];
			const [lo, hi] = [ROMAN_VALUE[mixed[2]], ROMAN_VALUE[mixed[3]]];
			if (!lo || !hi || lo >= hi) throw new ChemError(`Write the lower charge first, like ${mixed[1]}(II,III)`);
			// At least one cation of each charge. Three cations first, the usual M₃O₄ spinels
			// (Fe₃O₄, Pb₃O₄, Mn₃O₄, Co₃O₄); then other small numbers.
			for (const n of [3, 2, 4, 5, 6, 7, 8])
				for (let nHi = 1; nHi < n; nHi++) {
					const pos = lo * (n - nHi) + hi * nHi;
					if (pos % a.charge === 0) {
						const na = pos / a.charge;
						const anion = na === 1 ? a.formula : a.poly && a.formula.length > 2 ? `(${a.formula})${na}` : a.formula + na;
						return { result: fmt(sym + n + anion), kind: "formula", alternatives: [], note: `${n - nHi} ${sym} at +${lo} and ${nHi} at +${hi}` };
					}
				}
			throw new ChemError(`I can't find a formula for ${n}`);
		}
		if (a && c) return { result: fmt(combine(c, a)), kind: "formula", alternatives: [] };
		if (a && cationErr) throw cationErr;

		// Binary molecular: dinitrogen tetroxide
		if (!rest.includes(" ")) {
			const firsts = stripPrefix(first).filter((x) => ELEMENT_BY_NAME[x.rest] && NONMETALS.has(ELEMENT_BY_NAME[x.rest]));
			const seconds = stripPrefix(rest).filter((x) => parseAnion(x.rest) && !parseAnion(x.rest)!.poly);
			if (firsts.length && seconds.length) {
				const f = firsts[firsts.length - 1];
				const s = seconds[seconds.length - 1];
				const e1 = ELEMENT_BY_NAME[f.rest];
				const e2 = parseAnion(s.rest)!.formula;
				return { result: fmt(e1 + (f.n > 1 ? f.n : "") + e2 + (s.n > 1 ? s.n : "")), kind: "formula", alternatives: [] };
			}
		}
		if (!a && c) throw new ChemError(`I don't recognise the anion "${rest}"`);
	}
	throw new ChemError(`I don't recognise "${input}"`);
}

/** Work out which way to convert and do it. */
export function convertName(input: string): NameResult {
	const t = input.trim();
	if (!t) throw new ChemError("Type a formula or a name");
	const looksLikeName = /\s/.test(t.replace(/\s*\((s|l|g|aq)\)$/i, "")) || /^[a-z]/.test(t) || /ide$|ate$|ite$|acid$|ion$|hydrate$/i.test(t);
	if (looksLikeName) return nameToFormula(t);
	try {
		return formulaToName(t);
	} catch (e) {
		try {
			return nameToFormula(t);
		} catch {
			throw e;
		}
	}
}
