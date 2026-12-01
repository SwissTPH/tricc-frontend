# Quantities and units in decision tables

| Field             | Value                                                                                                                                                                                                                                                                                                                      |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Implemented (2026-11-30, RFC #70)                                                                                                                                                                                                                                                                                          |
| **RFC**           | [#70](https://github.com/SwissTPH/tricc-frontend/issues/70)                                                                                                                                                                                                                                                                |
| **Branch target** | `feature/decision-table-quantities` → `develop`                                                                                                                                                                                                                                                                            |
| **Scope**         | `@tricc/core` (table model, evaluation, interchange, UCUM units), `@tricc/editor` (grid, test panel, concept unit field, `cql/TableAssist.tsx`), `tricc_oo` (cross-repo)                                                                                                                                                   |
| **Related**       | `20261120-decision-table-editor.md` (the table format this extends), `tricc/feature/20261123-decision-tables.md` (format and export), `tricc/feature/20261127-decision-table-quantities.md` (the `tricc_oo` mirror of this spec), `20260825-cql-authoring.md` (quantity typing), `20260825-terminology.md` (concept units) |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Business description

### The problem

A dosing table compares a weight, an age or a temperature, and returns a dose, but its columns
are only text, whole number, decimal or yes/no. The unit is not written anywhere:

- A reviewer reading `>= 20` on a weight column must guess whether it is kg or g, and whether
  the `2.5` dose is ml or mg. Today the unit lives only in the table title ("Diazepam, rectal
  (ml)") or in a comment.
- A weight question asked in grams, or an age in days, can be passed to a table written in kg
  or months without any warning: the dose is silently wrong.
- A quantity question (value + unit) cannot be used as a table input, and a dose cannot come out
  as a quantity that the rest of the form can show with its unit.

### What changes for an author

- An input or output column can have the type **quantity**, with a **unit** (UCUM, such as
  `kg`, `g`, `mo`, `a`, `Cel`, `mL`, `mg`). A column linked to a quantity concept takes the
  unit from it.
- The unit is shown in the column header (`weight (kg)`, `dose (mL)`). Cells keep the numbers
  as today (`>= 20`, `[3..6)`), read in the column unit: cells stay DMN (FEEL) notation.
- A call that passes a value in another unit of the same kind (grams to a kg column, days to a
  months column) is converted; a value of another kind (a temperature to a weight column) is an
  error in place.
- A quantity output gives a dose with its unit, which the form can display or compare.
- The test panel shows and takes values with their unit.
- The unit of a quantity concept is checked against UCUM the same way, with suggestions.
- The Global project's dosing tables get their units once (a one-time update, not an editor
  feature).

Example: the diazepam table with units on the columns.

| weight (kg) | age (mo) | dose (mL) |
| ----------- | -------- | --------- |
| `>= 20`     | `-`      | 2.5       |
| `[15..20)`  | `-`      | 1.7       |
| `-`         | `>= 36`  | 1.7       |

### Out of scope

- Units written inside cells, CQL style (`>= 20 'kg'`): cells stay FEEL.
- Mixed units in one column.
- An editor action that converts existing columns to quantity.
- Quantity arithmetic in general expressions (beyond what the shared unit library makes easy;
  see Phases).

---

## Part II — Technical specification

### 1. Design

- **Format** (`tables/*.yaml`): a new column type `quantity` with a required `unit` (UCUM
  code). Existing tables are unchanged (no unit = today's numeric types):

  ```yaml
  inputs:
    - name: weight
      concept: CHE.B6.DE07
      type: quantity
      unit: kg
  outputs:
    - name: dose
      type: quantity
      unit: mL
  ```

- **Model**: add `'quantity'` to `TABLE_COLUMN_TYPES` and `unit?: string` to `TableColumn` in
  `packages/core/src/model/types.ts`; `decision-table/file.ts` reads and writes the key
  byte-stable (after `type`).
- **Cells** (`decision-table/cell.ts`): a `quantity` column is numeric for `parseCell`
  (comparisons, ranges, lists); the numbers are in the column unit. No unit syntax in cells, so
  cells stay the FEEL unary-test subset shared with `tricc_oo` and the DMN XML export is
  unaffected.
- **Units library**: one UCUM library (`@lhncbc/ucum-lhc`, the NLM reference implementation)
  behind a small `@tricc/core` module (`units/ucum.ts`: `validateUnit`, `convert`,
  `sameKind`, `suggestUnits`), so the rest of the code does not depend on the library's API.
  Used by:
  - decision tables: column unit validation, argument conversion, the test panel;
  - concept quantity units (`unit` / `unit_system` / `unit_code` on quantity concepts and
    questions): validation and completion in the concept editor;
  - the CQL checker, later: typing and comparing quantity literals (`5 'mL'`).
    `tricc_oo` uses the Python UCUM equivalent with the same shared vectors.
- **Evaluation** (`decision-table/evaluate.ts`): `InputValue` gains
  `{ value: number; unit: string }`; it is converted to the column unit before the tests. An
  `integer` floor applies after conversion.
- **Calls** (`decision-table/calls.ts`, `validate/tables.ts`, `cql/TableAssist.tsx`): an
  argument whose concept or question is a quantity is checked against the column unit: same
  unit → OK, convertible → OK (the generated call converts), not convertible → `E_DMN_UNIT`. A
  plain number to a quantity column is a warning (`dmn.unit_assumed`: read in the column unit).
  A quantity output types the call as `Quantity` (`List<Quantity>` for `rule_order`).
- **Interchange** (`decision-table/interchange.ts`): CSV/XLSX row 2 becomes
  `input quantity[kg] [concept]`; DMN XML writes the column as `typeRef="number"` with the unit
  in a TRICC extension element, so a plain DMN tool still reads the table.
- **`tricc_oo`**: reads `type: quantity` / `unit`, converts the argument before the `IFS`
  expansion, and returns a quantity output with its unit. Its CQL visitor does not handle
  quantity literals yet (`visitQuantity` raises `NotImplementedError` in
  `tricc_oo/converters/cql_to_operation.py`); needed for comparing a quantity result.

### 2. Validation and errors

- `E_DMN_UNIT`: a column `unit` that is not a UCUM code; an argument whose unit cannot be
  converted to the column unit; a column concept whose unit differs in kind from the column.
- `dmn.unit_assumed` (warning): a plain number passed to a quantity column.
- Concept units: a quantity concept whose `unit_code` is not valid UCUM is a warning with
  suggestions.
- `E_DMN_TYPE` as today for a range or comparison on a non-numeric column.

### 3. Tests

- Core: round trip of a table with quantity columns is byte-identical; tables without units are
  unchanged.
- Core: the shared `tables.json` table `diazepam_quantity` (weight `kg`, age `mo`, dose `mL`,
  hit policy `first`, the diazepam rows above plus the age rows `>= 36` → 1.7, `[12..36)` → 1.2,
  `[5..12)` → 0.75, `[2..5)` → 0.4). Inputs are (weight, age):

  | Inputs               | Matching rows | First | Note                                   |
  | -------------------- | ------------- | ----- | -------------------------------------- |
  | `11500 g`, none      | 3             | 1.2   | converted to 11.5 kg                   |
  | `11.5 kg`, none      | 3             | 1.2   |                                        |
  | `11.5` (plain), none | 3             | 1.2   | read in the column unit                |
  | none, `1 a`          | 7             | 1.2   | 12 mo                                  |
  | none, `3 a`          | 6             | 1.7   | 36 mo                                  |
  | none, `365 d`        | 8             | 0.75  | 11.99 mo (Julian months, see §5)       |
  | `20000 g`, `40 mo`   | 1, 6          | 2.5   | list: 2.5, 1.7                         |
  | `37 Cel`, `24 mo`    | 7             | 1.2   | `unit_errors: [0]`: weight not entered |

  A `Cel` argument to the weight column in a call is `E_DMN_UNIT` (`validate/tables.ts`).

- Core: `units/ucum.ts` validation and conversion vectors, shared with `tricc_oo`
  (`__vectors__/units.json`); `tables.json` extended with quantity cases.
- Editor: Playwright: set a column to quantity with a unit, see it in the header; the test
  panel takes `11500 g` and gives `1.2 mL`.
- CSV/XLSX and DMN XML round trips with units.

### 4. Phases

1. `units/ucum.ts` on the UCUM library; format, model and evaluation (core); shared vectors.
2. Grid header, column settings and test panel.
3. Call checks and `Quantity` result types in expression fields; concept unit validation.
4. Interchange; `tricc_oo` mirror.
5. One-time update of the Global project tables (`tables/*.yaml`): set `type: quantity` and the
   unit on the weight, age and dose columns, done by an agent run and reviewed as one PR in the
   project repo; check it with `scripts/check-tricc-project.mjs`. No editor migration feature.

### 5. Implementation notes

- **Code**:
  - core: `units/ucum.ts` (`validateUnit`, `convert`, `sameKind`, `suggestUnits`, `unitName`,
    `roundUnit`, `COMMON_UNITS`, `UCUM_SYSTEM`) and `units/quantities.ts` (`argumentUnit`,
    `nameUnit`, `nodeUnit`); `decision-table/{cell,evaluate,file,calls,interchange}.ts`;
    `validate/tables.ts`; `validate/project.ts` (`validateUnits`);
  - editor: `tables/TablesView.tsx`, `cql/TableAssist.tsx` (`tableResultLabel`),
    `components/UnitInput.tsx`; the CQL editor (`cql/complete.ts`, `cql/InsertMenu.tsx`,
    `cql/CqlDialog.tsx`) shows each table's result type with its unit and lists the table
    problems in the large window too.
- **Unit search**: every unit field (table column, concept, quantity question) is one
  `UnitInput` combobox. It searches by code or by name as authors type it: case, plural and
  British spelling are ignored (`Months`, `millilitre`), and a few words the library does not
  know are aliased (`celsius`, `mmhg`, `tablet`, `bpm`). It lists name and code; the field then
  shows the unit's name (`month`) with the code beside it, and saves the code. The value is committed on a pick, Enter or blur; Enter keeps a valid code
  typed in full (`mg/kg/d`) and otherwise picks the highlighted unit (`month` → `mo`).
- **Library**: editor `@lhncbc/ucum-lhc` 8.0.1, `tricc_oo` `ucumvert` 0.3.3, both pinned
  exactly, both rounding conversions to 12 significant digits (`1 a` gives exactly `12 mo`).
  They agree on every shared vector (`__vectors__/units.json`).
- **Cells**: the shared FEEL cell parser (`@tricc/core/lang`, expression-languages §1.5) knows
  four column types; `cell.ts` parses a quantity column's cells as decimals.
- **Months are UCUM Julian months** (`mo` = a/12 = 30.4375 d): `365 d` is 11.99 mo, so it falls
  in `[5..12)`, not `>= 12`. This matters only when an age in months is computed by converting
  an age in days (a `365 'd'` literal, or an age-in-days question with a unit). Tables called
  with `age_in_months` (a computed whole number) are not affected.
- **New rule ids**: `concept.unit-ucum` and `node.unit-ucum` (warnings, with suggestions);
  `E_DMN_TYPE` for a `Quantity` result compared with a plain number.
- **DMN XML**: `typeRef="number"` plus `<extensionElements><tricc:unit>kg</tricc:unit>`, with
  `xmlns:tricc="https://tricc.org/dmn/extension"` on `definitions`; without the extension the
  column reads back as decimal.
- **Deviations from §1–§2**:
  1. A quantity column is not floored; the `integer` floor applies only to an `integer` column
     after converting a quantity argument.
  2. `dmn.unit_assumed` is editor-only: the export silently reads a plain number in the column
     unit.
  3. A `Quantity` result compared with a plain number is `E_DMN_TYPE` in the editor; `tricc_oo`
     does not refuse it.
  4. Concept units are checked only for `dataType: quantity` concepts (`unit`), and for a
     quantity question's `unit_code` only when `unit_system` is UCUM or empty.
- **Global** (phase 5, project repo): weight → `quantity kg` and age → `quantity mo` in all 33
  tables; dose → `quantity mL` in `diazepam`, `amoxicillin`, `artesunate_im`, `gentamicin_yi`,
  `iron`, `ceftriaxone_yi`, and `quantity {tab}` in `arthemeter_lumefantrine_som`. No Global
  table has a title, so the dose unit comes from the form text that shows the dose. The other
  dose columns stay text: they hold `-` / `--` / empty "no dose" cells, tablet fractions
  (`1/2`), units or instructions in the cell ("5ml (2.5ml in each thigh)"), or the table is not
  called (`amoxi_clavula_l_h_d_4_1`, `amoxi_clavula_tab`, `zinc`, `vit_a`). A numeric output
  cell cannot be empty in either engine.

---

## Open questions

None.

## Decisions

- 2026-11-26: no CQL-style units in cells; cells stay FEEL, the unit is on the column
  (@delcroip)
- 2026-11-26: use a UCUM library, shared with concept quantity units and later the CQL parser
  (@delcroip)
- 2026-11-26: no editor action to migrate columns; the Global tables are updated once by an
  agent run (@delcroip)
