import { electronConfig } from "../src/config";
import { detectBlockType, splitLines, stoichBlock, stoichBlockMarkdown } from "../src/calcblock";
import { explanationMarkdown, guard } from "../src/steps";
import { acidBlock, solveH } from "../src/acids";
import { ACID_SYSTEMS, identify } from "../src/acidtable";
import { equilibriumBlock, solveExtent } from "../src/equilibrium";
import { gasBlock } from "../src/gases";
import { concentrationBlock, dilutionBlock, prepareBlock } from "../src/solutions";
import { formulaMarkdown } from "../src/blockkit";
import { CONSTANTS, constantByName } from "../src/constants";
import { formulaToName, nameToFormula, convertName, UnsupportedNameError } from "../src/naming";
import { calculate, roundSig } from "../src/units";
import { stoichiometry, sigFigs, formatSig, stoichMarkdown } from "../src/stoich";
import { ELEMENTS, ELEMENT_BY_SYMBOL, setMassPrecision } from "../src/elements";
import { SNIPPETS, liveConvert, formatChem, inlineChemBody, unformatChem, balance, molarMass, parseSpecies, readBareCharge } from "../src/chem";
let fail = 0;
const eq = (name: string, got: unknown, want: unknown) => {
	const ok = JSON.stringify(got) === JSON.stringify(want);
	if (!ok) fail++;
	console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : `\n   got:  ${JSON.stringify(got)}\n   want: ${JSON.stringify(want)}`}`);
};
eq("inline ce:", inlineChemBody("ce: NH4+ + OH-"), "NH4+ + OH-");
eq("inline ce space", inlineChemBody("ce H2O"), "H2O");
eq("inline CE:", inlineChemBody("CE: H2O"), "H2O");
eq("inline not chem", inlineChemBody("cerium"), null);
eq("inline plain code", inlineChemBody("x = 1"), null);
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
		const r = liveConvert(doc.slice(-24), k, o);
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

// Formula -> name
const fn = (f: string) => { try { return formulaToName(f).result; } catch (e) { return "ERR: " + (e as Error).message; } };
const nf = (n: string) => { try { return nameToFormula(n).result; } catch (e) { return "ERR: " + (e as Error).message; } };
eq("name Fe2(SO4)3", fn("Fe2(SO4)3"), "iron(III) sulfate");
eq("name unicode Fe₂(SO₄)₃", fn("Fe₂(SO₄)₃"), "iron(III) sulfate");
eq("name alt ferric", formulaToName("Fe2(SO4)3").alternatives, ["ferric sulfate"]);
eq("name NaCl", fn("NaCl"), "sodium chloride");
eq("name CaCl2", fn("CaCl2"), "calcium chloride");
eq("name Al2O3", fn("Al2O3"), "aluminum oxide");
eq("name FeO", fn("FeO"), "iron(II) oxide");
eq("name CuSO4 hydrate", fn("CuSO4*5H2O"), "copper(II) sulfate pentahydrate");
eq("name CuSO4·5H2O unicode", fn("CuSO₄·5H₂O"), "copper(II) sulfate pentahydrate");
eq("name (NH4)2SO4", fn("(NH4)2SO4"), "ammonium sulfate");
eq("name NH4NO3", fn("NH4NO3"), "ammonium nitrate");
eq("name Hg2Cl2", fn("Hg2Cl2"), "mercury(I) chloride");
eq("name HgCl2", fn("HgCl2"), "mercury(II) chloride");
eq("name Ca(OH)2", fn("Ca(OH)2"), "calcium hydroxide");
eq("name KMnO4", fn("KMnO4"), "potassium permanganate");
eq("name NaHCO3", fn("NaHCO3"), "sodium hydrogen carbonate");
eq("name Na2O2", fn("Na2O2"), "sodium peroxide");
eq("name SnCl4", fn("SnCl4"), "tin(IV) chloride");
eq("name Pb(NO3)2", fn("Pb(NO3)2"), "lead(II) nitrate");
eq("name NaC2H3O2", fn("NaC2H3O2"), "sodium acetate");
eq("name K2Cr2O7", fn("K2Cr2O7"), "potassium dichromate");
eq("name N2O4", fn("N2O4"), "dinitrogen tetroxide");
eq("name N2O5", fn("N2O5"), "dinitrogen pentoxide");
eq("name CO", fn("CO"), "carbon monoxide");
eq("name CO2", fn("CO2"), "carbon dioxide");
eq("name PCl5", fn("PCl5"), "phosphorus pentachloride");
eq("name SF6", fn("SF6"), "sulfur hexafluoride");
eq("name CCl4", fn("CCl4"), "carbon tetrachloride");
eq("name P4O10", fn("P4O10"), "tetraphosphorus decoxide");
eq("name H2SO4", fn("H2SO4"), "sulfuric acid");
eq("name HNO2", fn("HNO2"), "nitrous acid");
eq("name HClO4", fn("HClO4"), "perchloric acid");
eq("name H3PO4", fn("H3PO4"), "phosphoric acid");
eq("name HCl gas", fn("HCl"), "hydrogen chloride");
eq("name HCl(aq)", fn("HCl(aq)"), "hydrochloric acid");
eq("name H2S(aq)", fn("H2S(aq)"), "hydrosulfuric acid");
eq("name water", fn("H2O"), "water");
eq("name NH3", fn("NH3"), "ammonia");
eq("name O2", fn("O2"), "oxygen");
eq("name Fe3+ ion", fn("Fe^3+"), "iron(III) ion");
eq("name SO4 2- ion", fn("SO₄²⁻"), "sulfate ion");
eq("name NH4+", fn("NH4+"), "ammonium ion");
eq("name Cl-", fn("Cl-"), "chloride ion");
eq("name NaCl2 fails", fn("NaCl2").startsWith("ERR"), true);
// Name -> formula
eq("formula iron(III) sulfate", nf("iron(III) sulfate"), "Fe₂(SO₄)₃");
eq("formula Iron (III) Sulfate", nf("Iron (III) Sulfate"), "Fe₂(SO₄)₃");
eq("formula ferric sulfate", nf("ferric sulfate"), "Fe₂(SO₄)₃");
eq("formula sodium chloride", nf("sodium chloride"), "NaCl");
eq("formula aluminum oxide", nf("aluminum oxide"), "Al₂O₃");
eq("formula aluminium oxide", nf("aluminium oxide"), "Al₂O₃");
eq("formula calcium phosphate", nf("calcium phosphate"), "Ca₃(PO₄)₂");
eq("formula ammonium sulfate", nf("ammonium sulfate"), "(NH₄)₂SO₄");
eq("formula ammonium phosphate", nf("ammonium phosphate"), "(NH₄)₃PO₄");
eq("formula mercury(I) chloride", nf("mercury(I) chloride"), "Hg₂Cl₂");
eq("formula copper(II) sulfate pentahydrate", nf("copper(II) sulfate pentahydrate"), "CuSO₄·5H₂O");
eq("formula lead(IV) oxide", nf("lead(IV) oxide"), "PbO₂");
eq("formula sodium bicarbonate", nf("sodium bicarbonate"), "NaHCO₃");
eq("formula magnesium hydroxide", nf("magnesium hydroxide"), "Mg(OH)₂");
eq("formula dinitrogen tetroxide", nf("dinitrogen tetroxide"), "N₂O₄");
eq("formula dinitrogen tetraoxide", nf("dinitrogen tetraoxide"), "N₂O₄");
eq("formula carbon monoxide", nf("carbon monoxide"), "CO");
eq("formula sulfur hexafluoride", nf("sulfur hexafluoride"), "SF₆");
eq("formula diphosphorus pentoxide", nf("diphosphorus pentoxide"), "P₂O₅");
eq("formula silicon dioxide", nf("silicon dioxide"), "SiO₂");
eq("formula sulfuric acid", nf("sulfuric acid"), "H₂SO₄");
eq("formula phosphorous acid", nf("phosphorous acid"), "H₃PO₃");
eq("formula hydrochloric acid", nf("hydrochloric acid"), "HCl(aq)");
eq("formula hypochlorous acid", nf("hypochlorous acid"), "HClO");
eq("formula acetic acid", nf("acetic acid"), "CH₃COOH");
eq("formula hydrogen chloride", nf("hydrogen chloride"), "HCl");
eq("formula sulfate ion", nf("sulfate ion"), "SO₄²⁻");
eq("formula iron(III) ion", nf("iron(III) ion"), "Fe³⁺");
eq("formula sodium ion", nf("sodium ion"), "Na⁺");
eq("formula oxygen", nf("oxygen"), "O₂");
eq("formula water", nf("water"), "H₂O");
eq("formula iron ion needs numeral", nf("iron ion").includes("Roman numeral"), true);
eq("formula hemihydrate", nf("calcium sulfate hemihydrate"), "CaSO₄·0.5H₂O");
eq("hemihydrate roundtrip", fn("CaSO₄·0.5H₂O"), "calcium sulfate hemihydrate");
eq("hemihydrate molar mass", molarMass("CaSO4*0.5H2O").total.toFixed(2), "145.15");
eq("hydrate dot still splits", molarMass("CuSO4.5H2O").total.toFixed(2), "249.69");
eq("formula iron needs numeral", nf("iron chloride").includes("Roman numeral"), true);
eq("formula sodium(II) rejected", nf("sodium(II) chloride").startsWith("ERR"), true);
eq("formula potassium permanganate", nf("potassium permanganate"), "KMnO₄");
eq("formula zinc nitrate", nf("zinc nitrate"), "Zn(NO₃)₂");
eq("formula silver acetate", nf("silver acetate"), "AgCH₃COO");
eq("convert auto formula", convertName("Fe2(SO4)3").kind, "name");
eq("convert auto name", convertName("Sodium chloride").result, "NaCl");
eq("convert auto Water", convertName("Water").result, "H₂O");
eq("convert auto Iron", convertName("Iron").result, "Fe");
// Round-trip every named formula
for (const f of ["Fe2(SO4)3", "CuSO4*5H2O", "(NH4)3PO4", "Hg2Cl2", "N2O4", "K2Cr2O7", "Ba(ClO3)2", "Co(NO2)3", "Cr2(CO3)3", "PbO2", "SiCl4", "LiH"]) {
	eq(`roundtrip ${f}`, nameToFormula(formulaToName(f).result).result, formatChem(f).replace("*", "·"));
}
// Sig figs
const calc = (s: string) => { try { return calculate(s).answer; } catch (e) { return "ERR: " + (e as Error).message; } };
eq("roundSig", [roundSig(100, 3), roundSig(1234, 2), roundSig(0.00123456, 3), roundSig(36.0306, 3), roundSig(-2.5, 2)], ["100.", "1.2 × 10³", "0.00123", "36.0", "-2.5"]);
eq("count 0.00250", calc("0.00250"), "3 significant figures");
eq("count 1500", calc("1500"), "2 significant figures");
eq("count 1500.", calc("1500."), "4 significant figures");
eq("count sci", calc("6.022 x 10^23"), "4 significant figures");
eq("count sci unicode", calc("6.022 × 10²³"), "4 significant figures");
eq("multiply", calc("12.0 * 3.456 / 2.1"), "20.");
eq("multiply 3sf", calc("2.50 × 4.000"), "10.0");
eq("add decimals", calc("25.0 + 3.14159"), "28.1");
eq("subtract", calc("100.0 - 99.85"), "0.2");
eq("add then multiply", calc("(12.0 + 3.456) * 2.10"), "32.5");
eq("add tens place", calc("1200 + 34"), "1.2 × 10³");
eq("add ones place", calc("1200. + 34"), "1234");
eq("pH log", calc("-log(1.0e-3)"), "3.00");
eq("pH log 3sf", calc("-log(2.50 x 10^-4)"), "3.602");
eq("antilog", calc("10^-3.20"), "6.3 × 10⁻⁴");
eq("antilog 2", calc("10^(-4.75)"), "1.8 × 10⁻⁵");
eq("power of ten exact", calc("3.0 * 2.0 x 10^3"), "6.0 × 10³");
eq("exponent", calc("(1.20)^2"), "1.44");
eq("sqrt", calc("sqrt(2.00)"), "1.41");
eq("implicit multiply", calc("2.0(3.00)"), "6.0");
eq("round to sf", calc("123456 to 3 sf"), "1.23 × 10⁵");
eq("round to sig figs", calc("0.0045678 to 2 sig figs"), "0.0046");
// Units
eq("mL to L", calc("25.0 mL to L"), "0.0250 L");
eq("L to mL", calc("1.5 L to mL"), "1.5 × 10³ mL");
eq("atm to kPa", calc("1.50 atm to kPa"), "152 kPa");
eq("mmHg to atm", calc("760. mmHg to atm"), "1.00 atm");
eq("torr to atm", calc("745 torr in atm"), "0.980 atm");
eq("C to K", calc("25 °C to K"), "298 K");
eq("C to K decimals", calc("37.0 °C to K"), "310.2 K");
eq("bare C to K", calc("25.0 C to K"), "298.2 K");
eq("K to C", calc("300.0 K to °C"), "26.9 °C");
eq("F to C", calc("98.6 °F to °C"), "37.0 °C");
eq("C to F zero", calc("0.0 °C to °F"), "32.0 °F");
eq("C to F", calc("1.0 °C to °F"), "33.8 °F");
eq("K to F", calc("300. K to °F"), "80. °F");
eq("g to mol", calc("5.00 g NaCl to mol"), "0.0856 mol");
eq("mol to g", calc("0.250 mol H2O to g"), "4.50 g");
eq("g Mg to mol", calc("1.00 g Mg to mol"), "0.0411 mol");
eq("molarity to g/L", calc("0.100 M NaCl to g/L"), "5.84 g/L");
eq("density", calc("1.00 g/mL to kg/m^3"), "1.00 × 10³ kg/m^3");
eq("cm3", calc("2.50 cm3 to mL"), "2.50 mL");
eq("energy per mol", calc("8.3145 J/(mol K) to cal/(mol·K)"), "1.9872 cal/(mol·K)");
eq("kJ to kcal", calc("4.184 kJ to kcal"), "1.000 kcal");
eq("nm to m", calc("656 nm to m"), "6.56 × 10⁻⁷ m");
eq("angstrom", calc("1.54 Å to pm"), "154 pm");
eq("mM to M", calc("250 mM to M"), "0.25 M");
eq("lb to kg", calc("2.20 lb to kg"), "0.998 kg");
eq("bad dims", calc("25 mL to g").startsWith("ERR"), true);
eq("needs formula", calc("5.00 g to mol").includes("formula"), true);
eq("convert line", calculate("25.0 mL to L").line, "25.0 mL = 0.0250 L");
setMassPrecision("standard");
eq("balance hemihydrate", balance("CaSO4*0.5H2O -> CaSO4 + H2O").coefficients, [2, 2, 1]);
eq("exact temperature offset", calc("25.000 °C to K"), "298.150 K");
eq("negative half step", calc("273.1 K to °C"), "-0.1 °C");
eq("decimal half step", roundSig(1.005, 3), "1.01");
eq("unambiguous yield", formatSig(1200, 2), "1.2 × 10³");
const matched = stoichiometry("H2 + O2 -> H2O", { 0: { value: "2.00", unit: "mol" }, 1: { value: "1.00", unit: "mol" } });
eq("exact proportions", [matched.limiting, ...matched.rows.map((r) => r.leftoverMol)], [null, 0, 0, null]);
const aluminum = stoichiometry("Al + O2 -> Al2O3", { 0: { value: "10.0", unit: "g" }, 1: { value: "10.0", unit: "g" } });
eq("demo limiting metal and oxide yield", [aluminum.limiting, formatSig(aluminum.rows[2].changeG!, 3)], ["Al", "18.9"]);
eq("demo oxygen remaining", aluminum.rows[1].leftoverG!.toFixed(4), "1.1057");
let mixedRejected = false;
try { stoichiometry("H2 + O2 -> H2O", { 0: { value: "1", unit: "mol" }, 2: { value: "2", unit: "mol" } }); }
catch { mixedRejected = true; }
eq("reject conflicting amounts", mixedRejected, true);


// ---------------------------------------------------------------------------
// 0.4.4 review fixes (regression tests)
// ---------------------------------------------------------------------------
setMassPrecision("standard");
const sp = (f: string) => { try { const x = parseSpecies(f); return [x.atoms, x.charge]; } catch (e) { return "ERR: " + (e as Error).message; } };
const errs = (f: () => unknown) => { try { f(); return false; } catch { return true; } };
// Bare charges: digits before the sign are the charge when that's the plausible reading
eq("Fe2+ is iron(II)", sp("Fe2+"), [{ Fe: 1 }, 2]);
eq("Fe2+ molar mass", molarMass("Fe2+").total, 55.845);
eq("Fe^2+ unchanged", sp("Fe^2+"), [{ Fe: 1 }, 2]);
eq("Fe^+2 sign first", sp("Fe^+2"), [{ Fe: 1 }, 2]);
eq("Cu2+", sp("Cu2+"), [{ Cu: 1 }, 2]);
eq("Al3+", sp("Al3+"), [{ Al: 1 }, 3]);
eq("Hg2+ is mercury(II)", sp("Hg2+"), [{ Hg: 1 }, 2]);
eq("Hg22+ is Hg2 2+", sp("Hg22+"), [{ Hg: 2 }, 2]);
eq("SO42- is sulfate", sp("SO42-"), [{ S: 1, O: 4 }, -2]);
eq("PO43-", sp("PO43-"), [{ P: 1, O: 4 }, -3]);
eq("Cr2O72-", sp("Cr2O72-"), [{ Cr: 2, O: 7 }, -2]);
eq("CO3 2- with a space", sp("CO3 2-"), [{ C: 1, O: 3 }, -2]);
eq("O22- is peroxide", sp("O22-"), [{ O: 2 }, -2]);
eq("NH4+ stays ammonium", sp("NH4+"), [{ N: 1, H: 4 }, 1]);
eq("NO3- stays nitrate", sp("NO3-"), [{ N: 1, O: 3 }, -1]);
eq("MnO4- stays", sp("MnO4-"), [{ Mn: 1, O: 4 }, -1]);
eq("O2+ stays dioxygenyl", sp("O2+"), [{ O: 2 }, 1]);
eq("H2+ stays molecular", sp("H2+"), [{ H: 2 }, 1]);
eq("I3- stays triiodide", sp("I3-"), [{ I: 3 }, -1]);
eq("C12H22O11+ keeps O11", sp("C12H22O11+"), [{ C: 12, H: 22, O: 11 }, 1]);
eq("C60- keeps C60", sp("C60-"), [{ C: 60 }, -1]);
eq("O2- read as oxide, with a note", [sp("O2-"), Boolean(parseSpecies("O2-").note)], [[{ O: 1 }, -2], true]);
eq("O2^- is superoxide", sp("O2^-"), [{ O: 2 }, -1]);
eq("N3- note mentions azide spelling", parseSpecies("N3-").note?.includes("N3^-"), true);
eq("Fe2+ has no note", parseSpecies("Fe2+").note, undefined);
eq("readBareCharge none", readBareCharge("H2O"), null);
eq("format Fe2+", formatChem("Fe2+ + Ce4+ -> Fe3+ + Ce3+"), "Fe²⁺ + Ce⁴⁺ → Fe³⁺ + Ce³⁺");
eq("format SO42-", formatChem("SO42- and NH4+ and O2+"), "SO₄²⁻ and NH₄⁺ and O₂⁺");
eq("format 2H2+O2 untouched plus", formatChem("2H2+O2"), "2H₂+O₂");
eq("balance bare redox", balance("Fe2+ + Ce4+ -> Fe3+ + Ce3+").text, "Fe²⁺ + Ce⁴⁺ → Fe³⁺ + Ce³⁺");
eq("balance bare permanganate", balance("MnO4- + Fe2+ + H+ -> Mn2+ + Fe3+ + H2O").text, "MnO₄⁻ + 5Fe²⁺ + 8H⁺ → Mn²⁺ + 5Fe³⁺ + 4H₂O");
eq("balance notes", balance("Na+ + O2- -> Na2O").notes.length, 1);
eq("live Fe2+", type("Fe2+ + Cu"), "Fe²⁺ + Cu");
eq("live SO42-", type("SO42-"), "SO₄²⁻");
eq("live NH4+ unchanged", type("NH4+"), "NH₄+");
eq("live 2H2+O2 unchanged", type("2H2+O2->2H2O"), "2H₂+O₂→2H₂O");
eq("live Na2O+H2O unchanged", type("Na2O+H2O"), "Na₂O+H₂O");
// Naming
eq("name Fe3O4", fn("Fe3O4"), "iron(II,III) oxide");
eq("name Pb3O4", fn("Pb3O4"), "lead(II,IV) oxide");
eq("name Mn3O4", fn("Mn3O4"), "manganese(II,III) oxide");
eq("name Co3O4", fn("Co3O4"), "cobalt(II,III) oxide");
eq("name KO2", fn("KO2"), "potassium superoxide");
eq("name CsO2", fn("CsO2"), "cesium superoxide");
eq("name Na2O2 still peroxide", fn("Na2O2"), "sodium peroxide");
eq("name K2O still oxide", fn("K2O"), "potassium oxide");
eq("name BaO2 still peroxide", fn("BaO2"), "barium peroxide");
eq("name Fe2+ ion", fn("Fe2+"), "iron(II) ion");
eq("name SO42- ion", fn("SO42-"), "sulfate ion");
eq("formula iron(II,III) oxide", nf("iron(II,III) oxide"), "Fe₃O₄");
eq("formula lead(II,IV) oxide", nf("lead(II,IV) oxide"), "Pb₃O₄");
eq("formula potassium superoxide", nf("potassium superoxide"), "KO₂");
eq("name invalid formula", fn("H2()O").startsWith("ERR: That isn't a valid formula"), true);
eq("name unknown element is invalid", fn("Xx2O").startsWith("ERR: That isn't a valid formula"), true);
let unsupported: unknown = null; try { formulaToName("C6H5COOH"); } catch (e) { unsupported = e; }
eq("organic is unsupported, not invalid", unsupported instanceof UnsupportedNameError, true);
let invalidCharge: unknown = null; try { formulaToName("NaCl2"); } catch (e) { invalidCharge = e; }
eq("NaCl2 is a charge error, not unsupported", invalidCharge instanceof UnsupportedNameError, false);
// Validation
eq("H2()O rejected", errs(() => parseSpecies("H2()O")), true);
eq("() rejected", errs(() => parseSpecies("()")), true);
eq("H0 rejected", errs(() => parseSpecies("H0")), true);
eq("deep nesting rejected", errs(() => parseSpecies("(".repeat(20) + "H" + ")".repeat(20))), true);
eq("normal nesting ok", sp("[Co(NH3)4(H2O)2]Cl3"), [{ Co: 1, N: 4, H: 16, O: 2, Cl: 3 }, 0]);
eq("overflowing counts rejected", errs(() => parseSpecies("(H999999)999999")), true);
eq("huge count rejected", errs(() => parseSpecies("H99999999999999999999")), true);
eq("Fe+2 rejected with advice", sp("Fe+2"), "ERR: Write the charge with ^ and the number first, like Fe^2+");
eq("Fe^2 rejected", errs(() => parseSpecies("Fe^2")), true);
eq("Fe^0+ rejected", errs(() => parseSpecies("Fe^0+")), true);
eq("Fe^99+ rejected", errs(() => parseSpecies("Fe^99+")), true);
eq("double charge rejected", errs(() => parseSpecies("Na+-")), true);
eq("leading decimal rejected", errs(() => parseSpecies("2.5H2O")), true);
eq("e^2- rejected", errs(() => parseSpecies("e^2-")), true);
eq("e- still an electron", sp("e-"), [{}, -1]);
eq("empty hydrate part rejected", errs(() => parseSpecies("CuSO4*")), true);
eq("zero hydrate rejected", errs(() => parseSpecies("CuSO4*0H2O")), true);
eq("lowercase symbol rejected", errs(() => parseSpecies("h2o")), true);
eq("balance rejects decimal coefficient", errs(() => balance("2.5H2 + O2 -> H2O")), true);


// ---------------------------------------------------------------------------
// Calculation blocks
// ---------------------------------------------------------------------------
setMassPrecision("standard");
const block = (src: string) => stoichBlock.run(splitLines(src));
const kind = (src: string) => detectBlockType(src)?.id ?? "plain";
eq("plain reaction block stays plain", kind("2H2 + O2 -> 2H2O"), "plain");
eq("plain formulas stay plain", kind("H2SO4\nFe^3+ + 3OH- -> Fe(OH)3"), "plain");
eq("energy line alone stays plain", kind("2H2 + O2 -> 2H2O\nΔH = 571.6 kJ"), "plain");
eq("amount without reaction stays plain", kind("H2 = 5 g"), "plain");
eq("reaction + amount is a calculation", kind("2H2 + O2 -> 2H2O\nH2 = 5 g"), "stoichiometry");
const b1 = block("2H2 + O2 -> 2H2O\nH2 = 4.00 g\nO2 = 16.0 g\nactual H2O = 15.2 g");
eq("block limiting", b1.result?.limiting, "O₂");
eq("block excess", b1.result?.excess, ["H₂"]);
eq("block yield", formatSig(b1.result!.rows[2].changeG!, 3), "18.0");
eq("block leftover", formatSig(b1.result!.rows[0].leftoverG!, 3), "1.98");
eq("block percent yield", formatSig(b1.result!.percentYield!.percent, 3), "84.4");
eq("block sig figs", b1.result?.sigFigs, 3);
eq("block no issues", b1.issues, []);
eq("block answers", b1.result?.explanation.answers, ["Limiting reactant: O₂", "Theoretical yield of H₂O: 18.0 g (1.00 mol)", "H₂ left over: 1.98 g", "Percent yield: 84.4%"]);
eq("block coefficients as typed are fine", b1.result?.coefficientsAdded, false);
const b2 = block("2H2 + 2O2 -> 2H2O\nH2 = 2.00 g\nO2 = 2.00 g");
eq("unbalanced typed coefficients warn", b2.issues.some((x) => x.level === "warning" && x.message.includes("isn't balanced as written")), true);
eq("no coefficients typed: no warning", block("H2 + O2 -> H2O\nH2 = 2.00 g").issues, []);
const b3 = block("Al + O2 -> Al2O3\nAl = 500. mg\nO2 = 10.0 mmol");
eq("block mg and mmol", [b3.result?.limiting, formatSig(b3.result!.rows[2].changeG!, 3)], ["O₂", "0.680"]);
const b4 = block("N2 + H2 -> NH3\nNH3 = 2.00 mol");
eq("block works back from a product", b4.result?.explanation.answers.slice(0, 2), ["N₂ needed: 28.0 g (1.00 mol)", "H₂ needed: 6.05 g (3.00 mol)"]);
const b5 = block("Fe2+ + Ce4+ -> Fe3+ + Ce3+\nFe2+ = 0.100 mol\nCe4+ = 0.0500 mol");
eq("block with bare-charge ions", [b5.result?.limiting, b5.result?.rows[0].molarMass], ["Ce⁴⁺", 55.845]);
eq("block exact proportions", block("2H2 + O2 -> 2H2O\nH2 = 2.016 g\nO2 = 15.999 g").result?.limiting, null);
eq("block species not in equation", block("H2 + O2 -> H2O\nCO2 = 4 g").issues[0], { line: 1, message: "CO₂ isn't in the equation", level: "error" });
eq("block bad unit is ignored with a warning", block("H2 + O2 -> H2O\nH2 = 4 g\nT = 25 °C").issues.map((x) => x.level), ["warning"]);
eq("block zero amount", block("H2 + O2 -> H2O\nH2 = 0 g").result, null);
eq("block actual yield on a reactant", block("H2 + O2 -> H2O\nH2 = 4 g\nactual H2 = 1 g").issues[0].message, "An actual yield is for a product");
eq("block duplicate amount", block("H2 + O2 -> H2O\nH2 = 4 g\nH2 = 5 g").issues[0].message, "H₂ has more than one amount");
eq("block unbalanceable", block("H2O -> NaCl\nH2O = 4 g").result, null);
eq("block over 100% warns", block("H2 + O2 -> H2O\nH2 = 1.00 g\nO2 = 10.0 g\nactual H2O = 9.5 g").issues.some((x) => x.message.startsWith("The actual yield is more")), true);
eq("block unicode input", block("2H₂ + O₂ → 2H₂O\nH₂ = 4.00 g").result?.rows[2].changeMol.toFixed(4), "1.9841");
eq("block sci notation amount", block("H2 + O2 -> H2O\nH2 = 1.5 × 10^-2 mol").result?.rows[2].changeMol, 0.015);
eq("block markdown has table and steps", ((m: string) => m.includes("| H₂ (limiting) |") || m.includes("**1. Balance the equation**"))(stoichBlockMarkdown(b1.result!)), true);
eq("explanation markdown", explanationMarkdown({ given: ["a"], steps: [{ title: "T", formula: "f", work: ["w"] }], answers: ["x"] }), "**Given**\n\n- a\n\n**1. T**\n\n- f\n- w\n\n**Answer**\n\n- x");
eq("guard digits", [guard(2.4801587, 1), guard(0.0123456, 3), guard(1234567, 3)], ["2.48", "0.012346", "1.2346 × 10⁶"]);

// Codex review on PR 23
const pyMol = block("2H2 + O2 -> 2H2O\nH2 = 2.00 mol\nactual H2O = 0.500 mol").result!;
eq("percent yield from moles", formatSig(pyMol.percentYield!.percent, 3), "25.0");
eq("percent yield step shows grams", pyMol.explanation.steps[pyMol.explanation.steps.length - 1].work, ["actual = 0.500 mol = 9.0075 g", "9.0075 g ÷ 36.030 g × 100% = 25.000%"]);
const states = block("H2O(l) -> H2O(g)\nH2O(l) = 18.0 g\nactual H2O(g) = 10.0 g");
eq("same formula told apart by state", [states.issues, formatSig(states.result!.percentYield!.percent, 3)], [[], "55.6"]);
eq("same formula without a state is ambiguous", block("H2O(l) -> H2O(g)\nH2O = 18.0 g").issues[0].message.includes("appears more than once"), true);
const neg = block("H2 + O2 -> H2O\nH2 = -2.00 g\nO2 = 16.0 g");
eq("negative amount stops the calculation", [neg.result, neg.issues.map((x) => [x.line, x.level])], [null, [[1, "error"]]]);
eq("unrelated note line is only a warning", block("H2 + O2 -> H2O\nH2 = 2.00 g\nT = hot").issues.map((x) => x.level), ["warning"]);

// ---------------------------------------------------------------------------
// 0.4.5: constants, gas laws and solutions
// ---------------------------------------------------------------------------
const answers = (b: { run(l: string[]): { result: { explanation: { answers: string[] } } | null; issues: { message: string }[] } }, src: string): string[] => {
	const r = b.run(splitLines(src));
	return r.result ? r.result.explanation.answers : r.issues.map((x) => `ERROR ${x.message}`);
};
const firstIssue = (b: { run(l: string[]): { issues: { message: string }[] } }, src: string) => b.run(splitLines(src)).issues[0]?.message ?? "";

// Constants
eq("R is NA·kB exactly", constantByName("R")!.value, 6.02214076e23 * 1.380649e-23);
eq("F is NA·e exactly", constantByName("F")!.value.toFixed(5), "96485.33212");
eq("R in L·atm", constantByName("Ratm")!.value.toFixed(8), "0.08205737");
eq("molar volume at 0 °C, 1 atm", constantByName("Vm")!.value.toFixed(5), "22.41397");
eq("constant aliases", [constantByName("N_A")?.key, constantByName("k_B")?.key, constantByName("r")], ["NA", "kB", undefined]);
eq("symbol menu uses the constants table", CONSTANTS.every((c) => SNIPPETS.some((s) => s.key === c.key && s.insert === c.short)), true);
eq(
	"symbol menu values agree with the table",
	CONSTANTS.every((c) => {
		const num = Number(c.short.replace(/,/g, "").replace(/ × 10([⁻⁰¹²³⁴⁵⁶⁷⁸⁹]+)/, (_, e: string) => "e" + [...e].map((ch) => (ch === "⁻" ? "-" : "⁰¹²³⁴⁵⁶⁷⁸⁹".indexOf(ch))).join("")).split(" ")[0]);
		return Math.abs(num - c.value) / c.value < 1e-3;
	}),
	true,
);
eq("calculator: R × T", calculate("R * 298.15").answer, "2479.0");
eq("calculator: photon energy", calculate("h * c / 500.e-9").answer, "3.97 × 10⁻¹⁹");
eq("calculator: constants don't limit sig figs", calculate("NA * 0.250").sigFigs, 3);
eq("calculator: explains constants", calculate("Ratm * 273.15").explanation.includes("0.08205736608 L·atm/(mol·K) (exact)"), true);
eq("calculator: unknown name", errs(() => calculate("hc")), true);
eq("calculator: x still means times", calculate("2.0 x 3.0").answer, "6.0");
eq("calculator: e-notation isn't a whole number", calculate("2.00 * 1.0e-9").explanation.includes("Whole numbers"), false);

// Gas laws
eq("gas block detected", kind("P = 1.00 atm\nV = ?\nn = 0.500 mol\nT = 25.0 °C"), "gas");
eq("gas values without ? stay plain", kind("P = 1.00 atm\nV = 2.00 L\nT = 300 K"), "plain");
eq("ideal gas: volume", answers(gasBlock, "P = 1.00 atm\nV = ?\nn = 0.500 mol\nT = 25.0 °C"), ["V = 12.2 L"]);
eq("ideal gas: moles with kPa and mL", answers(gasBlock, "P = 101.3 kPa\nV = 500. mL\nn = ?\nT = 300. K"), ["n = 0.0203 mol"]);
eq("ideal gas: mass from a formula", answers(gasBlock, "P = 1.00 atm\nV = 22.4 L\nT = 273 K\nn = ? g O2"), ["n = 32.0 g O₂"]);
eq("ideal gas: n given as a mass, P asked in psi", answers(gasBlock, "P = ? psi\nV = 2.00 L\nn = 4.40 g CO2\nT = 0.0 °C"), ["P = 16.5 psi"]);
eq("ideal gas: temperature in °C", answers(gasBlock, "P = 1.00 atm\nV = 24.5 L\nn = 1.00 mol\nT = ? °C"), ["T = 25 °C"]);
const gasR = gasBlock.run(splitLines("P = 750. torr\nV = ?\nn = 0.100 mol\nT = 300. K")).result!;
eq("ideal gas: R matches the pressure unit", gasR.rows.find((r) => r.label === "R")?.value, "62.36359822 L·Torr/(mol·K)");
eq("ideal gas: needs three values", firstIssue(gasBlock, "P = 1.00 atm\nV = ?\nT = 300 K"), "Give n too: PV = nRT needs three values to find the fourth");
eq("ideal gas: below absolute zero", firstIssue(gasBlock, "P = 1.00 atm\nV = ?\nn = 1.00 mol\nT = -300 °C"), "T is at or below absolute zero");
eq("ideal gas: wrong unit", firstIssue(gasBlock, "P = 1.00 L\nV = ?\nn = 1.00 mol\nT = 300 K"), `"L" isn't a unit of pressure`);
eq("ideal gas: two unknowns", firstIssue(gasBlock, "P = ?\nV = ?\nn = 1.00 mol\nT = 300 K"), "Mark only one value with ?");
eq("combined gas law", answers(gasBlock, "P1 = 1.00 atm\nV1 = 2.00 L\nT1 = 300. K\nP2 = 0.500 atm\nT2 = 350. K\nV2 = ?"), ["V₂ = 4.67 L"]);
const boyle = gasBlock.run(splitLines("P1 = 760. mmHg\nV1 = 500. mL\nP2 = 1.50 atm\nV2 = ?")).result!;
eq("Boyle's law with mixed pressure units", [boyle.title, boyle.relation, boyle.explanation.answers], ["Boyle's law", "P₁V₁ = P₂V₂", ["V₂ = 333 mL"]]);
const charles = gasBlock.run(splitLines("V1 = 2.00 L\nT1 = 25.0 °C\nV2 = 3.00 L\nT2 = ? °C")).result!;
eq("Charles's law back to °C", [charles.title, charles.explanation.answers], ["Charles's law", ["T₂ = 174 °C"]]);
eq("Gay-Lussac's law", gasBlock.run(splitLines("P1 = 1.00 atm\nT1 = 300. K\nT2 = 600. K\nP2 = ?")).result?.title, "Gay-Lussac's law");
eq("Avogadro's law", answers(gasBlock, "V1 = 5.00 L\nn1 = 0.200 mol\nn2 = 0.500 mol\nV2 = ?"), ["V₂ = 12.5 L"]);
eq("combined: one side missing", firstIssue(gasBlock, "P1 = 1.00 atm\nV1 = 2.00 L\nT1 = 300 K\nV2 = ?"), "Give P₂ too, or leave out P₁ to keep the pressure constant");
eq("combined and ideal can't mix", firstIssue(gasBlock, "P = 1.00 atm\nV1 = 2.00 L\nV2 = ?"), "Use either P, V, n, T (ideal gas law) or P1, V1, ... P2, V2, ... (combined gas law), not both");
eq("gas markdown", formulaMarkdown(gasR).startsWith("**Ideal gas law: PV = nRT**\n\n| Quantity | Value | |"), true);

// Dilution
eq("dilution block detected", kind("M1 = 2.00 M\nV1 = ?\nM2 = 0.500 M\nV2 = 250.0 mL"), "dilution");
eq("dilution: stock volume", answers(dilutionBlock, "M1 = 2.00 M\nV1 = ?\nM2 = 0.500 M\nV2 = 250.0 mL"), ["V₁ = 62.5 mL", "Measure 62.5 mL of the 2.00 M solution and add solvent up to a total volume of 250.0 mL"]);
eq("dilution: C and unit asked for", answers(dilutionBlock, "C1 = 12.0 M\nV1 = 10.0 mL\nC2 = ? mM\nV2 = 1.00 L"), ["C₂ = 120. mM"]);
eq("dilution: percentages", answers(dilutionBlock, "C1 = 30.0% (w/v)\nV1 = ?\nC2 = 3.00% (w/v)\nV2 = 500. mL")[0], "V₁ = 50.0 mL");
eq("dilution: concentrating warns", dilutionBlock.run(splitLines("M1 = 0.100 M\nV1 = 50.0 mL\nM2 = 1.00 M\nV2 = ?")).issues[0].message.startsWith("M₂ is more concentrated than M₁"), true);
eq("dilution: different kinds", firstIssue(dilutionBlock, "M1 = 2.00 M\nV1 = ?\nM2 = 5.0%\nV2 = 250.0 mL").includes("measure different things"), true);
eq("dilution: needs a volume unit", firstIssue(dilutionBlock, "M1 = 2.00 M\nV1 = ?\nM2 = 0.5 M\nV2 = 250 s"), `"s" isn't a unit of volume`);
eq("dilution: molarity with a mass", firstIssue(dilutionBlock, "M1 = 2.00 M\nV1 = ?\nM2 = 0.5 M\nV2 = 250 g"), "V₂ is a mass, but molarity goes with volumes");

// Preparing solutions
eq("prepare block detected", kind("make 250.0 mL of 0.100 M NaCl"), "prepare");
eq("prepare: mass to weigh", answers(prepareBlock, "make 250.0 mL of 0.100 M NaCl"), ["Weigh 1.46 g of NaCl, dissolve it in less water than you need, then add water up to a total volume of 250.0 mL"]);
eq("prepare: hydrate", answers(prepareBlock, "Prepare 500. mL of 0.250 M CuSO4*5H2O")[0].startsWith("Weigh 31.2 g of CuSO₄·5H₂O"), true);
eq("prepare: from stock", answers(prepareBlock, "make 250.0 mL of 0.100 M HCl from 6.00 M"), ["Measure 4.17 mL of the 6.00 M stock and add water up to a total volume of 250.0 mL"]);
eq("prepare: mass percent", answers(prepareBlock, "make 500.0 g of 5.00% NaCl"), ["Dissolve 25.0 g of NaCl in 475.0 g of water"]);
eq("prepare: % of a volume is w/v", answers(prepareBlock, "make 1.000 L of 0.900% NaCl"), ["Dissolve 9.00 g of NaCl in water and add water up to a total volume of 1.000 L"]);
eq("prepare: volume percent", answers(prepareBlock, "make 100.0 mL of 70.0% (v/v) ethanol"), ["Measure 70.0 mL of ethanol and add water up to a total volume of 100.0 mL"]);
eq("prepare: lowercase m", firstIssue(prepareBlock, "make 100 g of 0.1 m NaCl"), "Write molarity as a capital M (a lowercase m is molality)");
eq("prepare: molarity needs a volume", firstIssue(prepareBlock, "make 100. g of 0.100 M NaCl").startsWith("Molarity is moles per litre"), true);
eq("prepare: stock must be stronger", firstIssue(prepareBlock, "make 1.00 L of 2.00 M HCl from 1.00 M"), "The stock has to be more concentrated than the solution you're making");
eq("prepare: unknown formula", errs(() => { const r = prepareBlock.run(["make 1.00 L of 0.100 M Xx"]); if (!r.result) throw new Error(); }), true);

// Concentration units
eq("concentration block detected", kind("solute = 5.00 g NaCl\nsolvent = 100.0 g water"), "concentration");
eq("concentration: molality, mass %, mole fraction", answers(concentrationBlock, "solute = 5.00 g NaCl\nsolvent = 100.0 g water"), ["Molality: 0.856 mol/kg", "Mass percent: 4.76%", "Mole fraction: 0.0152"]);
eq("concentration: molarity from density", answers(concentrationBlock, "solute = 5.00 g NaCl\nsolvent = 100.0 g water\ndensity = 1.03 g/mL")[0], "Molarity: 0.839 M");
eq("concentration: molarity to molality", answers(concentrationBlock, "solute = 0.500 mol NaCl\nsolution = 1.000 L\ndensity = 1.020 g/mL").slice(0, 2), ["Molarity: 0.500 M", "Molality: 0.505 mol/kg"]);
const ppm = concentrationBlock.run(splitLines("solute = 2.5 mg Pb\nsolution = 500.0 mL"));
eq("concentration: ppm as mg/L, with the assumption stated", [ppm.result?.explanation.answers[1], ppm.issues.some((x) => x.message.includes("dilute water solution"))], ["ppm (≈ mg/L): 5.0 ppm", true]);
eq("concentration: ppm and ppb by mass", answers(concentrationBlock, "solute = 0.50 mg Pb\nsolution = 1000.0 g"), ["Molality: 2.4 × 10⁻⁶ mol/kg", "Mass percent: 5.0 × 10⁻⁵%", "ppm (by mass): 0.50 ppm", "ppb (by mass): 5.0 × 10² ppb"]);
eq("concentration: volume percent", answers(concentrationBlock, "solute = 25.0 mL ethanol\nsolution = 250.0 mL"), ["Volume percent: 10.0% (v/v)"]);
eq("concentration: solvent volume is not assumed", firstIssue(concentrationBlock, "solute = 5 g NaCl\nsolvent = 100 mL water").startsWith("Give the solvent as a mass"), true);
eq("concentration: no ? needed", firstIssue(concentrationBlock, "solute = 5 g NaCl\nsolution = ?"), "This block works out every concentration it can, so no ? is needed");
eq("plain notes with = stay plain", kind("solute = sugar\nsolvent = water"), "plain");

// Codex review on PR 25
eq("formula that is also a unit: g N2", answers(gasBlock, "P = ?\nV = 22.4 L\nn = 28.0 g N2\nT = 273 K"), ["P = 1.00 atm"]);
eq("formula that is also a unit: g C", answers(concentrationBlock, "solute = 12.0 g C\nsolvent = 1.000 kg water")[0], "Molality: 0.999 mol/kg");
eq("w/w stock needs a mass to make", firstIssue(prepareBlock, "make 1.000 L of 5.00% (w/w) NaCl from 20.0% (w/w)").startsWith("% (w/w) is per gram of solution"), true);
eq("w/w stock by mass", answers(prepareBlock, "make 500.0 g of 5.00% NaCl from 20.0%"), ["Weigh 125 g of the 20.0% stock and add water to a total mass of 500.0 g"]);
eq("plain % stock with a volume is w/v", answers(prepareBlock, "make 1.000 L of 5.00% NaCl from 20.0%"), ["Measure 0.250 L of the 20.0% stock and add water up to a total volume of 1.000 L"]);
eq("w/w dilution needs masses", firstIssue(dilutionBlock, "C1 = 20.0%\nV1 = ?\nC2 = 5.00%\nV2 = 1.000 L").startsWith("20.0% is per gram of solution"), true);
eq("w/w dilution by mass", answers(dilutionBlock, "C1 = 20.0%\nV1 = ?\nC2 = 5.00%\nV2 = 500.0 g")[0], "V₁ = 125 g");
eq("w/v dilution with volumes", answers(dilutionBlock, "C1 = 20.0% (w/v)\nV1 = ?\nC2 = 5.00% (w/v)\nV2 = 1.000 L")[0], "V₁ = 0.250 L");

// ---------------------------------------------------------------------------
// 0.4.6: acids and bases
// ---------------------------------------------------------------------------
const warnings = (src: string) => acidBlock.run(splitLines(src)).issues.filter((x) => x.level === "warning").map((x) => x.message);
const acidRow = (src: string, label: string) => acidBlock.run(splitLines(src)).result?.rows.find((r) => r.label === label)?.value;
const stepTitles = (src: string) => acidBlock.run(splitLines(src)).result?.explanation.steps.map((s) => s.title) ?? [];

// Which blocks count
eq("acid block detected", kind("HCl = 0.100 M\npH = ?"), "acid-base");
eq("pH without ? stays plain", kind("pH = 7.40\nKa = 1.8e-5"), "plain");
eq("Ksp and Ka expressions stay plain", kind("Ka = [H^+][A^-]/[HA]"), "plain");
eq("someone's own x = ? stays plain", kind("pH = 7.40\nx = ?"), "plain");
eq("dilution is still dilution", kind("M1 = 2.00 M\nV1 = ?\nM2 = 0.500 M\nV2 = 250.0 mL"), "dilution");

// Conversions
eq("pH to [H⁺]", answers(acidBlock, "pH = 3.50\n[H+] = ?"), ["[H⁺] = 3.2 × 10⁻⁴ M"]);
eq("[OH⁻] to pH", answers(acidBlock, "[OH-] = 2.5e-3 M\npH = ?"), ["pH = 11.40"]);
eq("[H₃O⁺] in Unicode and mM", answers(acidBlock, "[H₃O⁺] = 1.00 mM\npH = ?"), ["pH = 3.000"]);
eq("decimals of a pH are its sig figs", answers(acidBlock, "pOH = 4.2\npH = ?"), ["pH = 9.8"]);
eq("Ka to pKb", answers(acidBlock, "Ka = 1.8e-5\npKb = ?"), ["pKb = 9.26"]);
eq("pKₐ from the symbol menu", answers(acidBlock, "pKₐ = 4.75\nKₐ = ?"), ["Kₐ = 1.8 × 10⁻⁵"]);
eq("Kw at another temperature", answers(acidBlock, "pH = 7.40\nKw = 2.4e-14\nT = 37 °C\npOH = ?"), ["pOH = 6.22"]);
eq("other temperatures warn without Kw", warnings("pH = 7.40\nT = 37 °C\npOH = ?")[0].startsWith("Kw = 1.0 × 10⁻¹⁴ is for 25 °C"), true);
eq("25 °C and 298 K don't warn", [warnings("pH = 7.40\nT = 25 °C\npOH = ?"), warnings("pH = 7.40\nT = 298 K\npOH = ?")], [[], []]);
eq("pH and pOH both given", firstIssue(acidBlock, "pH = 7\npOH = 7\n[H+] = ?").startsWith("Give only one of pH"), true);
eq("impossible pH", firstIssue(acidBlock, "pH = 40\npOH = ?"), "A pH of 40 isn't possible in water");
eq("K can't come from a pH alone", firstIssue(acidBlock, "pH = 3\nKa = ?").startsWith("There isn't enough here to find Kₐ"), true);

// Strong acids and bases
eq("strong acid", answers(acidBlock, "HCl = 0.0250 M\npH = ?"), ["pH = 1.602"]);
eq("10⁻⁸ M HCl isn't basic", answers(acidBlock, "HCl = 1.0e-8 M\npH = ?"), ["pH = 6.98"]);
eq("very dilute strong base", answers(acidBlock, "NaOH = 1.0e-8 M\npH = ?"), ["pH = 7.02"]);
eq("two OH⁻ per formula", answers(acidBlock, "Ba(OH)2 = 0.0100 M\npH = ?"), ["pH = 12.30"]);
eq("sulfuric acid's second step", answers(acidBlock, "H2SO4 = 0.0100 M\n[H+] = ?"), ["[H⁺] = 0.0145 M"]);
eq("negative pH", answers(acidBlock, "HNO3 = 3.0 M\npH = ?"), ["pH = −0.48"]);
eq("strong acids need no Ka", firstIssue(acidBlock, "HCl = 0.10 M\nKa = 1.0e-3\npH = ?").startsWith("HCl is a strong acid"), true);
eq("insoluble hydroxide", firstIssue(acidBlock, "Mg(OH)2 = 0.10 M\npH = ?"), "Mg(OH)2 isn't soluble enough to treat as a strong base");
eq("neutral salt", firstIssue(acidBlock, "NaCl = 0.10 M\npH = ?").startsWith("NaCl is a neutral salt"), true);

// Weak acids and bases
eq("weak acid", answers(acidBlock, "CH3COOH = 0.100 M\npH = ?\npercent ionization = ?"), ["pH = 2.88", "Percent ionization = 1.3%"]);
eq("weak acid by name", answers(acidBlock, "acetic acid = 0.100 M\npH = ?"), ["pH = 2.88"]);
eq("quadratic, not the shortcut", answers(acidBlock, "HF = 0.0010 M\npH = ?"), ["pH = 3.27"]);
const note5 = (src: string) => acidBlock.run(splitLines(src)).result?.explanation.steps.find((s) => s.title.startsWith("Check the shortcut"))?.note ?? "";
eq("5% check passes", note5("CH3COOH = 0.100 M\npH = ?").startsWith("That's under 5%"), true);
eq("5% check fails", note5("HF = 0.0010 M\npH = ?").startsWith("That's over 5%"), true);
eq("Ka override", answers(acidBlock, "CH3COOH = 0.100 M\nKa = 1.75e-5\npH = ?"), ["pH = 2.881"]);
eq("very weak and dilute acid includes water", [answers(acidBlock, "HCN = 1.0e-6 M\npH = ?"), stepTitles("HCN = 1.0e-6 M\npH = ?").includes("Solve the full charge balance")], [["pH = 6.99"], true]);
eq("weak base", answers(acidBlock, "NH3 = 0.150 M\npH = ?"), ["pH = 11.21"]);
eq("weak base shows the table's Kb", acidRow("NH3 = 0.150 M\npH = ?", "Kb"), "1.8 × 10⁻⁵ (table)");
eq("salts are read as their ion", ["NaCH3COO", "CH3COONa", "CH3COO-", "acetate"].map((x) => answers(acidBlock, `${x} = 0.10 M\npH = ?`)[0]), Array(4).fill("pH = 8.87"));
eq("ammonium salt", answers(acidBlock, "NH4Cl = 0.10 M\npH = ?"), ["pH = 5.13"]);
eq("generic acid and base", [answers(acidBlock, "HA = 0.100 M\nKa = 3.0e-6\npH = ?"), answers(acidBlock, "B = 0.100 M\nKb = 3.0e-6\npOH = ?")], [["pH = 3.26"], ["pOH = 3.26"]]);
eq("formula outside the table needs a constant", firstIssue(acidBlock, "HBrO2 = 0.10 M\npH = ?").includes("isn't in the Kₐ table"), true);
eq("formula outside the table says how it was read", warnings("C4H9NH2 = 0.10 M\nKb = 5.9e-4\npH = ?")[0].includes("treated as a weak base"), true);
eq("polyprotic acid", answers(acidBlock, "H3PO4 = 0.100 M\npH = ?"), ["pH = 1.62"]);
eq("polyprotic acid shows each step", ["First ionization", "Second ionization", "Third ionization"].every((t) => stepTitles("H3PO4 = 0.100 M\npH = ?").includes(t)), true);
eq("polyprotic base", answers(acidBlock, "Na2CO3 = 0.100 M\npH = ?"), ["pH = 11.65"]);
eq("amphiprotic ion", answers(acidBlock, "NaHCO3 = 0.100 M\npH = ?"), ["pH = 8.35"]);
eq("acid amounts need a volume", firstIssue(acidBlock, "CH3COOH = 0.10 mol\npH = ?").startsWith("Give a concentration"), true);
eq("concentrated solutions warn", warnings("HCl = 6.0 M\npH = ?")[0].startsWith("Above about 1 M"), true);

// Working back from a pH
eq("Ka from pH", answers(acidBlock, "HA = 0.100 M\npH = 2.87\nKa = ?"), ["Kₐ = 1.8 × 10⁻⁵"]);
eq("Kb from pH", answers(acidBlock, "NH3 = 0.150 M\npH = 11.21\nKb = ?"), ["Kb = 1.8 × 10⁻⁵"]);
eq("weak concentration from pH", answers(acidBlock, "CH3COOH = ?\npH = 3.00"), ["[CH₃COOH] = 0.057 M"]);
eq("strong concentration in mM", answers(acidBlock, "HCl = ? mM\npH = 2.00"), ["[HCl] = 10. mM"]);
eq("pH too low for the concentration", firstIssue(acidBlock, "HA = 0.010 M\npH = 1.00\nKa = ?").startsWith("This pH needs more H⁺"), true);
eq("acid with a basic pH", firstIssue(acidBlock, "HA = 0.010 M\npH = 9.00\nKa = ?").includes("should be acidic"), true);

// Buffers
eq("buffer", answers(acidBlock, "CH3COOH = 0.10 M\nCH3COO- = 0.15 M\npH = ?"), ["pH = 4.92"]);
eq("buffer in either order, with a salt", answers(acidBlock, "CH3COONa = 0.15 M\nCH3COOH = 0.10 M\npH = ?"), ["pH = 4.92"]);
eq("buffer in moles", answers(acidBlock, "NH4Cl = 0.20 mol\nNH3 = 0.10 mol\npH = ?"), ["pH = 8.95"]);
eq("generic buffer", answers(acidBlock, "HA = 0.10 M\nA- = 0.15 M\npKa = 4.75\npH = ?"), ["pH = 4.93"]);
eq("buffer: base needed for a pH", answers(acidBlock, "CH3COOH = 0.10 M\nCH3COONa = ?\npH = 5.00"), ["[CH₃COONa] = 0.18 M"]);
eq("buffer: pKa from pH", answers(acidBlock, "HA = 0.10 M\nA- = 0.20 M\npH = 5.00\npKa = ?"), ["pKₐ = 4.70"]);
eq("buffer uses the right step", answers(acidBlock, "NaH2PO4 = 0.10 M\nNa2HPO4 = 0.10 M\npH = ?"), ["pH = 7.21"]);
eq("good buffer has no warning", warnings("CH3COOH = 0.10 M\nCH3COO- = 0.15 M\npH = ?"), []);
eq("ratio outside 0.1 to 10 warns", warnings("HF = 0.010 M\nNaF = 0.20 M\npH = ?")[0].includes("outside 0.1 to 10"), true);
eq("ratio of exactly 10 doesn't warn", warnings("CH3COOH = 0.010 M\nCH3COO- = 0.10 M\npH = ?"), []);
eq("dilute buffer warns", warnings("CH3COOH = 1.0e-5 M\nCH3COONa = 1.0e-5 M\npH = ?")[0].includes("the full equilibrium gives pH 5.27, not 4.74"), true);
eq("not a conjugate pair", firstIssue(acidBlock, "CH3COOH = 0.10 M\nNaF = 0.10 M\npH = ?").includes("aren't an acid and its conjugate base"), true);
eq("strong acid isn't a buffer", firstIssue(acidBlock, "NH3 = 0.10 M\nHCl = 0.050 M\npH = ?").startsWith("HCl is strong"), true);

// Codex review on PR 26
eq("Ka2 override for sulfuric acid", answers(acidBlock, "H2SO4 = 0.0100 M\nKa2 = 0.020\npH = ?"), ["pH = 1.806"]);
eq("Ka2 override for hydrogen sulfate, alone and in a buffer", [answers(acidBlock, "NaHSO4 = 0.10 M\nKa2 = 0.012\npH = ?"), answers(acidBlock, "HSO4- = 0.10 M\nSO4^2- = 0.10 M\nKa2 = 0.012\npH = ?")], [["pH = 1.54"], ["pH = 1.92"]]);
eq("sulfuric acid has no Ka1 to override", firstIssue(acidBlock, "H2SO4 = 0.0100 M\nKa1 = 0.020\npH = ?").startsWith("Sulfuric acid's first step is complete"), true);
eq("water counts at the precision reported", answers(acidBlock, "HCl = 1.00000e-6 M\nKw = 1.000000e-14\npH = ?"), ["pH = 5.995721"]);
const kbOnly = acidBlock.run(splitLines("Na2CO3 = 0.100 M\nKb = 0.0010\npH = ?")).result!.explanation.steps;
eq("a Kb override applies to the first step only", [kbOnly.find((s) => s.title === "Second ionization")?.note?.startsWith("This adds less than 1%"), kbOnly[0].work], [true, ["Kb₂ = 1.0 × 10⁻¹⁴ ÷ (4.300 × 10⁻⁷) = 2.326 × 10⁻⁸"]]);

// The table
eq(
	"each table form is one H⁺ short of the one before",
	ACID_SYSTEMS.flatMap((s) =>
		s.forms.flatMap((f, i) =>
			f.formulas
				.filter((x) => x !== "NH4OH")
				.flatMap((x) => {
					const counts = (text: string) => parseSpecies(text).atoms;
					const [a, b] = [counts(s.forms[0].formulas[0]), counts(x)];
					// B(OH)₃ gains OH⁻ rather than losing H⁺; H₂BO₃⁻ is the usual shorthand.
					return Object.keys(a).every((el) => (a[el] ?? 0) - (b[el] ?? 0) === (el === "H" ? i : 0)) ? [] : [x];
				}),
		),
	),
	[],
);
eq("table steps get weaker", ACID_SYSTEMS.every((s) => s.k.length === s.forms.length - 1 && s.k.every((k, i) => i === 0 || k.value.v < s.k[i - 1].value.v)), true);
eq("sodium salt matches its ion", ["Na2CO3", "K2HPO4", "NaHCO3", "KCN"].map((x) => { const k = identify(x); return k.type === "weak" ? k.system.forms[k.index].formulas[0] : k.type; }), ["CO3", "HPO4", "HCO3", "CN"]);
eq("pure water is pH 7", (-Math.log10(solveH([], 1e-14))).toFixed(6), "7.000000");
eq("guard never uses e-notation", guard(100000, 2), "1.000 × 10⁵");

// ---------------------------------------------------------------------------
// 0.4.7: equilibrium
// ---------------------------------------------------------------------------
const EQ = equilibriumBlock;
const eqWarn = (src: string) => EQ.run(splitLines(src)).issues.filter((x) => x.level === "warning").map((x) => x.message);
const eqResult = (src: string) => EQ.run(splitLines(src)).result!;
const eqGrid = (src: string) => eqResult(src).grid!.rows.map((x) => x.cells);
const RIGHT = "Q < K, so the reaction goes to the right, making more products";
const LEFT = "Q > K, so the reaction goes to the left, making more reactants";

// Which blocks count
eq("equilibrium block detected", kind("H2 + I2 <=> 2HI\n[H2] = 0.10 M\nKc = 50.5"), "equilibrium");
eq("Ksp expression with a reaction stays plain", kind("CaCO3(s) -> CaO(s) + CO2(g)\nKsp = [Ag^+][Cl^-]"), "plain");
eq("reaction with only a K stays plain", kind("N2 + 3H2 <=> 2NH3\nKc = 0.50"), "plain");
eq("grams and a K are still stoichiometry", kind("2H2 + O2 -> 2H2O\nH2 = 5 g\nK = 3"), "stoichiometry");
eq("reaction and grams are still stoichiometry", kind("2H2 + O2 -> 2H2O\nH2 = 5 g"), "stoichiometry");
eq("acid block has no reaction", kind("CH3COOH = 0.10 M\nKa = 1.8e-5\npH = ?"), "acid-base");

// ICE tables from K
eq("PCl5 decomposition", answers(EQ, "PCl5 <=> PCl3 + Cl2\n[PCl5] = 1.00 M\nKc = 0.0211"), ["[PCl₅] = 0.865 M", "[PCl₃] = 0.135 M", "[Cl₂] = 0.135 M", RIGHT]);
eq("quartic (Haber) without approximation", answers(EQ, "N2 + 3H2 <=> 2NH3\n[N2] = 0.100 M\n[H2] = 0.200 M\nKc = 0.50\n[NH3] = ?"), ["[NH₃] = 0.016 M", RIGHT]);
eq("ICE table cells", eqGrid("N2 + 3H2 <=> 2NH3\n[N2] = 0.100 M\n[H2] = 0.200 M\nKc = 0.50"), [["0.100", "0.200", "0"], ["−x", "−3x", "+2x"], ["0.100 − x", "0.200 − 3x", "2x"], ["0.092", "0.176", "0.016"]]);
eq("reaction going left", [answers(EQ, "2SO2 + O2 <=> 2SO3\n[SO3] = 0.20 M\nK = 5.0\n[O2] = ?"), eqGrid("2SO2 + O2 <=> 2SO3\n[SO3] = 0.20 M\nK = 5.0")[1]], [["[O₂] = 0.064 M", LEFT], ["+2x", "+x", "−2x"]]);
eq("already at equilibrium", answers(EQ, "H2 + I2 <=> 2HI\n[H2] = 0.10 M\n[I2] = 0.10 M\n[HI] = 0.10 M\nK = 1.0\n[HI] = ?"), ["[HI] = 0.10 M", "Already at equilibrium (Q = K)"]);
eq("huge K leaves an accurate trace", answers(EQ, "2H2 + O2 <=> 2H2O\n[H2] = 0.100 M\n[O2] = 0.0500 M\nKc = 1.0e80\n[O2] = ?"), ["[O₂] = 2.9 × 10⁻²⁸ M", RIGHT]);
eq("moles, grams and a volume", answers(EQ, "H2 + I2 <=> 2HI\nH2 = 1.00 mol\nI2 = 254 g\nV = 2.00 L\nKc = 50.5\nHI = ? mol"), ["n(HI) = 1.56 mol", RIGHT]);
eq("moles need a volume", firstIssue(EQ, "H2 + I2 <=> 2HI\nH2 = 1.00 mol\nI2 = 1.00 mol\nKc = 50.5\nHI = ?").startsWith("Add the volume"), true);
eq("pressures with Kc", answers(EQ, "N2O4(g) <=> 2NO2(g)\nP(N2O4) = 1.00 atm\nKc = 4.61e-3\nT = 25 °C\nP(NO2) = ?"), ["P(NO₂) = 0.309 atm", RIGHT]);
eq("pressures in bar keep bar", answers(EQ, "N2O4 <=> 2NO2\nP(N2O4) = 1.00 bar\nKp = 0.15\nP(NO2) = ?")[0], "P(NO₂) = 0.35 bar");
eq("pressures in kPa say which K", eqWarn("N2O4 <=> 2NO2\nP(N2O4) = 100. kPa\nKp = 0.15"), ["Pressures are converted to atm, and Kₚ is taken to be for pressures in atm"]);
eq("fractional coefficients keep their K", answers(EQ, "1/2 N2 + 3/2 H2 <=> NH3\n[NH3] = 0.50 M\nKc = 0.71\n[NH3]eq = ?")[0], "[NH₃] = 0.13 M");
eq("doubled coefficients keep their K", answers(EQ, "2H2 + 2I2 <=> 4HI\n[H2] = 0.10 M\n[I2] = 0.10 M\nK = 2550.25\n[HI] = ?")[0], answers(EQ, "H2 + I2 <=> 2HI\n[H2] = 0.10 M\n[I2] = 0.10 M\nK = 50.5\n[HI] = ?")[0]);
eq("unbalanced equation says which K", eqWarn("N2 + H2 <=> NH3\n[N2] = 0.10 M\n[H2] = 0.10 M\nK = 0.50")[0].startsWith("This equation isn't balanced as written. Using N₂ + 3H₂ ⇌ 2NH₃"), true);
eq("placeholder letters", answers(EQ, "A + 2B <=> C\n[A]eq = 0.10 M\n[B]eq = 0.20 M\nK = 12\n[C] = ?"), ["[C] = 0.048 M"]);
const shortcut = (src: string) => eqResult(src).explanation.steps.find((x) => x.title.startsWith("Check the shortcut"))?.note ?? "none";
eq("5% rule passes, fails, or is left out", [shortcut("HCN <=> H+ + CN-\n[HCN] = 0.15 M\nKa = 4.9e-10"), shortcut("HF <=> H+ + F-\n[HF] = 0.010 M\nKa = 6.4e-4"), shortcut("H2 + I2 <=> 2HI\n[H2] = 0.10 M\n[I2] = 0.10 M\nK = 50.5")].map((x) => x.slice(0, 17)), ["That's under 5%, ", "That's over 5%, s", "none"]);
eq("forgotten reactant", EQ.run(splitLines("N2 + 3H2 <=> 2NH3\n[N2] = 0.10 M\nKc = 0.50")).issues.find((x) => x.level === "error")?.message.startsWith("H₂ and NH₃ both start at 0"), true);
eq("a gap beside given amounts warns", eqWarn("AgCl(s) <=> Ag+ + Cl-\n[Cl-] = 0.10 M\nKsp = 1.8e-10"), ["No starting amount is given for Ag⁺, so it starts at 0"]);
eq("missing products don't warn", eqWarn("H2 + I2 <=> 2HI\n[H2] = 0.10 M\n[I2] = 0.10 M\nK = 50.5"), []);

// Answers from OpenStax Chemistry 2e, section 13.4 (it rounds x before subtracting, so its HI answers are 0.06, 1.06 and 1.88 M; x = 0.93498)
eq("OpenStax: ammonia", answers(EQ, "N2 + 3H2 <=> 2NH3\n[N2]eq = 4.26 M\n[H2]eq = 2.09 M\nKc = 6.00e-2\n[NH3] = ?"), ["[NH₃] = 1.53 M"]);
eq("OpenStax: hydrogen iodide", answers(EQ, "H2 + I2 <=> 2HI\nH2 = 1.00 mol\nI2 = 2.00 mol\nV = 1.00 L\nKc = 50.5"), ["[H₂] = 0.0650 M", "[I₂] = 1.07 M", "[HI] = 1.87 M", RIGHT]);
eq("OpenStax: ester, going left", answers(EQ, "CH3COOH + C2H5OH <=> CH3COOC2H5 + H2O\n[CH3COOH] = 0.15 M\n[C2H5OH] = 0.15 M\n[CH3COOC2H5] = 0.40 M\n[H2O] = 0.40 M\nK = 4.0").map((x) => x.split(" = ")[1]?.slice(0, 4)), ["0.18", "0.18", "0.37", "0.37", undefined]);

// Solids, liquids and the solvent
eq("molar solubility", answers(EQ, "Ca(OH)2(s) <=> Ca^2+ + 2OH^-\nKsp = 1.3e-6\ns = ?")[0], "Molar solubility of Ca(OH)₂ = 0.0069 M");
eq("Ksp takes an unmarked reactant as the solid", answers(EQ, "AgCl <=> Ag+ + Cl-\nKsp = 1.6e-10\ns = ?")[0], "Molar solubility of AgCl = 1.3 × 10⁻⁵ M");
eq("common ion, in g/L", answers(EQ, "AgCl(s) <=> Ag+ + Cl-\n[Cl-] = 0.10 M\nKsp = 1.8e-10\ns = ? g/L")[0], "Solubility of AgCl = 2.6 × 10⁻⁷ g/L");
eq("precipitation", answers(EQ, "AgCl(s) <=> Ag+ + Cl-\n[Ag+] = 0.10 M\n[Cl-] = 0.10 M\nKsp = 1.8e-10\n[Ag+] = ?"), ["[Ag⁺] = 1.3 × 10⁻⁵ M", LEFT]);
eq("water is the solvent beside ions", answers(EQ, "NH3 + H2O <=> NH4+ + OH-\n[NH3] = 0.10 M\nKb = 1.8e-5\n[OH-] = ?")[0], "[OH⁻] = 0.0013 M");
eq("water counts as a gas otherwise", eqResult("CO + H2O <=> CO2 + H2\n[CO] = 0.10 M\n[H2O] = 0.10 M\nK = 5.0").explanation.steps[0].work[1], "K = [CO₂][H₂] ÷ ([CO][H₂O])");
eq("unmarked solids warn", eqWarn("C + CO2 <=> 2CO\nP(CO2) = 1.0 atm\nP(C) = 1.0 atm\nKp = 2.0")[0].includes("write C(s)"), true);
eq("solid that runs out", firstIssue(EQ, "CaCO3(s) <=> CaO(s) + CO2(g)\nCaCO3 = 0.010 mol\nV = 10.0 L\nT = 1100 K\nKp = 1.0\nP(CO2) = ?").startsWith("All the CaCO₃(s) is used up"), true);
eq("concentration from Kp", answers(EQ, "CaCO3(s) <=> CaO(s) + CO2(g)\nT = 1100 K\nKp = 1.0\n[CO2] = ?")[0], "[CO₂] = 0.011 M");

// K and Q from amounts
eq("Kc from one equilibrium amount", answers(EQ, "I2 + I- <=> I3-\n[I2] = 1.000e-3 M\n[I-] = 1.000e-3 M\n[I2]eq = 6.61e-4 M\nKc = ?"), ["Kc = 776"]);
eq("Kc from a product's equilibrium amount", answers(EQ, "H2 + I2 <=> 2HI\n[H2]0 = 0.100 M\n[I2]0 = 0.100 M\n[HI]eq = 0.158 M\nKc = ?"), ["Kc = 57"]);
eq("K from all the equilibrium amounts", answers(EQ, "N2 + O2 <=> 2NO\n[N2]eq = 0.10 M\n[O2]eq = 0.20 M\n[NO]eq = 0.020 M\nKc = ?"), ["Kc = 0.020"]);
eq("unmarked amounts with K = ? are read as equilibrium", eqWarn("H2 + I2 <=> 2HI\n[H2] = 0.10 M\n[I2] = 0.10 M\n[HI] = 0.10 M\nKc = ?")[0].startsWith("These are read as the equilibrium amounts"), true);
eq("inconsistent equilibrium amounts warn", eqWarn("H2 + I2 <=> 2HI\n[H2] = 0.100 M\n[I2] = 0.100 M\n[HI]eq = 0.158 M\n[H2]eq = 0.050 M\nKc = ?")[0].includes("should be 0.021 M"), true);
eq("missing equilibrium amount", answers(EQ, "N2 + O2 <=> 2NO\n[N2]eq = 0.036 M\n[O2]eq = 0.0089 M\nKc = 4.1e-4\n[NO] = ?"), ["[NO] = 3.6 × 10⁻⁴ M"]);
eq("Q and direction", answers(EQ, "H2 + I2 <=> 2HI\n[H2] = 0.10 M\n[I2] = 0.10 M\n[HI] = 0.20 M\nKc = 50.5\nQ = ?"), ["Q = 4.0", RIGHT]);
eq("Q without K", answers(EQ, "H2 + I2 <=> 2HI\n[H2] = 0.10 M\n[I2] = 0.10 M\n[HI] = 0.20 M\nQc = ?"), ["Qc = 4.0"]);

// Kc and Kp
eq("Kc to Kp", answers(EQ, "CS2(g) + 4H2(g) <=> CH4(g) + 2H2S(g)\nKc = 0.28\nT = 900. °C\nKp = ?"), ["Kₚ = 3.0 × 10⁻⁵"]);
eq("Kp to Kc", answers(EQ, "N2 + 3H2 <=> 2NH3\nKp = 1.64e-4\nT = 400. °C\nKc = ?"), ["Kc = 0.500"]);
eq("Δn = 0 needs no temperature", answers(EQ, "H2 + I2 <=> 2HI\nKc = 50.5\nKp = ?"), ["Kₚ = 50.5"]);
eq("Δn leaves out solids", answers(EQ, "C(s) + CO2(g) <=> 2CO(g)\nKc = 1.00\nT = 1000. K\nKp = ?"), ["Kₚ = 82.1"]);
eq("Kp needs a temperature", firstIssue(EQ, "N2 + 3H2 <=> 2NH3\nKc = 0.50\nKp = ?").startsWith("Add the temperature"), true);
eq("no Kp in solution", firstIssue(EQ, "Fe^3+ + SCN^- <=> FeSCN^2+\nKc = 890\nT = 298 K\nKp = ?").startsWith("Kₚ is for gases"), true);

// Mistakes
eq("species not in the equation", firstIssue(EQ, "H2 + I2 <=> 2HI\n[H2] = 0.10 M\n[O2] = 0.10 M\nK = 5.0"), "[O₂] isn't in the equation");
eq("mixed concentration and pressure", firstIssue(EQ, "H2 + I2 <=> 2HI\n[H2] = 0.10 M\nP(I2) = 0.10 atm\nK = 5.0"), "Give all the amounts as concentrations or all as pressures");
eq("bare charge on FeSCN", firstIssue(EQ, "Fe3+ + SCN- <=> FeSCN2+\n[Fe3+] = 0.10 M\nK = 890").includes("write its charge with ^"), true);
eq("ΔH is left as a note", eqWarn("H2 + I2 <=> 2HI\n[H2] = 0.10 M\n[I2] = 0.10 M\nK = 5.0\nΔH = -9.5 kJ"), ["Not used in the calculation: ΔH isn't part of an equilibrium calculation"]);
eq("equilibrium Markdown has the ICE table", formulaMarkdown(eqResult("H2 + I2 <=> 2HI\n[H2] = 0.100 M\n[I2] = 0.100 M\nK = 50.5")).includes("|  | H₂ | I₂ | HI |\n|---|---|---|---|\n| Initial (M) | 0.100 | 0.100 | 0 |"), true);
eq("solver: nothing to react", errs(() => solveExtent([{ nu: -1, c0: 0 }, { nu: 1, c0: 0 }], 1)), true);

console.log(fail ? `\n${fail} FAILED` : "\nall passed");
(globalThis as unknown as { process: { exit(code: number): never } }).process.exit(fail ? 1 : 0);
