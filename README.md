# Chem Notes (Obsidian plugin)

Chemistry notation and calculators for Obsidian, for course notes, lab write-ups and research
notebooks. Everything is saved as ordinary Unicode text (H₂SO₄, Fe³⁺, →), so it looks right in
every view, on mobile, in exports, and when you copy it somewhere else. No LaTeX needed.

![Chem mode formatting equations as you type](docs/screenshots/chem-mode.png)

## What it does

**Chem mode (live typing).** Toggle it from the "Chem: on/off" status-bar item, the flask icon in the
left ribbon, or the command palette.

| You type | You get |
|---|---|
| `H2SO4` | H₂SO₄ |
| `Ca3(PO4)2` | Ca₃(PO₄)₂ |
| `2H2 + O2 -> 2H2O` | 2H₂ + O₂ → 2H₂O (coefficients stay full size) |
| `Fe^3+`, `SO4^2-`, `Na^+` | Fe³⁺, SO₄²⁻, Na⁺ |
| `6.02 x 10^23`, `10^-14` | 6.02 x 10²³, 10⁻¹⁴ |
| `<=>`, `<->` | ⇌, ↔ |

It skips code, `$math$` and links. Ctrl/Cmd+Z right after a conversion undoes it.
Note: in chem mode any digit right after a letter becomes a subscript, so "Q1" turns into Q₁.
Put a space in ("Q 1") or turn chem mode off for that bit.

![The ; symbol menu listing equilibrium constants](docs/screenshots/symbol-menu.png)

**Symbol menu.** Type `;` then a name: `;delta` Δ, `;dH` ΔH°, `;Ksp` Kₛₚ, `;Ka` Kₐ,
`;eq` ⇌, `;dot` ·, `;deg` °, `;ppt` ↓, `;gas` ↑, `;NA` 6.022 × 10²³ mol⁻¹, `;R`, `;Ratm`,
`;F`, `;h`, `;c`, `;kB`, `;Vm`, `;Ea`, `;ts` ‡, `;hv` hν, `;ang` Å, `;config`, `;lambda`, `;sigma`, `;pi`... Type just `;` after a space to browse all.

**Commands** (Ctrl/Cmd+P, search "Chem Notes"; assign hotkeys in Settings → Hotkeys):

Charges can be written with `^` (`Fe^2+`, always unambiguous) or bare (`Fe2+`, `SO42-`, `NH4+`).
Bare charges are read the way they're usually meant: `Fe2+` is Fe²⁺ and `SO42-` is SO₄²⁻, while
`NH4+`, `NO3-` and `O2+` keep their subscripts. Where both readings are real, as with `O2-` (oxide or
superoxide), the single-atom ion is used and a note says how to write the other.

- **Balance equation**: put the cursor on a line like `Fe + O2 -> Fe2O3` and run it:
  `4Fe + 3O₂ → 2Fe₂O₃`. Handles states `(aq)`, ions and redox
  (`MnO4^- + Fe^2+ + H^+ -> Mn^2+ + Fe^3+ + H2O`), half-reactions with `e-`, hydrates.
  Separate species with ` + ` (spaces around the plus).

![Equations balanced with the Balance equation command](docs/screenshots/balance.png)
- **Molar mass of selected formula**: shows a breakdown with mass percent, and can insert
  "(M = 98.07 g/mol)". Uses IUPAC standard atomic weights by default; switch to textbook rounding
  (2 decimals, O = 16.00) in settings if your course's periodic table uses it.
- **Format selection (or line) as chemistry**: converts text you pasted or typed with chem
  mode off. Also understands bare charges (`Na+ Cl-`), `*` hydrates and `_x` / `^{...}`.
- **Convert selection back to plain text**: the reverse (H₂O → H2O, Fe³⁺ → Fe^3+).
- **Toggle subscript / superscript on selection**, **Insert → / ⇌**.

**Chemistry tools**

- **Stoichiometry helper**: put the cursor on a reaction (it doesn't need to be balanced) and run
  the command. Type the grams or moles you have; it balances the equation, converts to moles,
  finds the limiting reactant, theoretical yield and leftover excess, and rounds to the sig figs
  of your inputs. "Insert into note" drops a summary table below the line.

  ![Stoichiometry helper finding the limiting reactant and theoretical yield](docs/screenshots/stoichiometry.png)
- **Electron configurations**: type `;config Fe` and pick `[Ar]4s²3d⁶` or the full
  `1s²2s²2p⁶3s²3p⁶4s²3d⁶`. Works for ions too: `;config Fe3+` gives `[Ar]3d⁵` (4s electrons
  leave first), `;config O2-`, `;config Cu+`. Handles exceptions like Cr and Cu. There's also a
  command that adds the configuration after a selected element. Click the noble-gas core
  (the `[Ar]` in `[Ar]3d⁵`) to open that element in the periodic table; in Source mode, use
  Ctrl/Cmd-click.
- **Formula ⇄ name**: select a formula or a name and run "Convert formula ⇄ name" (or run it
  with nothing selected and type). `Fe2(SO4)3` gives iron(III) sulfate and `iron(III) sulfate` gives
  Fe₂(SO₄)₃. It knows ionic compounds with Roman numerals and polyatomic ions, acids
  (H₂SO₄ sulfuric acid, HCl(aq) hydrochloric acid), binary molecular compounds with prefixes
  (N₂O₄ dinitrogen tetroxide), hydrates (CuSO₄·5H₂O copper(II) sulfate pentahydrate), mixed
  oxidation states (Fe₃O₄ iron(II,III) oxide), peroxides and superoxides (KO₂), single ions
  (SO₄²⁻ sulfate ion), elements and common names like ammonia and methane. Older names such as
  ferric sulfate are shown too and accepted as input. "Insert" replaces the selection; "Insert both"
  keeps it and adds the other form in brackets.

  ![Formula and name converter](docs/screenshots/formula-name.png)
- **Units & significant figures**: one box for three jobs:
  - a number tells you its sig figs: `0.00250` has 3, `1500` has 2 (and it tells you why)
  - a calculation is rounded by the sig-fig rules: `12.0 * 3.456 / 2.1` = 20., `25.0 + 3.14159`
    = 28.1, `-log(2.50 x 10^-4)` = 3.602, `10^-4.75` = 1.8 × 10⁻⁵. Mixed steps such as
    `(12.0 + 3.456) * 2.10` are handled without rounding in the middle
  - a conversion keeps the sig figs of your measurement: `25.0 mL to L` = 0.0250 L,
    `1.50 atm to kPa` = 152 kPa, `37.0 °C to K` = 310.2 K, `8.3145 J/(mol K) to cal/(mol K)`.
    Add a formula to go between grams and moles: `5.00 g NaCl to mol` = 0.0856 mol,
    `0.100 M NaCl to g/L` = 5.84 g/L. Understands SI prefixes, L, M, atm, torr, mmHg, bar,
    psi, cal, eV, Å, °C, °F, inches, pounds and more. `123456 to 3 sf` just rounds.

  Physical constants work in calculations: `R`, `Ratm`, `NA`, `F`, `h`, `c`, `kB` and more, so
  `h * c / 500e-9` gives the energy of a 500 nm photon (3.97 × 10⁻¹⁹). The defined constants are
  exact and never limit sig figs. Calculations don't carry units, so each constant is in the units
  the explanation shows. "Insert a physical constant" opens a searchable list of them.

  "Insert answer" puts in the result; "Insert with working" adds "25.0 mL = 0.0250 L". There's
  also a quick "Count significant figures in selection" command.

  ![Units and significant figures calculator](docs/screenshots/sig-figs.png)
- **Periodic table**: the table icon in the ribbon or the "Open periodic table" command. Search by
  name, symbol or number; click an element to see molar mass, electronegativity, common charges and
  electron configuration, and insert any of them. Double-click inserts the symbol.

![Periodic table pop-up with iron selected](docs/screenshots/periodic-table.png)

**Calculation blocks.** Write a reaction and what you have in a ```` ```chem ```` block:

````
```chem
2H2 + O2 -> 2H2O
H2 = 4.00 g
O2 = 16.0 g
actual H2O = 15.2 g
```
````

The block shows the balanced equation, molar masses, moles of each amount, the limiting reactant,
what's left of the excess reactant, the theoretical yield and, with an `actual` line, the percent
yield. "Show steps" opens the worked solution: each formula, the numbers substituted in, and the
intermediate results, which aren't rounded until the final answer. A note explains the sig figs.
The copy button copies everything as Markdown. Amounts can be in g, mg, kg, mol or mmol, the
equation doesn't need to be balanced, and a single product amount works backwards to the
reactants. Mistakes show up under the line that caused them. The note itself stays plain text, and
the block recalculates whenever you edit it. You can turn this off in settings.

**Solution and gas blocks.** The same kind of block also works out solutions and gases. Mark the
value to find with `?`, optionally with the unit you want it in (`V2 = ? mL`):

````
```chem
M1 = 2.00 M
V1 = ?
M2 = 0.500 M
V2 = 250.0 mL
```
````

- **Dilution**: `M1`, `V1`, `M2`, `V2` (or `C1`, `C2`), M₁V₁ = M₂V₂ for any one of them. The
  concentrations can be in M, mM, g/L, % or ppm, as long as both are the same kind. Mass
  fractions (% (w/w), ppm, ppb) pair with masses of solution, so `V2 = 500.0 g` there.
- **Gas laws**: `P`, `V`, `n` and `T` use PV = nRT, with the value of R that matches your pressure
  unit. Numbered names (`P1`, `V1`, `T1`, `P2`, ...) use the combined gas law. Anything left out on
  both sides is held constant, so it becomes Boyle's, Charles's, Gay-Lussac's or Avogadro's law.
  Temperatures can be in K, °C or °F, and `n = 4.40 g CO2` or `n = ? g O2` work in grams.
- **Making a solution**: `make 250.0 mL of 0.100 M NaCl` gives the mass to weigh (hydrates
  included). Add `from 6.00 M` to dilute a stock instead. `make 500.0 g of 5.00% NaCl`,
  `make 250.0 mL of 0.90% (w/v) NaCl` and `make 100.0 mL of 70.0% (v/v) ethanol` work too.
- **Concentration units**: give `solute = 5.00 g NaCl` and `solvent = 100.0 g water`, a
  `solution = 250.0 mL` volume or mass, or a `density = 1.03 g/mL` line, and the block works
  out every concentration it can: molarity, molality, mass %, volume %, ppm, ppb and mole
  fraction. Molality needs the solvent's mass, which is never guessed from a volume. Without a
  density, ppm is estimated as mg/L, and the block says so.

**Acid–base blocks.** Give an acid or base with its concentration and ask for the pH:

````
```chem
CH3COOH = 0.100 M
pH = ?
```
````

- **pH, pOH, [H⁺], [OH⁻]**: give any one and mark another with `?`. `Ka`, `Kb`, `pKa` and `pKb`
  convert the same way, for an acid and its conjugate base.
- **Strong acids and bases**: `HCl`, `HNO3`, `H2SO4` (with its weak second step), `NaOH`,
  `Ba(OH)2` and others. Very dilute solutions include the H⁺ from water, so 1.0 × 10⁻⁸ M HCl comes
  out at pH 6.98.
- **Weak acids and bases**: by formula (`HF`, `NH3`), name (`acetic acid`) or salt (`CH3COONa`,
  `NH4Cl`). The answer uses the exact quadratic. The x ≪ C shortcut and its 5% check are shown as a
  step. Polyprotic acids such as `H3PO4` show every ionization.
- **Buffers**: give the acid and its conjugate base (`CH3COOH = 0.10 M`, `CH3COONa = 0.15 M`), in M
  or in mol. Put `?` on one of them and give a `pH` to find how much you need. The block warns when
  Henderson–Hasselbalch isn't reliable.
- **Working back**: a concentration and a `pH` give `Ka = ?` or `Kb = ?`, and a `pH` gives
  `CH3COOH = ?`.
- **Constants**: common acids and bases are built in, at 25 °C, from OpenStax *Chemistry 2e*, the CRC
  Handbook, and Martell and Smith. The block names its source. Add a `Ka`, `Kb`, `pKa` or `pKb` line
  to use your own value, `Ka1` and `Ka2` for separate steps, or `HA = 0.100 M` for an unnamed acid.
  For other temperatures, add a `Kw` line.

**Equilibrium blocks.** Give a reaction, the starting amounts and K, and the block fills in the ICE table:

````
```chem
N2 + 3H2 <=> 2NH3
[N2] = 0.100 M
[H2] = 0.200 M
Kc = 0.50
[NH3] = ?
```
````

- **ICE tables**: any stoichiometry, solved exactly. Amounts can be in M, as pressures (`P(N2) = 0.50 atm`), or
  in mol or g with a `V = 2.00 L` line. Anything not given starts at 0. Leave out the `?` line to
  get every equilibrium amount.
- **Q and K**: the block compares Q with K and says which way the reaction goes. `Q = ?` asks for Q alone.
- **Finding K**: mark equilibrium amounts with `eq`, like `[HI]eq = 0.158 M`, and ask for `Kc = ?` or
  `Kp = ?`. One equilibrium amount is enough if the starting amounts are given.
- **Kc and Kp**: `Kc = 0.50`, `T = 400. °C` and `Kp = ?` converts between them. Kₚ is for pressures in atm, or
  in bar if that's what you use.
- **Solubility**: `AgCl(s) <=> Ag+ + Cl-` with `Ksp = 1.8e-10` and `s = ?`. Add `[Cl-] = 0.10 M` for a common ion.
- **States**: mark solids and pure liquids with `(s)` and `(l)`, because they're left out of K. K belongs to
  the equation as you write it, including doubled or fractional coefficients.

Every block shows the worked steps and the sig-fig reasoning, and copies as Markdown.

**Rendering.** A ```` ```chem ```` block without amounts shows its lines formatted, and inline code
like `` `ce: CuSO4*5H2O` `` renders as CuSO₄·5H₂O in Live Preview and reading view. Handy if you want the
source to stay searchable as "H2O".

![A chem block and inline ce: code rendered in reading view](docs/screenshots/chem-block.png)

## Settings

- Chem mode on/off, and each live conversion (subscripts, caret superscripts, arrows) separately
- Symbol menu trigger character (default `;`)
- Atomic masses: Standard (IUPAC) or Textbook (2 decimals)
- Molar mass decimal places
- Noble-gas shorthand for electron configurations
- Calculation blocks on/off

## Install

Once Chem Notes is in the community directory: Settings → Community plugins → Browse, search
for **Chem Notes**, then Install and Enable.

### Manual install

Download `main.js`, `manifest.json` and `styles.css` from the latest [release](https://github.com/bus10/obsidian-chem-notes/releases), or build them with `npm run build`.

1. In your vault folder, open `.obsidian/plugins/` (show hidden files; create `plugins` if missing).
2. Make a folder called `chem-notes` and copy `main.js`, `manifest.json` and `styles.css` into it.
3. In Obsidian: Settings → Community plugins → turn off Restricted mode if needed → reload the
   list → enable **Chem Notes**.

Works on desktop and mobile (copy the same folder into the vault on your phone, or sync it).

## Privacy

Chem Notes works entirely offline. It makes no network requests, collects no telemetry, needs no
account, and only touches the note you're editing. All element data is bundled with the plugin.

Clipboard: the plugin never reads your clipboard. It only writes to it when you select a copy
button ("Copy value" in the molar mass window, the copy icon in the formula ⇄ name and units
windows, or the copy icon on a calculation block), and then it copies just that result.

## Develop

```
npm install
npm run build      # builds main.js
npm test           # example tests, then property-based tests (fast-check)
npm run lint       # Obsidian's ESLint and CSS rules (what the community directory checks); warnings fail
npm run check-versions  # manifest.json, package.json, package-lock.json and versions.json agree
```

The property tests in `test/properties.ts` check rules that hold for every input (balanced equations conserve atoms and charge in lowest terms, rounding is idempotent, conversions round-trip, the limiting reactant runs out first) on a few thousand random cases. A failure prints the shrunk counterexample and its seed; replay it with `FC_SEED=<seed> npm run test:props`, or search longer with `FC_RUNS=20000 npm run test:props`. fast-check is a dev dependency and isn't bundled into `main.js`.

### Releasing

1. Add a `## x.y.z` section to `CHANGELOG.md`.
2. `npm version patch` (or `minor` / `major`). This updates `package.json`, `manifest.json` and
   `versions.json`, commits, and creates the tag `x.y.z`.
3. `git push --follow-tags`. The release workflow checks the tag matches `manifest.json`, lints,
   tests, builds, attests the files, and creates a draft GitHub release with `main.js`,
   `manifest.json` and `styles.css`. Review it and select **Publish release**.

## License

[MIT](LICENSE)
