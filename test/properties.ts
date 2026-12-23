// Property-based tests (fast-check). Each property states something that must hold
// for every input, and fast-check searches for a counterexample and shrinks it.
// Run with `npm test`. Set FC_SEED to replay a failure, FC_RUNS to search longer.
import * as fc from "fast-check";
import { balance, formatChem, liveConvert, parseSpecies, ChemError, Species } from "../src/chem";
import { formatSig, parseNumber, sigFigs, stoichiometry, Amount } from "../src/stoich";
import { calculate } from "../src/units";
import { splitLines, stoichBlock } from "../src/calcblock";
import { acidBlock, meanLost, solveH } from "../src/acids";
import { Term, equilibriumBlock, solveExtent } from "../src/equilibrium";
import { gasBlock } from "../src/gases";
import { dilutionBlock } from "../src/solutions";

const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const seed = env.FC_SEED ? Number(env.FC_SEED) : undefined;
const runs = env.FC_RUNS ? Number(env.FC_RUNS) : undefined;

// fc.assert returns a promise in fast-check 5, so properties are queued and awaited in order.
const queue: [string, () => Promise<void>][] = [];
function prop<Ts>(name: string, property: fc.Property<Ts>, numRuns = 300): void {
	queue.push([name, () => fc.assert(property, { numRuns: runs ?? numRuns, seed })]);
}
function check(cond: boolean, msg: string): void {
	if (!cond) throw new Error(msg);
}
const close = (a: number, b: number, rel = 1e-9) => Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b), 1e-300);

// ---------------------------------------------------------------------------
// Equation balancing
// ---------------------------------------------------------------------------

const POOL = [
	"H2", "O2", "H2O", "H2O2", "N2", "NH3", "CO2", "CO", "CH4", "C2H6", "C3H8", "C6H12O6", "C2H5OH",
	"Fe", "Fe2O3", "Fe3O4", "Al", "Al2O3", "Na", "Cl2", "NaCl", "HCl", "NaOH", "H2SO4", "Na2SO4",
	"Ca(OH)2", "H3PO4", "Ca3(PO4)2", "KClO3", "KCl", "Cu", "CuO", "AgNO3", "AgCl", "NaNO3", "Zn", "ZnCl2",
	"CaCO3", "CaO", "NO", "NO2", "HNO3", "SO2", "SO3", "KMnO4", "MnCl2", "CuSO4*5H2O", "CuSO4", "P4",
	"P4O10", "Mg", "MgO", "Mg3N2", "(NH4)2SO4", "CaSO4*0.5H2O", "CaSO4",
	"H^+", "OH^-", "Fe^2+", "Fe^3+", "MnO4^-", "Mn^2+", "Cr2O7^2-", "Cr^3+", "e-", "Cu^2+", "SO4^2-",
	"NO3^-", "Ag+", "Cl-",
];

// Reactions known to balance, used to check that balancing always succeeds on them.
const REACTIONS: [string[], string[]][] = [
	[["H2", "O2"], ["H2O"]],
	[["Fe", "O2"], ["Fe2O3"]],
	[["C3H8", "O2"], ["CO2", "H2O"]],
	[["C6H12O6", "O2"], ["CO2", "H2O"]],
	[["Al", "HCl"], ["AlCl3", "H2"]],
	[["MnO4^-", "Fe^2+", "H^+"], ["Mn^2+", "Fe^3+", "H2O"]],
	[["Cr2O7^2-", "H^+", "Fe^2+"], ["Cr^3+", "H2O", "Fe^3+"]],
	[["Cu^2+", "e-"], ["Cu"]],
	[["N2", "H2"], ["NH3"]],
	[["Ca(OH)2", "H3PO4"], ["Ca3(PO4)2", "H2O"]],
	[["KClO3"], ["KCl", "O2"]],
	[["Fe2O3", "CO"], ["Fe", "CO2"]],
	[["AgNO3", "NaCl"], ["AgCl", "NaNO3"]],
	[["C2H5OH", "O2"], ["CO2", "H2O"]],
	[["P4", "O2"], ["P4O10"]],
	[["Mg", "N2"], ["Mg3N2"]],
	[["CuSO4*5H2O"], ["CuSO4", "H2O"]],
	[["CaSO4*0.5H2O"], ["CaSO4", "H2O"]],
	[["KMnO4", "HCl"], ["KCl", "MnCl2", "H2O", "Cl2"]],
	[["Cu", "HNO3"], ["Cu(NO3)2", "NO", "H2O"]],
	[["Fe3O4", "H2"], ["Fe", "H2O"]],
	[["(NH4)2Cr2O7"], ["Cr2O3", "N2", "H2O"]],
];

const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : Math.abs(a));

/** Check conservation and the shape of the coefficients; returns them keyed by species text. */
function checkBalanced(r: ReturnType<typeof balance>): void {
	const sides = r.species.map((_, i) => (i < r.reactantCount ? 1 : -1));
	const atoms = new Map<string, number>();
	let charge = 0;
	r.species.forEach((sp, i) => {
		const k = r.coefficients[i] * sides[i];
		for (const [el, n] of Object.entries(sp.atoms)) atoms.set(el, (atoms.get(el) ?? 0) + k * n);
		charge += k * sp.charge;
	});
	for (const [el, n] of atoms) check(Math.abs(n) < 1e-9, `${el} not conserved (${n}) in ${r.text}`);
	check(charge === 0, `charge not conserved (${charge}) in ${r.text}`);
	check(r.coefficients.every((c) => Number.isSafeInteger(c) && c > 0), `non-positive or non-integer coefficient in ${r.text}`);
	check(r.coefficients.reduce(gcd, 0) === 1, `coefficients share a factor in ${r.text}`);
}

/** Is there any positive integer vector, entrywise ≤ `limit`, that balances these species? */
function smallerSolutionExists(species: Species[], reactantCount: number, found: number[]): number[] | null {
	const n = species.length;
	const elements = [...new Set(species.flatMap((s) => Object.keys(s.atoms)))];
	const rows = elements.map((el) => species.map((s, j) => (s.atoms[el] ?? 0) * (j < reactantCount ? 1 : -1)));
	rows.push(species.map((s, j) => s.charge * (j < reactantCount ? 1 : -1)));
	const v = new Array<number>(n).fill(1);
	for (;;) {
		const differs = v.some((x, i) => x !== found[i]);
		if (differs && rows.every((row) => Math.abs(row.reduce((s, a, i) => s + a * v[i], 0)) < 1e-9)) return [...v];
		let i = 0;
		while (i < n && v[i] === found[i]) v[i++] = 1;
		if (i === n) return null;
		v[i]++;
	}
}

const shuffled = <T>(xs: T[]) => fc.shuffledSubarray(xs, { minLength: xs.length, maxLength: xs.length });
const reactionArb = fc.constantFrom(...REACTIONS).chain(([L, R]) =>
	fc.record({
		L: shuffled(L),
		R: shuffled(R),
		junk: fc.array(fc.integer({ min: 1, max: 12 }), { minLength: L.length + R.length, maxLength: L.length + R.length }),
		unicode: fc.boolean(),
		arrow: fc.constantFrom("->", "→", "=", "<=>", "⇌"),
	}),
);

prop(
	"balance: known reactions always balance, conserving atoms and charge with coprime positive coefficients",
	fc.property(reactionArb, ({ L, R, junk, unicode, arrow }) => {
		const show = (s: string, i: number) => (junk[i] > 1 ? String(junk[i]) : "") + (unicode ? formatChem(s) : s);
		const eqn = `${L.map(show).join(" + ")} ${arrow} ${R.map((s, i) => show(s, L.length + i)).join(" + ")}`;
		checkBalanced(balance(eqn));
	}),
);

prop(
	"balance: coefficients don't depend on species order, old coefficients or formatting",
	fc.property(reactionArb, ({ L, R, junk, unicode }) => {
		const canon = balance(`${L.join(" + ")} -> ${R.join(" + ")}`);
		const key = (s: Species) => JSON.stringify([Object.entries(s.atoms).sort(), s.charge]);
		const byFormula = new Map(canon.species.map((s, i) => [key(s), canon.coefficients[i]]));
		const pL = [...L].reverse();
		const show = (s: string, i: number) => String(junk[i]) + (unicode ? formatChem(s) : s);
		const r = balance(`${pL.map(show).join(" + ")} -> ${R.map((s, i) => show(s, L.length + i)).join(" + ")}`);
		r.species.forEach((s, i) => {
			check(byFormula.get(key(s)) === r.coefficients[i], `${s.raw}: ${r.coefficients[i]} vs ${byFormula.get(key(s))} (${r.text} / ${canon.text})`);
		});
	}),
);

prop(
	"balance: balancing the output again gives the same text",
	fc.property(reactionArb, ({ L, R }) => {
		const once = balance(`${L.join(" + ")} -> ${R.join(" + ")}`).text;
		check(balance(once).text === once, `${once} -> ${balance(once).text}`);
	}),
);

// Random reactions that are balanced by construction: pick reactant molecules and
// coefficients, then share the atoms they contain out among one to three products.
// So a positive solution is known, and balance() must find it (scaled down to the
// smallest whole numbers) or say there is more than one independent reaction.
type Atoms = Record<string, number>;
const ORDER = ["C", "H", "N", "O"];
const toFormula = (a: Atoms) => ORDER.filter((e) => a[e]).map((e) => e + (a[e] > 1 ? a[e] : "")).join("");
const atomsArb = fc
	.uniqueArray(fc.constantFrom(...ORDER), { minLength: 1, maxLength: 3 })
	.chain((els) => fc.tuple(fc.constant(els), fc.array(fc.integer({ min: 1, max: 4 }), { minLength: els.length, maxLength: els.length })))
	.map(([els, ns]): Atoms => Object.fromEntries(els.map((e, i) => [e, ns[i]])));
const constructedArb = fc
	.record({
		reactants: fc.uniqueArray(atomsArb, { minLength: 1, maxLength: 3, selector: toFormula }),
		coeffs: fc.array(fc.integer({ min: 1, max: 3 }), { minLength: 3, maxLength: 3 }),
		productCount: fc.integer({ min: 1, max: 3 }),
		assign: fc.array(fc.nat(), { minLength: 150, maxLength: 150 }),
	})
	.map(({ reactants, coeffs, productCount, assign }) => {
		const units: string[] = [];
		reactants.forEach((r, i) => {
			for (const [el, n] of Object.entries(r)) for (let k = 0; k < n * coeffs[i]; k++) units.push(el);
		});
		const products: Atoms[] = Array.from({ length: productCount }, () => ({}));
		units.forEach((el, u) => {
			const p = products[assign[u] % productCount];
			p[el] = (p[el] ?? 0) + 1;
		});
		const L = reactants.map(toFormula);
		const R = products.map(toFormula).filter(Boolean);
		return { L, R, known: [...coeffs.slice(0, L.length), ...R.map(() => 1)] };
	})
	// Distinct species on each side and none on both, so the known solution stays meaningful.
	.filter(({ L, R }) => new Set([...L, ...R]).size === L.length + R.length);

let constructedBalanced = 0;
prop(
	"balance: a reaction balanced by construction gets that balance in lowest terms (and nothing smaller exists)",
	fc.property(constructedArb, ({ L, R, known }) => {
		const eqn = `${L.join(" + ")} -> ${R.join(" + ")}`;
		let r;
		try {
			r = balance(eqn);
		} catch (e) {
			if (e instanceof ChemError && /more than one way/.test(e.message)) return;
			throw new Error(`${eqn} (balanced by [${known.join(", ")}]) threw: ${(e as Error).message}`);
		}
		constructedBalanced++;
		checkBalanced(r);
		const g = known.reduce(gcd, 0);
		const want = known.map((k) => k / g);
		// Lowest terms of a unique solution: the known one divided by its gcd, unless
		// the known one wasn't unique, in which case balance() should have refused.
		const multiple = r.coefficients.every((c, i) => c * known[0] === known[i] * r.coefficients[0]);
		check(multiple, `${eqn}: got [${r.coefficients.join(", ")}], but [${known.join(", ")}] also balances`);
		check(JSON.stringify(r.coefficients) === JSON.stringify(want), `${eqn}: got [${r.coefficients.join(", ")}], want [${want.join(", ")}]`);
		if (r.coefficients.reduce((a, b) => a * b, 1) <= 2e5) {
			const other = smallerSolutionExists(r.species, r.reactantCount, r.coefficients);
			check(other === null, `${r.text}: [${other?.join(", ")}] also balances and is no larger`);
		}
	}),
	2000,
);
prop(
	"balance: enough constructed reactions had a single balance to make the last check meaningful",
	fc.property(fc.constant(0), () => check(constructedBalanced >= Math.min(200, (runs ?? 2000) / 10), `only ${constructedBalanced}`)),
	1,
);

// Real species, ions and hydrates thrown together at random. Most picks aren't reactions;
// any that balance() accepts must still be conserved, in lowest terms and minimal.
prop(
	"balance: any random equation it accepts is conserved and minimal",
	fc.property(
		fc.uniqueArray(fc.oneof(fc.constantFrom(...POOL), atomsArb.map(toFormula)), { minLength: 2, maxLength: 5 }).chain((xs) =>
			fc.tuple(fc.constant(xs), fc.integer({ min: 1, max: xs.length - 1 })),
		),
		([xs, cut]) => {
			let r;
			try {
				r = balance(`${xs.slice(0, cut).join(" + ")} -> ${xs.slice(cut).join(" + ")}`);
			} catch (e) {
				if (e instanceof ChemError) return;
				throw e;
			}
			checkBalanced(r);
			if (r.coefficients.reduce((a, b) => a * b, 1) <= 2e5) {
				const other = smallerSolutionExists(r.species, r.reactantCount, r.coefficients);
				check(other === null, `${r.text}: [${other?.join(", ")}] also balances and is no larger`);
			}
		},
	),
	2000,
);

// Decomposing a random compound into its elements has a known answer.
const DIATOMIC = new Set(["H", "N", "O", "F", "Cl", "Br", "I"]);
const compoundArb = fc.uniqueArray(fc.constantFrom("C", "H", "O", "N", "S", "Na", "Cl", "Fe", "Ca", "K", "Br"), { minLength: 1, maxLength: 4 })
	.chain((els) => fc.tuple(fc.constant(els), fc.array(fc.integer({ min: 1, max: 12 }), { minLength: els.length, maxLength: els.length })))
	.filter(([els, ns]) => els.length > 1 || ns[0] > (DIATOMIC.has(els[0]) ? 2 : 1));

prop(
	"balance: compound -> elements gets exactly the smallest coefficients (and the reverse)",
	fc.property(compoundArb, fc.boolean(), ([els, ns], reverse) => {
		const formula = els.map((e, i) => e + (ns[i] > 1 ? ns[i] : "")).join("");
		const elemental = els.map((e) => (DIATOMIC.has(e) ? e + "2" : e));
		const k = els.some((e, i) => DIATOMIC.has(e) && ns[i] % 2 === 1) ? 2 : 1;
		const expected = [k, ...els.map((e, i) => (k * ns[i]) / (DIATOMIC.has(e) ? 2 : 1))];
		const eqn = reverse ? `${elemental.join(" + ")} -> ${formula}` : `${formula} -> ${elemental.join(" + ")}`;
		const got = balance(eqn).coefficients;
		const want = reverse ? [...expected.slice(1), expected[0]] : expected;
		check(JSON.stringify(got) === JSON.stringify(want), `${eqn}: got [${got.join(", ")}], want [${want.join(", ")}]`);
	}),
);

// ---------------------------------------------------------------------------
// One reading of a formula everywhere: parsing, formatting and live typing agree
// ---------------------------------------------------------------------------

const typeLive = (keys: string) => {
	let doc = "";
	const o = { liveSubscripts: true, liveSuperscripts: true, liveArrows: true };
	for (const k of keys) {
		const r = liveConvert(doc.slice(-24), k, o);
		doc = r ? doc.slice(0, doc.length - r.back) + r.insert : doc + k;
	}
	return doc;
};
const reading = (f: string) => {
	const x = parseSpecies(f);
	return JSON.stringify([Object.entries(x.atoms).sort(), x.charge]);
};
// Species written with bare charges ("Fe2+", "SO42-", "NH4+") as well as the pool.
const bareArb = fc.oneof(
	fc.constantFrom(...POOL),
	fc.record({ el: fc.constantFrom("Fe", "Cu", "Al", "Mg", "Na", "Cl", "O", "N", "S", "H", "I", "Hg", "Ce", "Mn"), n: fc.integer({ min: 1, max: 4 }), sign: fc.constantFrom("+", "-") })
		.map(({ el, n, sign }) => `${el}${n > 1 ? n : ""}${sign}`),
	fc.record({ ion: fc.constantFrom("SO4", "PO4", "Cr2O7", "CO3", "NH4", "NO3", "MnO4", "Hg2", "O2"), n: fc.integer({ min: 1, max: 3 }), sign: fc.constantFrom("+", "-") })
		.map(({ ion, n, sign }) => `${ion}${n > 1 ? n : ""}${sign}`),
);

prop(
	"formulas: the formatted text and the live-typed text parse to the same species as the plain text",
	fc.property(bareArb, (f) => {
		let want: string;
		try {
			want = reading(f);
		} catch (e) {
			if (e instanceof ChemError) return;
			throw e;
		}
		check(reading(formatChem(f)) === want, `${f} -> ${formatChem(f)} reads differently`);
		const typed = typeLive(f);
		check(reading(typed) === want, `${f} typed live -> ${typed} reads differently`);
	}),
	500,
);

prop(
	"formulas: typing a whole equation live and formatting it give equations that balance the same way",
	fc.property(reactionArb, ({ L, R }) => {
		const eqn = `${L.join(" + ")} -> ${R.join(" + ")}`;
		const want = balance(eqn).coefficients;
		check(JSON.stringify(balance(typeLive(eqn)).coefficients) === JSON.stringify(want), `live: ${typeLive(eqn)}`);
		check(JSON.stringify(balance(formatChem(eqn)).coefficients) === JSON.stringify(want), `formatted: ${formatChem(eqn)}`);
	}),
);

// ---------------------------------------------------------------------------
// Sig-fig rounding
// ---------------------------------------------------------------------------

/** Value of a formatted answer: "-1.20 × 10⁻³" -> -0.00120. */
const valueOf = (s: string) => (s.startsWith("-") ? -parseNumber(s.slice(1)) : parseNumber(s));
const nonZero = fc
	.double({ min: -1e12, max: 1e12, noNaN: true, noDefaultInfinity: true })
	.filter((x) => x !== 0 && Math.abs(x) > 1e-12);
const sfArb = fc.integer({ min: 1, max: 15 });

/** A number as someone would type it, with an exact sig-fig count. */
const literalArb = fc
	.record({
		sf: fc.integer({ min: 1, max: 8 }),
		first: fc.integer({ min: 1, max: 9 }),
		rest: fc.array(fc.integer({ min: 0, max: 9 }), { minLength: 7, maxLength: 7 }),
		exp: fc.integer({ min: -6, max: 6 }),
		neg: fc.boolean(),
	})
	.map(({ sf, first, rest, exp, neg }) => {
		const digits = [first, ...rest.slice(0, sf - 1)].join("");
		const text = `${neg ? "-" : ""}${digits[0]}${sf > 1 ? "." + digits.slice(1) : ""}e${exp}`;
		return { text, sf, value: Number(text) };
	});

prop(
	"sig figs: rounding to n sig figs shows exactly n sig figs",
	fc.property(nonZero, sfArb, (x, n) => {
		const s = formatSig(x, n);
		check(sigFigs(s) === n, `formatSig(${x}, ${n}) = "${s}" shows ${sigFigs(s)}`);
	}),
	1000,
);

prop(
	"sig figs: the rounded value is within half a unit in the last place",
	fc.property(nonZero, sfArb, (x, n) => {
		const s = formatSig(x, n);
		const y = valueOf(s);
		const ulp = 10 ** (Math.floor(Math.log10(Math.abs(y))) - n + 1);
		check(Math.abs(y - x) <= ulp / 2 + Math.abs(x) * 1e-15, `formatSig(${x}, ${n}) = "${s}" is off by ${Math.abs(y - x)}`);
	}),
	1000,
);

prop(
	"sig figs: rounding is idempotent",
	fc.property(nonZero, sfArb, (x, n) => {
		const s = formatSig(x, n);
		check(formatSig(valueOf(s), n) === s, `"${s}" re-rounds to "${formatSig(valueOf(s), n)}"`);
	}),
	1000,
);

prop(
	"sig figs: rounding never adds digits (a number that already fits keeps its value)",
	fc.property(literalArb, fc.integer({ min: 0, max: 7 }), ({ text, sf, value }, extra) => {
		const s = formatSig(value, sf + extra);
		check(valueOf(s) === value, `formatSig(${text}, ${sf + extra}) = "${s}"`);
		check(sigFigs(text) === sf, `sigFigs("${text}") = ${sigFigs(text)}, want ${sf}`);
	}),
	1000,
);

prop(
	'sig figs: "x to n sf" in the calculator matches formatSig and rounding twice to the same n is stable',
	fc.property(literalArb, fc.integer({ min: 1, max: 8 }), ({ text, value }, n) => {
		const once = calculate(`${text} to ${n} sf`).answer;
		check(once === formatSig(value, n), `"${text} to ${n} sf" = "${once}", formatSig gives "${formatSig(value, n)}"`);
		const twice = calculate(`${once} to ${n} sf`).answer;
		check(twice === once, `"${once} to ${n} sf" = "${twice}"`);
	}),
	500,
);

// ---------------------------------------------------------------------------
// Unit conversions
// ---------------------------------------------------------------------------

// Units of one quantity. Units in the same "decimal" group differ by a power of ten.
const UNIT_GROUPS: { units: string[]; decimal: string[] }[] = [
	{ units: ["m", "cm", "mm", "km", "nm", "pm", "µm", "Å", "in", "ft", "yd", "mi"], decimal: ["m", "cm", "mm", "km", "nm", "pm", "µm", "Å"] },
	{ units: ["g", "kg", "mg", "µg", "lb", "oz"], decimal: ["g", "kg", "mg", "µg"] },
	{ units: ["L", "mL", "dL", "µL", "cm3", "m^3", "cc", "gal", "qt"], decimal: ["L", "mL", "dL", "µL", "cm3", "m^3", "cc"] },
	{ units: ["Pa", "kPa", "MPa", "bar", "atm", "torr", "mmHg", "psi", "inHg"], decimal: ["Pa", "kPa", "MPa", "bar"] },
	{ units: ["J", "kJ", "cal", "kcal", "Cal", "kWh", "eV"], decimal: ["J", "kJ"] },
	{ units: ["s", "ms", "min", "h", "day"], decimal: ["s", "ms"] },
	{ units: ["mol", "mmol", "µmol"], decimal: ["mol", "mmol", "µmol"] },
	{ units: ["M", "mM", "mol/L", "mmol/mL"], decimal: ["M", "mM", "mol/L", "mmol/mL"] },
	{ units: ["g/mL", "kg/m^3", "g/L", "g/cm3"], decimal: ["g/mL", "kg/m^3", "g/L", "g/cm3"] },
];
const positiveLiteral = literalArb.map((l) => (l.value < 0 ? { ...l, text: l.text.slice(1), value: -l.value } : l));
const answerValue = (answer: string, unit: string) => valueOf(answer.slice(0, answer.length - unit.length - 1));

prop(
	"units: converting there and back lands within the rounding of the sig figs",
	fc.property(
		fc.constantFrom(...UNIT_GROUPS).chain((g) => fc.tuple(fc.constantFrom(...g.units), fc.constantFrom(...g.units))),
		positiveLiteral,
		([a, b], { text, sf, value }) => {
			const there = calculate(`${text} ${a} to ${b}`).answer;
			const mid = there.slice(0, there.length - b.length - 1);
			const back = answerValue(calculate(`${mid} ${b} to ${a}`).answer, a);
			const rel = Math.abs(back - value) / value;
			check(rel <= 1.0001 * 10 ** (1 - sf), `${text} ${a} -> ${there} -> ${back} ${a} (off by ${rel})`);
		},
	),
	1000,
);

prop(
	"units: power-of-ten conversions round-trip exactly",
	fc.property(
		fc.constantFrom(...UNIT_GROUPS).chain((g) => fc.tuple(fc.constantFrom(...g.decimal), fc.constantFrom(...g.decimal))),
		positiveLiteral,
		([a, b], { text, sf, value }) => {
			const there = calculate(`${text} ${a} to ${b}`).answer;
			const mid = there.slice(0, there.length - b.length - 1);
			const back = calculate(`${mid} ${b} to ${a}`).answer;
			check(back === `${formatSig(value, sf)} ${a}`, `${text} ${a} -> ${there} -> ${back}`);
		},
	),
	1000,
);

prop(
	"units: grams <-> moles round-trips within the rounding of the sig figs",
	fc.property(fc.constantFrom("NaCl", "H2O", "C6H12O6", "CuSO4*5H2O", "Fe2(SO4)3", "O2"), positiveLiteral, (formula, { text, sf, value }) => {
		const there = calculate(`${text} g ${formula} to mol`).answer;
		const mid = there.slice(0, there.length - 4);
		const back = answerValue(calculate(`${mid} mol ${formula} to g`).answer, "g");
		check(Math.abs(back - value) / value <= 1.0001 * 10 ** (1 - sf), `${text} g ${formula} -> ${there} -> ${back} g`);
	}),
	500,
);

const TEMPS = ["°C", "°F", "K"];
const tempLiteral = fc
	.record({ whole: fc.integer({ min: 0, max: 2000 }), frac: fc.integer({ min: 0, max: 999 }), places: fc.integer({ min: 0, max: 3 }) })
	.map(({ whole, frac, places }) => (places ? `${whole}.${String(frac).padStart(3, "0").slice(0, places)}` : String(whole)));
prop(
	"units: temperatures round-trip to within one unit in the last decimal place",
	fc.property(fc.constantFrom(...TEMPS), fc.constantFrom(...TEMPS), tempLiteral, (a, b, text) => {
		const value = Number(text);
		const places = text.includes(".") ? text.split(".")[1].length : 0;
		const there = calculate(`${text} ${a} to ${b}`).answer;
		const mid = there.slice(0, there.length - b.length - 1);
		const back = answerValue(calculate(`${mid} ${b} to ${a}`).answer, a);
		if (a === b) check(back === value, `${text} ${a} -> ${there} -> ${back}`);
		// Trailing zeros in a whole number aren't significant, so they set the place.
		const lsd = places ? -places : (/0*$/.exec(text)?.[0].length ?? 0);
		check(Math.abs(back - value) <= 1.5 * 10 ** lsd + 1e-9, `${text} ${a} -> ${there} -> ${back} ${a}`);
	}),
	1000,
);

// ---------------------------------------------------------------------------
// Stoichiometry
// ---------------------------------------------------------------------------

// Electrons have no mass in this table, so they can only be given in moles; leave them out here.
const STOICH = REACTIONS.filter(([L]) => L.length >= 2 && !L.includes("e-")).map(([L, R]) => `${L.join(" + ")} -> ${R.join(" + ")}`);
// Amount strings such as "4.21e-2": positive, a few sig figs.
const amountArb = fc
	.record({ m: fc.integer({ min: 1, max: 99999 }), e: fc.integer({ min: -6, max: 2 }) })
	.map(({ m, e }) => `${m}e${e}`);

const stoichCase = fc.constantFrom(...STOICH).chain((eqn) => {
	const b = balance(eqn);
	return fc.record({
		eqn: fc.constant(eqn),
		amounts: fc.array(amountArb, { minLength: b.reactantCount, maxLength: b.reactantCount }),
		unit: fc.constantFrom<"g" | "mol">("g", "mol"),
	});
});

prop(
	"stoichiometry: the limiting reactant is the one with the fewest moles per coefficient, and it is used up",
	fc.property(stoichCase, ({ eqn, amounts, unit }) => {
		const given: Record<number, Amount> = {};
		amounts.forEach((value, i) => (given[i] = { value, unit }));
		const r = stoichiometry(eqn, given);
		const reactants = r.rows.filter((x) => x.isReactant);
		const ratios = reactants.map((x) => (x.givenMol as number) / x.coefficient);
		const min = Math.min(...ratios);
		const atMin = ratios.filter((q) => close(q, min, 1e-12));
		if (atMin.length === 1) {
			const i = ratios.indexOf(min);
			check(r.limiting === reactants[i].label, `${eqn} ${JSON.stringify(amounts)} ${unit}: limiting ${r.limiting}, want ${reactants[i].label}`);
			check(reactants[i].limiting, "limiting row not flagged");
		}
		for (const [i, x] of reactants.entries()) {
			check((x.leftoverMol as number) >= 0, `${x.label} leftover is negative`);
			check(close(x.changeMol, min * x.coefficient), `${x.label} used ${x.changeMol}, want ${min * x.coefficient}`);
			const want = (x.givenMol as number) - x.changeMol;
			check(close(ratios[i], min, 1e-12) ? x.leftoverMol === 0 : close(x.leftoverMol as number, want, 1e-9), `${x.label} left ${x.leftoverMol}, want ${want}`);
			if (x.limiting) check(x.leftoverMol === 0, "limiting reactant has some left over");
		}
		check(r.rows.filter((x) => x.limiting).length <= 1, "more than one limiting reactant flagged");
	}),
	1000,
);

prop(
	"stoichiometry: mass is conserved (grams used = grams formed)",
	fc.property(stoichCase, ({ eqn, amounts, unit }) => {
		const given: Record<number, Amount> = {};
		amounts.forEach((value, i) => (given[i] = { value, unit }));
		const r = stoichiometry(eqn, given);
		const sum = (rows: typeof r.rows) => rows.reduce((s, x) => s + (x.changeG ?? 0), 0);
		const used = sum(r.rows.filter((x) => x.isReactant));
		const formed = sum(r.rows.filter((x) => !x.isReactant));
		check(close(used, formed, 1e-9), `${eqn}: used ${used} g, formed ${formed} g`);
	}),
	1000,
);

prop(
	"stoichiometry: grams and the same amount in moles pick the same limiting reactant",
	fc.property(stoichCase, ({ eqn, amounts }) => {
		const inMol: Record<number, Amount> = {};
		amounts.forEach((value, i) => (inMol[i] = { value, unit: "mol" }));
		const a = stoichiometry(eqn, inMol);
		const inG: Record<number, Amount> = {};
		a.rows.filter((x) => x.isReactant).forEach((x, i) => (inG[i] = { value: String((x.givenMol as number) * (x.molarMass as number)), unit: "g" }));
		const b = stoichiometry(eqn, inG);
		const ratios = a.rows.filter((x) => x.isReactant).map((x) => (x.givenMol as number) / x.coefficient).sort((p, q) => p - q);
		fc.pre(ratios.length < 2 || !close(ratios[0], ratios[1], 1e-9)); // a near-tie can go either way
		check(a.limiting === b.limiting, `${eqn}: mol says ${a.limiting}, g says ${b.limiting}`);
	}),
	500,
);

prop(
	"stoichiometry: scaling every amount keeps the limiting reactant and scales the yield",
	fc.property(stoichCase, fc.integer({ min: 2, max: 1000 }), ({ eqn, amounts, unit }, k) => {
		const given: Record<number, Amount> = {};
		const scaled: Record<number, Amount> = {};
		amounts.forEach((value, i) => {
			given[i] = { value, unit };
			scaled[i] = { value: String(Number(value) * k), unit };
		});
		const a = stoichiometry(eqn, given);
		const b = stoichiometry(eqn, scaled);
		check(a.limiting === b.limiting, `${eqn}: ${a.limiting} vs ${b.limiting} after ×${k}`);
		a.rows.forEach((x, i) => check(close(b.rows[i].changeMol, x.changeMol * k, 1e-9), `${x.label}: ${b.rows[i].changeMol} vs ${x.changeMol}×${k}`));
	}),
	500,
);

prop(
	"stoichiometry: exactly matching amounts have no limiting reactant and nothing left over",
	fc.property(fc.constantFrom(...STOICH), amountArb, fc.constantFrom<"g" | "mol">("g", "mol"), (eqn, extentText, unit) => {
		const b = balance(eqn);
		const extent = Number(extentText);
		const given: Record<number, Amount> = {};
		const r0 = stoichiometry(eqn, { 0: { value: "1", unit: "mol" } });
		for (let i = 0; i < b.reactantCount; i++) {
			const mol = extent * b.coefficients[i];
			given[i] = { value: String(unit === "mol" ? mol : mol * (r0.rows[i].molarMass as number)), unit };
		}
		const r = stoichiometry(eqn, given);
		check(r.limiting === null, `${eqn} at extent ${extent} ${unit}: ${r.limiting} reported as limiting`);
		for (const x of r.rows.filter((row) => row.isReactant)) check(x.leftoverMol === 0, `${x.label} has ${x.leftoverMol} mol left`);
	}),
	500,
);

prop(
	"stoichiometry: working back from a product, then forward from those reactants, gives the product back",
	fc.property(stoichCase, ({ eqn, amounts }) => {
		const b = balance(eqn);
		const p = b.reactantCount; // first product
		const back = stoichiometry(eqn, { [p]: { value: amounts[0], unit: "mol" } });
		const given: Record<number, Amount> = {};
		for (let i = 0; i < b.reactantCount; i++) given[i] = { value: String(back.rows[i].changeMol), unit: "mol" };
		const fwd = stoichiometry(eqn, given);
		check(close(fwd.rows[p].changeMol, Number(amounts[0]), 1e-9), `${eqn}: ${amounts[0]} mol -> ${fwd.rows[p].changeMol} mol`);
		check(fwd.limiting === null, `${eqn}: ${fwd.limiting} limiting after working back`);
	}),
	500,
);

// ---------------------------------------------------------------------------
// Calculation blocks
// ---------------------------------------------------------------------------

const UNIT_SCALE: [string, number, "g" | "mol"][] = [["g", 1, "g"], ["mg", 1e3, "g"], ["kg", 1e-3, "g"], ["mol", 1, "mol"], ["mmol", 1e3, "mol"]];
prop(
	"blocks: a block gives the same answer as the stoichiometry helper, whatever units the amounts are in",
	fc.property(stoichCase, fc.array(fc.constantFrom(...UNIT_SCALE), { minLength: 4, maxLength: 4 }), ({ eqn, amounts, unit }, units) => {
		const b = balance(eqn);
		const given: Record<number, Amount> = {};
		const lines = [eqn];
		amounts.forEach((value, i) => {
			given[i] = { value, unit };
			const [name, scale, kindOf] = units[i];
			// Express the same amount in another unit of the same kind.
			const [u, k] = kindOf === unit ? [name, scale] : [unit, 1];
			lines.push(`${b.species[i].raw} = ${(Number(value) * k).toPrecision(15)} ${u}`);
		});
		const want = stoichiometry(eqn, given);
		const { result, issues } = stoichBlock.run(splitLines(lines.join("\n")));
		check(result !== null, `${lines.join(" | ")}: ${issues.map((x) => x.message).join("; ")}`);
		check(result!.limiting === want.limiting, `${lines.join(" | ")}: limiting ${result!.limiting} vs ${want.limiting}`);
		result!.rows.forEach((row, i) => check(close(row.changeMol, want.rows[i].changeMol, 1e-9), `${row.label}: ${row.changeMol} vs ${want.rows[i].changeMol}`));
	}),
);

// ---------------------------------------------------------------------------
// Gas laws and dilution
// ---------------------------------------------------------------------------

const SUPS = "⁰¹²³⁴⁵⁶⁷⁸⁹";
/** The number in an answer like "V₂ = 4.66667 L" or "n = 1.20000 × 10⁻⁵ mol". */
function answerNumber(answer: string): number {
	const m = /=\s*([\d.]+)(?: × 10([⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+))?/.exec(answer);
	if (!m) throw new Error(`no number in ${answer}`);
	const e = m[2] ? Number([...m[2]].map((c) => (c === "⁻" ? "-" : SUPS.indexOf(c))).join("")) : 0;
	return Number(m[1]) * 10 ** e;
}
const sig = (x: number) => x.toPrecision(12);
const positive = (min: number, max: number) => fc.double({ min, max, noNaN: true });
const gasAnswer = (lines: string[]) => {
	const r = gasBlock.run(splitLines(lines.join("\n")));
	check(r.result !== null, `${lines.join(" | ")}: ${r.issues.map((x) => x.message).join("; ")}`);
	return answerNumber(r.result!.explanation.answers[0]);
};

prop(
	"gases: solving PV = nRT for each quantity in turn gives back the values used",
	fc.property(positive(0.01, 100), positive(0.001, 100), positive(10, 2000), (P, n, T) => {
		const V = Number(sig((n * 0.08205736608095968 * T) / P));
		const vals = { P: `${sig(P)} atm`, V: `${sig(V)} L`, n: `${sig(n)} mol`, T: `${sig(T)} K` };
		const nums = { P, V, n, T };
		for (const q of ["P", "V", "n", "T"] as const) {
			const lines = (Object.keys(vals) as (keyof typeof vals)[]).map((k) => (k === q ? `${k} = ?` : `${k} = ${vals[k]}`));
			const got = gasAnswer(lines);
			check(close(got, Number(sig(nums[q])), 1e-10), `${q}: ${got} vs ${nums[q]}`);
		}
	}),
	100,
);

prop(
	"gases: the combined gas law agrees with PV = nRT at both states",
	fc.property(positive(0.1, 10), positive(0.1, 100), positive(100, 1000), positive(0.1, 10), positive(100, 1000), (P1, V1, T1, P2, T2) => {
		const v2 = gasAnswer([`P1 = ${sig(P1)} kPa`, `V1 = ${sig(V1)} L`, `T1 = ${sig(T1)} K`, `P2 = ${sig(P2)} kPa`, `T2 = ${sig(T2)} K`, "V2 = ?"]);
		const n = gasAnswer([`P = ${sig(P1)} kPa`, `V = ${sig(V1)} L`, `T = ${sig(T1)} K`, "n = ?"]);
		const v2Ideal = gasAnswer([`P = ${sig(P2)} kPa`, `n = ${sig(n)} mol`, `T = ${sig(T2)} K`, "V = ?"]);
		check(close(v2, v2Ideal, 1e-9), `${v2} vs ${v2Ideal}`);
	}),
	100,
);

prop(
	"dilution: the volume found satisfies M₁V₁ = M₂V₂, in any volume units",
	fc.property(positive(0.001, 20), positive(1, 5000), fc.double({ min: 0.001, max: 0.999, noNaN: true }), fc.constantFrom(["mL", 1e-3], ["L", 1], ["µL", 1e-6]), (M1, V2, ratio, [u, f]) => {
		const M2 = M1 * ratio;
		const r = dilutionBlock.run(splitLines([`M1 = ${sig(M1)} M`, `V1 = ? ${u}`, `M2 = ${sig(M2)} M`, `V2 = ${sig(V2)} mL`].join("\n")));
		check(r.result !== null, r.issues.map((x) => x.message).join("; "));
		const v1 = answerNumber(r.result!.explanation.answers[0]) * f * 1000; // mL
		check(close(Number(sig(M1)) * v1, Number(sig(M2)) * Number(sig(V2)), 1e-9), `${M1} × ${v1} vs ${M2} × ${V2}`);
	}),
	200,
);

const pAnswer = (lines: string[], label = "pH"): number => {
	const r = acidBlock.run(splitLines(lines.join("\n")));
	check(r.result !== null, `${lines.join(" | ")}: ${r.issues.map((x) => x.message).join("; ")}`);
	const a = r.result!.explanation.answers.find((x) => x.startsWith(`${label} = `));
	check(a !== undefined, `no ${label} in ${r.result!.explanation.answers.join("; ")}`);
	return Number(a!.slice(label.length + 3).replace("−", "-"));
};
const pRange = (min: number, max: number) => positive(min, max).map((p) => 10 ** -p);
const sci = (x: number) => x.toExponential(11);
const KW12 = "Kw = 1.00000000000e-14";

prop(
	"acids: the solved [H⁺] satisfies the charge balance, and more acid never raises the pH",
	fc.property(pRange(0, 9), pRange(-1, 13), pRange(0, 6), (c, k1, drop) => {
		const k = [k1, k1 * drop];
		const h = solveH([{ c, k, start: 0, strong: 0 }], 1e-14);
		const left = h - 1e-14 / h;
		const right = c * meanLost(h, k);
		check(Math.abs(left - right) <= 1e-9 * (h + 1e-14 / h + right), `${left} vs ${right}`);
		check(solveH([{ c: c * 2, k, start: 0, strong: 0 }], 1e-14) >= h * (1 - 1e-12), "doubling the acid raised the pH");
	}),
);

prop(
	"acids: a weak acid's pH matches the cubic that includes water",
	fc.property(pRange(0, 8), pRange(1, 12), (c, ka) => {
		const ph = pAnswer([`HA = ${sci(c)} M`, `Ka = ${sci(ka)}`, KW12, "pH = ?"]);
		const h = 10 ** -ph;
		// h³ + Ka·h² − (Kw + Ka·C)h − Ka·Kw = 0 changes sign at the answer.
		const f = (x: number) => x ** 3 + ka * x * x - (1e-14 + ka * c) * x - ka * 1e-14;
		check(f(h * 10 ** -1e-8) <= 0 && f(h * 10 ** 1e-8) >= 0, `pH ${ph} for C = ${c}, Ka = ${ka}`);
	}),
);

prop(
	"acids: a base with Kb is the mirror image of an acid with Ka",
	fc.property(pRange(0, 7), pRange(1, 12), (c, k) => {
		const ph = pAnswer([`HA = ${sci(c)} M`, `Ka = ${sci(k)}`, KW12, "pH = ?"]);
		const poh = pAnswer([`B = ${sci(c)} M`, `Kb = ${sci(k)}`, KW12, "pOH = ?"], "pOH");
		check(Math.abs(ph - poh) < 1e-8, `${ph} vs ${poh}`);
	}),
);

prop(
	"acids: strong acid pH includes water and never passes neutral",
	fc.property(pRange(0, 12), (c) => {
		const ph = pAnswer([`HCl = ${sci(c)} M`, KW12, "pH = ?"]);
		const exact = -Math.log10((c + Math.sqrt(c * c + 4e-14)) / 2);
		check(ph <= 7 + 1e-9 && Math.abs(ph - exact) < 1e-8, `${ph} vs ${exact}`);
	}),
);

prop(
	"acids: pH to pOH and back returns the pH",
	fc.property(positive(0, 14), (p) => {
		const typed = p.toFixed(8);
		const poh = pAnswer([`pH = ${typed}`, KW12, "pOH = ?"], "pOH");
		check(Math.abs(pAnswer([`pOH = ${poh.toFixed(8)}`, KW12, "pH = ?"]) - Number(typed)) < 1e-7, `${typed}: ${poh}`);
	}),
);

prop(
	"acids: Ka found from a pH gives that pH back",
	fc.property(pRange(0, 3), pRange(2, 8), (c, ka) => {
		const ph = pAnswer([`HA = ${sci(c)} M`, `Ka = ${sci(ka)}`, KW12, "pH = ?"]);
		const r = acidBlock.run(splitLines([`HA = ${sci(c)} M`, `pH = ${ph.toFixed(11)}`, KW12, "Ka = ?"].join("\n")));
		check(r.result !== null, r.issues.map((x) => x.message).join("; "));
		const back = answerNumber(r.result!.explanation.answers[0]);
		check(close(back, ka, 1e-4), `${back} vs ${ka}`);
	}),
);

prop(
	"buffers: solving for the base gives a mixture with the pH asked for",
	fc.property(positive(0.01, 1), positive(3, 11), positive(-0.9, 0.9), (c, pka, shift) => {
		const ph = (pka + shift).toFixed(8);
		const lines = [`HA = ${sci(c)} M`, `pKa = ${pka.toFixed(8)}`];
		const r = acidBlock.run(splitLines([...lines, `pH = ${ph}`, "A- = ?"].join("\n")));
		check(r.result !== null, r.issues.map((x) => x.message).join("; "));
		const base = answerNumber(r.result!.explanation.answers[0]);
		check(Math.abs(pAnswer([...lines, `A- = ${sci(base)} M`, "pH = ?"]) - Number(ph)) < 1e-6, `${base}`);
	}),
);

// ---------------------------------------------------------------------------
// Equilibrium
// ---------------------------------------------------------------------------

/** A random reaction with something present on at least one side. */
const extentArb = fc
	.tuple(
		fc.array(fc.tuple(fc.integer({ min: 1, max: 4 }), pRange(0, 6), fc.boolean()), { minLength: 1, maxLength: 3 }),
		fc.array(fc.tuple(fc.integer({ min: 1, max: 4 }), pRange(0, 6), fc.boolean()), { minLength: 1, maxLength: 3 }),
		fc.boolean(),
	)
	.map(([left, right, startLeft]): Term[] => [
		...left.map(([n, c, on]) => ({ nu: -n, c0: on || startLeft ? c : 0 })),
		...right.map(([n, c, on]) => ({ nu: n, c0: on || !startLeft ? c : 0 })),
	]);
const lnQ = (terms: Term[], amounts: number[]) => terms.reduce((s, t, i) => s + t.nu * Math.log(amounts[i]), 0);

prop(
	"equilibrium: the amounts satisfy K and the stoichiometry",
	fc.property(extentArb, pRange(-25, 25), (terms, k) => {
		const { extent, amounts } = solveExtent(terms, k);
		check(amounts.every((c) => c > 0 && isFinite(c)), `amounts ${amounts.join()}`);
		check(Math.abs(lnQ(terms, amounts) - Math.log(k)) < 1e-7, `ln Q ${lnQ(terms, amounts)} vs ln K ${Math.log(k)}`);
		terms.forEach((t, i) => check(Math.abs(amounts[i] - (t.c0 + t.nu * extent)) <= 1e-12 * Math.max(t.c0, Math.abs(t.nu * extent)), `term ${i}: ${amounts[i]}`));
	}),
	1000,
);

prop(
	"equilibrium: writing the reaction backwards with 1/K gives the same amounts",
	fc.property(extentArb, pRange(-15, 15), (terms, k) => {
		const a = solveExtent(terms, k).amounts;
		const b = solveExtent(terms.map((t) => ({ ...t, nu: -t.nu })), 1 / k).amounts;
		check(a.every((x, i) => close(x, b[i], 1e-7)), `${a.join()} vs ${b.join()}`);
	}),
);

prop(
	"equilibrium: A ⇌ B + C matches the quadratic formula",
	fc.property(pRange(0, 5), pRange(-5, 12), (c, k) => {
		const x = (2 * k * c) / (k + Math.sqrt(k * k + 4 * k * c));
		const { amounts } = solveExtent([{ nu: -1, c0: c }, { nu: 1, c0: 0 }, { nu: 1, c0: 0 }], k);
		check(close(amounts[1], x, 1e-9), `${amounts[1]} vs ${x}`);
	}),
);

prop(
	"equilibrium: K found from a solved table gives K back",
	fc.property(positive(0.05, 1), positive(0.05, 1), positive(0.05, 20), (h, i, k) => {
		const start = ["H2 + I2 <=> 2HI", `[H2] = ${sci(h)} M`, `[I2] = ${sci(i)} M`];
		const a = equilibriumBlock.run([...start, `Kc = ${sci(k)}`, "[HI] = ?"]);
		check(a.result !== null, a.issues.map((x) => x.message).join("; "));
		const hi = answerNumber(a.result!.explanation.answers[0]);
		const b = equilibriumBlock.run([...start, `[HI]eq = ${sci(hi)} M`, "Kc = ?"]);
		check(b.result !== null, b.issues.map((x) => x.message).join("; "));
		check(close(answerNumber(b.result!.explanation.answers[0]), k, 1e-5), `${b.result!.explanation.answers[0]} vs ${k}`);
	}),
);

async function main(): Promise<number> {
	let fail = 0;
	for (const [name, run] of queue) {
		try {
			await run();
			console.log(`PASS ${name}`);
		} catch (e) {
			fail++;
			const cause = (e as { cause?: unknown }).cause;
			console.log(`FAIL ${name}\n${(e as Error).message}${cause instanceof Error ? `\nCause: ${cause.message}` : ""}`);
		}
	}
	console.log(fail ? `\n${fail} PROPERTIES FAILED` : "\nall properties passed");
	return fail;
}
const exit = (code: number) => (globalThis as unknown as { process: { exit(code: number): never } }).process.exit(code);
main().then((fail) => exit(fail ? 1 : 0), (e) => {
	console.log(e);
	exit(1);
});
