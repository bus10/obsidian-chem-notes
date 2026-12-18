import { ChemError, formatChem, molarMass } from "./chem";
import {
	Assignment,
	BlockIssue,
	BlockType,
	DIMS,
	FormulaResult,
	FormulaRow,
	Measured,
	NUM,
	exactly,
	fmt,
	hasDims,
	isBlank,
	measured,
	minus,
	msg,
	normName,
	over,
	plus,
	plural,
	readAssignment,
	scale,
	sigFigNote,
	splitAssignment,
	times,
	unitAndRest,
} from "./blockkit";
import { Step, exactMass, guard } from "./steps";
import { parseUnit } from "./units";

// Solution blocks: dilution (M₁V₁ = M₂V₂), preparing a solution ("make 250.0 mL of
// 0.100 M NaCl") and concentration units from a solution's composition. Pure logic
// only; blockview.ts renders the results.

// ---------------------------------------------------------------------------
// Concentration units
// ---------------------------------------------------------------------------

/** What a concentration measures. Values of different kinds can't be compared. */
type ConcKind = "molar" | "massvol" | "massfrac" | "volfrac";
interface ConcUnit {
	kind: ConcKind;
	/** Factor to a common unit of that kind: mol/m³, kg/m³ or a plain fraction. */
	f: number;
	text: string;
	/** A plain % with a volume was read as w/v; say so. */
	note?: string;
}

const KIND_NAME: Record<ConcKind, string> = {
	molar: "molarity",
	massvol: "mass per volume",
	massfrac: "mass fraction (% w/w, ppm)",
	volfrac: "volume percent",
};

function concUnit(text: string): ConcUnit {
	const t = text.trim();
	const pct = /^%\s*(?:\(?\s*(w\/w|m\/m|w\/v|m\/v|v\/v)\s*\)?)?$/i.exec(t);
	if (pct) {
		const sub = (pct[1] ?? "").toLowerCase();
		if (sub === "w/v" || sub === "m/v") return { kind: "massvol", f: 10, text: t };
		if (sub === "v/v") return { kind: "volfrac", f: 0.01, text: t };
		return { kind: "massfrac", f: 0.01, text: t };
	}
	if (/^ppm$/i.test(t)) return { kind: "massfrac", f: 1e-6, text: "ppm" };
	if (/^ppb$/i.test(t)) return { kind: "massfrac", f: 1e-9, text: "ppb" };
	let u;
	try {
		u = parseUnit(t);
	} catch {
		throw new ChemError(`"${t}" isn't a concentration unit (use M, mM, mol/L, g/L, %, ppm or ppb)`);
	}
	if (hasDims(u, DIMS.molarity)) return { kind: "molar", f: u.f, text: t };
	if (hasDims(u, DIMS.massPerVolume)) return { kind: "massvol", f: u.f, text: t };
	throw new ChemError(`"${t}" isn't a concentration unit (use M, mM, mol/L, g/L, %, ppm or ppb)`);
}

/** A volume, or a mass of solution (used with mass fractions such as % (w/w) and ppm). */
function volumeUnit(text: string, label: string): { f: number; text: string; mass: boolean } {
	let u;
	try {
		u = parseUnit(text);
	} catch {
		throw new ChemError(`Add a volume unit for ${label}, like mL or L`);
	}
	const mass = hasDims(u, DIMS.mass);
	if (!mass && !hasDims(u, DIMS.volume)) throw new ChemError(`"${text}" isn't a unit of volume`);
	return { f: u.f, text: text.trim(), mass };
}

const leastOf = (xs: { label: string; text: string; sf: number }[]) => (xs.length ? xs.reduce((a, b) => (b.sf < a.sf ? b : a)) : null);

// ---------------------------------------------------------------------------
// Dilution: M₁V₁ = M₂V₂
// ---------------------------------------------------------------------------

interface DilValue {
	a: Assignment;
	conc: boolean;
	idx: 1 | 2;
	label: string;
	typed: string;
	unit: { f: number; text: string; kind?: ConcKind; mass?: boolean } | null;
}

const DIL_RE = /^([MCcVv])([12])$/;
const dilName = (name: string) => {
	const m = DIL_RE.exec(normName(name));
	return m ? { conc: /[MCc]/.test(m[1]), letter: m[1] === "c" ? "C" : m[1] === "v" ? "V" : m[1], idx: Number(m[2]) as 1 | 2 } : null;
};

export const dilutionBlock: BlockType<FormulaResult> = {
	id: "dilution",
	detect(lines) {
		const content = lines.filter((l) => !isBlank(l));
		if (content.length < 3) return false;
		const names = content.map((l) => splitAssignment(l));
		return (
			names.every((a) => a !== null && dilName(a.name) !== null) &&
			names.some((a) => dilName(a!.name)!.conc) &&
			names.some((a) => /^\?/.test(a!.rhs))
		);
	},
	run(lines) {
		const issues: BlockIssue[] = [];
		const values: DilValue[] = [];
		let letter = "M";
		lines.forEach((text, i) => {
			if (isBlank(text)) return;
			try {
				const a = readAssignment(i, text)!;
				const n = dilName(a.name);
				if (!n) throw new ChemError("Use M1, V1, M2 and V2 (or C1, C2), like: M1 = 2.00 M");
				if (n.conc) letter = n.letter;
				const label = (n.conc ? letter : "V") + (n.idx === 1 ? "₁" : "₂");
				if (values.some((v) => v.conc === n.conc && v.idx === n.idx)) throw new ChemError(`${label} is given more than once`);
				if (a.value && a.value.v <= 0) throw new ChemError(`${label} must be greater than zero`);
				let unit: DilValue["unit"] = null;
				if (a.rest) unit = n.conc ? concUnit(a.rest) : volumeUnit(a.rest, label);
				else if (!a.unknown) throw new ChemError(`Add a unit for ${label}`);
				values.push({ a, conc: n.conc, idx: n.idx, label, typed: a.unknown ? "?" : `${a.numText}${unit!.text.startsWith("%") ? "" : " "}${unit!.text}`, unit });
			} catch (e) {
				issues.push({ line: i, message: msg(e), level: "error" });
			}
		});
		if (issues.length) return { result: null, issues };
		try {
			return solveDilution(values, letter);
		} catch (e) {
			return { result: null, issues: [{ line: null, message: msg(e), level: "error" }] };
		}
	},
};

function solveDilution(values: DilValue[], letter: string): { result: FormulaResult; issues: BlockIssue[] } {
	const issues: BlockIssue[] = [];
	const unknowns = values.filter((v) => v.a.unknown);
	if (unknowns.length !== 1) throw new ChemError(unknowns.length ? "Mark only one value with ?" : "Write the value to find with a question mark, like: V1 = ?");
	const x = unknowns[0];
	const get = (conc: boolean, idx: 1 | 2) => values.find((v) => v.conc === conc && v.idx === idx) ?? null;
	const xo = get(x.conc, x.idx === 1 ? 2 : 1);
	const yo = get(!x.conc, x.idx === 1 ? 2 : 1);
	const ys = get(!x.conc, x.idx);
	const missing = [xo, yo, ys].some((v) => !v);
	if (missing) throw new ChemError(`Give three of ${letter}₁, V₁, ${letter}₂ and V₂ to find the fourth`);
	const c1 = get(true, 1)!;
	const c2 = get(true, 2)!;
	const cGiven = [c1, c2].filter((c) => c.unit);
	if (cGiven.length === 2 && cGiven[0].unit!.kind !== cGiven[1].unit!.kind)
		throw new ChemError(`${c1.label} and ${c2.label} measure different things (${KIND_NAME[c1.unit!.kind!]} and ${KIND_NAME[c2.unit!.kind!]}), so they can't be compared`);
	if (x.unit && x.conc && x.unit.kind !== xo!.unit!.kind) throw new ChemError(`Ask for ${x.label} as ${KIND_NAME[xo!.unit!.kind!]}, like ${xo!.unit!.text}`);
	// A mass fraction (% w/w, ppm) is conserved per gram of solution, so it pairs with masses; the others with volumes.
	const massBasis = cGiven[0].unit!.kind === "massfrac";
	for (const v of values.filter((y) => !y.conc && y.unit))
		if (v.unit!.mass !== massBasis)
			throw new ChemError(
				massBasis
					? `${cGiven[0].typed} is per gram of solution, so give ${v.label} as a mass (like 500.0 g), or use % (w/v) with volumes`
					: `${v.label} is a mass, but ${KIND_NAME[cGiven[0].unit!.kind!]} goes with volumes`,
			);
	if (x.unit && !x.conc && !x.unit.mass !== !xo!.unit!.mass) throw new ChemError(`Ask for ${x.label} in the same kind of unit as ${xo!.label}`);

	// Same units on both sides: the other side's unit for the unknown's partner.
	const steps: Step[] = [];
	const conv: string[] = [];
	const ysIn = scale(ys!.a.value!, ys!.unit!.f / yo!.unit!.f);
	if (ys!.unit!.text !== yo!.unit!.text) conv.push(`${ys!.label} = ${ys!.typed} = ${guard(ysIn.v, ysIn.sf)} ${yo!.unit!.text}`);
	if (conv.length) steps.push({ title: "Use the same units on both sides", work: conv });

	// x_s = x_o × (y_o ÷ y_s)
	const result = times(xo!.a.value!, over(yo!.a.value!, ysIn));
	const relation = `${letter}₁V₁ = ${letter}₂V₂`;
	const g = (m: Measured, u: string) => `${guard(m.v, m.sf)} ${u}`;
	steps.push({
		title: `Solve for ${x.label}`,
		formula: `${relation}, so ${x.label} = ${xo!.label} × (${yo!.label} ÷ ${ys!.label})`,
		work: [
			`${x.label} = ${g(xo!.a.value!, xo!.unit!.text)} × (${g(yo!.a.value!, yo!.unit!.text)} ÷ ${g(ysIn, yo!.unit!.text)}) = ${g(result, xo!.unit!.text)}`,
		],
	});
	let answer = `${fmt(result)} ${xo!.unit!.text}`;
	let answerM = result;
	if (x.unit && x.unit.text !== xo!.unit!.text) {
		answerM = scale(result, xo!.unit!.f / x.unit.f);
		steps.push({ title: "Convert to the unit asked for", work: [`${x.label} = ${g(result, xo!.unit!.text)} = ${g(answerM, x.unit.text)}`] });
		answer = `${fmt(answerM)} ${x.unit.text}`;
	}

	// Concentrations and volumes in common units, to check the direction and give directions.
	const cv = (v: DilValue, m: Measured | null = v.a.value) => m!.v * (v === x ? (x.unit ?? xo!.unit)!.f : v.unit!.f);
	const conc1 = cv(c1, c1 === x ? answerM : c1.a.value);
	const conc2 = cv(c2, c2 === x ? answerM : c2.a.value);
	const answers = [`${x.label} = ${answer}`];
	if (conc2 > conc1 * (1 + 1e-9))
		issues.push({ line: null, message: `${c2.label} is more concentrated than ${c1.label}, so this is concentrating, not diluting. Check which values are 1 and 2`, level: "warning" });
	else if (!x.conc) {
		const v1 = get(false, 1)!;
		const v2 = get(false, 2)!;
		const v1Text = v1 === x ? answer : v1.typed;
		const v2Text = v2 === x ? answer : v2.typed;
		answers.push(`Measure ${v1Text} of the ${c1.typed} solution and add solvent up to a total volume of ${v2Text}`);
		steps.push({
			title: "Make the solution",
			work: [`Dilute ${v1Text} to ${v2Text}`],
			note: "Fill to the final volume rather than adding exactly V₂ − V₁ of solvent, because volumes don't always add exactly",
		});
	}
	const rows: FormulaRow[] = [c1, get(false, 1)!, c2, get(false, 2)!].map((v) => ({ label: v.label, value: v === x ? answer : v.typed, source: v === x ? "calculated" : "given" }));
	return {
		result: {
			title: "Dilution",
			relation,
			rows,
			explanation: {
				given: values.filter((v) => !v.a.unknown).map((v) => `${v.label} = ${v.typed}`),
				steps,
				answers,
				sigFigs: sigFigNote(leastOf([xo!, yo!, ys!].map((v) => ({ label: v.label, text: v.typed, sf: v.a.value!.sf })))),
			},
		},
		issues,
	};
}

// ---------------------------------------------------------------------------
// Preparing a solution
// ---------------------------------------------------------------------------

const CONC_TEXT = String.raw`M|mM|mol/L|%(?:\s*\(?\s*(?:w/w|m/m|w/v|m/v|v/v)\s*\)?)?`;
const PREP_RE = new RegExp(String.raw`^\s*(?:make|prepare)\s+(${NUM})\s*(\S+)\s+(?:of\s+)?(?:a\s+)?(${NUM})\s*(${CONC_TEXT})\s+(.+?)(?:\s+(?:solution\s+)?from\s+(?:an?\s+|the\s+)?(${NUM})\s*(${CONC_TEXT})(?:\s+stock)?(?:\s+solution)?)?\s*$`, "i");
const PREP_START = /^\s*(?:make|prepare)\s+[\d.]/i;

export const prepareBlock: BlockType<FormulaResult> = {
	id: "prepare",
	detect(lines) {
		const content = lines.filter((l) => !isBlank(l));
		return content.length === 1 && PREP_START.test(content[0]);
	},
	run(lines) {
		const line = lines.findIndex((l) => !isBlank(l));
		try {
			return { result: prepare(lines[line]), issues: [] };
		} catch (e) {
			return { result: null, issues: [{ line, message: msg(e), level: "error" }] };
		}
	},
};

function prepare(text: string): FormulaResult {
	const m = PREP_RE.exec(text);
	if (!m) throw new ChemError("Write it like: make 250.0 mL of 0.100 M NaCl (or add: from 6.00 M)");
	// The regex is case-insensitive for the words; molarity must still be a capital M.
	const [, amtText, amtUnitText, concText, concUnitText, solute, stockText, stockUnitText] = m;
	if (/^m$/.test(concUnitText) || /^m$/.test(stockUnitText ?? "")) throw new ChemError("Write molarity as a capital M (a lowercase m is molality)");
	const name = formatChem(solute.replace(/\s+solution$/i, "").trim());
	const amount = measured(amtText);
	const conc = measured(concText);
	if (amount.v <= 0 || conc.v <= 0) throw new ChemError("Amounts and concentrations must be greater than zero");
	let amtUnit;
	try {
		amtUnit = parseUnit(amtUnitText);
	} catch {
		throw new ChemError(`Unknown unit "${amtUnitText}"`);
	}
	const isVolume = hasDims(amtUnit, DIMS.volume);
	const isMass = hasDims(amtUnit, DIMS.mass);
	if (!isVolume && !isMass) throw new ChemError(`Give the amount to make as a volume (mL, L) or a mass (g)`);
	let cu = concUnit(concUnitText);
	const amountTyped = `${amtText} ${amtUnitText}`;
	const pctJoin = (num: string, unit: string) => `${num}${unit.trim().startsWith("%") ? "" : " "}${unit.trim()}`;
	const concTyped = pctJoin(concText, concUnitText);
	const steps: Step[] = [];
	const given = [`Make: ${amountTyped}`, `Concentration: ${concTyped} ${name}`];
	const rows: FormulaRow[] = [
		{ label: "Amount to make", value: amountTyped, source: "given" },
		{ label: "Concentration", value: `${concTyped} ${name}`, source: "given" },
	];
	const extra: string[] = [];
	if (/^%$/.test(concUnitText.trim()) && isVolume) {
		cu = { kind: "massvol", f: 10, text: "% (w/v)" };
		extra.push("A percentage of a volume is read as % (w/v): grams per 100 mL of solution. Write % (w/w) for a mass, or % (v/v) for a liquid.");
	}

	// From a stock solution: c_stock × V_stock = c × V.
	if (stockText) {
		const stock = measured(stockText);
		let su = concUnit(stockUnitText);
		if (/^%$/.test(stockUnitText.trim()) && isVolume) su = { kind: "massvol", f: 10, text: "% (w/v)" };
		if (su.kind !== cu.kind) throw new ChemError(`The stock and the solution need the same kind of concentration (${KIND_NAME[cu.kind]})`);
		// Mass fractions are conserved per gram of solution, not per millilitre.
		if (cu.kind === "massfrac" && !isMass)
			throw new ChemError(`${cu.text} is per gram of solution, so give a mass to make (like 500.0 g), or use % (w/v) for a volume`);
		if (cu.kind !== "massfrac" && !isVolume) throw new ChemError("Give the amount to make as a volume");
		const target = conc.v * cu.f;
		const stockC = stock.v * su.f;
		if (stockC <= target) throw new ChemError("The stock has to be more concentrated than the solution you're making");
		const concIn = scale(conc, cu.f / su.f);
		const vStock = times(amount, over(concIn, stock));
		const u = amtUnitText;
		const q = isVolume ? "V" : "m";
		steps.push({
			title: isVolume ? "Volume of stock" : "Mass of stock",
			formula: `c(stock) × ${q}(stock) = c × ${q}, so ${q}(stock) = ${q} × c ÷ c(stock)`,
			work: [`${q}(stock) = ${guard(amount.v, amount.sf)} ${u} × ${guard(concIn.v, concIn.sf)} ${su.text} ÷ ${guard(stock.v, stock.sf)} ${su.text} = ${guard(vStock.v, vStock.sf)} ${u}`],
		});
		const stockTyped = pctJoin(stockText, stockUnitText);
		given.push(`Stock: ${stockTyped}`);
		rows.push({ label: "Stock", value: stockTyped, source: "given" });
		rows.push({ label: isVolume ? "Stock to measure" : "Stock to weigh", value: `${fmt(vStock)} ${u}`, source: "calculated" });
		const how = isVolume ? `add water up to a total volume of ${amountTyped}` : `add water to a total mass of ${amountTyped}`;
		return {
			title: "Prepare from a stock solution",
			relation: isVolume ? "c(stock) × V(stock) = c × V" : "c(stock) × m(stock) = c × m",
			rows,
			explanation: {
				given,
				steps,
				answers: [`${isVolume ? "Measure" : "Weigh"} ${fmt(vStock)} ${u} of the ${stockTyped} stock and ${how}`],
				sigFigs: sigFigNote(leastOf([
					{ label: "amount", text: amountTyped, sf: amount.sf },
					{ label: "concentration", text: concTyped, sf: conc.sf },
					{ label: "stock", text: stockTyped, sf: stock.sf },
				])),
			},
		};
	}

	const least = leastOf([
		{ label: "amount", text: amountTyped, sf: amount.sf },
		{ label: "concentration", text: concTyped, sf: conc.sf },
	]);
	if (cu.kind === "molar") {
		if (!isVolume) throw new ChemError("Molarity is moles per litre of solution, so give a volume to make (like 250.0 mL)");
		const mm = molarMass(solute);
		const vL = scale(amount, amtUnit.f / 1e-3);
		const cM = scale(conc, cu.f / 1e3);
		const n = times(cM, vL);
		const mass = times(n, exactly(mm.total));
		const formula = formatChem(mm.formula);
		const parts = mm.breakdown.map((b) => (b.count === 1 ? `${b.mass}` : `${b.count}(${b.mass})`));
		steps.push(
			{ title: "Moles of solute", formula: "n = c × V", work: [`n = ${guard(cM.v, cM.sf)} mol/L × ${guard(vL.v, vL.sf)} L = ${guard(n.v, n.sf)} mol`] },
			{
				title: `Molar mass of ${formula}`,
				work: [`M = ${parts.length === 1 && mm.breakdown[0].count === 1 ? "" : `${parts.join(" + ")} = `}${exactMass(mm.total)} g/mol`],
				note: /[*·•]/.test(solute) ? "The molar mass includes the water of hydration, because that's what you weigh" : undefined,
			},
			{ title: "Mass to weigh", formula: "m = n × M", work: [`m = ${guard(n.v, n.sf)} mol × ${exactMass(mm.total)} g/mol = ${guard(mass.v, mass.sf)} g`] },
		);
		rows.push({ label: "Moles", value: `${fmt(n)} mol`, source: "calculated" }, { label: `Mass of ${formula}`, value: `${fmt(mass)} g`, source: "calculated" });
		return {
			title: "Prepare a solution",
			relation: "mass = molarity × volume × molar mass",
			rows,
			explanation: {
				given,
				steps,
				answers: [`Weigh ${fmt(mass)} g of ${formula}, dissolve it in less water than you need, then add water up to a total volume of ${amountTyped}`],
				sigFigs: sigFigNote(least, "Molar masses count as exact."),
			},
		};
	}
	if (cu.kind === "massvol") {
		if (!isVolume) throw new ChemError("A mass-per-volume concentration needs a volume to make");
		const vL = scale(amount, amtUnit.f / 1e-3);
		const gPerL = scale(conc, cu.f);
		const mass = times(gPerL, vL);
		steps.push({ title: "Mass of solute", formula: "m = (g per L) × V", work: [`m = ${guard(gPerL.v, gPerL.sf)} g/L × ${guard(vL.v, vL.sf)} L = ${guard(mass.v, mass.sf)} g`], note: extra[0] });
		rows.push({ label: `Mass of ${name}`, value: `${fmt(mass)} g`, source: "calculated" });
		return {
			title: "Prepare a solution",
			relation: "m = c × V",
			rows,
			explanation: { given, steps, answers: [`Dissolve ${fmt(mass)} g of ${name} in water and add water up to a total volume of ${amountTyped}`], sigFigs: sigFigNote(least) },
		};
	}
	if (cu.kind === "volfrac") {
		if (!isVolume) throw new ChemError("Volume percent needs a volume to make");
		const vSolute = scale(times(amount, conc), cu.f);
		steps.push({ title: "Volume of solute", formula: "V(solute) = % ÷ 100 × V", work: [`V = ${concText} ÷ 100 × ${amountTyped} = ${guard(vSolute.v, vSolute.sf)} ${amtUnitText}`] });
		rows.push({ label: `Volume of ${name}`, value: `${fmt(vSolute)} ${amtUnitText}`, source: "calculated" });
		return {
			title: "Prepare a solution",
			relation: "V(solute) = % × V ÷ 100",
			rows,
			explanation: { given, steps, answers: [`Measure ${fmt(vSolute)} ${amtUnitText} of ${name} and add water up to a total volume of ${amountTyped}`], sigFigs: sigFigNote(least) },
		};
	}
	// Mass fraction: % (w/w), ppm, ppb.
	if (!isMass) throw new ChemError(`For ${concUnitText} by mass, give the mass of solution to make (like 500.0 g), or write % (w/v) for a volume`);
	const mSolute = scale(times(amount, conc), cu.f);
	const mWater = minus(amount, mSolute);
	steps.push(
		{ title: "Mass of solute", formula: `m(solute) = fraction × m(solution)`, work: [`m = ${concTyped} × ${amountTyped} = ${guard(mSolute.v, mSolute.sf)} ${amtUnitText}`] },
		{ title: "Mass of water", formula: "m(water) = m(solution) − m(solute)", work: [`m = ${amountTyped} − ${guard(mSolute.v, mSolute.sf)} ${amtUnitText} = ${guard(mWater.v, isFinite(mWater.sf) ? mWater.sf : 6)} ${amtUnitText}`] },
	);
	rows.push({ label: `Mass of ${name}`, value: `${fmt(mSolute)} ${amtUnitText}`, source: "calculated" }, { label: "Mass of water", value: `${fmt(mWater)} ${amtUnitText}`, source: "calculated" });
	return {
		title: "Prepare a solution",
		relation: "m(solute) = fraction × m(solution)",
		rows,
		explanation: {
			given,
			steps,
			answers: [`Dissolve ${fmt(mSolute)} ${amtUnitText} of ${name} in ${fmt(mWater)} ${amtUnitText} of water`],
			sigFigs: sigFigNote(least, "The water's mass is a subtraction, so it keeps decimal places rather than sig figs."),
		},
	};
}

// ---------------------------------------------------------------------------
// Concentration from composition
// ---------------------------------------------------------------------------

const COMP_NAMES = ["solute", "solvent", "solution", "density"] as const;
type CompName = (typeof COMP_NAMES)[number];
const compName = (name: string): CompName | null => {
	const n = name.trim().toLowerCase().replace(/^solution\s+density$/, "density").replace(/^mass of |^volume of /, "");
	return (COMP_NAMES as readonly string[]).includes(n) ? (n as CompName) : null;
};

/** "water" is H₂O; other names are formulas. */
const formulaFor = (text: string) => (/^water$/i.test(text.trim()) ? "H2O" : text.trim());

export const concentrationBlock: BlockType<FormulaResult> = {
	id: "concentration",
	detect(lines) {
		const content = lines.filter((l) => !isBlank(l));
		const names = content.map((l) => splitAssignment(l));
		if (!names.every((a) => a !== null && compName(a.name) !== null)) return false;
		const set = new Set(names.map((a) => compName(a!.name)));
		// The solute has to be an amount ("5.00 g NaCl"), not just a word.
		const solute = names.find((a) => compName(a!.name) === "solute");
		return set.has("solute") && (set.has("solvent") || set.has("solution")) && /^[\d.]/.test(solute!.rhs);
	},
	run(lines) {
		const issues: BlockIssue[] = [];
		const got: Partial<Record<CompName, { a: Assignment; unitText: string; f: number; dims: "mass" | "volume" | "amount" | "density"; rest: string }>> = {};
		lines.forEach((text, i) => {
			if (isBlank(text)) return;
			try {
				const a = readAssignment(i, text)!;
				const n = compName(a.name)!;
				if (a.unknown) throw new ChemError("This block works out every concentration it can, so no ? is needed");
				if (got[n]) throw new ChemError(`${n} is given more than once`);
				if (a.value!.v <= 0) throw new ChemError(`The ${n} amount must be greater than zero`);
				const { unitText, unit, rest } = unitAndRest(a.rest, (u) =>
					n === "density" ? hasDims(u, DIMS.massPerVolume) : [DIMS.mass, DIMS.volume, DIMS.amount].some((d) => hasDims(u, d)),
				);
				const dims = hasDims(unit, DIMS.mass) ? "mass" : hasDims(unit, DIMS.volume) ? "volume" : hasDims(unit, DIMS.amount) ? "amount" : hasDims(unit, DIMS.massPerVolume) ? "density" : null;
				if (n === "density" && dims !== "density") throw new ChemError("Give the density as mass per volume, like 1.04 g/mL");
				if (n !== "density" && (dims === null || dims === "density")) throw new ChemError(`Give the ${n} as a mass, volume or amount`);
				if (n === "solvent" && dims === "volume")
					throw new ChemError("Give the solvent as a mass, like 100.0 g water. Molality needs the solvent's mass, and Chem Notes doesn't assume a density");
				if (n === "solvent" && dims === "amount") throw new ChemError("Give the solvent as a mass, like 100.0 g water");
				if (n === "solution" && dims === "amount") throw new ChemError("Give the solution as a volume or a mass");
				if (n === "solution" && rest) throw new ChemError(`I don't understand "${rest}" after the unit`);
				got[n] = { a, unitText, f: unit.f, dims: dims!, rest };
			} catch (e) {
				issues.push({ line: i, message: msg(e), level: "error" });
			}
		});
		if (issues.length) return { result: null, issues };
		try {
			return composition(got);
		} catch (e) {
			return { result: null, issues: [{ line: null, message: msg(e), level: "error" }] };
		}
	},
};

function composition(got: Partial<Record<CompName, { a: Assignment; unitText: string; f: number; dims: string; rest: string }>>): { result: FormulaResult; issues: BlockIssue[] } {
	const issues: BlockIssue[] = [];
	const steps: Step[] = [];
	const rows: FormulaRow[] = [];
	const given: string[] = [];
	const typed = (n: CompName) => {
		const x = got[n]!;
		return `${x.a.numText} ${x.unitText}${x.rest ? " " + (n === "density" ? x.rest : formatChem(x.rest)) : ""}`;
	};
	for (const n of COMP_NAMES)
		if (got[n]) {
			given.push(`${cap(n)}: ${typed(n)}`);
			rows.push({ label: cap(n), value: typed(n), source: "given" });
		}
	const g = (m: Measured, u: string) => `${guard(m.v, m.sf)} ${u}`;
	const inUnit = (n: CompName, toF: number) => scale(got[n]!.a.value!, got[n]!.f / toF);

	// Solute: grams, moles, millilitres, whichever can be known.
	const so = got.solute!;
	let mSolute: Measured | null = null;
	let nSolute: Measured | null = null;
	let vSolute: Measured | null = null;
	const soluteName = so.rest ? formatChem(so.rest) : "solute";
	let mm: number | null = null;
	if (so.rest && so.dims !== "volume") {
		try {
			mm = molarMass(formulaFor(so.rest)).total;
		} catch (e) {
			issues.push({ line: so.a.line, message: `${msg(e)}. Moles can't be worked out without a formula`, level: "warning" });
		}
	}
	if (so.dims === "mass") {
		mSolute = inUnit("solute", 1e-3);
		if (mm !== null) {
			nSolute = scale(mSolute, 1 / mm);
			steps.push({ title: `Moles of ${soluteName}`, formula: "n = m ÷ M", work: [`n = ${g(mSolute, "g")} ÷ ${exactMass(mm)} g/mol = ${g(nSolute, "mol")}`] });
		}
	} else if (so.dims === "amount") {
		nSolute = inUnit("solute", 1);
		if (mm !== null) {
			mSolute = scale(nSolute, mm);
			steps.push({ title: `Mass of ${soluteName}`, formula: "m = n × M", work: [`m = ${g(nSolute, "mol")} × ${exactMass(mm)} g/mol = ${g(mSolute, "g")}`] });
		}
	} else vSolute = inUnit("solute", 1e-6);

	let mSolvent = got.solvent ? inUnit("solvent", 1e-3) : null;
	const d = got.density ? scale(got.density.a.value!, got.density.f / 1e3) : null; // g/mL
	let vSoln: Measured | null = got.solution?.dims === "volume" ? inUnit("solution", 1e-6) : null; // mL
	let mSoln: Measured | null = got.solution?.dims === "mass" ? inUnit("solution", 1e-3) : null; // g

	if (!mSoln && mSolute && mSolvent) {
		mSoln = plus(mSolute, mSolvent);
		steps.push({ title: "Mass of solution", formula: "m(solution) = m(solute) + m(solvent)", work: [`m = ${g(mSolute, "g")} + ${g(mSolvent, "g")} = ${g(mSoln, "g")}`] });
	}
	if (!mSoln && vSoln && d) {
		mSoln = times(vSoln, d);
		steps.push({ title: "Mass of solution", formula: "m = V × density", work: [`m = ${g(vSoln, "mL")} × ${g(d, "g/mL")} = ${g(mSoln, "g")}`] });
	}
	if (!vSoln && mSoln && d) {
		vSoln = over(mSoln, d);
		steps.push({ title: "Volume of solution", formula: "V = m ÷ density", work: [`V = ${g(mSoln, "g")} ÷ ${g(d, "g/mL")} = ${g(vSoln, "mL")}`] });
	}
	if (!mSolvent && mSoln && mSolute) {
		mSolvent = minus(mSoln, mSolute);
		if (mSolvent.v <= 0) throw new ChemError("The solute's mass is more than the solution's mass. Check the amounts");
		steps.push({ title: "Mass of solvent", formula: "m(solvent) = m(solution) − m(solute)", work: [`m = ${g(mSoln, "g")} − ${g(mSolute, "g")} = ${g(mSolvent, "g")}`] });
	}

	const answers: string[] = [];
	const result = (label: string, m: Measured, unit: string) => {
		const text = `${fmt(m)}${unit.startsWith("%") ? "" : " "}${unit}`.trimEnd();
		answers.push(`${label}: ${text}`);
		rows.push({ label, value: text, source: "calculated" });
	};
	if (nSolute && vSoln) {
		const c = over(nSolute, scale(vSoln, 1e-3));
		steps.push({ title: "Molarity", formula: "molarity = mol solute ÷ L solution", work: [`M = ${g(nSolute, "mol")} ÷ ${g(scale(vSoln, 1e-3), "L")} = ${g(c, "M")}`] });
		result("Molarity", c, "M");
	}
	if (nSolute && mSolvent) {
		const b = over(nSolute, scale(mSolvent, 1e-3));
		steps.push({ title: "Molality", formula: "molality = mol solute ÷ kg solvent", work: [`molality = ${g(nSolute, "mol")} ÷ ${g(scale(mSolvent, 1e-3), "kg")} = ${g(b, "mol/kg")}`] });
		result("Molality", b, "mol/kg");
	}
	if (mSolute && mSoln) {
		const frac = over(mSolute, mSoln);
		const pct = scale(frac, 100);
		steps.push({ title: "Mass percent", formula: "mass % = m(solute) ÷ m(solution) × 100", work: [`${g(mSolute, "g")} ÷ ${g(mSoln, "g")} × 100 = ${guard(pct.v, pct.sf)}%`] });
		result("Mass percent", pct, "%");
		if (frac.v < 0.01) {
			const ppm = scale(frac, 1e6);
			steps.push({ title: "Parts per million", formula: "ppm = m(solute) ÷ m(solution) × 10⁶", work: [`${guard(frac.v, frac.sf)} × 10⁶ = ${g(ppm, "ppm")}`] });
			result("ppm (by mass)", ppm, "ppm");
			if (ppm.v < 1) result("ppb (by mass)", scale(frac, 1e9), "ppb");
		}
	} else if (mSolute && vSoln) {
		const mgPerL = over(scale(mSolute, 1e3), scale(vSoln, 1e-3));
		steps.push({
			title: "Parts per million (approximate)",
			formula: "ppm ≈ mg solute ÷ L solution",
			work: [`${g(scale(mSolute, 1e3), "mg")} ÷ ${g(scale(vSoln, 1e-3), "L")} = ${g(mgPerL, "mg/L")}`],
			note: "This assumes a dilute water solution, whose density is close to 1.00 g/mL. Give the density for an exact value",
		});
		result("ppm (≈ mg/L)", mgPerL, "ppm");
		issues.push({ line: null, message: "ppm is approximated as mg/L, which assumes a dilute water solution. Add a density line for an exact value", level: "warning" });
		if (mgPerL.v > 1e4) issues.push({ line: null, message: "This solution isn't dilute, so mg/L is a poor estimate of ppm", level: "warning" });
	}
	if (vSolute && vSoln) {
		const pct = scale(over(vSolute, vSoln), 100);
		steps.push({ title: "Volume percent", formula: "volume % = V(solute) ÷ V(solution) × 100", work: [`${g(vSolute, "mL")} ÷ ${g(vSoln, "mL")} × 100 = ${guard(pct.v, pct.sf)}%`] });
		result("Volume percent", pct, "% (v/v)");
	}
	const solventFormula = got.solvent?.rest ? formulaFor(got.solvent.rest) : null;
	if (nSolute && mSolvent && solventFormula) {
		try {
			const mmSolv = molarMass(solventFormula).total;
			const nSolv = scale(mSolvent, 1 / mmSolv);
			const chi = over(nSolute, plus(nSolute, nSolv));
			steps.push({
				title: "Mole fraction of solute",
				formula: "χ = n(solute) ÷ [n(solute) + n(solvent)]",
				work: [`n(solvent) = ${g(mSolvent, "g")} ÷ ${exactMass(mmSolv)} g/mol = ${g(nSolv, "mol")}`, `χ = ${guard(nSolute.v, nSolute.sf)} ÷ (${guard(nSolute.v, nSolute.sf)} + ${guard(nSolv.v, nSolv.sf)}) = ${guard(chi.v, chi.sf)}`],
			});
			result("Mole fraction", chi, "");
		} catch {
			// Not a formula (e.g. "ethanol"): skip the mole fraction.
		}
	}
	if (!answers.length) {
		const need = !nSolute && so.dims !== "volume" ? "the solute's formula (like: solute = 5.00 g NaCl)" : "the solvent's mass or the solution's volume";
		throw new ChemError(`Not enough to work out a concentration. Add ${need}`);
	}
	if (nSolute && !vSoln && !got.density && got.solvent && !got.solution)
		issues.push({ line: null, message: "Add the solution's volume, or its density, to get the molarity too", level: "warning" });

	const sfs = (Object.keys(got) as CompName[]).map((n) => ({ label: n, text: typed(n), sf: got[n]!.a.value!.sf }));
	const least = leastOf(sfs);
	return {
		result: {
			title: "Concentration",
			relation: "from the solution's composition",
			rows,
			explanation: {
				given,
				steps,
				answers,
				sigFigs: least
					? `Each answer keeps the significant figures of the least precise value it uses (here at most ${plural(least.sf, "significant figure")}, from ${least.label} = ${least.text}). Sums and differences of masses keep decimal places. Molar masses count as exact.`
					: undefined,
			},
		},
		issues,
	};
}

const cap = (s: string) => s[0].toUpperCase() + s.slice(1);
