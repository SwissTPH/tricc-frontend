# A segment row is saved without an activity or a dispatch table

| Field | Value |
| --- | --- |
| **Status** | Approved (2026-12-26, in conversation) |
| **Branch target** | `fix/187-segment-row-incomplete` → `develop` |
| **Scope** | `@tricc/editor` (`project/SegmentsTable.tsx`), `@tricc/core` (`validate/segments.ts`) |
| **Related** | `feature/20261224-segments-and-dispatch.md` (§2.1, `E_SEGMENT_ENTRY`); SwissTPH/tricc#207 |
| **Issue** | #187 |

## Part I — Business description

### Symptoms
In an intervention's Segments table, **Add segment** writes an empty row (`{}`) into the project at once. Leaving it without choosing an activity or a dispatch table saves a segment that tricc_oo rejects: the whole export stops with `E_SEGMENT_ENTRY` ("an entry has either activity or dispatch, and has neither"). It happened on the Global ALMANACH (dt-test): one empty `registration` row in each of `child` and `yi`.

### Expected
A segment row is only saved once it runs something: an activity or a dispatch table. A row being added stays a draft in the table until then; closing the dialog or adding another row drops an unfinished draft. A row read from a file without either (hand-edited, older editor) is shown as an error on its row in the table, not only in the validation list.

### Out of scope
Segment rows whose activity or table is set but invalid (other existing rules).

## Part II — Technical specification

### Root cause
`SegmentsTable.tsx`, the **Add segment** button: `onClick={() => set([...segments, {}])}` writes the empty entry to the document. `validate/segments.ts` already raises `E_SEGMENT_ENTRY` for it ("it names no activity and no dispatch"), but only in the validation list, after the fact.

### Fix
- **Draft row:** Add segment opens a draft row held in component state (process, kind, activity / table pickers), shown at the end of the table and marked as new. It is written to the document (`insertSegment`) only when an activity or a dispatch table is chosen; Escape, removing it, or closing the dialog discards it. One draft at a time; Add segment focuses the existing draft.
- **Existing incomplete rows:** a row of the document with neither activity nor dispatch is marked invalid on its row (`aria-invalid`, the `E_SEGMENT_ENTRY` message as its title) and keeps its pickers, so choosing one completes it.
- **Turning segments on** (legacy intervention, contract C5) keeps working: the converted drawn pages are rows, the new one is a draft.

### Tests
- Unit: Add segment does not change `intervention.segments` until an activity (or a table) is picked; picking writes one complete row; cancelling leaves the segments unchanged; an incomplete row from the document shows the invalid marker; the C5 conversion with a draft.
- E2E: add a segment, close the dialog without choosing: no row saved (reload); add and pick an activity: saved.

### Acceptance
No sequence of actions in the Segments table saves a row without an activity or a dispatch table.

## Decisions
- 2026-12-26: Add segment while a draft is open goes back to that draft (focus, choices kept), as Part II says; it does not drop it and open another (Part I's "adding another row"). Either way there is never a second draft nor a saved empty row.
- 2026-12-26: The same rule covers the two other ways an existing row could lose its target: switching a dispatch row to **Activity** keeps its table until an activity is picked (switching back changes nothing), and an activity picker that has a value no longer offers "Choose an activity".
- 2026-12-26: A draft that picks **New dispatch table…** writes the table (one row, runs nothing) and the row in one undo step; its process comes from the draft.
- 2026-12-26: The row marker comes from a new `@tricc/core` helper, `incompleteSegmentIssue`, which `validateSegments` uses too: the row and the validation list show the same message.
