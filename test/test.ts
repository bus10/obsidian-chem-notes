import { liveConvert, formatChem, unformatChem, balance, molarMass, parseSpecies } from "../src/chem";
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) fail++;
	console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : `\n   got:  ${JSON.stringify(got)}\n   want: ${JSON.stringify(want)}`}`);
};
eq("format H2SO4", formatChem("H2SO4"), "H₂SO₄");
eq("format coeff", formatChem("2H2 + O2 -> 2H2O"), "2H₂ + O₂ → 2H₂O");
eq("format parens", formatChem("Fe2(SO4)3"), "Fe₂(SO₄)₃");
eq("format caret charge", formatChem("Fe^3+ + SO4^2-"), "Fe³⁺ + SO₄²⁻");
eq("format bare charge", formatChem("Na+ + Cl- <=> NaCl"), "Na⁺ + Cl⁻ ⇌ NaCl");
eq("format NH4+", formatChem("NH4+(aq)"), "NH₄⁺(aq)");
eq("format states", formatChem("CaCO3(s) -> CaO(s) + CO2(g)"), "CaCO₃(s) → CaO(s) + CO₂(g)");
eq("format hydrate", formatChem("CuSO4*5H2O"), "CuSO₄·5H₂O");
eq("format sci", formatChem("6.02 x 10^23"), "6.02 x 10²³");
eq("format words safe", formatChem("acid-base reaction, 3 trials"), "acid-base reaction, 3 trials");
eq("format units", formatChem("mol L^-1 and m^3"), "mol L⁻¹ and m³");
eq("format explicit", formatChem("K_a and K_{sp}"), "Kₐ and Kₛₚ");
eq("roundtrip", unformatChem("Fe₂(SO₄)₃ → Fe³⁺ ⇌ CuSO₄·5H₂O"), "Fe2(SO4)3 -> Fe^3+ <=> CuSO4*5H2O");
eq("parse NH4+", parseSpecies("NH4+").charge, 1);
eq("parse SO4^2-", parseSpecies("SO₄²⁻").charge, -2);
eq("parse hydrate", parseSpecies("CuSO4*5H2O").atoms, { Cu: 1, S: 1, O: 9, H: 10 });
eq("balance simple", balance("H2 + O2 -> H2O").text, "2H₂ + O₂ → 2H₂O");
eq("balance rust", balance("Fe + O2 -> Fe2O3").text, "4Fe + 3O₂ → 2Fe₂O₃");
eq("balance combustion", balance("C3H8 + O2 -> CO2 + H2O").text, "C₃H₈ + 5O₂ → 3CO₂ + 4H₂O");
eq("balance unicode in", balance("C₆H₁₂O₆ + O₂ → CO₂ + H₂O").text, "C₆H₁₂O₆ + 6O₂ → 6CO₂ + 6H₂O");
eq("balance states", balance("Al(s) + HCl(aq) -> AlCl3(aq) + H2(g)").text, "2Al(s) + 6HCl(aq) → 2AlCl₃(aq) + 3H₂(g)");
eq("balance redox ionic", balance("MnO4^- + Fe^2+ + H^+ -> Mn^2+ + Fe^3+ + H2O").text, "MnO₄⁻ + 5Fe²⁺ + 8H⁺ → Mn²⁺ + 5Fe³⁺ + 4H₂O");
eq("balance half rxn", balance("Cu^2+ + e- -> Cu").text, "Cu²⁺ + 2e⁻ → Cu");
eq("balance equilibrium", balance("N2 + H2 <=> NH3").text, "N₂ + 3H₂ ⇌ 2NH₃");
eq("balance rebalance", balance("2KClO3 -> KCl + 3O2").text, "2KClO₃ → 2KCl + 3O₂");
eq("balance parens", balance("Ca(OH)2 + H3PO4 -> Ca3(PO4)2 + H2O").text, "3Ca(OH)₂ + 2H₃PO₄ → Ca₃(PO₄)₂ + 6H₂O");
eq("balance dichromate", balance("Cr2O7^2- + H^+ + Fe^2+ -> Cr^3+ + H2O + Fe^3+").text, "Cr₂O₇²⁻ + 14H⁺ + 6Fe²⁺ → 2Cr³⁺ + 7H₂O + 6Fe³⁺");
let threw = ""; try { balance("H2O -> NaCl"); } catch (e) { threw = (e as Error).message; }
eq("balance impossible throws", threw.length > 0, true);
eq("molar mass water", molarMass("H2O").total.toFixed(2), "18.02");
eq("molar mass sulfuric", molarMass("H₂SO₄").total.toFixed(2), "98.08");
eq("molar mass hydrate", molarMass("CuSO4*5H2O").total.toFixed(2), "249.69");
eq("molar mass coeff ignored", molarMass("2NaCl").total.toFixed(2), "58.44");
// Simulate typing character by character through liveConvert
const type = (keys: string) => {
	let doc = "";
	const o = { liveSubscripts: true, liveSuperscripts: true, liveArrows: true };
	for (const k of keys) {
		const r = liveConvert(doc.slice(-2), k, o);
		doc = r ? doc.slice(0, doc.length - r.back) + r.insert : doc + k;
	}
	return doc;
};
eq("live water", type("2H2 + O2 -> 2H2O"), "2H₂ + O₂ → 2H₂O");
eq("live parens", type("Ca3(PO4)2"), "Ca₃(PO₄)₂");
eq("live big subscript", type("C12H22O11"), "C₁₂H₂₂O₁₁");
eq("live charge", type("Fe^3+ + SO4^2-"), "Fe³⁺ + SO₄²⁻");
eq("live sci", type("6.02 x 10^23"), "6.02 x 10²³");
eq("live neg exp", type("1.0 x 10^-14"), "1.0 x 10⁻¹⁴");
eq("live single charge", type("Na^+ + Cl^-"), "Na⁺ + Cl⁻");
eq("live eq", type("N2 + 3H2 <=> 2NH3"), "N₂ + 3H₂ ⇌ 2NH₃");
eq("live plain number", type("Question 3: 25.0 mL"), "Question 3: 25.0 mL");
console.log(fail ? `\n${fail} FAILED` : "\nall passed");
(globalThis as any).process.exit(fail ? 1 : 0);
