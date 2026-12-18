// Physical constants: one table, used by the symbol menu, the units calculator and
// the gas-law blocks. Values are CODATA 2022. Since the 2019 SI redefinition, NA, h,
// c, e and kB are exact by definition, so R = NA·kB and F = NA·e are exact too.

export interface PhysicalConstant {
	/** Symbol-menu key, and the name used in calculator expressions. */
	key: string;
	/** Other names accepted in calculator expressions. */
	aliases: string[];
	/** How the symbol is written, e.g. "N_A" as "Nₐ". */
	symbol: string;
	name: string;
	value: number;
	unit: string;
	/** Exact by definition (2019 SI), so it never limits significant figures. */
	exact: boolean;
	/** Significant figures of a measured value; Infinity when exact. */
	sigFigs: number;
	/** Rounded form inserted by the symbol menu. */
	short: string;
}

const NA = 6.02214076e23;
const KB = 1.380649e-23;
const QE = 1.602176634e-19;
const R = NA * KB;
const ATM = 101325;

const exact = (c: Omit<PhysicalConstant, "exact" | "sigFigs">): PhysicalConstant => ({ ...c, exact: true, sigFigs: Infinity });

export const CONSTANTS: PhysicalConstant[] = [
	exact({ key: "R", aliases: [], symbol: "R", name: "gas constant", value: R, unit: "J/(mol·K)", short: "8.314 J/(mol·K)" }),
	exact({ key: "Ratm", aliases: ["R_atm"], symbol: "R", name: "gas constant (L·atm)", value: (R / ATM) * 1000, unit: "L·atm/(mol·K)", short: "0.08206 L·atm/(mol·K)" }),
	exact({ key: "Rbar", aliases: ["R_bar"], symbol: "R", name: "gas constant (L·bar)", value: R / 100, unit: "L·bar/(mol·K)", short: "0.08314 L·bar/(mol·K)" }),
	exact({ key: "Rtorr", aliases: ["R_torr"], symbol: "R", name: "gas constant (L·Torr)", value: ((R * 760) / ATM) * 1000, unit: "L·Torr/(mol·K)", short: "62.36 L·Torr/(mol·K)" }),
	exact({ key: "NA", aliases: ["N_A"], symbol: "Nₐ", name: "Avogadro constant", value: NA, unit: "mol⁻¹", short: "6.022 × 10²³ mol⁻¹" }),
	exact({ key: "F", aliases: [], symbol: "F", name: "Faraday constant", value: NA * QE, unit: "C/mol", short: "96,485 C/mol" }),
	exact({ key: "h", aliases: [], symbol: "h", name: "Planck constant", value: 6.62607015e-34, unit: "J·s", short: "6.626 × 10⁻³⁴ J·s" }),
	exact({ key: "c", aliases: [], symbol: "c", name: "speed of light in vacuum", value: 299792458, unit: "m/s", short: "2.998 × 10⁸ m/s" }),
	exact({ key: "kB", aliases: ["k_B"], symbol: "k_B", name: "Boltzmann constant", value: KB, unit: "J/K", short: "1.381 × 10⁻²³ J/K" }),
	exact({ key: "qe", aliases: [], symbol: "e", name: "elementary charge", value: QE, unit: "C", short: "1.602 × 10⁻¹⁹ C" }),
	exact({ key: "Vm", aliases: [], symbol: "Vₘ", name: "molar volume of an ideal gas at 0 °C and 1 atm", value: ((R * 273.15) / ATM) * 1000, unit: "L/mol", short: "22.414 L/mol" }),
	{ key: "amu", aliases: [], symbol: "u", name: "atomic mass constant", value: 1.66053906892e-27, unit: "kg", exact: false, sigFigs: 12, short: "1.661 × 10⁻²⁷ kg" },
	{ key: "me", aliases: [], symbol: "mₑ", name: "electron mass", value: 9.1093837139e-31, unit: "kg", exact: false, sigFigs: 11, short: "9.109 × 10⁻³¹ kg" },
];

const BY_NAME = new Map<string, PhysicalConstant>();
for (const c of CONSTANTS) for (const n of [c.key, ...c.aliases]) BY_NAME.set(n, c);

/** A constant by its calculator name ("R", "NA", "N_A"), case-sensitive. */
export const constantByName = (name: string): PhysicalConstant | undefined => BY_NAME.get(name);

/** The value with enough digits to be useful in a worked step, e.g. "8.314462618". */
export function constantValueText(c: PhysicalConstant, digits = 10): string {
	const x = Number(c.value.toPrecision(Math.min(digits, isFinite(c.sigFigs) ? c.sigFigs : digits)));
	const e = Math.floor(Math.log10(Math.abs(x)));
	if (e >= 6 || e <= -4) {
		const [m, ex] = x.toExponential().split("e");
		return `${m} × 10${[...String(parseInt(ex, 10))].map((ch) => (ch === "-" ? "⁻" : "⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(ch)])).join("")}`;
	}
	return String(x);
}

/** "R = 8.314462618 J/(mol·K) (exact)" */
export const describeConstant = (c: PhysicalConstant) => `${c.symbol} = ${constantValueText(c)} ${c.unit}${c.exact ? " (exact)" : ""}`;
