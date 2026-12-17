# Changelog

## 0.5.0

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
