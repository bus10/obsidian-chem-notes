import { ChemError, Species, balance, formatChem, molarMass, parseSpecies } from "./chem";
import { Explanation, Step, exactMass, explanationMarkdown, guard } from "./steps";
import { Amount, StoichResult, formatSig, stoichiometry } from "./stoich";
import { literal, parseUnit } from "./units";

// Calculation blocks: a ```chem block that holds a reaction plus amounts becomes a
// worked calculation. Pure logic only; rendering lives in blockview.ts.
//
// Block types register here. Each one says whether it recognises a block and turns
// its text into a result. A block no type claims renders as formatted lines, the
// way every ```chem block did before.

export interface BlockIssue {
	/** 0-based line in the block, or null for the block as a whole. */
	line: number | null;
	message: string;
	/** "error" stops the calculation; "warning" doesn't. */
	level: "error" | "warning";
}

export interface BlockType<R> {
	id: string;
	/** Does this type handle the block? Cheap, no calculation. */
	detect(lines: string[]): boolean;
	run(lines: string[]): { result: R | null; issues: BlockIssue[] };
}

// ---------------------------------------------------------------------------
// Stoichiometry block
// ---------------------------------------------------------------------------

/** "H2 = 5 g", "actual H2O = 30.1 g", "O2 = 1.5 × 10^-2 mol" */
const AMOUNT_RE =
	/^\s*(actual\s+)?(\S+(?:\s*\(\s*(?:s|l|g|aq)\s*\))?)\s*=\s*((?:\d+\.?\d*|\.\d+)(?:\s*[eE][+-]?\d+|\s*[x×*·]\s*10\s*(?:\^\s*[+-−]?\d+|[⁺⁻]?[⁰¹²³⁴⁵⁶⁷⁸⁹]+))?)\s*(\S+)\s*$/i;
const ARROW_RE = /<=>|<->|-->|->|⇌|↔|→|⟶/;

export const isAmountLine = (line: string) => AMOUNT_RE.test(line);
const isBlank = (line: string) => !line.trim() || /^\s*(%%|\/\/)/.test(line);

export interface StoichBlockRow {
	label: string;
	coefficient: number;
	isReactant: boolean;
	molarMass: number | null;
	/** As the user typed it, e.g. "5 g". */
	given: string | null;
	/** What the given amount was converted to. */
	givenUnit: "g" | "mol" | null;
	givenMol: number | null;
	changeMol: number;
	changeG: number | null;
	leftoverMol: number | null;
	leftoverG: number | null;
	limiting: boolean;
}

export interface StoichBlockResult {
	equation: string;
	/** True when the equation as typed had different (or no) coefficients. */
	coefficientsAdded: boolean;
	rows: StoichBlockRow[];
	sigFigs: number;
	limiting: string | null;
	/** Reactants left over, by label. */
	excess: string[];
	percentYield: { label: string; actual: string; actualG: number; theoreticalG: number; percent: number; sigFigs: number } | null;
	explanation: Explanation;
	notes: string[];
}

interface ParsedAmount {
	line: number;
	species: string;
	actual: boolean;
	/** Value in g or mol, kept unrounded. */
	value: number;
	unit: "g" | "mol";
	sf: number;
	typed: string;
}

function readAmount(line: number, text: string): ParsedAmount {
	const m = AMOUNT_RE.exec(text);
	if (!m) throw new ChemError("Write an amount like: H2 = 5.0 g");
	const [, actual, species, num, unitText] = m;
	const lit = literal(num);
	let unit;
	try {
		unit = parseUnit(unitText);
	} catch {
		throw new NotAnAmount(`unknown unit "${unitText}" (use g, mg, kg, mol or mmol)`);
	}
	const isMass = unit.d.every((x, i) => x === (i === 1 ? 1 : 0));
	const isMol = unit.d.every((x, i) => x === (i === 4 ? 1 : 0));
	if (!isMass && !isMol) throw new NotAnAmount(`"${unitText}" isn't a mass or an amount (use g, mg, kg, mol or mmol)`);
	if (lit.v <= 0) throw new ChemError("Amounts must be greater than zero");
	return {
		line,
		species: species.trim(),
		actual: Boolean(actual),
		value: isMass ? (lit.v * unit.f) / 1e-3 : lit.v * unit.f,
		unit: isMass ? "g" : "mol",
		sf: lit.sf,
		typed: `${num.trim()} ${unitText}`,
	};
}

class NotAnAmount extends ChemError {}

function readable(line: number, text: string): boolean {
	try {
		readAmount(line, text);
		return true;
	} catch (e) {
		return !(e instanceof NotAnAmount);
	}
}

const reading = (sp: Species) => JSON.stringify([Object.entries(sp.atoms).sort(), sp.charge]);

/** Coefficients as typed ("2H2 + O2 -> 2H2O" -> [2, 1, 2]), or null if none were typed. */
function typedCoefficients(equation: string): number[] | null {
	const m = ARROW_RE.exec(equation) ?? /\s=\s/.exec(equation);
	if (!m) return null;
	const sides = [equation.slice(0, m.index), equation.slice(m.index + m[0].length)];
	const terms = sides.flatMap((side) => side.split(/\s+\+\s+/).map((t) => t.trim()).filter(Boolean));
	const coeffs = terms.map((t) => /^(\d+)\s*(?=[A-Za-z([])/.exec(t)?.[1]);
	if (coeffs.every((c) => c === undefined)) return null;
	return coeffs.map((c) => (c === undefined ? 1 : parseInt(c, 10)));
}

export const stoichBlock: BlockType<StoichBlockResult> = {
	id: "stoichiometry",
	detect(lines) {
		const content = lines.filter((l) => !isBlank(l));
		// Needs a reaction and at least one mass or mole amount; "ΔH = 571.6 kJ" alone doesn't count.
		return content.some((l) => !isAmountLine(l) && ARROW_RE.test(l)) && content.some((l, i) => isAmountLine(l) && readable(i, l));
	},
	run(lines) {
		const issues: BlockIssue[] = [];
		let eqLine = -1;
		const amounts: ParsedAmount[] = [];
		const others: number[] = [];
		lines.forEach((text, i) => {
			if (isBlank(text)) return;
			if (isAmountLine(text)) {
				try {
					amounts.push(readAmount(i, text));
				} catch (e) {
					// Other quantities ("ΔH = 571.6 kJ") are notes, not part of the stoichiometry.
					if (e instanceof NotAnAmount) issues.push({ line: i, message: `Not used in the calculation: ${msg(e)}`, level: "warning" });
					else issues.push({ line: i, message: msg(e), level: "error" });
				}
			} else if (ARROW_RE.test(text) && eqLine === -1) {
				eqLine = i;
			} else {
				others.push(i);
			}
		});
		if (eqLine === -1) return { result: null, issues: [{ line: null, message: "Add a reaction line, like: 2H2 + O2 -> 2H2O", level: "error" }, ...issues] };

		const equation = lines[eqLine].trim();
		let bal;
		try {
			bal = balance(equation);
		} catch (e) {
			return { result: null, issues: [{ line: eqLine, message: msg(e), level: "error" }, ...issues] };
		}
		const labels = bal.species.map((s) => formatChem(s.raw));
		const keys = bal.species.map(reading);

		// A line that assigns something to a species in the equation but isn't a valid
		// amount ("H2 = -2.00 g") stops the calculation rather than being skipped.
		for (const i of others) {
			const lhs = /^\s*(?:actual\s+)?(.+?)\s*=/.exec(lines[i])?.[1];
			let known = false;
			try {
				known = lhs !== undefined && keys.includes(reading(parseSpecies(lhs)));
			} catch {
				known = false;
			}
			issues.push(
				known
					? { line: i, message: "Write the amount as a positive number and a unit, like: H2 = 2.00 g", level: "error" }
					: { line: i, message: "Not part of the calculation. Use one reaction line and lines like: H2 = 5.0 g", level: "warning" },
			);
		}
		/** Index of the species an amount line names; a state such as (g) picks between same-formula species. */
		const findSpecies = (text: string): number => {
			const sp = parseSpecies(text);
			const matches = keys.flatMap((k, i) => (k === reading(sp) ? [i] : []));
			if (matches.length <= 1) return matches[0] ?? -1;
			const byState = matches.filter((i) => bal.species[i].state.toLowerCase() === sp.state.toLowerCase());
			if (byState.length === 1) return byState[0];
			throw new ChemError(`${formatChem(text)} appears more than once in the equation; add its state, like ${formatChem(sp.formula)}(g)`);
		};

		// Match each amount line to a species in the equation.
		const givenAt: Record<number, ParsedAmount> = {};
		let actual: { index: number; amount: ParsedAmount } | null = null;
		for (const a of amounts) {
			let idx = -1;
			try {
				idx = findSpecies(a.species);
			} catch (e) {
				issues.push({ line: a.line, message: msg(e), level: "error" });
				continue;
			}
			if (idx === -1) {
				issues.push({ line: a.line, message: `${formatChem(a.species)} isn't in the equation`, level: "error" });
				continue;
			}
			if (a.actual) {
				if (idx < bal.reactantCount) issues.push({ line: a.line, message: "An actual yield is for a product", level: "error" });
				else if (actual) issues.push({ line: a.line, message: "Give one actual yield", level: "error" });
				else actual = { index: idx, amount: a };
				continue;
			}
			if (givenAt[idx]) {
				issues.push({ line: a.line, message: `${labels[idx]} has more than one amount`, level: "error" });
				continue;
			}
			givenAt[idx] = a;
		}
		if (issues.some((x) => x.level === "error")) return { result: null, issues };
		if (!Object.keys(givenAt).length)
			return { result: null, issues: [...issues, { line: null, message: "Give an amount for at least one reactant, like: H2 = 5.0 g", level: "error" }] };

		// stoichiometry() gets the amounts unrounded; sig figs are tracked here from the text as typed.
		const given: Record<number, Amount> = {};
		for (const [k, a] of Object.entries(givenAt)) given[Number(k)] = { value: a.value.toExponential(16).replace("e+", "e"), unit: a.unit };
		let r: StoichResult;
		try {
			r = stoichiometry(equation, given);
		} catch (e) {
			return { result: null, issues: [...issues, { line: null, message: msg(e), level: "error" }] };
		}
		// Sig figs come from the amounts as typed.
		const sf = Math.min(...amounts.filter((a) => !a.actual).map((a) => a.sf));

		const typedCo = typedCoefficients(equation);
		const coefficientsAdded = typedCo === null || typedCo.some((c, i) => c !== bal.coefficients[i]);
		if (typedCo && coefficientsAdded)
			issues.push({ line: eqLine, message: `This equation isn't balanced as written. Using ${bal.text}`, level: "warning" });
		for (const n of bal.notes) issues.push({ line: eqLine, message: n, level: "warning" });

		const rows: StoichBlockRow[] = r.rows.map((row, i) => ({
			label: labels[i],
			coefficient: row.coefficient,
			isReactant: row.isReactant,
			molarMass: row.molarMass,
			given: givenAt[i]?.typed ?? null,
			givenUnit: givenAt[i]?.unit ?? null,
			givenMol: row.givenMol,
			changeMol: row.changeMol,
			changeG: row.changeG,
			leftoverMol: row.leftoverMol,
			leftoverG: row.leftoverG,
			limiting: row.limiting,
		}));
		const excess = rows.filter((x) => x.isReactant && x.leftoverMol !== null && x.leftoverMol > 0).map((x) => x.label);

		let percentYield: StoichBlockResult["percentYield"] = null;
		if (actual) {
			const row = rows[actual.index];
			const a = actual.amount;
			const actualG = a.unit === "g" ? a.value : row.molarMass === null ? null : a.value * row.molarMass;
			if (actualG === null || row.changeG === null) issues.push({ line: a.line, message: "Percent yield needs a mass", level: "warning" });
			else {
				const ysf = Math.min(sf, a.sf);
				percentYield = { label: row.label, actual: a.typed, actualG, theoreticalG: row.changeG, percent: (actualG / row.changeG) * 100, sigFigs: ysf };
				if (percentYield.percent > 100)
					issues.push({ line: a.line, message: "The actual yield is more than the theoretical yield. Check the amounts (a wet or impure product can do this)", level: "warning" });
			}
		}

		const result: StoichBlockResult = {
			equation: bal.text,
			coefficientsAdded,
			rows,
			sigFigs: sf,
			limiting: r.limiting,
			excess,
			percentYield,
			explanation: explain(bal.text, rows, sf, r.limiting, percentYield),
			notes: bal.notes,
		};
		return { result, issues };
	},
};

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------------------------------------------------------------------------
// Worked steps
// ---------------------------------------------------------------------------

function explain(
	equation: string,
	rows: StoichBlockRow[],
	sf: number,
	limiting: string | null,
	py: StoichBlockResult["percentYield"],
): Explanation {
	const g = (x: number) => guard(x, sf);
	const R = (x: number) => formatSig(x, sf);
	const given = rows.filter((r) => r.given).map((r) => `${r.label}: ${r.given}`);
	if (py) given.push(`Actual yield of ${py.label}: ${py.actual}`);
	const steps: Step[] = [{ title: "Balance the equation", work: [equation] }];

	const massRows = rows.filter((r) => r.molarMass !== null && (r.given || !r.isReactant || r.leftoverMol));
	if (massRows.length)
		steps.push({
			title: "Molar masses",
			formula: "M = sum of (atoms × atomic mass)",
			work: massRows.map((r) => {
				const mm = molarMass(r.label);
				const parts = mm.breakdown.map((b) => (b.count === 1 ? `${b.mass}` : `${b.count}(${b.mass})`));
				const sum = parts.length === 1 && mm.breakdown[0].count === 1 ? "" : `${parts.join(" + ")} = `;
				return `M(${r.label}) = ${sum}${exactMass(mm.total)} g/mol`;
			}),
		});

	const givenRows = rows.filter((r) => r.given);
	steps.push({
		title: "Convert to moles",
		formula: "n = m ÷ M",
		work: givenRows.map((r) =>
			r.givenUnit === "mol" || r.molarMass === null
				? `n(${r.label}) = ${r.given}${/^\S+ mol$/.test(r.given!) ? "" : ` = ${g(r.givenMol!)} mol`} (given)`
				: `n(${r.label}) = ${/^\S+ g$/.test(r.given!) ? r.given : `${r.given} = ${g(r.givenMol! * r.molarMass)} g`} ÷ ${exactMass(r.molarMass)} g/mol = ${g(r.givenMol!)} mol`,
		),
	});

	const reactants = givenRows.filter((r) => r.isReactant);
	const extent = Math.min(...rows.map((r) => r.changeMol / r.coefficient));
	if (reactants.length > 1) {
		steps.push({
			title: "Find the limiting reactant",
			formula: "moles ÷ coefficient for each reactant; the smallest runs out first",
			work: reactants.map((r) => `${r.label}: ${g(r.givenMol!)} ÷ ${r.coefficient} = ${g(r.givenMol! / r.coefficient)}`),
			note: limiting ? `${limiting} gives the smallest value, so it's the limiting reactant` : "The reactants are in exact proportion, so neither is left over",
		});
	}

	const limitRow = rows.find((r) => r.limiting) ?? givenRows[0];
	const products = rows.filter((r) => !r.isReactant);
	steps.push({
		title: givenRows.every((r) => !r.isReactant) ? "Work back to the reactants" : "Theoretical yield",
		formula: givenRows.every((r) => !r.isReactant)
			? "n(X) = n(given) × coefficient(X) ÷ coefficient(given); m = n × M"
			: "n(product) = n(limiting) × coefficient(product) ÷ coefficient(limiting); m = n × M",
		work: rows
			.filter((r) => r !== limitRow && (!r.isReactant || !r.given))
			.map((r) => {
				const mol = `n(${r.label}) = ${g(limitRow.givenMol ?? extent * limitRow.coefficient)} × ${r.coefficient} ÷ ${limitRow.coefficient} = ${g(r.changeMol)} mol`;
				return r.changeG === null ? mol : `${mol}; m = ${g(r.changeMol)} mol × ${exactMass(r.molarMass!)} g/mol = ${g(r.changeG)} g`;
			}),
	});

	const leftovers = rows.filter((r) => r.isReactant && r.leftoverMol !== null && r.leftoverMol > 0);
	if (leftovers.length)
		steps.push({
			title: "Excess reactant left over",
			formula: "left over = given − used; used = n(limiting) × coefficient ÷ coefficient(limiting)",
			work: leftovers.map((r) => {
				const s = `${r.label}: ${g(r.givenMol!)} − ${g(r.changeMol)} = ${g(r.leftoverMol!)} mol`;
				return r.leftoverG === null ? s : `${s} = ${g(r.leftoverG)} g`;
			}),
		});

	if (py)
		steps.push({
			title: "Percent yield",
			formula: "percent yield = actual ÷ theoretical × 100%",
			work: [
				...(/^\S+ g$/.test(py.actual) ? [] : [`actual = ${py.actual} = ${g(py.actualG)} g`]),
				`${/^\S+ g$/.test(py.actual) ? py.actual : `${g(py.actualG)} g`} ÷ ${g(py.theoreticalG)} g × 100% = ${guard(py.percent, py.sigFigs)}%`,
			],
		});

	const answers: string[] = [];
	const amount = (r: StoichBlockRow) => (r.changeG === null ? `${R(r.changeMol)} mol` : `${R(r.changeG)} g (${R(r.changeMol)} mol)`);
	if (limiting) answers.push(`Limiting reactant: ${limiting}`);
	if (givenRows.every((r) => !r.isReactant)) {
		for (const r of rows.filter((x) => x.isReactant)) answers.push(`${r.label} needed: ${amount(r)}`);
		for (const p of products.filter((x) => !x.given)) answers.push(`${p.label} also formed: ${amount(p)}`);
	} else for (const p of products) answers.push(`Theoretical yield of ${p.label}: ${amount(p)}`);
	for (const r of leftovers) answers.push(`${r.label} left over: ${r.leftoverG === null ? `${R(r.leftoverMol!)} mol` : `${R(r.leftoverG)} g`}`);
	if (py) answers.push(`Percent yield: ${formatSig(py.percent, py.sigFigs)}%`);

	const least = givenRows.find((r) => r.given && sigFigsOf(r.given) === sf) ?? givenRows[0];
	return {
		given,
		steps,
		answers,
		sigFigs:
			`The least precise amount given (${least.label}: ${least.given}) has ${sf} significant figure${sf === 1 ? "" : "s"}, so the answers are rounded to ${sf}. ` +
			"Molar masses and coefficients count as exact, and nothing is rounded until the final answer.",
	};
}

const sigFigsOf = (typed: string) => literal(typed.split(" ")[0]).sf;

// ---------------------------------------------------------------------------
// Registry
// ---------------------------------------------------------------------------

/** Every calculation block type, in the order they're tried. */
export const BLOCK_TYPES: BlockType<unknown>[] = [stoichBlock];

export function detectBlockType(source: string): BlockType<unknown> | null {
	const lines = splitLines(source);
	return BLOCK_TYPES.find((t) => t.detect(lines)) ?? null;
}

export const splitLines = (source: string) => source.replace(/\r/g, "").replace(/\n$/, "").split("\n");

/** The whole block result as Markdown: summary table, answers and worked steps. */
export function stoichBlockMarkdown(r: StoichBlockResult): string {
	const f = (x: number | null) => (x === null ? "–" : formatSig(x, r.sigFigs));
	const lines = [
		`**${r.equation}**`,
		"",
		"| Substance | Molar mass (g/mol) | Given | Moles | Reacts / forms | Left over |",
		"|---|---|---|---|---|---|",
	];
	for (const row of r.rows) {
		const name = row.label + (row.limiting ? " (limiting)" : "");
		const change = row.changeG === null ? `${f(row.changeMol)} mol` : `${f(row.changeG)} g`;
		const left = row.leftoverMol === null ? "" : row.leftoverG === null ? `${f(row.leftoverMol)} mol` : `${f(row.leftoverG)} g`;
		lines.push(
			`| ${name} | ${row.molarMass === null ? "–" : exactMass(row.molarMass)} | ${row.given ?? ""} | ${row.givenMol === null ? "" : f(row.givenMol)} | ${change} | ${left} |`,
		);
	}
	lines.push("", explanationMarkdown(r.explanation));
	return lines.join("\n");
}
