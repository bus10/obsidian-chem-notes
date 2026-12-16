import { electronConfig } from "../src/config";
import { stoichiometry, sigFigs, formatSig, stoichMarkdown } from "../src/stoich";
import { ELEMENTS, ELEMENT_BY_SYMBOL, setMassPrecision } from "../src/elements";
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
setMassPrecision("textbook");
eq("molar mass water", molarMass("H2O").total.toFixed(2), "18.02");
eq("molar mass sulfuric", molarMass("H₂SO₄").total.toFixed(2), "98.08");
eq("molar mass hydrate", molarMass("CuSO4*5H2O").total.toFixed(2), "249.69");
eq("molar mass coeff ignored", molarMass("2NaCl").total.toFixed(2), "58.44");
eq("textbook O mass in ELEMENTS", ELEMENT_BY_SYMBOL.O.mass, 16);
setMassPrecision("standard");
eq("standard sulfuric", molarMass("H2SO4").total.toFixed(3), "98.072");
eq("standard O mass in ELEMENTS", ELEMENT_BY_SYMBOL.O.mass, 15.999);
setMassPrecision("textbook");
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
// Elements
eq("118 elements", ELEMENTS.length, 118);
eq("Fe position", [ELEMENT_BY_SYMBOL.Fe.period, ELEMENT_BY_SYMBOL.Fe.group], [4, 8]);
eq("Hf position", [ELEMENT_BY_SYMBOL.Hf.row, ELEMENT_BY_SYMBOL.Hf.col], [6, 4]);
eq("Og position", [ELEMENT_BY_SYMBOL.Og.row, ELEMENT_BY_SYMBOL.Og.col], [7, 18]);
eq("Ce row", [ELEMENT_BY_SYMBOL.Ce.row, ELEMENT_BY_SYMBOL.Ce.col], [9, 4]);
eq("Lr row", [ELEMENT_BY_SYMBOL.Lr.row, ELEMENT_BY_SYMBOL.Lr.col], [10, 17]);
eq("Al group", ELEMENT_BY_SYMBOL.Al.group, 13);
eq("categories", ["Na","Ca","Fe","Al","Si","O","Cl","Ar","Nd","U"].map((s) => ELEMENT_BY_SYMBOL[s].category),
  ["alkali-metal","alkaline-earth","transition-metal","post-transition","metalloid","nonmetal","halogen","noble-gas","lanthanide","actinide"]);
const cells = new Set(ELEMENTS.map((e) => `${e.row},${e.col}`));
eq("no overlapping cells", cells.size, 118);
// Electron configurations
eq("config Fe", electronConfig("Fe").full, "1s²2s²2p⁶3s²3p⁶4s²3d⁶");
eq("config Fe short", electronConfig("Fe").short, "[Ar]4s²3d⁶");
eq("config Fe3+", electronConfig("Fe3+").short, "[Ar]3d⁵");
eq("config Fe^2+ unicode", electronConfig("Fe²⁺").short, "[Ar]3d⁶");
eq("config Cr", electronConfig("Cr").short, "[Ar]4s¹3d⁵");
eq("config Cu", electronConfig("Cu").short, "[Ar]4s¹3d¹⁰");
eq("config Cu+", electronConfig("Cu+").short, "[Ar]3d¹⁰");
eq("config O2-", electronConfig("O2-").full, "1s²2s²2p⁶");
eq("config Na+", electronConfig("Na+").short, "[Ne]");
eq("config Cl-", electronConfig("Cl-").short, "[Ne]3s²3p⁶");
eq("config H", electronConfig("H").short, "1s¹");
eq("config Pb", electronConfig("Pb").short, "[Xe]6s²4f¹⁴5d¹⁰6p²");
eq("config Zn2+", electronConfig("Zn2+").short, "[Ar]3d¹⁰");
eq("config Sn2+", electronConfig("Sn2+").short, "[Kr]5s²4d¹⁰");
eq("config subscript-typed ion", electronConfig("Fe₃+").short, "[Ar]3d⁵");
eq("config by Z", electronConfig("26").label, "Fe");
// Sig figs
eq("sigfigs", ["25.0","0.00250","1500","1500.","2","1.20e3","6.02 x 10^23"].map(sigFigs), [3,3,2,4,1,3,3]);
eq("formatSig", [formatSig(36.0306,3), formatSig(0.0012345,3), formatSig(602200,3), formatSig(4,2)], ["36.0","0.00123","6.02 × 10⁵","4.0"]);
// Stoichiometry
const st = stoichiometry("H2 + O2 -> H2O", { 0: { value: "4.00", unit: "g" }, 1: { value: "16.0", unit: "g" } });
eq("stoich limiting", st.limiting, "O₂");
eq("stoich yield", formatSig(st.rows[2].changeG!, st.sigFigs), "18.0");
eq("stoich leftover H2", formatSig(st.rows[0].leftoverG!, st.sigFigs), "1.98");
const st2 = stoichiometry("C3H8 + O2 -> CO2 + H2O", { 0: { value: "44.1", unit: "g" } });
eq("stoich single given", [st2.limiting, formatSig(st2.rows[2].changeG!, 3)], [null, "132"]);
const st3 = stoichiometry("N2 + H2 -> NH3", { 2: { value: "2.00", unit: "mol" } });
eq("stoich backwards from product", formatSig(st3.rows[1].changeMol, 3), "3.00");
eq("stoich markdown", stoichMarkdown(st).includes("Limiting reactant: **O₂**"), true);
console.log(fail ? `\n${fail} FAILED` : "\nall passed");
(globalThis as any).process.exit(fail ? 1 : 0);
