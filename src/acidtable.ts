import { ChemError, parseSpecies } from "./chem";
import { Measured, measured } from "./blockkit";

// Acid and base strengths at 25 °C, and matching what someone typed ("CH3COOH",
// "NaF", "ammonia") to an entry. Any Ka or Kb can be overridden in a block.

const SOURCES = {
	openstax: "OpenStax Chemistry 2e, Appendices H and I",
	crc: "CRC Handbook of Chemistry and Physics, 84th ed.",
	martell: "Martell & Smith, Critical Stability Constants",
} as const;

export interface AcidForm {
	/** Accepted spellings without the charge; the first is used in results. */
	formulas: string[];
	names: string[];
}

export interface AcidSystem {
	/** From most to least protonated; each form has one H⁺ fewer than the one before. */
	forms: AcidForm[];
	/** Charge of the first form. */
	charge: number;
	/** One constant per step: Ka, or Kb of the less protonated form if that's what the source lists. */
	k: { value: Measured; kind: "Ka" | "Kb" }[];
	source: string;
}

type Row = [forms: string, charge: number, k: string, source: keyof typeof SOURCES, kind?: "Kb"];

// Forms are separated by "|", spellings by a space, and names follow ":" separated by ",".
const ROWS: Row[] = [
	["CH3COOH CH3CO2H HC2H3O2 C2H4O2 HCH3COO HCH3CO2: acetic acid, ethanoic acid | CH3COO CH3CO2 C2H3O2: acetate, ethanoate", 0, "1.8e-5", "openstax"],
	["HCOOH HCO2H CH2O2 HCHO2: formic acid, methanoic acid | HCOO HCO2 CHO2: formate, methanoate", 0, "1.8e-4", "openstax"],
	["HF: hydrofluoric acid | F: fluoride", 0, "6.4e-4", "openstax"],
	["HNO2: nitrous acid | NO2: nitrite", 0, "4.6e-4", "openstax"],
	["HCN: hydrocyanic acid | CN: cyanide", 0, "4.9e-10", "openstax"],
	["HN3: hydrazoic acid | N3: azide", 0, "2.5e-5", "openstax"],
	["HClO HOCl: hypochlorous acid | ClO OCl: hypochlorite", 0, "2.9e-8", "openstax"],
	["HBrO HOBr: hypobromous acid | BrO OBr: hypobromite", 0, "2.8e-9", "openstax"],
	["HIO HOI: hypoiodous acid | IO OI: hypoiodite", 0, "3.2e-11", "crc"],
	["HClO2: chlorous acid | ClO2: chlorite", 0, "1.1e-2", "crc"],
	["HIO3: iodic acid | IO3: iodate", 0, "1.7e-1", "crc"],
	["H3BO3 B(OH)3: boric acid | H2BO3: borate", 0, "5.4e-10", "openstax"],
	["C6H5COOH C6H5CO2H HC7H5O2 C7H6O2: benzoic acid | C6H5COO C6H5CO2 C7H5O2: benzoate", 0, "6.25e-5", "crc"],
	["C2H5COOH CH3CH2COOH C2H5CO2H CH3CH2CO2H: propanoic acid, propionic acid | C2H5COO CH3CH2COO C2H5CO2 CH3CH2CO2: propanoate, propionate", 0, "1.34e-5", "martell"],
	["ClCH2COOH CH2ClCOOH ClCH2CO2H: chloroacetic acid | ClCH2COO CH2ClCOO ClCH2CO2: chloroacetate", 0, "1.3e-3", "crc"],
	["C6H5OH HC6H5O: phenol | C6H5O: phenoxide, phenolate", 0, "1.0e-10", "crc"],
	["H2O2: hydrogen peroxide | HO2: hydroperoxide", 0, "2.4e-12", "openstax"],
	["HSO4: hydrogen sulfate, bisulfate | SO4: sulfate", -1, "1.2e-2", "openstax"],
	["H2CO3: carbonic acid | HCO3: hydrogen carbonate, bicarbonate | CO3: carbonate", 0, "4.3e-7 4.7e-11", "openstax"],
	["H2SO3: sulfurous acid | HSO3: hydrogen sulfite, bisulfite | SO3: sulfite", 0, "1.6e-2 6.4e-8", "openstax"],
	["H2S: hydrosulfuric acid, hydrogen sulfide | HS: hydrosulfide | S: sulfide", 0, "8.9e-8 1.0e-19", "openstax"],
	["H2C2O4 HOOCCOOH (COOH)2: oxalic acid | HC2O4: hydrogen oxalate | C2O4: oxalate", 0, "6.0e-2 6.1e-5", "openstax"],
	["H3PO4: phosphoric acid | H2PO4: dihydrogen phosphate | HPO4: hydrogen phosphate | PO4: phosphate", 0, "7.5e-3 6.2e-8 4.2e-13", "openstax"],
	["H3AsO4: arsenic acid | H2AsO4: dihydrogen arsenate | HAsO4: hydrogen arsenate | AsO4: arsenate", 0, "5.5e-3 1.7e-7 3.0e-12", "openstax"],
	["H3C6H5O7 C6H8O7: citric acid | H2C6H5O7: dihydrogen citrate | HC6H5O7: hydrogen citrate | C6H5O7: citrate", 0, "7.4e-4 1.7e-5 4.0e-7", "crc"],
	["NH4: ammonium | NH3 NH4OH: ammonia", 1, "1.8e-5", "openstax", "Kb"],
	["CH3NH3: methylammonium | CH3NH2: methylamine", 1, "4.4e-4", "openstax", "Kb"],
	["(CH3)2NH2: dimethylammonium | (CH3)2NH: dimethylamine", 1, "5.9e-4", "openstax", "Kb"],
	["(CH3)3NH: trimethylammonium | (CH3)3N: trimethylamine", 1, "6.3e-5", "openstax", "Kb"],
	["C2H5NH3 CH3CH2NH3: ethylammonium | C2H5NH2 CH3CH2NH2: ethylamine", 1, "4.5e-4", "crc", "Kb"],
	["C6H5NH3: anilinium | C6H5NH2: aniline, phenylamine", 1, "4.3e-10", "openstax", "Kb"],
	["C5H5NH C5H6N: pyridinium | C5H5N: pyridine", 1, "1.7e-9", "crc", "Kb"],
	["N2H5: hydrazinium | N2H4: hydrazine", 1, "1.3e-6", "crc", "Kb"],
	["NH3OH HONH3: hydroxylammonium | NH2OH HONH2: hydroxylamine", 1, "8.7e-9", "crc", "Kb"],
];

export const ACID_SYSTEMS: AcidSystem[] = ROWS.map(([forms, charge, k, source, kind]): AcidSystem => ({
	forms: forms.split("|").map((f) => {
		const [formulas, names] = f.split(":");
		return { formulas: formulas.trim().split(" "), names: names.split(",").map((n) => n.trim()) };
	}),
	charge,
	k: k.split(" ").map((v) => ({ value: measured(v), kind: kind ?? "Ka" })),
	source: SOURCES[source],
}));

/** Acids that ionize completely (H₂SO₄ in its first step only). */
const STRONG_ACIDS: Record<string, string> = {
	HCl: "hydrochloric acid",
	HBr: "hydrobromic acid",
	HI: "hydroiodic acid",
	HNO3: "nitric acid",
	HClO4: "perchloric acid",
	HClO3: "chloric acid",
	H2SO4: "sulfuric acid",
};
/** Soluble hydroxides, with the OH⁻ released. */
const STRONG_BASES: Record<string, [number, string]> = {
	LiOH: [1, "lithium hydroxide"],
	NaOH: [1, "sodium hydroxide"],
	KOH: [1, "potassium hydroxide"],
	RbOH: [1, "rubidium hydroxide"],
	CsOH: [1, "cesium hydroxide"],
	"Ca(OH)2": [2, "calcium hydroxide"],
	"Sr(OH)2": [2, "strontium hydroxide"],
	"Ba(OH)2": [2, "barium hydroxide"],
};
/** Anions of strong acids: too weak as bases to change the pH. */
const NEUTRAL_ANIONS = new Set(["Cl", "Br", "I", "NO3", "ClO4", "ClO3"]);

/** The formula (no charge or state) and charge, like "CH3COO" and -1. */
export interface Particle {
	formula: string;
	charge: number;
}

export type Known =
	| { type: "strong"; side: "acid" | "base"; count: number; particle: Particle; then: AcidSystem | null }
	| { type: "weak"; system: AcidSystem; index: number; particle: Particle; salt: boolean }
	/** Not in the table: needs a Ka or Kb. */
	| { type: "other"; particle: Particle; salt: boolean };

const findForm = (p: Particle): { system: AcidSystem; index: number } | null => {
	for (const system of ACID_SYSTEMS) {
		const index = system.forms.findIndex((f, i) => system.charge - i === p.charge && f.formulas.includes(p.formula));
		if (index !== -1) return { system, index };
	}
	return null;
};

/** An acid or base by name ("acetic acid", "ammonia"), or null. */
export function identifyName(name: string): Known | null {
	const n = name.toLowerCase().replace(/\s+ion$/, "").replace(/\s+/g, " ").trim();
	const acid = Object.keys(STRONG_ACIDS).find((k) => STRONG_ACIDS[k] === n);
	const base = Object.keys(STRONG_BASES).find((k) => STRONG_BASES[k][1] === n);
	if (acid ?? base) return identify((acid ?? base)!);
	for (const system of ACID_SYSTEMS) {
		const index = system.forms.findIndex((f) => f.names.includes(n));
		if (index !== -1) return { type: "weak", system, index, particle: { formula: system.forms[index].formulas[0], charge: system.charge - index }, salt: false };
	}
	return null;
}

/** Work out which acid or base a formula or name means. Sodium, potassium and halide salts count as their ion. */
export function identify(text: string): Known {
	const named = identifyName(text);
	if (named) return named;
	const sp = parseSpecies(text);
	const particle: Particle = { formula: sp.formula.replace(/\s+/g, ""), charge: sp.charge };
	const f = particle.formula;
	if (particle.charge === 0) {
		if (f in STRONG_ACIDS) return { type: "strong", side: "acid", count: 1, particle, then: f === "H2SO4" ? findForm({ formula: "HSO4", charge: -1 })!.system : null };
		if (f in STRONG_BASES) return { type: "strong", side: "base", count: STRONG_BASES[f][0], particle, then: null };
	}
	const hit = findForm(particle);
	if (hit) return { type: "weak", ...hit, particle, salt: false };
	if (particle.charge === 0) {
		// Alkali-metal salts, with the metal first (NaF) or last (CH3COONa).
		const m = /^(?:Li|Na|K|Rb|Cs)(\d*)(?![a-z\d])(.+)$/.exec(f);
		const t = /^(.+?)(?:Li|Na|K|Rb|Cs)(\d*)$/.exec(f);
		const anion = m ? { formula: m[2], charge: -Number(m[1] || 1) } : t ? { formula: t[1], charge: -Number(t[2] || 1) } : null;
		if (anion) {
			if (anion.charge === -1 && NEUTRAL_ANIONS.has(anion.formula)) throw new ChemError(`${text.trim()} is a neutral salt: neither of its ions changes the pH of water`);
			const ion = findForm(anion);
			if (ion) return { type: "weak", ...ion, particle: anion, salt: true };
			return { type: "other", particle: anion, salt: true };
		}
		// Salts of a weak base with a strong acid: NH4Cl, CH3NH3Br, NH4NO3.
		const c = /^(.+?)(?:Cl|Br|I|NO3|ClO4)$/.exec(f);
		const cation = c ? { formula: c[1].replace(/^\((NH4)\)$/, "$1"), charge: 1 } : null;
		const ion = cation && findForm(cation);
		if (ion) return { type: "weak", ...ion, particle: cation, salt: true };
		if (/^[A-Z][a-z]?\(?OH\)?\d*$/.test(f)) throw new ChemError(`${text.trim()} isn't soluble enough to treat as a strong base`);
	}
	if (particle.charge === -1 && NEUTRAL_ANIONS.has(f)) throw new ChemError(`${text.trim()} is the ion of a strong acid, so it doesn't change the pH of water`);
	return { type: "other", particle, salt: false };
}
