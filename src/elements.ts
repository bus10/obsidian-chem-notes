// Standard atomic weights (IUPAC conventional values). Users can switch to "textbook"
// rounding (two decimal places, hydrogen keeps 1.008), which matches the periodic
// tables printed in most general-chemistry textbooks and exams. Radioactive elements use the mass number of
// the most stable / most common isotope.
const RAW_MASS: Record<string, number> = {
	H: 1.008, He: 4.0026, Li: 6.94, Be: 9.0122, B: 10.81, C: 12.011, N: 14.007, O: 15.999,
	F: 18.998, Ne: 20.180, Na: 22.990, Mg: 24.305, Al: 26.982, Si: 28.085, P: 30.974,
	S: 32.06, Cl: 35.45, Ar: 39.95, K: 39.098, Ca: 40.078, Sc: 44.956, Ti: 47.867,
	V: 50.942, Cr: 51.996, Mn: 54.938, Fe: 55.845, Co: 58.933, Ni: 58.693, Cu: 63.546,
	Zn: 65.38, Ga: 69.723, Ge: 72.630, As: 74.922, Se: 78.971, Br: 79.904, Kr: 83.798,
	Rb: 85.468, Sr: 87.62, Y: 88.906, Zr: 91.224, Nb: 92.906, Mo: 95.95, Tc: 98,
	Ru: 101.07, Rh: 102.91, Pd: 106.42, Ag: 107.87, Cd: 112.41, In: 114.82, Sn: 118.71,
	Sb: 121.76, Te: 127.60, I: 126.90, Xe: 131.29, Cs: 132.91, Ba: 137.33, La: 138.91,
	Ce: 140.12, Pr: 140.91, Nd: 144.24, Pm: 145, Sm: 150.36, Eu: 151.96, Gd: 157.25,
	Tb: 158.93, Dy: 162.50, Ho: 164.93, Er: 167.26, Tm: 168.93, Yb: 173.05, Lu: 174.97,
	Hf: 178.49, Ta: 180.95, W: 183.84, Re: 186.21, Os: 190.23, Ir: 192.22, Pt: 195.08,
	Au: 196.97, Hg: 200.59, Tl: 204.38, Pb: 207.2, Bi: 208.98, Po: 209, At: 210, Rn: 222,
	Fr: 223, Ra: 226, Ac: 227, Th: 232.04, Pa: 231.04, U: 238.03, Np: 237, Pu: 244,
	Am: 243, Cm: 247, Bk: 247, Cf: 251, Es: 252, Fm: 257, Md: 258, No: 259, Lr: 266,
	Rf: 267, Db: 268, Sg: 269, Bh: 270, Hs: 277, Mt: 278, Ds: 281, Rg: 282, Cn: 285,
	Nh: 286, Fl: 289, Mc: 290, Lv: 293, Ts: 294, Og: 294,
};

export type MassPrecision = "standard" | "textbook";

const rounded = (el: string, m: number) => (el === "H" ? m : Math.round(m * 100) / 100);

/** Atomic masses in use. Mutated in place by setMassPrecision so every module sees the change. */
export const ATOMIC_MASS: Record<string, number> = { ...RAW_MASS };
let currentPrecision: MassPrecision = "standard";

export function setMassPrecision(mode: MassPrecision): void {
	currentPrecision = mode;
	for (const [el, m] of Object.entries(RAW_MASS)) ATOMIC_MASS[el] = mode === "textbook" ? rounded(el, m) : m;
	// Only called at runtime (after module init), so ELEMENTS below is defined.
	for (const e of ELEMENTS) e.mass = ATOMIC_MASS[e.symbol];
}
export const getMassPrecision = () => currentPrecision;

// ---------------------------------------------------------------------------
// Element details: name, Pauling electronegativity, common charges.
// One line per element in order of atomic number: Symbol Name EN charges
// ("-" = no value).
// ---------------------------------------------------------------------------

const ELEMENT_TABLE = `
H Hydrogen 2.20 +1,-1
He Helium - -
Li Lithium 0.98 +1
Be Beryllium 1.57 +2
B Boron 2.04 +3
C Carbon 2.55 +4,-4
N Nitrogen 3.04 -3
O Oxygen 3.44 -2
F Fluorine 3.98 -1
Ne Neon - -
Na Sodium 0.93 +1
Mg Magnesium 1.31 +2
Al Aluminum 1.61 +3
Si Silicon 1.90 +4,-4
P Phosphorus 2.19 -3,+5
S Sulfur 2.58 -2,+4,+6
Cl Chlorine 3.16 -1
Ar Argon - -
K Potassium 0.82 +1
Ca Calcium 1.00 +2
Sc Scandium 1.36 +3
Ti Titanium 1.54 +4,+3
V Vanadium 1.63 +5,+3
Cr Chromium 1.66 +3,+6,+2
Mn Manganese 1.55 +2,+3,+4,+7
Fe Iron 1.83 +2,+3
Co Cobalt 1.88 +2,+3
Ni Nickel 1.91 +2
Cu Copper 1.90 +2,+1
Zn Zinc 1.65 +2
Ga Gallium 1.81 +3
Ge Germanium 2.01 +4
As Arsenic 2.18 -3,+3,+5
Se Selenium 2.55 -2
Br Bromine 2.96 -1
Kr Krypton 3.00 -
Rb Rubidium 0.82 +1
Sr Strontium 0.95 +2
Y Yttrium 1.22 +3
Zr Zirconium 1.33 +4
Nb Niobium 1.6 +5
Mo Molybdenum 2.16 +6
Tc Technetium 1.9 +7
Ru Ruthenium 2.2 +3
Rh Rhodium 2.28 +3
Pd Palladium 2.20 +2
Ag Silver 1.93 +1
Cd Cadmium 1.69 +2
In Indium 1.78 +3
Sn Tin 1.96 +2,+4
Sb Antimony 2.05 +3,+5
Te Tellurium 2.1 -2
I Iodine 2.66 -1
Xe Xenon 2.60 -
Cs Cesium 0.79 +1
Ba Barium 0.89 +2
La Lanthanum 1.10 +3
Ce Cerium 1.12 +3,+4
Pr Praseodymium 1.13 +3
Nd Neodymium 1.14 +3
Pm Promethium 1.13 +3
Sm Samarium 1.17 +3
Eu Europium 1.2 +3,+2
Gd Gadolinium 1.20 +3
Tb Terbium 1.1 +3
Dy Dysprosium 1.22 +3
Ho Holmium 1.23 +3
Er Erbium 1.24 +3
Tm Thulium 1.25 +3
Yb Ytterbium 1.1 +3
Lu Lutetium 1.27 +3
Hf Hafnium 1.3 +4
Ta Tantalum 1.5 +5
W Tungsten 2.36 +6
Re Rhenium 1.9 +7
Os Osmium 2.2 +4
Ir Iridium 2.20 +3,+4
Pt Platinum 2.28 +2,+4
Au Gold 2.54 +3,+1
Hg Mercury 2.00 +2,+1
Tl Thallium 1.62 +1,+3
Pb Lead 2.33 +2,+4
Bi Bismuth 2.02 +3
Po Polonium 2.0 +4,+2
At Astatine 2.2 -1
Rn Radon 2.2 -
Fr Francium 0.7 +1
Ra Radium 0.9 +2
Ac Actinium 1.1 +3
Th Thorium 1.3 +4
Pa Protactinium 1.5 +5
U Uranium 1.38 +6,+4
Np Neptunium 1.36 +5
Pu Plutonium 1.28 +4
Am Americium 1.3 +3
Cm Curium 1.3 +3
Bk Berkelium 1.3 +3
Cf Californium 1.3 +3
Es Einsteinium 1.3 +3
Fm Fermium 1.3 +3
Md Mendelevium 1.3 +3
No Nobelium 1.3 +2
Lr Lawrencium 1.3 +3
Rf Rutherfordium - -
Db Dubnium - -
Sg Seaborgium - -
Bh Bohrium - -
Hs Hassium - -
Mt Meitnerium - -
Ds Darmstadtium - -
Rg Roentgenium - -
Cn Copernicium - -
Nh Nihonium - -
Fl Flerovium - -
Mc Moscovium - -
Lv Livermorium - -
Ts Tennessine - -
Og Oganesson - -
`;

export type Category =
	| "alkali-metal"
	| "alkaline-earth"
	| "transition-metal"
	| "post-transition"
	| "metalloid"
	| "nonmetal"
	| "halogen"
	| "noble-gas"
	| "lanthanide"
	| "actinide";

export interface ElementInfo {
	z: number;
	symbol: string;
	name: string;
	mass: number;
	en: number | null;
	charges: number[];
	period: number;
	group: number | null; // null for lanthanides/actinides
	row: number; // display row (1-7, 9 = lanthanides, 10 = actinides)
	col: number; // display column 1-18
	category: Category;
}

const PERIOD_START = [1, 3, 11, 19, 37, 55, 87, 119];
const METALLOIDS = new Set(["B", "Si", "Ge", "As", "Sb", "Te"]);
const NONMETALS = new Set(["H", "C", "N", "O", "P", "S", "Se"]);

function position(z: number): { period: number; group: number | null; row: number; col: number } {
	let period = 1;
	while (z >= PERIOD_START[period]) period++;
	if (z >= 57 && z <= 71) return { period: 6, group: null, row: 9, col: 3 + (z - 57) };
	if (z >= 89 && z <= 103) return { period: 7, group: null, row: 10, col: 3 + (z - 89) };
	const off = z - PERIOD_START[period - 1]; // 0-based index within the period
	let group: number;
	if (period === 1) group = z === 1 ? 1 : 18;
	else if (period <= 3) group = off < 2 ? off + 1 : off + 11;
	else if (period <= 5) group = off + 1;
	else group = off < 2 ? off + 1 : off - 14 + 1; // skip the 15 f-block elements (La..Lu sits in group 3)
	return { period, group, row: period, col: group };
}

function category(symbol: string, z: number, group: number | null): Category {
	if (z >= 57 && z <= 71) return "lanthanide";
	if (z >= 89 && z <= 103) return "actinide";
	if (METALLOIDS.has(symbol)) return "metalloid";
	if (NONMETALS.has(symbol)) return "nonmetal";
	if (group === 18) return "noble-gas";
	if (group === 17) return "halogen";
	if (group === 1) return "alkali-metal";
	if (group === 2) return "alkaline-earth";
	if (group !== null && group >= 3 && group <= 12) return "transition-metal";
	return "post-transition";
}

export const ELEMENTS: ElementInfo[] = ELEMENT_TABLE.trim()
	.split("\n")
	.map((line, i) => {
		const [symbol, name, en, charges] = line.trim().split(/\s+/);
		const z = i + 1;
		const pos = position(z);
		return {
			z,
			symbol,
			name,
			mass: ATOMIC_MASS[symbol],
			en: en === "-" ? null : parseFloat(en),
			charges: charges === "-" ? [] : charges.split(",").map((c) => parseInt(c, 10)),
			...pos,
			category: category(symbol, z, pos.group),
		};
	});

export const ELEMENT_BY_SYMBOL: Record<string, ElementInfo> = Object.fromEntries(ELEMENTS.map((e) => [e.symbol, e]));
