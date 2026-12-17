import { ATOMIC_MASS } from "./elements";
import { ChemError, Species, balance, formatChem } from "./chem";

// Stoichiometry: amounts of one or more reactants -> moles, limiting reactant,
// theoretical yield and leftover excess, with answers rounded to sig figs.

export interface Amount {
	value: string; // as typed, so sig figs can be counted ("25.0")
	unit: "g" | "mol";
}

export interface StoichRow {
	label: string; // formatted formula
	coefficient: number;
	molarMass: number | null; // null for e⁻
	isReactant: boolean;
	given: Amount | null;
	givenMol: number | null;
	changeMol: number; // used up (reactants) or formed (products)
	changeG: number | null;
	leftoverMol: number | null; // reactants with a given amount
	leftoverG: number | null;
	limiting: boolean;
}

export interface StoichResult {
	equation: string;
	rows: StoichRow[];
	sigFigs: number;
	limiting: string | null;
}

/** Count significant figures in a number as typed. */
export function sigFigs(text: string): number {
	let t = text.trim().replace(/^[+-]/, "").replace(/,/g, "");
	t = t.split(/[eE]|\s*[x×*]\s*10/)[0];
	if (!/^\d*\.?\d*$/.test(t) || !/\d/.test(t)) return 3;
	const hasPoint = t.includes(".");
	let digits = t.replace(".", "").replace(/^0+/, "");
	if (!hasPoint) digits = digits.replace(/0+$/, "");
	return Math.max(1, digits.length);
}

/** Parse "25.0", "1.5e-3", "1.5 x 10^-3", "1.5 × 10⁻³". */
export function parseNumber(text: string): number {
	const sup = "⁰¹²³⁴⁵⁶⁷⁸⁹⁻";
	let t = text.trim().replace(/,/g, "").replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]/g, (c) => (c === "⁻" ? "-" : String(sup.indexOf(c))));
	t = t.replace(/\s*[x×*]\s*10\^?\s*/i, "e");
	if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(t)) throw new ChemError("Invalid amount");
	const n = Number(t);
	if (!isFinite(n) || n < 0) throw new ChemError(`"${text}" isn't a number`);
	return n;
}

const SUP_MAP: Record<string, string> = { "-": "⁻", "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };

// Shift decimal digits before rounding to avoid binary half-step errors.
export function roundDecimal(x: number, place: number): number {
	if (!isFinite(x)) throw new ChemError("Result exceeds numeric range");
	const [mantissa, exponent] = Math.abs(x).toExponential().split("e");
	const shift = Number(exponent) - place;
	if (shift >= 15) return x;
	const digits = Math.round(Number(mantissa + "e" + shift));
	return Math.sign(x) * Number(String(digits) + "e" + place);
}

/** Round to sig figs; very large/small numbers use "× 10ⁿ" notation. */
export function formatSig(x: number, sf: number): string {
	if (!isFinite(sf)) return String(x);
	sf = Math.max(1, Math.min(15, Math.round(sf)));
	if (x === 0) return sf > 1 ? "0." + "0".repeat(sf - 1) : "0";
	x = roundDecimal(x, Number(x.toExponential().split("e")[1]) - sf + 1);
	if (!isFinite(x)) throw new ChemError("Result exceeds numeric range");
	const exp = Number(x.toExponential().split("e")[1]);
	if (exp >= sf || exp >= 6 || exp <= -4) {
		const [m, e] = x.toExponential(sf - 1).split("e");
		return `${m} × 10${[...String(parseInt(e, 10))].map((c) => SUP_MAP[c]).join("")}`;
	}
	const s = x.toPrecision(sf);
	if (!s.includes(".") && s.endsWith("0")) return s + ".";
	return s;
}

function speciesMass(sp: Species): number | null {
	const entries = Object.entries(sp.atoms);
	if (!entries.length) return null;
	return entries.reduce((sum, [el, n]) => sum + ATOMIC_MASS[el] * n, 0);
}

/**
 * Work out a stoichiometry problem. `given` maps species index (in equation order)
 * to an amount; at least one reactant needs an amount.
 */
export function stoichiometry(equation: string, given: Record<number, Amount>): StoichResult {
	const bal = balance(equation);
	const n = bal.species.length;
	const masses = bal.species.map(speciesMass);

	const givenMol: (number | null)[] = Array.from({ length: n }, () => null);
	let sf = Infinity;
	for (const [k, a] of Object.entries(given)) {
		const i = Number(k);
		if (!a.value.trim()) continue;
		const v = parseNumber(a.value);
		if (a.unit === "g") {
			const m = masses[i];
			if (m === null) throw new ChemError("Enter electrons in moles because this calculator omits electron mass");
			givenMol[i] = v / m;
		} else givenMol[i] = v;
		sf = Math.min(sf, sigFigs(a.value));
	}

	// Reaction extent = smallest (moles / coefficient) among the given reactants.
	let extent = Infinity;
	let limitingIdx = -1;
	for (let i = 0; i < bal.reactantCount; i++) {
		if (givenMol[i] === null) continue;
		const e = (givenMol[i] as number) / bal.coefficients[i];
		if (e < extent) [extent, limitingIdx] = [e, i];
	}
	const productsGiven = givenMol.slice(bal.reactantCount).filter((v) => v !== null).length;
	if (productsGiven > 1 || (productsGiven && limitingIdx !== -1))
		throw new ChemError("Enter reactant amounts or a single target product amount");
	if (limitingIdx === -1) {
		// Allow working backwards from a product amount.
		for (let i = bal.reactantCount; i < n; i++) {
			if (givenMol[i] === null) continue;
			const e = (givenMol[i] as number) / bal.coefficients[i];
			if (e < extent) extent = e;
		}
	}
	if (!isFinite(extent)) throw new ChemError("Enter an amount for at least one substance");

	const givenReactants = givenMol.slice(0, bal.reactantCount).filter((x) => x !== null).length;
	const exhausted = givenMol.map((mol, i) => i < bal.reactantCount && mol !== null &&
		Math.abs(mol / bal.coefficients[i] - extent) <= extent * 1e-12);
	const uniqueLimit = givenReactants > 1 && exhausted.filter(Boolean).length === 1;
	const rows: StoichRow[] = bal.species.map((sp, i) => {
		const isReactant = i < bal.reactantCount;
		const changeMol = extent * bal.coefficients[i];
		const m = masses[i];
		const leftoverMol = isReactant && givenMol[i] !== null ? (exhausted[i] ? 0 : Math.max(0, givenMol[i] - changeMol)) : null;
		return {
			label: formatChem(sp.raw),
			coefficient: bal.coefficients[i],
			molarMass: m,
			isReactant,
			given: given[i]?.value.trim() ? given[i] : null,
			givenMol: givenMol[i],
			changeMol,
			changeG: m === null ? null : changeMol * m,
			leftoverMol,
			leftoverG: leftoverMol === null || m === null ? null : leftoverMol * m,
			limiting: uniqueLimit && i === limitingIdx,
		};
	});
	return {
		equation: bal.text,
		rows,
		sigFigs: isFinite(sf) ? sf : 3,
		limiting: uniqueLimit ? rows[limitingIdx].label : null,
	};
}

/** Markdown summary to drop into a note. */
export function stoichMarkdown(r: StoichResult): string {
	const f = (x: number | null) => (x === null ? "–" : formatSig(x, r.sigFigs));
	const lines = [
		`**Stoichiometry:** ${r.equation}`,
		"",
		"| Substance | Molar mass (g/mol) | Given | Reacts / forms | Left over |",
		"|---|---|---|---|---|",
	];
	for (const row of r.rows) {
		const given = row.given ? `${row.given.value} ${row.given.unit}` : "";
		const change = `${f(row.changeMol)} mol` + (row.changeG === null ? "" : ` = ${f(row.changeG)} g`);
		const left = row.leftoverMol === null ? "" : `${f(row.leftoverMol)} mol` + (row.leftoverG === null ? "" : ` = ${f(row.leftoverG)} g`);
		const name = row.label + (row.limiting ? " (limiting)" : "");
		lines.push(`| ${name} | ${row.molarMass === null ? "–" : row.molarMass.toFixed(2)} | ${given} | ${change} | ${left} |`);
	}
	lines.push("");
	if (r.limiting) lines.push(`- Limiting reactant: **${r.limiting}**`);
	const products = r.rows.filter((x) => !x.isReactant && x.changeG !== null);
	if (products.length)
		lines.push(`- Theoretical yield: ${products.map((p) => `**${f(p.changeG)} g ${p.label}**`).join(", ")}`);
	lines.push(`- Rounded to ${r.sigFigs} significant figure${r.sigFigs === 1 ? "" : "s"}`);
	return lines.join("\n");
}
