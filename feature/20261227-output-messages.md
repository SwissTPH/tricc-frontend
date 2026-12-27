# The capability and output messages shared with tricc, shown while authoring

| Field             | Value |
| ----------------- | ----- |
| **Status** | Approved (2026-12-27, in conversation); implemented (2026-12-27), not merged |
| **Branch target** | `feature/output-messages` → `develop` |
| **Scope**         | `@tricc/core` (`capabilities/`: statements, project check, limits, pending messages; `lang/capabilities.ts`), `@tricc/editor` (Outputs tab, decision-table editor) |
| **Related**       | tricc branch `feature/output-messages` (from `feature/function-registry`, SwissTPH/tricc#211): `@tricc/lang` 1.8.0 `errors.json` messages, and `tricc/feature/20261226-statements-from-code.md` (Shared messages; the unloaded-parent decision of 2026-12-27). `20261125-output-capabilities.md`, `20261217-output-strategies.md` (the check and the Outputs tab this builds on). |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Business description

### The problem

DrawTRICC and the export check a project against the outputs it is built for, but each wrote its
own sentences for the same problem. An author saw one text in the editor and another in the
build log, sometimes with different facts (the editor warned about every decision table an
output writes inline, the export only about tables over the limit). A statement whose parent is
not loaded in the project was an error in the editor, while the export used the parent TRICC
ships.

### What changes for an author

- The editor and the export say the same thing about an output that cannot write something, a
  decision table over an output's inline limit, a statement file that cannot be read, a statement's
  parent and the TRICC language version a statement needs. Only the advice on what to do differs:
  the editor names its own screens, the export names `tricc.yaml`.
- A decision table over an output's inline limit is shown in the table editor, under the places
  that call it, and in the problems list of the calling node, with the number of rows and the
  limit. A table within the limit no longer warns.
- A statement that extends one of the statements the editor ships no longer needs that parent in
  the project: the shipped one is used. When its version is outside the range the statement
  asks for, this is a warning, not an error. A parent the editor does not know is still an error.
- The Outputs tab shows each statement's own problems beside it: its copy, its parent, and a
  statement written for a newer TRICC language than this editor.

### Out of scope

- Checking question types (`data_types`) and features such as `repeat` while authoring: tricc
  does not check them at build time either, and the published statements do not list every type an
  output writes (XLSForm writes a quantity as a decimal but does not list `quantity`), so the editor
  would flag projects that build. Left for when tricc checks them.
- `E_OUTPUT_UNKNOWN` is the code of a block's `outputs` (a name the block does not have,
  `20261106-block-outputs-and-abstract-concepts.md`). Its message is shared, but the editor has no
  block outputs yet, so it is not shown. An unknown output name in `output_strategies` has no code
  of its own (the Outputs tab lists it as ticked with no statement, `output.no-statement`).
- `W_OUTPUT_NO_CAPABILITIES` and `W_OUTPUT_NO_STATEMENT` stay tricc-only (plugin developers, export).

## Part II — Technical specification

### 1. Messages

`capabilities/pending-messages.ts` copies the seven messages of tricc `lang/errors.json`
(`@tricc/lang` 1.8.0) verbatim: `E_OUTPUT_UNSUPPORTED`, `W_OUTPUT_LIMIT`, `E_CAPABILITY_FILE`,
`E_CAPABILITY_EXTENDS`, `W_CAPABILITY_EXTENDS`, `W_CAPABILITY_LANG`, `E_OUTPUT_UNKNOWN`.
`outputMessage(code, values, surface = 'editor')` renders them as `render_message` does (the
renderer is `renderPending`, shared with `segments/pending-lang.ts`). `fixtures/message_cases.json`
is tricc's `message_cases` for these codes; `pending-messages.test.ts` renders each. The editor's
`@tricc/lang` is 1.3.0: once 1.8.0 is published, pin it, read `errors.json` `messages`, and delete
both files.

Values: as tricc (`tricc/feature/20261226-statements-from-code.md`, Shared messages). A `reason`
is the side's own text.

### 2. Where they render

| Code | Rule | Where |
| --- | --- | --- |
| `E_OUTPUT_UNSUPPORTED` | `output.unsupported` | `lang/checkCapabilities`: problems list of the node, link or applicability (operators, catalogue functions, retrievals, prefills). An operator written only in some contexts reads `Max in inline expressions`. |
| `W_OUTPUT_LIMIT` | `output.limit` | `capabilities/limits.ts` `outputLimits(project)`: per calling site, table and statement, when the table has more rows than `limits.inline_decision_table_rows` of a ticked output whose statement lacks `decision_table_calls` (as tricc's check). In the problems list (through `checkCapabilities`) and in the decision-table editor (`TablesView`, without the parser). |
| `E_CAPABILITY_FILE` | `capability.file` | `projectStatements`: Outputs tab beside the statement, and the problems list. |
| `E_CAPABILITY_EXTENDS` | `capability.extends` (error) | `resolveStatement` (`StatementError` message); same places. |
| `W_CAPABILITY_EXTENDS` | `capability.extends` (warning) | `resolveStatement` `options.warnings`; same places. |
| `W_CAPABILITY_LANG` | `capability.lang` | `projectStatements(project, LANG_VERSION)`; same places. `LANG_VERSION` is exported from `@tricc/core` (light). |

### 3. The unloaded parent

`resolveStatement(id, statements, { declared, warnings })`, as tricc's `resolve_statement` /
`_declared_parent` on #211: a parent the project loads must be in range (`E_CAPABILITY_EXTENDS`);
one it does not load comes from `declared`, the statements the editor pins (`declaredStatements()`,
from `bundledStatements()`), a version outside the range adding `W_CAPABILITY_EXTENDS`; any other
package is `E_CAPABILITY_EXTENDS`. A statement that holds its lists (no `add` / `remove`) is read as
it is (`isDeltaStatement`, tricc's `_is_delta`). The Outputs tab's preview of an update and its
"load it too" note follow the same rule.

### 4. Tests

`capabilities/pending-messages.test.ts` (tricc's cases), `capabilities.test.ts` (shared texts of
`capability.file` / `capability.lang`, the pinned parent, warning vs error, a flattened statement),
`lang/capabilities.test.ts` (shared `E_OUTPUT_UNSUPPORTED` texts, `W_OUTPUT_LIMIT` by row count),
`CapabilitiesPanel.test.tsx` (problems beside a statement, "load it too" only for a parent the
editor does not ship), `tables.test.tsx` (`W_OUTPUT_LIMIT` in the table editor).

## Open questions

None.

## Decisions

- 2026-12-27: the capability and output messages are tricc's (`@tricc/lang` `errors.json`), copied
  until 1.8.0 is linked; a parent the project does not load comes from the pinned statements
  (warning out of range, error for another package); data types and features are not checked while
  authoring until tricc checks them (@delcroip).
