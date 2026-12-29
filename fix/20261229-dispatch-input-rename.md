# Renaming a dispatch table input leaves the segments binding its old name

| Field | Value |
| --- | --- |
| **Status** | Implemented |
| **Approved** | 2026-12-29, in conversation |
| **Branch target** | `test/dispatch-column-rename` → `develop` |
| **Scope** | `@tricc/core` (`document/mutations/tables.ts`, `segments/segments.ts`, `validate/segments.ts`), `@tricc/editor` (`tables/TablesView.tsx`, `project/SegmentsTable.tsx`) |
| **Related** | `feature/20261224-segments-and-dispatch.md` (§1 `SegmentEntry.inputs`, §2 `E_CALL_ARG_UNKNOWN`, contract C11); `fix/20261226-segment-row-incomplete.md`; `e2e/dispatch-column-rename.spec.ts` |

## Part I — Issue analysis

### Symptoms
A segment of an intervention calls a dispatch table and binds its inputs; `tricc.yaml` stores the bindings keyed by input name (contract C11), e.g. `inputs: { outputStrategy: OutputStrategy() }`. When the author renames that input column in the Tables view, or deletes it and adds another, the segment keeps the old key. The segment row does not show it (it lists the table's current inputs only), only the validation panel lists `E_CALL_ARG_UNKNOWN`, and tricc_oo refuses the stale key at export.

Seen on dt-test (Global ALMANACH, intervention `yi`): `inputs: { output: Output(), HasPatientRecord: HasCapability('patient') }` calling `segment_dispatch`, whose only input is `HasPatientRecord`.

### Who is affected
Every project with intervention segments calling a dispatch table whose inputs were renamed or replaced after the binding was made; all outputs (the export stops).

### Expected vs actual

| Expected | Actual |
| --- | --- |
| Renaming a bound input moves its binding to the new name in every segment calling the table, in the same undo step. | The binding stays under the old name. |
| Removing a bound input (e.g. delete + add) drops its binding. | The binding stays under the removed name. |
| A stale binding still in a file (older editor, hand edit) is shown on the segment row as `E_CALL_ARG_UNKNOWN`, with a way to remove it, and in the validation panel. | Only the validation panel shows it; the row has no trace of it and no way to remove it. |

### How to reproduce
1. New project, add an intervention, Segments: add a `registration` row, kind Dispatch, **New dispatch table…** (input `outputStrategy` bound to `OutputStrategy()`).
2. Edit table, rename input `outputStrategy` to `HasPatientRecord`.
3. Export: `tricc.yaml` keeps `inputs: { outputStrategy: OutputStrategy() }` (`e2e/dispatch-column-rename.spec.ts`).

### Out of scope
- `DMN(...)` calls in expressions that name inputs in a trailing `Tuple{ input: value }`, and `aliases.<Name>.args` (input names, not tied to one table): renaming an input does not rewrite them (follow-up, see Decisions).
- Renaming a table does not rewrite the segments' `dispatch:` (nor expressions); validation flags them, as for expressions today (follow-up).

## Part II — Fix approach

### 1. Root cause
The table editor (`TablesView.tsx`) writes every column change as a whole table through `tx.setDecisionTable(next)` (`document/mutations/tables.ts`), which only updates the table's own Y map. Nothing reads the intervention segments that bind the table's inputs by name, so a rename or a removal leaves their `inputs` keys behind. `SegmentsTable.tsx` (`DispatchDetail`) renders one field per current table input, so a key with no input is never shown on the row; only `validateSegments` reports it.

### 2. Fix
Rule: after a table edit in the editor, for each intervention segment whose `dispatch` is that table:
- the binding of an input renamed `from → to` moves to `to`, in place (unless `to` is already bound: then nothing is overwritten and the old key stays, flagged);
- the binding of an input the table had and no longer has (removed, not renamed) goes; `inputs` is left out once empty;
- any other key (already stale before the edit) is kept, so it stays visible.
All in the same Yjs transaction as the table change, so one undo reverts both.

Change: `followTableInputs(entries, tableId, before, after, renamed)` in `segments/segments.ts`; `Mutations.setDecisionTable(table, inputChanges?)` applies it to every intervention when `inputChanges` (`{ renamed }`) is given. The table editor always passes it, with `{ [old]: new }` when an input column's name changes. Without it (a merged proposal, which writes its interventions itself) the segments are not touched.

Row: `unknownBindingIssues(project, interventionId, entry, index)` (`validate/segments.ts`, used by `validateSegments` too) gives the row the same `E_CALL_ARG_UNKNOWN` issues as the validation list. The row is `aria-invalid` with the messages as its title, and the dispatch detail lists each stale binding (`segment-<iv>-<i>-stale-<name>`: code, message, `name = value`) with **Remove**.

### 3. Code checklist
- [x] `followTableInputs` in `@tricc/core` `segments/segments.ts`.
- [x] `setDecisionTable(doc, table, inputChanges?)` follows the segments; `Mutations.setDecisionTable` documents it.
- [x] `unknownBindingIssues` exported, `validateSegments` built on it.
- [x] `TablesView.tsx`: every table write passes `{ renamed }`, with the old → new name when an input is renamed.
- [x] `SegmentsTable.tsx`: stale bindings on the row, invalid marker, Remove.

### 4. Tests
- Unit (`core/src/segments/follow-inputs.test.ts`): rename moves the binding in place; removal drops it (and `inputs` when empty); an already stale key and other tables' rows are kept; a taken new name is not overwritten; no change gives undefined; `setDecisionTable` with `{ renamed }` moves the binding and one undo reverts table and segment; without the option the segments are untouched; `unknownBindingIssues` equals the validation list's issues.
- Editor (`tables.test.tsx`): renaming the input in the table editor moves the binding; add + remove drops it. (`integration.test.tsx`): a stale `output` key shows on the row with `E_CALL_ARG_UNKNOWN`, the row is invalid, Remove clears it.
- E2E: `e2e/dispatch-column-rename.spec.ts` (rename; delete + add).

### 5. Acceptance criteria
- After renaming or replacing a bound input in the Tables view, the exported `tricc.yaml` has no binding for a name the table does not declare.
- A stale binding read from a file is visible and removable on its segment row.

## Open questions

None.

## Decisions
- 2026-12-29: the segments follow only edits made in the table editor (`setDecisionTable(table, { renamed })`). A merged proposal (`proposal/write-diff.ts`) calls `setDecisionTable(table)` without it: the proposal's `tricc.yaml` carries its own segments, and rewriting them there could undo what it says.
- 2026-12-29: a rename onto a name the segment already binds (e.g. a stale key of that name) overwrites nothing: the old key stays and is shown as `E_CALL_ARG_UNKNOWN` on the row, where Remove clears it.
- 2026-12-29: `e2e/dispatch-column-rename.spec.ts` is unchanged: its checks match the rule (no stale key after a rename or a delete + add). The row display of a stale key (part 3) is covered by `integration.test.tsx`, since after the fix the e2e never produces one.
- 2026-12-29: follow-ups, not done here (another mechanism: rewriting CQL text, or names not tied to one table): (1) `DMN('t', …, Tuple{ old: v })` and alias calls that name a renamed input in expressions keep the old name (flagged `E_CALL_ARG_UNKNOWN` in the expression; positional `DMN` arguments are unaffected); (2) `aliases.<Name>.args` name inputs of whatever table is passed, so a rename cannot be followed there; (3) renaming a table does not rewrite the segments' `dispatch:` (flagged `E_DISPATCH_TABLE_UNKNOWN`), like expressions today.
