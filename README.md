# Chem Notes (Obsidian plugin)

Fast, friendly chemistry in Obsidian, whether you're taking notes for a high-school or
university course, writing up labs, or keeping a research notebook. Everything is saved as ordinary
Unicode text (H₂SO₄, Fe³⁺, →), so it looks right in every view, on mobile, in exports,
and when you copy it somewhere else. No LaTeX needed.

## What it does

**Chem mode (live typing).** Toggle it from the ⚗ status-bar item, the flask icon in the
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

**Symbol menu.** Type `;` then a name: `;delta` Δ, `;dH` ΔH°, `;Ksp` Kₛₚ, `;Ka` Kₐ,
`;eq` ⇌, `;dot` ·, `;deg` °, `;ppt` ↓, `;gas` ↑, `;NA` 6.022 × 10²³ mol⁻¹, `;R`, `;Ratm`,
`;F`, `;h`, `;c`, `;kB`, `;Vm`, `;Ea`, `;ts` ‡, `;hv` hν, `;ang` Å, `;config`, `;lambda`, `;sigma`, `;pi`... Type just `;` after a space to browse all.

**Commands** (Ctrl/Cmd+P, search "Chem Notes"; assign hotkeys in Settings → Hotkeys):

- **Balance equation** – put the cursor on a line like `Fe + O2 -> Fe2O3` and run it:
  `4Fe + 3O₂ → 2Fe₂O₃`. Handles states `(aq)`, ions and redox
  (`MnO4^- + Fe^2+ + H^+ -> Mn^2+ + Fe^3+ + H2O`), half-reactions with `e-`, hydrates.
  Separate species with ` + ` (spaces around the plus).
- **Molar mass of selected formula** – shows a breakdown with mass percent, and can insert
  "(M = 98.07 g/mol)". Uses IUPAC standard atomic weights by default; switch to textbook rounding
  (2 decimals, O = 16.00) in settings if your course's periodic table uses it.
- **Format selection (or line) as chemistry** – converts text you pasted or typed with chem
  mode off. Also understands bare charges (`Na+ Cl-`), `*` hydrates and `_x` / `^{...}`.
- **Convert selection back to plain text** – the reverse (H₂O → H2O, Fe³⁺ → Fe^3+).
- **Toggle subscript / superscript on selection**, **Insert → / ⇌**.

**Chemistry tools**

- **Stoichiometry helper** – put the cursor on a reaction (it doesn't need to be balanced) and run
  the command. Type the grams or moles you have; it balances the equation, converts to moles,
  finds the limiting reactant, theoretical yield and leftover excess, and rounds to the sig figs
  of your inputs. "Insert into note" drops a summary table below the line.
- **Electron configurations** – type `;config Fe` and pick `[Ar]4s²3d⁶` or the full
  `1s²2s²2p⁶3s²3p⁶4s²3d⁶`. Works for ions too: `;config Fe3+` gives `[Ar]3d⁵` (4s electrons
  leave first), `;config O2-`, `;config Cu+`. Handles exceptions like Cr and Cu. There's also a
  command that adds the configuration after a selected element.
- **Periodic table** – the table icon in the ribbon or the "Open periodic table" command. Search by
  name, symbol or number; click an element to see molar mass, electronegativity, common charges and
  electron configuration, and insert any of them. Double-click inserts the symbol.

**Rendering.** A ```` ```chem ```` code block shows plain-text lines formatted, and inline code
like `` `ce: CuSO4*5H2O` `` renders as CuSO₄·5H₂O in reading view. Handy if you want the
source to stay searchable as "H2O".

## Settings

- Chem mode on/off, and each live conversion (subscripts, caret superscripts, arrows) separately
- Symbol menu trigger character (default `;`)
- Atomic masses: Standard (IUPAC) or Textbook (2 decimals)
- Molar mass decimal places
- Noble-gas shorthand for electron configurations

## Install (manual, before it's in the community store)

Download `main.js`, `manifest.json` and `styles.css` from the latest [release](https://github.com/bus10/obsidian-chem-notes/releases), or build them with `npm run build`.


1. In your vault folder, open `.obsidian/plugins/` (show hidden files; create `plugins` if missing).
2. Make a folder called `chem-notes` and copy `main.js`, `manifest.json` and `styles.css` into it.
3. In Obsidian: Settings → Community plugins → turn off Restricted mode if needed → reload the
   list → enable **Chem Notes**.

Works on desktop and mobile (copy the same folder into the vault on your phone, or sync it).

## Develop

```
npm install
npm run build      # builds main.js
npm test           # formatter, live typing, balancer and molar mass tests
```
