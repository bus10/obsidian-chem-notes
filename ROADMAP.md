# Roadmap

How Chem Notes is planned to grow. The guiding rules are the same as for the code: scientific correctness first, offline and lightweight, Unicode output, chemistry logic kept apart from UI code, and every feature covered by tests.

Versions stay on 0.4.x until 0.4.9, then move to 0.5.0. The version numbers below are targets, not promises.

## Status key

- **Done**: merged, or committed and waiting for release
- **Next**: being worked on now
- **Planned**: agreed, not started
- **Later**: worth doing once the earlier work is stable
- **Not planned**: considered and left out, with the reason

## 0.4.4: Scientific accuracy and validation (Released)

Every item from the independent review was checked against the code before anything changed.

| Finding | Confirmed? | What changed |
|---|---|---|
| `Fe2+` read as Fe₂⁺ (111.69 g/mol) | Yes | Bare charges are read by one shared rule. `Fe2+` → Fe²⁺, `SO42-` → SO₄²⁻, `Hg22+` → Hg₂²⁺, `CO3 2-` → CO₃²⁻. `NH4+`, `NO3-`, `O2+`, `H2+` and `I3-` keep their subscripts. |
| Same ambiguity in redox balancing | Yes | Balancing uses the same parser, so `Fe2+ + Ce4+ -> Fe3+ + Ce3+` now balances as written. |
| Inconsistent across tools | Yes | Parsing, formatting, live typing and naming all use the same rule. A property test checks that they agree. |
| `Fe3O4` "charges don't balance" | Yes | Mixed oxidation states: iron(II,III), lead(II,IV), manganese(II,III) and cobalt(II,III) oxide, in both directions. |
| `KO2` "charges don't balance" | Yes | Alkali-metal superoxides are supported in both directions. |
| Unsupported vs. invalid formulas | Yes | Invalid formulas say why they're invalid. A valid formula the converter can't name is shown in grey, not as an error. |
| `H2()O` accepted as water | Yes | Empty brackets, counts of 0, malformed charges, a charge of 0 or above 12, bare decimals, wrong electron charges, nesting deeper than 8 brackets and counts above 10⁹ are rejected with an explanation. |
| Deprecated ESLint | Yes, but blocked | ESLint 9 is end-of-life. `eslint-plugin-obsidianmd` 0.6.0 (the same rules the community directory uses) depends on `@microsoft/eslint-plugin-sdl` and `eslint-plugin-import`, which only allow ESLint 9. Forcing ESLint 10 with `--legacy-peer-deps` would lint differently from the directory's scanner. Upgrade once `eslint-plugin-obsidianmd` supports ESLint 10. |

Some ambiguity can't be resolved automatically. `O2-` could be oxide (O²⁻) or superoxide (O₂⁻), and `N3-` could be nitride or azide. Chem Notes reads these as the single-atom ion, because that's what general-chemistry notes usually mean, and shows a note explaining how to write the other ion (`O2^-`, `N3^-`). Writing charges with `^` is always unambiguous.

Audit results with no change needed:

- Atomic weights match the IUPAC abridged values.
- Sig-fig rules match standard general-chemistry conventions: × and ÷ use sig figs, + and − use decimal places, log keeps mantissa digits equal to sig figs, and antilog does the reverse.
- Rounding is exact at half steps.
- Unit factors are exact SI definitions where those exist, and the temperature offsets are exact.
- The constants in the symbol menu are correct to the digits shown. `Kw` now says "at 25 °C".
- Property-based tests (fast-check) ran thousands of random cases for balancing, rounding, conversions and stoichiometry and found no failures.
- No leaked listeners or timers. DOM listeners live on elements that are discarded with their modal or view.

### Interactive chemistry blocks (shipped early, in 0.4.4)

Write a reaction and what you have, and the block shows the whole calculation:

````
```chem
2H2 + O2 -> 2H2O
H2 = 5 g
O2 = 32 g
actual H2O = 30.1 g
```
````

- **Shows:** the balanced equation, molar masses, the given amounts and their mole conversions, the limiting reactant, excess left over, theoretical yield, percent yield when an actual yield is given, expandable step-by-step working, and a copy-as-Markdown button.
- **Errors:** they appear inline, under the line that caused them.
- **Existing blocks:** a block with no `=` amount lines renders exactly as before, so existing notes don't change.
- **Where it works:** Reading view, Live Preview, light and dark themes, and mobile. The block recalculates whenever its text changes, and the note's Markdown is never rewritten.
- **Code layout:** blocks are dispatched through a small registry of block types. Each type has a pure parse-and-calculate step and a renderer, so new kinds of block (dilution, ICE, gas laws) plug in without touching the others.

### Step-by-step explanations (started in 0.4.4, grows in each release)

A small, UI-free model of a worked calculation: given values, formula, substitution, intermediate results kept at full precision, the rounded answer, and the sig-fig reasoning. It renders to the panel and to Markdown. The chemistry blocks use it first, then the stoichiometry modal and the units calculator.

## 0.4.5: Solutions and gases (Done)

All of these are `chem` block types that plug into the block registry, and every one shows its worked steps through the shared explanation model.

- **Dilution:** M₁V₁ = M₂V₂ (or C₁V₁ = C₂V₂), solving for whichever value is marked `?`, with units converted automatically. Molarity, mass per volume, %, ppm and ppb all work, but both concentrations must be the same kind. Concentrating instead of diluting gives a warning.
- **Concentration:** molarity, molality (needs the solvent mass, never assumed), mass %, volume %, ppm/ppb and mole fraction, from `solute`, `solvent`, `solution` and `density` lines. Without a density, ppm is approximated as mg/L, and the block says so.
- **Solution preparation:** "make 250.0 mL of 0.100 M NaCl" gives the mass to weigh out, including hydrates. It also works from a stock solution, and for % (w/w), % (w/v) and % (v/v).
- **Gas laws:** PV = nRT with the R that matches the pressure unit, and the combined gas law. Quantities left out on both sides are held constant, which covers Boyle's, Charles's, Gay-Lussac's and Avogadro's laws. Temperatures are converted to kelvin, keeping their decimal places.
- **Constants:** `R` (in four unit sets), `NA`, `F`, `h`, `c`, `kB`, `qe`, `Vm`, `amu` and `me` can be used in calculator expressions, and there's a searchable constants reference. The values come from one CODATA 2022 table that the symbol menu also uses. Constants that are exact by the 2019 SI definitions never limit sig figs.

Still to do: units inside calculator expressions (today a constant is used in the units the explanation shows), and solving gas density and molar mass (PM = dRT).

## 0.4.6: Acids and bases (Done, not yet released)

- **Quantities:** pH, pOH, [H⁺] and [OH⁻] convert between each other, and so do Kₐ, Kb, pKₐ and pKb.
- **Strong acids and bases:** these include very dilute solutions, where water's own H⁺ matters. For example, 1.0 × 10⁻⁸ M HCl has a pH of 6.98, not 8.
- **Weak acids and bases:** solved with the exact quadratic. The x ≪ C approximation and the 5% check are shown as a teaching step, and are never used silently. Every answer is checked against the full charge balance, which takes over when water or a later ionization step changes the pH.
- **Buffers:** Henderson–Hasselbalch, solving for any of its four quantities, with a warning when the base-to-acid ratio is outside 0.1–10 or the full equilibrium gives a different pH.
- **Working back:** Kₐ or Kb from a pH, and the concentration that gives a pH.
- **Kₐ values:** a small table of common acids and bases with sources, and any value can be overridden. Polyprotic acids show each step.
- **Temperature:** Kw = 1.0 × 10⁻¹⁴ is stated as valid at 25 °C. A `Kw` line sets it for other temperatures.

Still to do: full polyprotic speciation (the concentration of every form at a given pH), neutralization and titrations, and mixtures other than a conjugate pair.

## 0.4.7: Equilibrium (Done, not yet released)

- **ICE tables:** as a `chem` block type, for any stoichiometry. The extent of reaction is solved numerically between the points where something runs out, so cubic and higher cases are exact, with no approximation. Quadratics show the quadratic, and the 5% check is a teaching step.
- **Q and K:** the reaction quotient, and the direction the reaction goes.
- **Finding K:** from equilibrium amounts, or from starting amounts and one equilibrium amount.
- **Kc and Kp:** converted using Δn of gases only.
- **Solubility:** from Ksp, with or without a common ion.
- **Export:** the table is part of the copied Markdown.

Still to do: solving for a starting amount, percent dissociation, linked equilibria (such as a solid that dissolves in acid), and the effect of temperature on K.

## 0.4.8: Redox and validation (Planned)

- **Oxidation states:** assigned by rules, including the exceptions: peroxides, superoxides and metal hydrides. Mixed states are shown as averages, such as Fe +8/3 in Fe₃O₄. Organic carbon is reported per formula, not per atom.
- **Half-reactions:** balanced in acidic or basic solution by adding H₂O, H⁺ or OH⁻ and e⁻, with each step shown. The existing balancer already handles full ionic equations.
- **Validation:** limited to `chem` blocks and `` `ce:` `` inline code. It flags unbalanced equations, charge imbalance, unknown elements and ambiguous charges, with quick fixes. There's a setting for it, which is on by default. Validation is never applied to ordinary prose, because ordinary text such as "acid-base", "CO2-neutral" or "pH 7" would set off false alarms.

## 0.4.9: Fixes and polish

Left free for fixes and polish before 0.5.0.

## 0.5.0: Molecular structure (Planned, limited scope on purpose)

Drawing a structure from a molecular formula alone is often impossible: C₂H₆O is ethanol or dimethyl ether. So the scope is deliberately limited:

- **Single-central-atom species** (CO₂, NH₃, SO₄²⁻, XeF₄, ClF₃, and so on):
  - valence electrons and the Lewis structure that minimizes formal charges
  - resonance forms
  - the VSEPR AXₘEₙ class, geometry and ideal bond angles
  - polarity from geometry and electronegativity

  Anything outside this scope gets a clear "can't draw this from a formula" message. Real bond angles that differ from the ideal (such as 104.5° in water) are labelled as experimental values, not computed ones.
- **SMILES input** for everything else, rendered in 2D, as an optional feature that loads only when used. Libraries considered:
  - smiles-drawer (MIT, small, offline): the preferred option
  - OpenChemLib JS: about 2 MB
  - RDKit.js: a WebAssembly build of several MB, too heavy for this plugin
- **3D models:** later at the earliest. Tools such as 3Dmol.js are large and need 3D coordinates, which can't be computed reliably offline in a small plugin.

## Later

- **Chemistry sidebar:** one view with the calculators, a recent-calculation history (capped and stored in plugin data), and favourites.
- **Periodic table:** trends overlays (electronegativity, radius, ionization energy) and isotope data.
- **Flashcards:** generated as Markdown in the formats the popular spaced-repetition plugins already read (`Question::Answer`). Chem Notes won't build its own spaced-repetition system.
- **Reaction and ion reference cards:** these will be offered as note templates rather than new UI.
- **Settings:** grouped into sections as features grow, with every major feature switchable.

## My suggestions (not in the review)

- **Empirical and molecular formulas:** from percent composition or combustion analysis.
- **Thermochemistry:** q = mcΔT, calorimetry, and Hess's law.
- **Net ionic equations:** from a molecular equation, using solubility rules. Students need this often, and the naming and parsing code already exists.
- **Static Markdown copy of a block:** a command that turns a calculation block into plain Markdown, so it reads correctly in Obsidian Publish, exports and other Markdown apps.
- **Error positions:** point to the exact character in a formula that couldn't be read.

## Not planned

- **Configurable keyboard shortcuts:** Obsidian already lets users assign a hotkey to any command. Every feature will be a command, so it can have a shortcut.
- **Laboratory report templates as a feature:** Obsidian's Templates core plugin does this already. Chem Notes may ship example templates in the docs instead.
- **Computer-algebra or arbitrary-precision math libraries** (decimal.js, mathjs, Algebrite): not needed. Exact rational arithmetic and decimal-shift rounding are already in place.
