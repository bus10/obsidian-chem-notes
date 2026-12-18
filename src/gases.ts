import { ChemError, formatChem, molarMass } from "./chem";
import { constantByName, constantValueText } from "./constants";
import {
	Assignment,
	BlockIssue,
	BlockType,
	DIMS,
	FormulaResult,
	FormulaRow,
	Measured,
	TempUnit,
	exactly,
	fmt,
	fromKelvin,
	hasDims,
	isBlank,
	kelvinValue,
	msg,
	normName,
	over,
	readAssignment,
	scale,
	sigFigNote,
	splitAssignment,
	tempUnit,
	times,
	toKelvin,
	unitAndRest,
} from "./blockkit";
import { Step, guard } from "./steps";
import { parseUnit } from "./units";

// Gas-law blocks. Pure logic only; blockview.ts renders the result.
//
//   P = 1.00 atm          P1 = 1.00 atm
//   V = ?                 V1 = 2.00 L
//   n = 0.500 mol         T1 = 300. K
//   T = 25.0 °C           P2 = 0.500 atm
//                         T2 = 350. K
//                         V2 = ?
//
// Unindexed names use PV = nRT; indexed names use the combined gas law, where any
// quantity left out on both sides is held constant (Boyle's, Charles's laws, ...).

type Q = "P" | "V" | "n" | "T";
const QS: Q[] = ["P", "V", "n", "T"];
/** Exponent of each quantity in PV/(nT), which the combined law keeps constant. */
const EXP: Record<Q, 1 | -1> = { P: 1, V: 1, n: -1, T: -1 };
const QNAME: Record<Q, string> = { P: "pressure", V: "volume", n: "amount", T: "temperature" };
const SUB = ["", "₁", "₂"];

const NAME_RE = /^([PpVvnT])([12])?$/;

function gasName(name: string): { q: Q; idx: 0 | 1 | 2 } | null {
	const m = NAME_RE.exec(normName(name));
	if (!m) return null;
	const q = (m[1] === "p" ? "P" : m[1] === "v" ? "V" : m[1]) as Q;
	return { q, idx: (m[2] ? Number(m[2]) : 0) as 0 | 1 | 2 };
}

/** One quantity as given, converted to the units used in the calculation. */
interface GasValue {
	a: Assignment;
	q: Q;
	idx: 0 | 1 | 2;
	label: string;
	/** As typed, e.g. "25.0 °C". */
	typed: string;
	/** In the unit the user typed (or asked for); temperatures in K. */
	unitText: string;
	/** Factor from the typed unit to SI. Unused for temperatures. */
	factor: number;
	temp: TempUnit | null;
	/** For n given (or asked for) as a mass: the formula and its molar mass. */
	formula: string | null;
	molar: number | null;
	/** The value in its own unit (temperatures in K); null when unknown. */
	value: Measured | null;
}

const P_UNITS: Record<string, { r: string; label: string }> = {
	atm: { r: "Ratm", label: "atm" },
	kPa: { r: "R", label: "kPa" },
	bar: { r: "Rbar", label: "bar" },
	Torr: { r: "Rtorr", label: "Torr" },
	torr: { r: "Rtorr", label: "torr" },
	mmHg: { r: "Rtorr", label: "mmHg" },
};
const R_UNIT: Record<string, string> = { Ratm: "L·atm/(mol·K)", R: "L·kPa/(mol·K)", Rbar: "L·bar/(mol·K)", Rtorr: "L·Torr/(mol·K)" };

function readGasValue(a: Assignment, q: Q, idx: 0 | 1 | 2): GasValue {
	const label = q + SUB[idx];
	const base = { a, q, idx, label, typed: a.unknown ? "?" : `${a.numText} ${a.rest}`.trim(), formula: null, molar: null, value: a.value };
	if (a.value && a.value.v <= 0 && q !== "T") throw new ChemError(`${label} must be greater than zero`);
	if (q === "T") {
		if (!a.rest) {
			if (a.unknown) return { ...base, unitText: "K", factor: 1, temp: "K" };
			throw new ChemError("Add a temperature unit: K, °C or °F");
		}
		const t = tempUnit(a.rest);
		if (!t) throw new ChemError(`"${a.rest}" isn't a temperature unit (use K, °C or °F)`);
		const k = a.value ? toKelvin(a.value, t) : null;
		if (k && k.v <= 0) throw new ChemError(`${label} is at or below absolute zero`);
		return { ...base, typed: a.unknown ? "?" : `${a.numText} ${t}`, unitText: t, factor: 1, temp: t, value: k };
	}
	if (!a.rest) {
		if (a.unknown) return { ...base, unitText: "", factor: 1, temp: null };
		throw new ChemError(`Add a unit for ${QNAME[q]}`);
	}
	const want = q === "P" ? DIMS.pressure : q === "V" ? DIMS.volume : DIMS.amount;
	const { unitText, unit, rest } = unitAndRest(a.rest, (u, r) => hasDims(u, want) || (q === "n" && r !== "" && hasDims(u, DIMS.mass)));
	if (q === "n" && hasDims(unit, DIMS.mass)) {
		if (!rest) throw new ChemError(`To use a mass for n, add the formula, like: ${label} = 4.40 g CO2`);
		const mm = molarMass(rest);
		return { ...base, typed: a.unknown ? "?" : `${a.numText} ${unitText} ${formatChem(rest)}`, unitText, factor: unit.f, temp: null, formula: rest, molar: mm.total };
	}
	if (!hasDims(unit, want)) throw new ChemError(`"${unitText}" isn't a unit of ${QNAME[q]}`);
	if (rest) throw new ChemError(`I don't understand "${rest}" after the unit`);
	return { ...base, unitText, factor: unit.f, temp: null };
}

/** Moles from a value given as mass + formula, in mol. */
const molesOf = (g: GasValue): Measured => scale(g.value!, (g.factor * 1000) / g.molar!);

export const gasBlock: BlockType<FormulaResult> = {
	id: "gas",
	detect(lines) {
		const content = lines.filter((l) => !isBlank(l));
		if (content.length < 3) return false;
		// Every line names a gas quantity, and one is marked "?" as the value to find.
		return (
			content.every((l) => {
				const a = splitAssignment(l);
				return a !== null && gasName(a.name) !== null;
			}) && content.some((l) => /^\?/.test(splitAssignment(l)!.rhs))
		);
	},
	run(lines) {
		const issues: BlockIssue[] = [];
		const values: GasValue[] = [];
		lines.forEach((text, i) => {
			if (isBlank(text)) return;
			try {
				const a = readAssignment(i, text);
				const n = a && gasName(a.name);
				if (!a || !n) throw new ChemError("Use P, V, n and T (or P1, V1, ... P2, V2, ...), like: P = 1.00 atm");
				const dup = values.find((v) => v.q === n.q && v.idx === n.idx);
				if (dup) throw new ChemError(`${n.q}${SUB[n.idx]} is given more than once`);
				values.push(readGasValue(a, n.q, n.idx));
			} catch (e) {
				issues.push({ line: i, message: msg(e), level: "error" });
			}
		});
		if (issues.length) return { result: null, issues };
		const indexed = values.filter((v) => v.idx !== 0);
		if (indexed.length && indexed.length !== values.length)
			return { result: null, issues: [{ line: null, message: "Use either P, V, n, T (ideal gas law) or P1, V1, ... P2, V2, ... (combined gas law), not both", level: "error" }] };
		try {
			return indexed.length ? combined(values) : ideal(values);
		} catch (e) {
			return { result: null, issues: [{ line: null, message: msg(e), level: "error" }] };
		}
	},
};

// ---------------------------------------------------------------------------
// PV = nRT
// ---------------------------------------------------------------------------

function ideal(values: GasValue[]): { result: FormulaResult | null; issues: BlockIssue[] } {
	const issues: BlockIssue[] = [];
	const unknowns = values.filter((v) => v.a.unknown);
	if (unknowns.length > 1) return { result: null, issues: unknowns.map((u) => ({ line: u.a.line, message: "Mark only one value with ?", level: "error" })) };
	const missing = QS.filter((q) => !values.some((v) => v.q === q));
	let target: Q;
	let asked: GasValue | null = unknowns[0] ?? null;
	if (asked) {
		if (missing.length) throw new ChemError(`Give ${missing.join(", ")} too: PV = nRT needs three values to find the fourth`);
		target = asked.q;
	} else {
		if (missing.length !== 1) throw new ChemError("Give three of P, V, n and T, and write the one to find as: V = ?");
		target = missing[0];
		asked = null;
	}
	const get = (q: Q) => values.find((v) => v.q === q && !v.a.unknown) ?? null;

	// Pick the R that matches the pressure unit, so the working looks like a textbook's.
	const pv = values.find((v) => v.q === "P");
	const pUnitText = pv?.unitText && P_UNITS[pv.unitText] ? pv.unitText : pv?.unitText && /Pa$/.test(pv.unitText) ? "kPa" : "atm";
	const pUnit = P_UNITS[pUnitText];
	const rc = constantByName(pUnit.r)!;
	const R = exactly(rc.value);
	const pFactor = parseUnit(pUnitText).f;

	const steps: Step[] = [];
	const conv: string[] = [];
	const working: Partial<Record<Q, Measured>> = {};
	const least: { label: string; text: string; sf: number }[] = [];
	for (const q of QS) {
		const g = get(q);
		if (!g) continue;
		let w: Measured;
		if (q === "T") {
			w = g.value!;
			if (g.temp !== "K") conv.push(`T = ${g.typed}${g.temp === "°C" ? " + 273.15" : ""} = ${guard(w.v, w.sf)} K`);
		} else if (q === "n" && g.formula) {
			w = molesOf(g);
			conv.push(`n = ${g.typed} ÷ ${Number(g.molar!.toFixed(4))} g/mol = ${guard(w.v, w.sf)} mol`);
		} else {
			const toUnit = q === "P" ? pFactor : q === "V" ? 1e-3 : 1;
			const unitName = q === "P" ? pUnit.label : q === "V" ? "L" : "mol";
			w = scale(g.value!, g.factor / toUnit);
			if (Math.abs(g.factor / toUnit - 1) > 1e-12) conv.push(`${q} = ${g.typed} = ${guard(w.v, w.sf)} ${unitName}`);
		}
		working[q] = w;
		least.push({ label: q, text: g.typed, sf: w.sf });
	}
	if (conv.length) steps.push({ title: "Convert to the units of R", work: conv, note: `Using R = ${constantValueText(rc)} ${R_UNIT[pUnit.r]}, which matches pressure in ${pUnit.label}` });

	const { P, V, n, T } = working;
	const unitOf: Record<Q, string> = { P: pUnit.label, V: "L", n: "mol", T: "K" };
	const rText = `${constantValueText(rc)} ${R_UNIT[pUnit.r]}`;
	const val = (q: Q) => `${guard(working[q]!.v, working[q]!.sf)} ${unitOf[q]}`;
	let result: Measured;
	let formula: string;
	let sub: string;
	switch (target) {
		case "P":
			result = over(times(n!, R, T!), V!);
			formula = "P = nRT ÷ V";
			sub = `P = (${val("n")})(${rText})(${val("T")}) ÷ ${val("V")}`;
			break;
		case "V":
			result = over(times(n!, R, T!), P!);
			formula = "V = nRT ÷ P";
			sub = `V = (${val("n")})(${rText})(${val("T")}) ÷ ${val("P")}`;
			break;
		case "n":
			result = over(times(P!, V!), times(R, T!));
			formula = "n = PV ÷ RT";
			sub = `n = (${val("P")})(${val("V")}) ÷ [(${rText})(${val("T")})]`;
			break;
		default:
			result = over(times(P!, V!), times(n!, R));
			formula = "T = PV ÷ nR";
			sub = `T = (${val("P")})(${val("V")}) ÷ [(${val("n")})(${rText})]`;
	}
	steps.push({ title: `Solve PV = nRT for ${target}`, formula, work: [`${sub} = ${guard(result.v, result.sf)} ${unitOf[target]}`] });

	// The answer, in the unit asked for ("V = ? mL", "n = ? g CO2") or the working unit.
	let answer: string;
	if (asked && asked.unitText && !(target === "P" && asked.unitText === pUnit.label) && !(target === "V" && asked.unitText === "L") && !(target === "n" && asked.unitText === "mol" && !asked.formula) && !(target === "T" && asked.unitText === "K")) {
		answer = convertAnswer(target, result, unitOf[target], asked, steps, target === "P" ? pFactor : undefined);
	} else answer = `${fmt(result)} ${unitOf[target]}`;

	const rows: FormulaRow[] = QS.map((q) => {
		const g = get(q);
		return g ? { label: q, value: g.typed, source: "given" } : { label: q, value: answer, source: "calculated" };
	});
	rows.push({ label: "R", value: rText, source: "constant" });
	const tv = get("T");
	return {
		result: {
			title: "Ideal gas law",
			relation: "PV = nRT",
			rows,
			explanation: {
				given: values.filter((v) => !v.a.unknown).map((v) => `${v.label} = ${v.typed}`),
				steps,
				answers: [`${target} = ${answer}`],
				sigFigs: sigFigNote(leastOf(least), tempNote(tv)),
			},
		},
		issues,
	};
}

function convertAnswer(q: Q, result: Measured, workingUnit: string, asked: GasValue, steps: Step[], pFactor?: number): string {
	if (q === "T") {
		const text = fromKelvin(result, asked.temp!);
		steps.push({ title: "Convert to the unit asked for", work: [`T = ${guard(result.v, result.sf)} K${asked.temp === "°C" ? " − 273.15" : ""} = ${guard(kelvinValue(result.v, asked.temp!), result.sf)} ${asked.temp}`] });
		return `${text} ${asked.temp}`;
	}
	if (q === "n" && asked.formula) {
		const mass = scale(result, asked.molar! / 1000 / asked.factor);
		steps.push({
			title: `Convert to mass of ${formatChem(asked.formula)}`,
			formula: "m = n × M",
			work: [`m = ${guard(result.v, result.sf)} mol × ${Number(asked.molar!.toFixed(4))} g/mol = ${guard(mass.v, mass.sf)} ${asked.unitText}`],
		});
		return `${fmt(mass)} ${asked.unitText} ${formatChem(asked.formula)}`;
	}
	const fromF = q === "P" ? pFactor! : q === "V" ? 1e-3 : 1;
	const conv = scale(result, fromF / asked.factor);
	steps.push({ title: "Convert to the unit asked for", work: [`${q} = ${guard(result.v, result.sf)} ${workingUnit} = ${guard(conv.v, conv.sf)} ${asked.unitText}`] });
	return `${fmt(conv)} ${asked.unitText}`;
}

const leastOf = (xs: { label: string; text: string; sf: number }[]) => (xs.length ? xs.reduce((a, b) => (b.sf < a.sf ? b : a)) : null);

function tempNote(t: GasValue | null | undefined): string {
	if (!t || t.temp === "K" || !t.value) return "";
	return `Temperatures keep their decimal places when converted to kelvin, so ${t.typed} becomes ${fmt(t.value)} K (${t.value.sf} significant figures).`;
}

// ---------------------------------------------------------------------------
// Combined gas law
// ---------------------------------------------------------------------------

function lawName(set: Set<Q>): string {
	const key = QS.filter((q) => set.has(q)).join("");
	const names: Record<string, string> = {
		PV: "Boyle's law",
		VT: "Charles's law",
		PT: "Gay-Lussac's law",
		Vn: "Avogadro's law",
		PVT: "Combined gas law",
	};
	return names[key] ?? "Combined gas law";
}

function relationFor(set: Set<Q>): string {
	const side = (i: 1 | 2) => {
		const num = (["P", "V"] as Q[]).filter((q) => set.has(q)).map((q) => q + SUB[i]).join("");
		const den = (["n", "T"] as Q[]).filter((q) => set.has(q)).map((q) => q + SUB[i]).join("");
		return den ? `${num || "1"}/${den.length > 2 ? `(${den})` : den}` : num;
	};
	return `${side(1)} = ${side(2)}`;
}

function combined(values: GasValue[]): { result: FormulaResult | null; issues: BlockIssue[] } {
	const issues: BlockIssue[] = [];
	const at = (q: Q, i: 1 | 2) => values.find((v) => v.q === q && v.idx === i) ?? null;
	const unknowns = values.filter((v) => v.a.unknown);
	if (unknowns.length > 1) return { result: null, issues: unknowns.map((u) => ({ line: u.a.line, message: "Mark only one value with ?", level: "error" })) };

	let target: { q: Q; idx: 1 | 2; asked: GasValue | null };
	if (unknowns.length) target = { q: unknowns[0].q, idx: unknowns[0].idx as 1 | 2, asked: unknowns[0] };
	else {
		const half = QS.filter((q) => (at(q, 1) === null) !== (at(q, 2) === null));
		if (half.length !== 1) throw new ChemError("Write the value to find with a question mark, like: V2 = ?");
		const q = half[0];
		target = { q, idx: at(q, 1) ? 2 : 1, asked: null };
	}
	const other = target.idx === 1 ? 2 : 1;
	if (!at(target.q, other)) throw new ChemError(`Give ${target.q}${SUB[other]} too`);

	const set = new Set<Q>();
	for (const q of QS) {
		const a = at(q, 1);
		const b = at(q, 2);
		if (a && b) set.add(q);
		else if (a || b) {
			const has = (a ?? b)!;
			if (q !== target.q)
				issues.push({ line: has.a.line, message: `Give ${q}${SUB[has.idx === 1 ? 2 : 1]} too, or leave out ${has.label} to keep the ${QNAME[q]} constant`, level: "error" });
		}
	}
	set.add(target.q);
	if (issues.length) return { result: null, issues };
	if (set.size < 2) throw new ChemError("Give at least one other quantity on both sides");

	// Put both sides of each quantity in the same unit: the first one given (K for temperatures).
	const steps: Step[] = [];
	const conv: string[] = [];
	const working: Record<string, Measured> = {};
	const unitOf: Partial<Record<Q, string>> = {};
	const least: { label: string; text: string; sf: number }[] = [];
	for (const q of QS) {
		if (!set.has(q)) continue;
		const given = [at(q, 1), at(q, 2)].filter((v): v is GasValue => v !== null && !v.a.unknown);
		const ref = given[0];
		const refFactor = q === "n" ? 1 : ref.factor;
		unitOf[q] = q === "T" ? "K" : q === "n" ? "mol" : ref.unitText;
		for (const g of given) {
			let w: Measured;
			if (q === "T") {
				w = g.value!;
				if (g.temp !== "K") conv.push(`${g.label} = ${g.typed}${g.temp === "°C" ? " + 273.15" : ""} = ${guard(w.v, w.sf)} K`);
			} else if (q === "n" && g.formula) {
				w = molesOf(g);
				conv.push(`${g.label} = ${g.typed} ÷ ${Number(g.molar!.toFixed(4))} g/mol = ${guard(w.v, w.sf)} mol`);
			} else {
				const k = q === "n" ? g.factor : g.factor / refFactor;
				w = scale(g.value!, k);
				if (Math.abs(k - 1) > 1e-12) conv.push(`${g.label} = ${g.typed} = ${guard(w.v, w.sf)} ${unitOf[q]}`);
			}
			working[g.label] = w;
			least.push({ label: g.label, text: g.typed, sf: w.sf });
		}
	}
	if (conv.length)
		steps.push({
			title: set.has("T") ? "Convert temperatures to kelvin and match units" : "Use the same units on both sides",
			work: conv,
			note: set.has("T") ? "Gas laws need absolute temperatures, so °C and °F are converted to K" : undefined,
		});

	const X = target.q;
	const xs = X + SUB[target.idx];
	const xo = X + SUB[other];
	const factors = QS.filter((q) => q !== X && set.has(q)).map((q) => {
		// X_s = X_o × (Y_o / Y_s)^(e(Y)·e(X))
		const up = EXP[q] * EXP[X] === 1;
		const [top, bottom] = up ? [q + SUB[other], q + SUB[target.idx]] : [q + SUB[target.idx], q + SUB[other]];
		return { top, bottom };
	});
	let result = working[xo];
	for (const f of factors) result = times(result, over(working[f.top], working[f.bottom]));
	const w = (label: string) => `${guard(working[label].v, working[label].sf)} ${unitOf[label[0] as Q]}`;
	steps.push({
		title: `Solve for ${xs}`,
		formula: `${relationFor(set)}, so ${xs} = ${xo} × ${factors.map((f) => `(${f.top} ÷ ${f.bottom})`).join(" × ")}`,
		work: [`${xs} = ${w(xo)} × ${factors.map((f) => `(${w(f.top)} ÷ ${w(f.bottom)})`).join(" × ")} = ${guard(result.v, result.sf)} ${unitOf[X]}`],
		note: QS.some((q) => !set.has(q)) ? capital(`${QS.filter((q) => !set.has(q)).map((q) => QNAME[q]).join(" and ")} held constant`) : undefined,
	});

	// Answer unit: as asked, else the unit of the same quantity on the other side.
	const counterpart = at(X, other)!;
	const askedUnit: GasValue | null = target.asked && (target.asked.unitText || target.asked.formula) ? target.asked : null;
	let answer: string;
	if (X === "T") {
		const tu = askedUnit?.temp ?? counterpart.temp ?? "K";
		answer = `${fromKelvin(result, tu)} ${tu}`;
		if (tu !== "K")
			steps.push({ title: "Convert back", work: [`${xs} = ${guard(result.v, result.sf)} K${tu === "°C" ? " − 273.15" : ""} = ${guard(kelvinValue(result.v, tu), result.sf)} ${tu}`] });
	} else if (X === "n") {
		const as = askedUnit ?? (counterpart.formula ? counterpart : null);
		if (as?.formula) {
			const mass = scale(result, as.molar! / 1000 / as.factor);
			steps.push({ title: "Convert to mass", formula: "m = n × M", work: [`m = ${guard(result.v, result.sf)} mol × ${Number(as.molar!.toFixed(4))} g/mol = ${guard(mass.v, mass.sf)} ${as.unitText}`] });
			answer = `${fmt(mass)} ${as.unitText} ${formatChem(as.formula)}`;
		} else if (as && as.factor !== 1) {
			const c = scale(result, 1 / as.factor);
			answer = `${fmt(c)} ${as.unitText}`;
		} else answer = `${fmt(result)} mol`;
	} else if (askedUnit && askedUnit.unitText !== unitOf[X]) {
		const ref = [at(X, 1), at(X, 2)].find((v) => v && !v.a.unknown)!;
		const c = scale(result, ref.factor / askedUnit.factor);
		steps.push({ title: "Convert to the unit asked for", work: [`${xs} = ${guard(result.v, result.sf)} ${unitOf[X]} = ${guard(c.v, c.sf)} ${askedUnit.unitText}`] });
		answer = `${fmt(c)} ${askedUnit.unitText}`;
	} else answer = `${fmt(result)} ${unitOf[X]}`;

	const rows: FormulaRow[] = [];
	for (const i of [1, 2] as const)
		for (const q of QS) {
			if (!set.has(q)) continue;
			const g = at(q, i);
			if (q === X && i === target.idx) rows.push({ label: xs, value: answer, source: "calculated" });
			else if (g) rows.push({ label: g.label, value: g.typed, source: "given" });
		}
	const tGiven = values.find((v) => v.q === "T" && v.temp !== "K" && v.value);
	return {
		result: {
			title: lawName(set),
			relation: relationFor(set),
			rows,
			explanation: {
				given: values.filter((v) => !v.a.unknown).map((v) => `${v.label} = ${v.typed}`),
				steps,
				answers: [`${xs} = ${answer}`],
				sigFigs: sigFigNote(leastOf(least), tempNote(tGiven)),
			},
		},
		issues,
	};
}

const capital = (s: string) => s[0].toUpperCase() + s.slice(1);
