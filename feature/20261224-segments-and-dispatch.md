# Intervention segments and dispatch in DrawTRICC

| Field             | Value |
| ----------------- | ----- |
| **Status** | Approved (2026-12-24, RFC #180) |
| **RFC** | [#180](https://github.com/SwissTPH/tricc-frontend/issues/180) |
| **Branch target** | `feature/dmn-dispatch` → `develop` |
| **Scope**         | `@tricc/core` (model, YAML read / write, validation, `activity-kind.ts`), `@tricc/editor` (intervention editor, activity navigator, dispatch node, preview), `@tricc/lang` (messages) |
| **Related**       | SwissTPH/tricc#207 (the library RFC: format, resolution, errors). `feature/20260826-deduced-process-wrapper.md` (superseded by it). `feature/20261028-snippets-tab-and-params.md` §7 (Configuration choice, preview with values). `feature/20261120-decision-table-editor.md` (the table editor). |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Business description

### The problem

In DrawTRICC a segment is a special page: a page rooted by a start with a process. An author has
to know that, keep the intervention's list and the segment pages in step, and draw a page with a
single Go to when an activity should simply run in a process. There is also no way to say "this
step differs by platform" (registration in CHT, FHIR, or without a patient registry) other than
editing the drawing before each export.

The library RFC (SwissTPH/tricc#207) moves segments into the intervention and adds a
**dispatch**: a call whose target a decision table picks. This RFC is how DrawTRICC shows and
edits both.

### What changes for an author

- **No more segment pages.** The navigator lists activities only. An activity has **labels**,
  like an intervention. A label that is a CPG process name is a **process label**, shown as a
  process chip: no process label, an ordinary activity; one or more, an activity meant to run as a
  segment of those processes. An **X** clears all process labels. The navigator shows, per
  activity, which interventions use it as a segment.
- **The intervention lists its segments**: one row per segment, with its process and its activity
  (or its dispatch), in the CPG order. The same process may appear several times (registration,
  then follow-up, then danger signs). Picking a process offers the activities with that
  process label first.
- **A segment is made or unmade by adding or removing its row.** The activity page does not
  change.
- **A dispatch shows its table where it is used**: on the intervention row, and as a node on a
  page (in place of a Go to or a Use block). Each row of the table links to its target. "Only
  when X" is a one-row table; a row can call nothing.
- **Preview per output.** Choosing an output (CHT, FHIR, …) highlights the row each dispatch
  takes, and dims the activities that output will not build.

### Out of scope

- The export itself (the library RFC).
- Organisation preferences for the process numbers: hard-coded in tricc_oo for now.

---

## Part II — Technical specification

### 1. Model and files (`@tricc/core`)

- `Intervention.segments?: SegmentEntry[]`, with
  `SegmentEntry = { process?: string; activity?: string; dispatch?: string; inputs?: Record<string, Expression>; args?: Record<string, ParamValue> }`,
  read and written as `tricc.yaml` `interventions[].segments` (library RFC §2.1).
- `Activity.labels?: string[]` replaces `Activity.process`, read and written as `labels` in the
  activity file. An old `process` is read as a label and saved as `labels`. A process label is a
  label equal to a CPG process name (`isProcessLabel`, from the shared process list). A page rooted
  by `start` is read as `activity_start` in a project whose interventions use `segments:`.
- `Node.type: 'dispatch'` with `table`, `inputs`, `args`, `intent` (library RFC §3.1); draw.io:
  `dispatch`, `input.<name>`, `param.<name>` attributes.
- Decision tables: output column type `activity`; table fields `runtime_abstract`,
  `on_no_match`; tables with no inputs; `null` cells in an `activity` column.
- Process numbers: the library's `PROCESS_ORDER` (tens), with + 1 for a repeated process, mirrored
  as a constant shared through `@tricc/lang` so the editor shows the same numbers as the export.
- An intervention without `segments:` loads and saves as today.

### 2. Validation

The library's rules, with the same codes and messages through `@tricc/lang`: `E_SEGMENT_PROCESS`,
`E_SEGMENT_MIXED`, `E_SEGMENT_ENTRY`, `E_SEGMENT_PROCESS_FULL`, `E_DISPATCH_TABLE_UNKNOWN`,
`E_DISPATCH_TARGET_UNKNOWN`, `E_DISPATCH_TABLE_IN_EXPRESSION`, `E_DISPATCH_HIT_POLICY`,
`E_DISPATCH_KIND`, `E_DISPATCH_ARGS`, `E_CALL_ARG_UNKNOWN`, and the warning
`W_DISPATCH_PROVIDES` (computed in the editor from what each target produces).
`intervention.not-a-process-activity` is replaced by `E_SEGMENT_MIXED`.

### 3. Editor (`@tricc/editor`)

- **Navigator.** One Activities list. Process labels show as process chips, other labels as plain
  tags (a misspelt process name stays a plain tag, which shows the typo); a "Segment in" line
  lists the interventions (and processes) that use the activity. The search matches the title,
  the name and the labels, so typing "registration" finds the registration activities.
- **Activity properties.** A **Labels** picker, the same as an intervention's, offering the CPG
  process names first, with an **X** that clears the process labels (other labels stay). No
  process label means an ordinary activity. A drawn segment page (rooted by `start`) is made an
  ordinary activity by clearing its process labels: the root becomes `activity_start` on save,
  and the interventions that listed it get a segment row instead (one undoable command).
- **Intervention editor.** A Segments table: number, process, activity or dispatch, args. Add
  row, reorder within a process, remove row. The activity picker sorts the activities with a
  matching process label first. A dispatch row shows its table inline (read-only rows with links, and
  **Edit table** opening the table editor), and its input bindings.
- **Dispatch node.** Palette entry next to Go to and Use block. The node draws as a Go to with its
  table inside, one row per target; each row has the Open button of a Go to. Selecting it shows
  the table picker, the binding form (one row per table input: expression, or "from its concept")
  and, for block targets, the argument form.
- **Static functions.** The CQL editor offers `Output()`, `HasCapability(name)` (names from the
  capability statements) and `OutputOption(path)` (paths from the statements' `options`).
- **Preview with values** (snippets RFC §7) gains an **Output** picker: it evaluates the static
  bindings for that output, highlights the chosen row of each dispatch, and dims the activities
  and segments that output does not build. It reuses the frontend static evaluator decided in
  the snippets RFC (§14, decision 1).

### 4. Tests

- Core: YAML round trip of `segments`, dispatch nodes and the new table fields; an intervention
  without `segments:` unchanged; process numbering vectors shared with tricc_oo; validation
  rules.
- Editor: making and unmaking a segment from the intervention; the process label sorts the picker; an old `process` read as a label; the
  dispatch node's rows open their targets; the preview per output dims what the export drops
  (checked against the library's prune report on the Global ALMANACH test project).

### 5. Phases

Following the library RFC:

1. Segments in the intervention: model, YAML, navigator without segment pages, intervention
   Segments table.
2. Dispatch entries and the table's `activity` column; static functions in the CQL editor;
   preview per output.
3. Dispatch node on pages.
4. Runtime dispatch (abstract block targets), after the block-kinds work.

## Open questions

None.

## Decisions

- 2026-12-21: the editor stops separating segments from activities; any activity may have a
  process hint (@delcroip).
- 2026-12-21: dispatch tables live in the project's tables only; the editor shows them with the
  dispatch (@delcroip).
- 2026-12-24: the activity properties carry the process hint: empty means an ordinary activity,
  an X clears all processes; clearing the process of a drawn segment page makes it an ordinary
  activity. The activity search matches the process hints too (@delcroip).
- 2026-12-24: `activity.process` becomes `labels` (free tags, like an intervention's labels); a
  label that is a CPG process name is a process label. A segment row looks for activities whose
  process labels match its process. An old `process` is read as a label (@delcroip).
- 2026-12-24: approved (@delcroip).
