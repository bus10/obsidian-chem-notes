import { ATOMIC_MASS, ELEMENT_BY_SYMBOL } from "./elements";

// ---------------------------------------------------------------------------
// Unicode sub/superscript maps
// ---------------------------------------------------------------------------

const SUB_DIGITS = "₀₁₂₃₄₅₆₇₈₉";
const SUP_DIGITS = "⁰¹²³⁴⁵⁶⁷⁸⁹";

export const SUB: Record<string, string> = {
	"+": "₊", "-": "₋", "=": "₌", "(": "₍", ")": "₎",
	a: "ₐ", e: "ₑ", o: "ₒ", x: "ₓ", h: "ₕ", k: "ₖ", l: "ₗ", m: "ₘ", n: "ₙ", p: "ₚ",
	s: "ₛ", t: "ₜ", i: "ᵢ", r: "ᵣ", u: "ᵤ", v: "ᵥ", j: "ⱼ",
};
export const SUP: Record<string, string> = {
	"+": "⁺", "-": "⁻", "=": "⁼", "(": "⁽", ")": "⁾", n: "ⁿ", i: "ⁱ",
	a: "ᵃ", b: "ᵇ", c: "ᶜ", d: "ᵈ", e: "ᵉ", f: "ᶠ", g: "ᵍ", h: "ʰ", j: "ʲ", k: "ᵏ",
	l: "ˡ", m: "ᵐ", o: "ᵒ", p: "ᵖ", r: "ʳ", s: "ˢ", t: "ᵗ", u: "ᵘ", v: "ᵛ", w: "ʷ",
	x: "ˣ", y: "ʸ", z: "ᶻ",
};
for (let d = 0; d < 10; d++) {
	SUB[String(d)] = SUB_DIGITS[d];
	SUP[String(d)] = SUP_DIGITS[d];
}
// "−" (U+2212 minus) is also accepted as a minus sign.
SUP["−"] = "⁻";
SUB["−"] = "₋";

const UNSUB: Record<string, string> = {};
const UNSUP: Record<string, string> = {};
for (const [k, v] of Object.entries(SUB)) if (k !== "−") UNSUB[v] = k;
for (const [k, v] of Object.entries(SUP)) if (k !== "−") UNSUP[v] = k;

export const isSubChar = (c: string) => c in UNSUB;
export const isSupChar = (c: string) => c in UNSUP;

/** Convert text to Unicode subscript (characters with no subscript form are kept). */
export function toSub(s: string): string {
	return [...s].map((c) => SUB[c] ?? c).join("");
}
/** Convert text to Unicode superscript (characters with no superscript form are kept). */
export function toSup(s: string): string {
	return [...s].map((c) => SUP[c] ?? c).join("");
}
export function fromSub(s: string): string {
	return [...s].map((c) => UNSUB[c] ?? c).join("");
}
export function fromSup(s: string): string {
	return [...s].map((c) => UNSUP[c] ?? c).join("");
}

// ---------------------------------------------------------------------------
// Arrows and symbols
// ---------------------------------------------------------------------------

export const ARROWS: [string, string][] = [
	["<=>", "⇌"],
	["<->", "↔"],
	["-->", "→"],
	["->", "→"],
	["<-", "←"],
];

// ---------------------------------------------------------------------------
// Plain text ("Fe2(SO4)3 + Cu^2+ -> ...") -> nicely formatted Unicode
// ---------------------------------------------------------------------------

const SUB_TRIGGER = /[A-Za-z)\]]/; // a digit after one of these is a subscript

/**
 * Format a chunk of chemistry written in plain ASCII:
 *  - digits after an element / closing bracket become subscripts   H2SO4  -> H₂SO₄
 *  - "^" starts a superscript charge or exponent                     Fe^3+  -> Fe³⁺
 *  - a bare + or - at the end of a species is a charge               Na+ Cl- -> Na⁺ Cl⁻
 *  - arrows                                                          -> <=>  -> → ⇌
 *  - "*" between formula parts is a hydrate dot                       CuSO4*5H2O -> CuSO₄·5H₂O
 * Leading coefficients ("2H2O") and states ("(aq)") are left alone.
 */
export function formatChem(input: string): string {
	let s = input;
	for (const [from, to] of ARROWS) s = s.split(from).join(to);

	let out = "";
	let i = 0;
	const prev = () => out[out.length - 1] ?? "";
	while (i < s.length) {
		const c = s[i];

		// Superscript: ^ followed by digits/sign, or ^{...}
		if (c === "^") {
			if (s[i + 1] === "{") {
				const end = s.indexOf("}", i + 2);
				if (end !== -1) {
					out += toSup(s.slice(i + 2, end));
					i = end + 1;
					continue;
				}
			}
			const m = /^([+\-−][0-9]+|[0-9]*[+\-−]?)/.exec(s.slice(i + 1));
			if (m && m[0].length) {
				out += toSup(m[0]);
				i += 1 + m[0].length;
				continue;
			}
		}

		// Explicit subscript: _x or _{...}
		if (c === "_") {
			if (s[i + 1] === "{") {
				const end = s.indexOf("}", i + 2);
				if (end !== -1) {
					out += toSub(s.slice(i + 2, end));
					i = end + 1;
					continue;
				}
			}
			const next = s[i + 1];
			if (next && SUB[next]) {
				out += SUB[next];
				i += 2;
				continue;
			}
		}

		// Digits after an element or bracket -> subscript
		if (/[0-9]/.test(c)) {
			const p = prev();
			if (SUB_TRIGGER.test(p) || isSubChar(p)) {
				// Don't subscript the "2" of a state like "(aq)2" - not a concern - but do
				// skip when previous letter is part of a word (e.g. "Problem 3" has a space,
				// so it's fine). Words like "mp3" are rare in chemistry notes.
				out += SUB[c];
				i++;
				continue;
			}
		}

		// Bare charge: + or - right after a formula, followed by whitespace/end/punct.
		if ((c === "+" || c === "-" || c === "−") && out.length) {
			const p = prev();
			const next = s[i + 1] ?? "";
			const formulaEnd = /[A-Za-z)\]]/.test(p) || isSubChar(p) || isSupChar(p);
			const endsToken =
				next === "" || /[\s,;.)\]]/.test(next) || /^\((s|l|g|aq)\)/.test(s.slice(i + 1));
			// Exclude a state like "(aq)-" (nonsense) and word hyphens like "acid-base"
			// (those are followed by a letter, so endsToken is false).
			if (formulaEnd && endsToken && !/\((s|l|g|aq)\)$/.test(out)) {
				out = chargeDigitsToSup(out, c) + SUP[c];
				i++;
				continue;
			}
		}

		// Hydrate dot
		if (c === "*" && /[A-Za-z0-9)\]₀-₉]/.test(prev()) && /[0-9A-Z(]/.test(s[i + 1] ?? "")) {
			out += "·";
			i++;
			continue;
		}

		out += c;
		i++;
	}
	return out;
}

/**
 * How many subscript digits at the end of formatted text are really a charge, if a
 * bare + or − comes next: "Fe₂" -> 1 (Fe²⁺), "SO₄₂" -> 1 (SO₄²⁻), "NH₄" -> 0 (NH₄⁺).
 * Uses readBareCharge so formatting, live typing and parsing agree.
 */
function chargeDigitCount(out: string, sign: string): number {
	const tok = /[A-Za-z()[\]₀-₉]+$/.exec(out);
	if (!tok || !/[₀-₉]$/.test(tok[0])) return 0;
	const ascii = fromSub(tok[0]);
	const r = readBareCharge(ascii + (sign === "+" ? "+" : "-"));
	return r ? Math.max(0, ascii.length - r.body.length) : 0;
}
const chargeDigitsToSup = (out: string, sign: string): string => {
	const k = chargeDigitCount(out, sign);
	return k ? out.slice(0, out.length - k) + toSup(fromSub(out.slice(-k))) : out;
};

/** Undo formatChem: Unicode back to plain, searchable ASCII (charges use ^). */
export function unformatChem(input: string): string {
	let out = "";
	let i = 0;
	const chars = [...input];
	while (i < chars.length) {
		const c = chars[i];
		if (isSubChar(c)) {
			out += UNSUB[c];
			i++;
			continue;
		}
		if (isSupChar(c)) {
			let run = "";
			while (i < chars.length && isSupChar(chars[i])) run += UNSUP[chars[i++]];
			out += "^" + run;
			continue;
		}
		if (c === "→") out += "->";
		else if (c === "⇌") out += "<=>";
		else if (c === "↔") out += "<->";
		else if (c === "←") out += "<-";
		else if (c === "·") out += "*";
		else out += c;
		i++;
	}
	return out;
}

// ---------------------------------------------------------------------------
// Bare charges: "Fe2+", "SO42-", "NH4+", "O2+"
// ---------------------------------------------------------------------------

/** Elements that form small molecules or molecular ions (O₂⁺, I₃⁻, N₃⁻, S₂²⁻). */
const MOLECULE_FORMERS = new Set(["H", "N", "O", "F", "Cl", "Br", "I", "S", "Se", "P", "C"]);

export interface BareCharge {
	/** The formula without its charge, e.g. "Fe" for "Fe2+". */
	body: string;
	charge: number;
	/** Set when another reading is plausible, with how to write that one. */
	note?: string;
}

/**
 * Read a charge written without "^" at the end of ASCII text, deciding whether the
 * digits before the sign are a subscript or the charge:
 *   Fe2+ -> Fe²⁺, Cu2+ -> Cu²⁺, O2- -> O²⁻ (oxide; noted), SO42- -> SO₄²⁻,
 *   Hg22+ -> Hg₂²⁺, O22- -> O₂²⁻, CO3 2- -> CO₃²⁻,
 *   NH4+ -> NH₄⁺, NO3- -> NO₃⁻, O2+ -> O₂⁺, H2+ -> H₂⁺, I3- -> I₃⁻.
 * Returns null when the text doesn't end in + or -, or uses "^".
 */
export function readBareCharge(text: string): BareCharge | null {
	if (text.includes("^")) return null;
	const m = /^(.*?)(\d*)([+-])$/.exec(text);
	if (!m) return null;
	const [, pre, digits, signChar] = m;
	const sign = signChar === "+" ? 1 : -1;
	const asCount = (): BareCharge => ({ body: pre + digits, charge: sign });
	const asCharge = (bodyDigits: string, n: string): BareCharge => ({ body: pre + bodyDigits, charge: sign * parseInt(n, 10) });
	if (!digits) return { body: pre, charge: sign };
	// "CO3 2-": a space before the digits means they're the charge.
	if (/\s$/.test(pre)) return { body: pre.trimEnd(), charge: sign * parseInt(digits, 10) };
	if (/^0/.test(digits)) return asCount();

	const el = /^[A-Z][a-z]?$/.test(pre) ? ELEMENT_BY_SYMBOL[pre] : undefined;
	if (el) {
		const n = parseInt(digits, 10);
		if (el.charges.includes(sign * n)) {
			const note = MOLECULE_FORMERS.has(pre) && n > 1
				? `Read ${pre}${digits}${signChar} as the ion ${formatChem(pre + "^" + n + signChar)}. For the ${formatChem(pre + digits + "^" + signChar)} molecular ion, write ${pre}${digits}^${signChar}.`
				: undefined;
			return { ...asCharge("", digits), note };
		}
		if (digits.length >= 2 && digits.slice(0, -1) !== "1" && digits.slice(-1) !== "0") return asCharge(digits.slice(0, -1), digits.slice(-1));
		if (MOLECULE_FORMERS.has(pre)) return asCount();
		return digits.length === 1 ? asCharge("", digits) : asCount();
	}
	// Polyatomic: a single digit is a subscript (NH4+, NO3-, MnO4-); with two or more
	// digits the last is the charge (SO42-, PO43-, Cr2O72-), except "1" counts never
	// written on their own (C12H22O11+) and a final 0 (C60-).
	if (digits.length >= 2 && digits.slice(0, -1) !== "1" && digits.slice(-1) !== "0") return asCharge(digits.slice(0, -1), digits.slice(-1));
	return asCount();
}

// ---------------------------------------------------------------------------
// Formula parsing
// ---------------------------------------------------------------------------

export interface Species {
	raw: string; // original text, minus coefficient
	formula: string; // ASCII formula, minus coefficient/state/charge
	state: string; // e.g. "(aq)" or ""
	charge: number;
	atoms: Record<string, number>;
	/** How an ambiguous bare charge (like O2-) was read, if it was. */
	note?: string;
}

export class ChemError extends Error {}

/** Normalise Unicode formatting back to ASCII for parsing. */
function normalise(s: string): string {
	return unformatChem(s).replace(/−/g, "-").trim();
}

/** Parse a single species, e.g. "Fe2(SO4)3(aq)", "Cu^2+", "NH4+", "e-", "CuSO4*5H2O". */
export function parseSpecies(text: string): Species {
	let s = normalise(text);
	const raw = s;

	let state = "";
	const st = /\((s|l|g|aq)\)$/i.exec(s);
	if (st) {
		state = st[0];
		s = s.slice(0, -st[0].length).trim();
	}

	let charge = 0;
	let note: string | undefined;
	// "^2+", "^+", "^{2-}" and sign-first "^+2"
	const ch = /\^\{?(?:(\d*)([+-])|([+-])(\d+))\}?$/.exec(s);
	if (ch) {
		const digits = ch[1] ?? ch[4];
		const n = digits ? parseInt(digits, 10) : 1;
		charge = (ch[2] ?? ch[3]) === "+" ? n : -n;
		s = s.slice(0, -ch[0].length);
	} else {
		const bare = readBareCharge(s);
		if (bare) {
			({ charge, note } = bare);
			s = bare.body;
		}
	}
	if (s.includes("^")) throw new ChemError(`Write a charge at the end, like Fe^3+ or SO4^2- (in "${text.trim()}")`);
	if (Math.abs(charge) > 12) throw new ChemError(`A charge of ${Math.abs(charge)}${charge > 0 ? "+" : "−"} is too large`);
	if (charge === 0 && ch) throw new ChemError(`A charge of 0 isn't a charge (in "${text.trim()}")`);

	// Electron
	if (s === "e") {
		if (charge !== 0 && charge !== -1) throw new ChemError("An electron's charge is 1−. For several electrons put a coefficient in front, like 2e-");
		return { raw, formula: "e", state, charge: -1, atoms: {} };
	}

	if (/^\d/.test(s)) throw new ChemError(`"${text.trim()}" starts with a number. Coefficients belong in an equation (2H2O); a hydrate needs a dot first (CuSO4*5H2O)`);
	if (/[+-]\d+$/.test(s)) throw new ChemError(`Write the charge with ^ and the number first, like ${s.replace(/([+-])(\d+)$/, "^$2$1")}`);
	const atoms: Record<string, number> = {};
	// "*", "·" or "." separate hydrate parts; "CaSO4*0.5H2O" keeps its decimal coefficient.
	const parts = s.split(/[*·]/).flatMap((piece, i) => (i > 0 && /^\d+\.\d+/.test(piece) ? [piece] : piece.split(".")));
	for (let p of parts) {
		let mult = 1;
		const lead = /^(\d+(?:\.\d+)?)/.exec(p);
		if (lead && parts.length > 1) {
			mult = parseFloat(lead[1]);
			p = p.slice(lead[1].length);
		}
		if (!p.trim()) throw new ChemError(`Something is missing around the hydrate dot in "${text.trim()}"`);
		if (!isFinite(mult) || mult <= 0 || mult > MAX_ATOMS) throw new ChemError(`The hydrate count in "${text.trim()}" must be a positive number`);
		const sub = parseGroup(p);
		for (const [el, n] of Object.entries(sub)) atoms[el] = (atoms[el] ?? 0) + n * mult;
	}
	if (!Object.keys(atoms).length) throw new ChemError(`Couldn't read a formula in "${text.trim()}"`);
	for (const n of Object.values(atoms)) if (!(n <= MAX_ATOMS)) throw new ChemError("That formula has too many atoms to work with");
	return { raw, formula: s, state, charge, atoms, ...(note ? { note } : {}) };
}

/** Largest atom count accepted for one element (keeps every later sum exact). */
const MAX_ATOMS = 1e9;
/** Deepest bracket nesting accepted, e.g. [Co(NH3)4(H2O)2] needs 2. */
const MAX_DEPTH = 8;

function parseGroup(s: string): Record<string, number> {
	let i = 0;
	function readNum(): number {
		const m = /^\d+/.exec(s.slice(i));
		if (!m) return 1;
		i += m[0].length;
		const count = Number(m[0]);
		if (!Number.isSafeInteger(count) || count < 1) throw new ChemError(count === 0 ? `A count of 0 isn't allowed in "${s}"` : "Invalid atom count");
		if (count > MAX_ATOMS) throw new ChemError("That formula has too many atoms to work with");
		return count;
	}
	function parse(close: string | null, depth: number): Record<string, number> {
		if (depth > MAX_DEPTH) throw new ChemError(`Brackets are nested too deeply in "${s}"`);
		const res: Record<string, number> = {};
		const add = (el: string, n: number) => {
			res[el] = (res[el] ?? 0) + n;
			if (!(res[el] <= MAX_ATOMS)) throw new ChemError("That formula has too many atoms to work with");
		};
		while (i < s.length) {
			const c = s[i];
			if (c === "(" || c === "[" || c === "{") {
				const closer = c === "(" ? ")" : c === "[" ? "]" : "}";
				i++;
				const inner = parse(closer, depth + 1);
				if (!Object.keys(inner).length) throw new ChemError(`Empty brackets in "${s}"`);
				const n = readNum();
				for (const [el, k] of Object.entries(inner)) add(el, k * n);
			} else if (c === ")" || c === "]" || c === "}") {
				if (c !== close) throw new ChemError(`Unbalanced brackets in "${s}"`);
				i++;
				return res;
			} else if (/[A-Z]/.test(c)) {
				let el = c;
				i++;
				if (i < s.length && /[a-z]/.test(s[i])) el += s[i++];
				if (!(el in ATOMIC_MASS)) {
					// maybe a one-letter element followed by a lowercase that isn't part of it
					throw new ChemError(`Unknown element "${el}"`);
				}
				add(el, readNum());
			} else if (/\s/.test(c)) {
				i++;
			} else if (/\d/.test(c)) {
				throw new ChemError(i === 0 ? `"${s}" starts with a number; put coefficients in an equation, like 2H2O` : `Unexpected number in "${s}"`);
			} else if (/[a-z]/.test(c)) {
				throw new ChemError(`Element symbols start with a capital letter ("${c}" in "${s}")`);
			} else {
				throw new ChemError(`Unexpected "${c}" in "${s}"`);
			}
		}
		if (close) throw new ChemError(`Missing "${close}" in "${s}"`);
		return res;
	}
	return parse(null, 0);
}

// ---------------------------------------------------------------------------
// Molar mass
// ---------------------------------------------------------------------------

export interface MolarMassResult {
	formula: string;
	total: number;
	/** How an ambiguous charge was read (O2- as oxide), if it was. */
	note?: string;
	breakdown: { element: string; count: number; mass: number; subtotal: number; percent: number }[];
}

export function molarMass(text: string): MolarMassResult {
	const sp = parseSpecies(text.replace(/^\s*\d+\s*(?=[A-Z([])/, ""));
	if (sp.formula === "e") throw new ChemError("Electron mass is outside this atomic mass table");
	let total = 0;
	const rows = Object.entries(sp.atoms).map(([element, count]) => {
		const mass = ATOMIC_MASS[element];
		const subtotal = mass * count;
		total += subtotal;
		return { element, count, mass, subtotal, percent: 0 };
	});
	for (const r of rows) r.percent = (r.subtotal / total) * 100;
	return { formula: formatChem(sp.formula), total, breakdown: rows, ...(sp.note ? { note: sp.note } : {}) };
}

// ---------------------------------------------------------------------------
// Equation balancing (exact rational arithmetic)
// ---------------------------------------------------------------------------

type Frac = [bigint, bigint]; // numerator, denominator (>0)
const babs = (a: bigint) => (a < 0n ? -a : a);
const bgcd = (a: bigint, b: bigint): bigint => {
	a = babs(a);
	b = babs(b);
	while (b) [a, b] = [b, a % b];
	return a;
};
const norm = ([n, d]: Frac): Frac => {
	if (d < 0n) [n, d] = [-n, -d];
	const g = bgcd(n, d) || 1n;
	return [n / g, d / g];
};
const fsub = (a: Frac, b: Frac): Frac => norm([a[0] * b[1] - b[0] * a[1], a[1] * b[1]]);
const fmul = (a: Frac, b: Frac): Frac => norm([a[0] * b[0], a[1] * b[1]]);
const fdiv = (a: Frac, b: Frac): Frac => norm([a[0] * b[1], a[1] * b[0]]);

const ARROW_RE = /\s*(<=>|<->|-->|->|⇌|↔|→|⟶|=)\s*/;

export interface BalanceResult {
	text: string;
	/** How ambiguous charges were read, e.g. "Read O2- as the ion O²⁻ ...". */
	notes: string[];
	coefficients: number[];
	species: Species[];
	reactantCount: number;
}

/** Balance an equation like "Fe + O2 -> Fe2O3" or "MnO4^- + Fe^2+ + H^+ -> Mn^2+ + Fe^3+ + H2O". */
export function balance(equation: string): BalanceResult {
	const m = ARROW_RE.exec(equation);
	if (!m) throw new ChemError("No reaction arrow found (use ->, →, <=>, ⇌ or =)");
	const arrowRaw = m[1];
	const left = equation.slice(0, m.index);
	const right = equation.slice(m.index + m[0].length);

	// Split on " + " (a plus with whitespace on both sides). Charges like Na+ stay attached.
	const split = (side: string) =>
		side
			.split(/\s+\+\s+/)
			.map((t) => t.trim())
			.filter(Boolean)
			.map((t) => t.replace(/^\d+\s*(?=[A-Za-z([])/, "")); // drop old coefficients
	const L = split(left);
	const R = split(right);
	if (!L.length || !R.length) throw new ChemError("Both sides of the arrow need at least one species");

	const species = [...L, ...R].map(parseSpecies);
	const elements = [...new Set(species.flatMap((s) => Object.keys(s.atoms)))];
	const hasCharge = species.some((s) => s.charge !== 0);

	// Convert decimal hydrate counts to fractions before elimination.
	const fraction = (value: number): Frac => {
		if (Number.isSafeInteger(value)) return [BigInt(value), 1n];
		for (let scale = 10; scale <= 1e9; scale *= 10) {
			const n = value * scale;
			if (Math.abs(n - Math.round(n)) <= Math.abs(n) * 1e-14 && Number.isSafeInteger(Math.round(n)))
				return norm([BigInt(Math.round(n)), BigInt(scale)]);
		}
		throw new ChemError("Atom count exceeds balancing precision");
	};
	const rows: Frac[][] = elements.map((el) =>
		species.map((s, j) => fraction((s.atoms[el] ?? 0) * (j < L.length ? 1 : -1))),
	);
	if (hasCharge) rows.push(species.map((s, j) => [BigInt(s.charge * (j < L.length ? 1 : -1)), 1n] as Frac));

	const n = species.length;
	// Gaussian elimination to RREF
	const pivots: number[] = [];
	let r = 0;
	for (let c = 0; c < n && r < rows.length; c++) {
		let p = r;
		while (p < rows.length && rows[p][c][0] === 0n) p++;
		if (p === rows.length) continue;
		[rows[r], rows[p]] = [rows[p], rows[r]];
		const pv = rows[r][c];
		rows[r] = rows[r].map((x) => fdiv(x, pv));
		for (let k = 0; k < rows.length; k++) {
			if (k === r || rows[k][c][0] === 0n) continue;
			const f = rows[k][c];
			rows[k] = rows[k].map((x, j) => fsub(x, fmul(f, rows[r][j])));
		}
		pivots.push(c);
		r++;
	}
	const free = [...Array(n).keys()].filter((c) => !pivots.includes(c));
	if (free.length === 0) throw new ChemError("This equation can't be balanced (check the formulas)");
	if (free.length > 1)
		throw new ChemError("This equation has more than one way to balance it (it's really several reactions combined)");

	const f = free[0];
	const sol: Frac[] = Array.from({ length: n }, (): Frac => [0n, 1n]);
	sol[f] = [1n, 1n];
	pivots.forEach((c, i) => (sol[c] = norm([-rows[i][f][0], rows[i][f][1]])));

	let lcm = 1n;
	for (const [, d] of sol) lcm = (lcm * d) / bgcd(lcm, d);
	let ints = sol.map(([nu, d]) => (nu * lcm) / d);
	const g = ints.reduce((a, b) => bgcd(a, b), 0n) || 1n;
	ints = ints.map((x) => x / g);
	if (ints.every((x) => x <= 0n)) ints = ints.map((x) => -x);
	if (ints.some((x) => x <= 0n))
		throw new ChemError("This equation can't be balanced with positive coefficients (a species may be on the wrong side)");

	const coeffs = ints.map(Number);
	if (!coeffs.every(Number.isSafeInteger)) throw new ChemError("Coefficients exceed balancing precision");
	const fmt = (sp: Species, k: number) => (k === 1 ? "" : String(k)) + formatChem(sp.raw);
	const arrow = ["<=>", "⇌", "<->", "↔"].includes(arrowRaw) ? "⇌" : "→";
	const lhs = species.slice(0, L.length).map((s, i) => fmt(s, coeffs[i]));
	const rhs = species.slice(L.length).map((s, i) => fmt(s, coeffs[L.length + i]));
	return {
		text: `${lhs.join(" + ")} ${arrow} ${rhs.join(" + ")}`,
		notes: [...new Set(species.flatMap((sp) => (sp.note ? [sp.note] : [])))],
		coefficients: coeffs,
		species,
		reactantCount: L.length,
	};
}

// ---------------------------------------------------------------------------
// Symbol snippets for the quick-insert menu
// ---------------------------------------------------------------------------

export interface Snippet {
	key: string;
	insert: string;
	desc: string;
}

export const SNIPPETS: Snippet[] = [
	{ key: "yields", insert: "→", desc: "reaction arrow" },
	{ key: "eq", insert: "⇌", desc: "equilibrium arrow" },
	{ key: "res", insert: "↔", desc: "resonance arrow" },
	{ key: "gas", insert: "↑", desc: "gas evolved" },
	{ key: "ppt", insert: "↓", desc: "precipitate" },
	{ key: "dot", insert: "·", desc: "hydrate dot (CuSO₄·5H₂O)" },
	{ key: "delta", insert: "Δ", desc: "capital delta (change in)" },
	{ key: "dH", insert: "ΔH°", desc: "standard enthalpy change" },
	{ key: "dHf", insert: "ΔH°f", desc: "enthalpy of formation" },
	{ key: "dHrxn", insert: "ΔH°rxn", desc: "enthalpy of reaction" },
	{ key: "dS", insert: "ΔS°", desc: "standard entropy change" },
	{ key: "dG", insert: "ΔG°", desc: "standard Gibbs free energy change" },
	{ key: "Ecell", insert: "E°cell", desc: "standard cell potential" },
	{ key: "deg", insert: "°", desc: "degree sign" },
	{ key: "degC", insert: "°C", desc: "degrees Celsius" },
	{ key: "Ka", insert: "Kₐ", desc: "acid dissociation constant" },
	{ key: "Ksp", insert: "Kₛₚ", desc: "solubility product" },
	{ key: "pKa", insert: "pKₐ", desc: "pKa" },
	{ key: "Kb", insert: "Kb", desc: "base dissociation constant" },
	{ key: "Kc", insert: "Kc", desc: "equilibrium constant (concentration)" },
	{ key: "Kp", insert: "Kₚ", desc: "equilibrium constant (pressure)" },
	{ key: "ts", insert: "‡", desc: "transition state / activated complex" },
	{ key: "Ea", insert: "Eₐ", desc: "activation energy" },
	{ key: "hv", insert: "hν", desc: "light / photon" },
	{ key: "rad", insert: "•", desc: "radical dot" },
	{ key: "triple", insert: "≡", desc: "triple bond" },
	{ key: "ang", insert: "Å", desc: "ångström" },
	{ key: "hbar", insert: "ħ", desc: "reduced Planck constant" },
	{ key: "inf", insert: "∞", desc: "infinity" },
	{ key: "partial", insert: "∂", desc: "partial derivative" },
	{ key: "pm", insert: "±", desc: "plus-minus" },
	{ key: "approx", insert: "≈", desc: "approximately" },
	{ key: "x", insert: "×", desc: "times (6.02 × 10²³)" },
	{ key: "e10", insert: "× 10", desc: "scientific notation (then type ^23)" },
	{ key: "NA", insert: "6.022 × 10²³ mol⁻¹", desc: "Avogadro's number" },
	{ key: "R", insert: "8.314 J/(mol·K)", desc: "gas constant (energy)" },
	{ key: "Ratm", insert: "0.08206 L·atm/(mol·K)", desc: "gas constant (L·atm)" },
	{ key: "F", insert: "96,485 C/mol", desc: "Faraday constant" },
	{ key: "c", insert: "2.998 × 10⁸ m/s", desc: "speed of light" },
	{ key: "h", insert: "6.626 × 10⁻³⁴ J·s", desc: "Planck's constant" },
	{ key: "Kw", insert: "Kw = 1.0 × 10⁻¹⁴", desc: "water ion product at 25 °C" },
	{ key: "config", insert: ";config ", desc: "electron configuration (;config Fe, ;config Fe3+)" },
	{ key: "kB", insert: "1.381 × 10⁻²³ J/K", desc: "Boltzmann constant" },
	{ key: "qe", insert: "1.602 × 10⁻¹⁹ C", desc: "elementary charge" },
	{ key: "amu", insert: "1.661 × 10⁻²⁷ kg", desc: "atomic mass unit" },
	{ key: "Vm", insert: "22.414 L/mol", desc: "molar volume of a gas at STP (0 °C, 1 atm)" },
	{ key: "atm", insert: "1 atm = 760 mmHg = 101.325 kPa", desc: "pressure conversions" },
	{ key: "lambda", insert: "λ", desc: "wavelength" },
	{ key: "nu", insert: "ν", desc: "frequency" },
	{ key: "mu", insert: "µ", desc: "micro" },
	{ key: "alpha", insert: "α", desc: "alpha particle" },
	{ key: "beta", insert: "β", desc: "beta particle" },
	{ key: "gamma", insert: "γ", desc: "gamma ray" },
	{ key: "pi", insert: "π", desc: "pi bond" },
	{ key: "sigma", insert: "σ", desc: "sigma bond" },
	{ key: "dplus", insert: "δ⁺", desc: "partial positive" },
	{ key: "dminus", insert: "δ⁻", desc: "partial negative" },
	{ key: "M", insert: "mol/L", desc: "molarity units" },
	{ key: "gmol", insert: "g/mol", desc: "molar mass units" },
];

// ---------------------------------------------------------------------------
// Live conversion while typing (pure logic; the editor glue lives in main.ts)
// ---------------------------------------------------------------------------

export interface LiveOptions {
	liveSubscripts: boolean;
	liveSuperscripts: boolean;
	liveArrows: boolean;
}

const SUP_DIGIT_RE = /[⁰¹²³⁴⁵⁶⁷⁸⁹]/;

/**
 * Decide what to do when `text` (one character) is typed after `before` (the two
 * characters before the cursor). Returns how many characters before the cursor to
 * replace and what to insert, or null to let the keystroke through unchanged.
 */
export function liveConvert(before: string, text: string, o: LiveOptions): { back: number; insert: string } | null {
	const prev = before.slice(-1);
	const prev2 = before.slice(-2);

	// "Fe₂" then "+" -> "Fe²⁺": subscript digits that are really a charge (see readBareCharge).
	if (o.liveSuperscripts && /[+-]/.test(text) && /[₀-₉]/.test(prev)) {
		const k = chargeDigitCount(before, text);
		if (k) return { back: k, insert: toSup(fromSub(before.slice(-k))) + SUP[text] };
	}

	if (o.liveSuperscripts && /[0-9+-]/.test(text)) {
		if (prev === "^") return { back: 1, insert: SUP[text] };
		const supDigit = SUP_DIGIT_RE.test(prev);
		if (/[0-9]/.test(text) && (supDigit || prev === "⁺" || prev === "⁻")) return { back: 0, insert: SUP[text] };
		if (/[+-]/.test(text) && supDigit) return { back: 0, insert: SUP[text] };
	}
	if (o.liveSubscripts && /[0-9]/.test(text) && (/[A-Za-z)\]]/.test(prev) || isSubChar(prev))) {
		return { back: 0, insert: SUB[text] };
	}
	// "O₂" then "-" became "O²⁻"; if ">" follows, it was an arrow after all: "O₂→".
	if (o.liveArrows && text === ">" && prev === "⁻") {
		const sup = /([A-Za-z)\]])([⁰¹²³⁴⁵⁶⁷⁸⁹]+)⁻$/.exec(before);
		if (sup) return { back: sup[2].length + 1, insert: toSub(fromSup(sup[2])) + "→" };
	}
	if (o.liveArrows && text === ">") {
		if (prev2 === "<=") return { back: 2, insert: "⇌" };
		if (prev2 === "<-") return { back: 2, insert: "↔" };
		if (prev === "-") return { back: 1, insert: "→" };
	}
	return null;
}

/** The formula inside inline code like `ce: H2O`, or null if it isn't chem. */
export function inlineChemBody(code: string): string | null {
	const m = /^ce[:\s]\s*(.*)$/is.exec(code);
	return m ? m[1] : null;
}
