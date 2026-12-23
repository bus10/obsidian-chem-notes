# Changelog

## 0.4.7

- New: equilibrium blocks with ICE tables. `N2 + 3H2 <=> 2NH3` with starting amounts and `Kc = 0.50` gives the initial, change and equilibrium rows, the equilibrium amounts, and the worked steps. Any stoichiometry is solved exactly, with no "x is small" approximation. The 5% shortcut is shown as a check when it could apply.
- Works with concentrations, pressures, or moles and grams with a volume. K belongs to the equation as written, so doubled and fractional coefficients keep their own K.
- New: Q compared with K, with the direction the reaction goes.
- New: K from equilibrium amounts, or from starting amounts and one equilibrium amount (`[HI]eq = 0.158 M`). With K and all the equilibrium amounts but one, the block finds the last one.
- New: Kc and Kₚ conversions, with Δn counted from gases only.
- New: solubility from Ksp (`s = ?`, in M or g/L), including a common ion. Pure solids, pure liquids and the solvent are left out of K.
- The ICE table is included when a block is copied as Markdown.

## 0.4.6

- New: acid–base blocks. `HCl = 0.0250 M` with `pH = ?` gives the pH, pOH, [H⁺] and [OH⁻] of a strong or weak acid or base, by formula or name. Sodium, potassium and ammonium salts are read as their ion.
- Weak acids and bases use the exact quadratic. The x ≪ C shortcut and its 5% check are shown as a teaching step and never used for the answer. Polyprotic acids and bases show each step.
- Very dilute solutions include water's own H⁺ and OH⁻, so 1.0 × 10⁻⁸ M HCl has a pH of 6.98, not 8.
- New: conversions between pH, pOH, [H⁺] and [OH⁻], and between Kₐ, Kb, pKₐ and pKb.
- New: buffers with Henderson–Hasselbalch, solving for the pH, the pKₐ or either concentration. The block warns when the base-to-acid ratio is outside 0.1 to 10, and when the full equilibrium gives a different pH.
- New: working back from a pH to Kₐ, Kb or a concentration.
- A table of Kₐ and Kb values at 25 °C, with sources shown in the block. Any value can be overridden with a `Ka`, `Kb`, `pKa` or `pKb` line, and `Kw` can be set for other temperatures.
- Worked steps no longer show some large whole numbers in e-notation.

## 0.4.5

- New: dilution blocks. `M1 = 2.00 M`, `V1 = ?`, `M2 = 0.500 M`, `V2 = 250.0 mL` solves M₁V₁ = M₂V₂ for the value marked `?`, in M, mM, g/L, %, ppm or ppb, and says how to make the solution.
- New: gas-law blocks. `P`, `V`, `n`, `T` use PV = nRT with the R that matches the pressure unit. `P1`, `V1`, `T1`, `P2`, ... use the combined gas law, which becomes Boyle's, Charles's, Gay-Lussac's or Avogadro's law when a quantity is left out. Temperatures in °C and °F are converted to kelvin, and amounts can be given or asked for in grams with a formula.
- New: solution preparation. `make 250.0 mL of 0.100 M NaCl` gives the mass to weigh. Also works from a stock (`from 6.00 M`), and for % (w/w), % (w/v) and % (v/v).
- New: concentration blocks. From `solute`, `solvent`, `solution` and `density` lines, the block works out molarity, molality, mass %, volume %, ppm, ppb and mole fraction. Molality needs the solvent's mass and never assumes one. When ppm is estimated as mg/L, the block says so.
- New: physical constants (`R`, `Ratm`, `NA`, `F`, `h`, `c`, `kB` and more) can be used in the units calculator, and "Insert a physical constant" opens a searchable list. The values come from one CODATA 2022 table that the symbol menu also uses. Constants that are exact by definition never limit sig figs.
- Units calculator: numbers in e-notation, such as `1.0e-9`, no longer set off the "whole numbers count as written" hint.

## 0.4.4

- New: calculation blocks. A ```` ```chem ```` block with a reaction and amounts (`H2 = 4.00 g`, `O2 = 16.0 g`, optionally `actual H2O = 15.2 g`) shows the balanced equation, molar masses, moles, limiting reactant, excess left over, theoretical and percent yield, worked steps with the sig-fig reasoning, and a copy-as-Markdown button. Works in Reading view and Live Preview, recalculates as you edit, and leaves the note text alone. Blocks without amounts render as before. Can be turned off in settings.

- Charges written without `^` are read the way they're meant: `Fe2+` is Fe²⁺ (55.845 g/mol, not Fe₂⁺), `SO42-` is SO₄²⁻ and `Hg22+` is Hg₂²⁺. Molecular ions such as `NH4+`, `NO3-`, `O2+` and `I3-` keep their subscripts. Balancing, molar mass, stoichiometry, naming, formatting and live typing all read charges this way.
- Genuinely ambiguous charges, such as `O2-` (oxide or superoxide) and `N3-` (nitride or azide), are read as the single-atom ion, with a note that shows how to write the other one.
- Live typing: `Fe2` then `+` gives Fe²⁺. Typing an arrow straight after a formula, as in `O2->`, still gives O₂→.
- Naming: mixed oxidation states (`Fe3O4` iron(II,III) oxide, `Pb3O4` lead(II,IV) oxide, `Mn3O4`, `Co3O4`) and alkali-metal superoxides (`KO2` potassium superoxide), in both directions.
- Naming tells an invalid formula apart from a valid one it can't name yet (shown in grey, not as an error).
- Formulas are checked more strictly: empty brackets (`H2()O`), counts of 0, charges without `^` after the sign (`Fe+2`), a charge of 0 or above 12, bare decimals (`2.5H2O`), electrons with a charge other than 1−, nesting deeper than 8 brackets and atom counts above 10⁹ are rejected with an explanation. `Fe^+2` is accepted as Fe²⁺.
- Manganese lists +3 among its common charges. The atomic mass unit uses the CODATA 2022 value.

## 0.4.3

- Equations with fractional hydrates such as `CaSO4*0.5H2O` now balance.
- Significant-figure rounding is exact for half steps (1.005 to 3 sig figs gives 1.01), and answers with ambiguous trailing zeros use scientific notation (1200 to 2 sig figs gives 1.2 × 10³).
- Temperature conversions keep every decimal place of the reading (25.000 °C gives 298.150 K) and no longer lose precision near 0 °C.
- The stoichiometry helper reports no limiting reactant, and nothing left over, when reactants are in exact proportion.
- The stoichiometry helper shows an error instead of ignoring input when you enter both reactant and product amounts, or more than one product.
- Formulas with invalid atom counts (like `H0`) and malformed amounts are rejected with an error.

## 0.4.2

- Chem Notes settings now show up in Obsidian's settings search (Obsidian 1.13 and later). Older versions show the same settings page as before.

## 0.4.1

- Periodic table cells are positioned with CSS custom properties instead of inline styles (community directory review fix).
- The clickable `[Ar]` core in electron configurations uses a dotted bottom border instead of a dotted underline, which older Obsidian versions don't fully support.

## 0.4.0

First public release.

- **Chem mode:** type `H2SO4`, `Fe^3+` or `->` and get H₂SO₄, Fe³⁺ and → as you type. Toggle it from the status bar, the ribbon or the command palette.
- **Symbol menu:** type `;` then a name (`;delta`, `;Ksp`, `;NA`, `;config Fe`) to insert symbols, constants and electron configurations.
- **Balance equation:** balances the equation on the current line, including ions, redox and half-reactions.
- **Formula ⇄ name converter:** iron(III) sulfate ⇄ Fe₂(SO₄)₃, acids, molecular compounds, hydrates and ions.
- **Molar mass** with a mass-percent breakdown (IUPAC or textbook atomic masses).
- **Stoichiometry helper:** limiting reactant, theoretical yield and leftover excess, rounded to your sig figs.
- **Units & significant figures calculator:** counts sig figs, rounds calculations by the sig-fig rules and converts units.
- **Periodic table** pop-up with molar mass, electronegativity, common charges and electron configurations. Clicking the `[Ar]` in an electron configuration opens argon in the table instead of trying to follow a link.
- `chem` code blocks and `` `ce: ...` `` inline code render as formatted chemistry in Live Preview and reading view. The fence name works in any case (`chem`, `Chem`, `CHEM`).
