# Chem Notes demo

Try these with chem mode on ("Chem: on" in the status bar):

- Type: 2H2 + O2 -> 2H2O
- Type: Fe^3+ + 3OH^- -> Fe(OH)3
- Type: N2 + 3H2 <=> 2NH3, then ;dH and = -92 kJ/mol

## Balance these (cursor on the line, run "Balance equation")

- C3H8 + O2 -> CO2 + H2O
- Al(s) + HCl(aq) -> AlCl3(aq) + H2(g)
- MnO4^- + Fe^2+ + H^+ -> Mn^2+ + Fe^3+ + H2O

## Molar mass (select a formula, run "Molar mass of selected formula")

CuSO4*5H2O and Ca3(PO4)2

## Stoichiometry (cursor on the line, run "Stoichiometry helper")

- Al + O2 -> Al2O3   (try 10.0 g Al and 10.0 g O2)

## Formula ⇄ name (select one, run "Convert formula ⇄ name")

- Fe2(SO4)3
- copper(II) sulfate pentahydrate
- dinitrogen pentoxide
- HClO4
- Fe3O4 (mixed oxidation states)
- KO2 (superoxide)

## Units and sig figs (select one, run "Units & significant figures calculator")

- 12.0 * 3.456 / 2.1
- -log(2.50 x 10^-4)
- 25.0 mL to L
- 5.00 g NaCl to mol
- 37.0 °C to K

## Electron configurations

Type ;config Fe then ;config Fe3+ then ;config Cu

## Calculation blocks

```chem
2H2 + O2 -> 2H2O
H2 = 4.00 g
O2 = 16.0 g
actual H2O = 15.2 g
```

```chem
Al + O2 -> Al2O3
Al = 10.0 g
O2 = 10.0 g
```

Work backwards from a product:

```chem
N2 + H2 -> NH3
NH3 = 2.00 mol
```

Bare charges are read as ions (Fe2+ is Fe²⁺):

```chem
Fe2+ + Ce4+ -> Fe3+ + Ce3+
Fe2+ = 0.100 mol
Ce4+ = 0.0500 mol
```

Weak acid, buffer and a very dilute strong acid:

```chem
CH3COOH = 0.100 M
pH = ?
```

```chem
CH3COOH = 0.10 M
CH3COONa = 0.15 M
pH = ?
```

```chem
HCl = 1.0e-8 M
pH = ?
```

Equilibrium: an ICE table, K from a measurement, and solubility:

```chem
N2 + 3H2 <=> 2NH3
[N2] = 0.100 M
[H2] = 0.200 M
Kc = 0.50
```

```chem
H2 + I2 <=> 2HI
[H2] = 0.100 M
[I2] = 0.100 M
[HI]eq = 0.158 M
Kc = ?
```

```chem
AgCl(s) <=> Ag+ + Cl-
Ksp = 1.8e-10
[Cl-] = 0.10 M
s = ?
```

## Rendered blocks

```chem
CaCO3(s) -> CaO(s) + CO2(g)
Ksp = [Ag^+][Cl^-]
```

Inline: `ce: NH4+ + OH- <=> NH3 + H2O`
