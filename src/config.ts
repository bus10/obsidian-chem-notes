import { ELEMENTS, ELEMENT_BY_SYMBOL } from "./elements";
import { ChemError, toSup } from "./chem";

// Electron configurations by the Aufbau (Madelung, n + l) rule, with the known
// exceptions, plus ions (cations lose electrons from the highest n first, so
// Fe -> Fe2+ loses the 4s electrons before any 3d).

const L_LETTER = "spdf";
interface Subshell {
	n: number;
	l: number;
}

const ORDER: Subshell[] = (() => {
	const list: Subshell[] = [];
	for (let n = 1; n <= 7; n++) for (let l = 0; l < Math.min(n, 4); l++) list.push({ n, l });
	return list.sort((a, b) => a.n + a.l - (b.n + b.l) || a.n - b.n);
})();
const cap = (s: Subshell) => 2 * (2 * s.l + 1);
const key = (s: Subshell) => `${s.n}${L_LETTER[s.l]}`;

// Ground-state exceptions: subshell -> electron count that differs from Aufbau.
const EXCEPTIONS: Record<number, Record<string, number>> = {
	24: { "4s": 1, "3d": 5 }, // Cr
	29: { "4s": 1, "3d": 10 }, // Cu
	41: { "5s": 1, "4d": 4 }, // Nb
	42: { "5s": 1, "4d": 5 }, // Mo
	44: { "5s": 1, "4d": 7 }, // Ru
	45: { "5s": 1, "4d": 8 }, // Rh
	46: { "5s": 0, "4d": 10 }, // Pd
	47: { "5s": 1, "4d": 10 }, // Ag
	57: { "4f": 0, "5d": 1 }, // La
	58: { "4f": 1, "5d": 1 }, // Ce
	64: { "4f": 7, "5d": 1 }, // Gd
	78: { "6s": 1, "5d": 9 }, // Pt
	79: { "6s": 1, "5d": 10 }, // Au
	89: { "5f": 0, "6d": 1 }, // Ac
	90: { "5f": 0, "6d": 2 }, // Th
	91: { "5f": 2, "6d": 1 }, // Pa
	92: { "5f": 3, "6d": 1 }, // U
	93: { "5f": 4, "6d": 1 }, // Np
	96: { "5f": 7, "6d": 1 }, // Cm
	103: { "6d": 0, "7p": 1 }, // Lr
};

type Filling = Map<string, number>; // key -> electrons, in Madelung order

function aufbau(electrons: number): Filling {
	const out: Filling = new Map();
	let left = electrons;
	for (const s of ORDER) {
		if (left <= 0) break;
		const k = Math.min(cap(s), left);
		out.set(key(s), k);
		left -= k;
	}
	return out;
}

function neutral(z: number): Filling {
	const f = aufbau(z);
	const ex = EXCEPTIONS[z];
	if (ex) {
		// Make sure every subshell in the exception is present, in Madelung order.
		const full: Filling = new Map();
		for (const s of ORDER) {
			const k = key(s);
			const v = k in ex ? ex[k] : f.get(k);
			if (v !== undefined) full.set(k, v);
		}
		return full;
	}
	return f;
}

const NOBLE = [2, 10, 18, 36, 54, 86, 118];

export interface ConfigResult {
	label: string; // e.g. "Fe³⁺"
	full: string; // 1s²2s²2p⁶...
	short: string; // [Ar]3d⁵
	electrons: number;
}

function render(f: Filling, skip: Set<string> = new Set()): string {
	return [...f.entries()]
		.filter(([k, v]) => v > 0 && !skip.has(k))
		.map(([k, v]) => k + toSup(String(v)))
		.join("");
}

/** Parse "Fe", "Fe3+", "Fe^3+", "Fe³⁺", "O2-", "26" into an element and charge. */
export function parseAtomOrIon(text: string): { z: number; charge: number } {
	const t = text
		.trim()
		.replace(/[₀₁₂₃₄₅₆₇₈₉]/g, (c) => String("₀₁₂₃₄₅₆₇₈₉".indexOf(c)))
		.replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻]/g, (c) => "0123456789+-"["⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻".indexOf(c)]).replace("^", "");
	if (/^\d+$/.test(t)) {
		const z = parseInt(t, 10);
		if (z < 1 || z > ELEMENTS.length) throw new ChemError(`No element with atomic number ${z}`);
		return { z, charge: 0 };
	}
	const m = /^([A-Z][a-z]?)(?:(\d*)([+-]))?$/.exec(t);
	if (!m) throw new ChemError(`Write an element like Fe, or an ion like Fe3+ or O2-`);
	const el = ELEMENT_BY_SYMBOL[m[1]];
	if (!el) throw new ChemError(`Unknown element "${m[1]}"`);
	const charge = m[3] ? (m[3] === "+" ? 1 : -1) * (m[2] ? parseInt(m[2], 10) : 1) : 0;
	return { z: el.z, charge };
}

export function electronConfig(text: string): ConfigResult {
	const { z, charge } = parseAtomOrIon(text);
	const electrons = z - charge;
	if (electrons < 0) throw new ChemError("That ion has fewer than zero electrons");
	const el = ELEMENTS[z - 1];
	const label = el.symbol + (charge ? toSup((Math.abs(charge) === 1 ? "" : String(Math.abs(charge))) + (charge > 0 ? "+" : "-")) : "");

	let f: Filling;
	if (charge > 0) {
		f = neutral(z);
		let remove = charge;
		while (remove > 0) {
			// highest n, then highest l
			let best: string | null = null;
			let bn = -1;
			let bl = -1;
			for (const [k, v] of f) {
				if (v <= 0) continue;
				const n = parseInt(k, 10);
				const l = L_LETTER.indexOf(k.slice(-1));
				if (n > bn || (n === bn && l > bl)) [best, bn, bl] = [k, n, l];
			}
			if (!best) break;
			f.set(best, (f.get(best) ?? 0) - 1);
			remove--;
		}
	} else {
		f = charge < 0 ? aufbau(electrons) : neutral(z);
	}

	const full = render(f) || "(no electrons)";

	// Noble-gas core: the largest noble gas below the element itself.
	const coreZ = [...NOBLE].reverse().find((n) => n < z);
	let short = full;
	if (coreZ) {
		const core = aufbau(coreZ);
		const coreIntact = [...core].every(([k, v]) => (f.get(k) ?? 0) >= v);
		if (coreIntact) {
			const rest: Filling = new Map();
			for (const [k, v] of f) {
				const extra = v - (core.get(k) ?? 0);
				if (extra > 0) rest.set(k, extra);
			}
			short = `[${ELEMENTS[coreZ - 1].symbol}]` + render(rest);
		}
	}
	return { label, full, short, electrons };
}
