# Intervention segments and dispatch in DrawTRICC

| Field             | Value |
| ----------------- | ----- |
| **Status** | Approved (2026-12-24, RFC #180); amended 2026-12-27 (`OutputStrategy()`, `inline` dispatch) on `feature/dispatch-amend` |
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
  like an intervention. A label that is a process name (a CPG process, or a custom process of the
  project) is a **process label**, shown as a process chip: no process label, an ordinary
  activity; one or more, an activity meant to run as a segment of those processes. An **X** clears
  all process labels. The navigator shows, per activity, which interventions use it as a segment.
  A drawn segment page of an older project keeps its `process:` as written; its X makes it an
  ordinary activity.
- **The intervention lists its segments**: one row per segment, with its process and its activity
  (or its dispatch), in the process order (CPG processes, and the project's custom processes
  placed after one of them). The same process may appear several times (registration,
  then follow-up, then danger signs). Picking a process offers the activities with that
  process label first.
- **A segment is made or unmade by adding or removing its row.** The activity page does not
  change.
- **A dispatch shows its table where it is used**: on the intervention row, and as a node on a
  page (in place of a Go to or a Use block). Each row of the table links to its target. "Only
  when X" is a one-row table; a row can call nothing.
- **Preview per output.** Choosing an output (CHT, FHIR, …) highlights the row each dispatch
  takes, marks a segment that runs only under a condition on patient data, and dims the activities
  that output will not build.

### Out of scope

- The export itself (the library RFC).
- Organisation preferences for the process numbers: hard-coded in tricc_oo for now.

---

## Part II — Technical specification

### 1. Model and files (`@tricc/core`)

- `Intervention.segments?: SegmentEntry[]`, with
  `SegmentEntry = { process?: string; activity?: string; dispatch?: string; inputs?: Record<string, Expression>; args?: Record<string, ParamValue> }`,
  read and written as `tricc.yaml` `interventions[].segments` (library RFC §2.1).
- `Activity.labels?: string[]`, read and written as `labels` in the activity file: the tags of a
  page rooted by `activity_start`. A process label is a label equal to a CPG process or a custom
  process of the project (`isProcessLabel`); `main` never is one. A page rooted by
  `activity_start` that still has a `process:` from before labels keeps it as written, and it
  counts as a process label (tricc_oo `activity_labels`); X in the Labels field clears it with
  the process labels.
- `Activity.process` stays for a page rooted by `start` (a drawn segment page): its `process:` is
  kept exactly as written, on read and on write, whatever its value (CPG, custom, `main`), so legacy
  projects round-trip unchanged (contract C3). The editor does not rewrite `start` roots.
- `tricc.yaml` `processes: [{ id, after? }]`: the project's custom processes (contract C2), read,
  written (after `outputs`) and validated (`E_SEGMENT_PROCESS`: no id, a CPG name or `main`, a
  duplicate, an `after` that is no CPG process, more than nine after one process).
- `SegmentEntry.inputs` values are CQL text or `null` (an explicit bound null, written as YAML
  `null`, contract C7); a YAML number or boolean keeps its type on round trip (`{flag: true}` is
  written back `true`) and binds its CQL literal, as tricc_oo `bind_dispatch_inputs`. `segments: []` is never written: an empty list counts as none (C5).
- `Node.type: 'dispatch'` with `table`, `inputs`, `args`, `intent` (library RFC §3.1); draw.io:
  `dispatch`, `input.<name>`, `param.<name>` attributes.
- Decision tables: output column type `activity`; table fields `runtime_abstract`,
  `on_no_match` (kept only while the table has an `activity` output); tables with no inputs. An
  empty cell, `null` or `-` in an `activity` column is `null` (nothing called) and is written as
  YAML `null`; a target names an activity or block by id only (C9).
- Process numbers (contract C2): the library's `PROCESS_ORDER` in hundreds (triage 100,
  emergency-care 200, registration 300, …); a custom process after CPG process X gets X + 10 × k
  (k = 1, 2 … in declaration order), one without `after` 0, 10, 20 …; + 1 for each repeat of a
  process in an intervention, more than nine is `E_SEGMENT_PROCESS_FULL`. A segment entry names a
  CPG or custom process; `main` is reserved. Mirrored in `segments/processes.ts` (`@tricc/lang`
  does not carry it), and checked against tricc's shared vectors.
- The process of an entry without `process`: its activity's page process (C3) or its one process
  label; for a dispatch, the one process label all its real targets share; none or several is
  `E_SEGMENT_PROCESS` (C6).
- An intervention without `segments:` loads and saves as today.

### 2. Validation

The library's rules, with the same codes and messages (`@tricc/lang` `errors.json`, read by
`lang/messages.ts`, contract C15; a verbatim copy in `pending-lang.ts` until 1.8.0 was linked):
`E_SEGMENT_PROCESS`, `E_SEGMENT_MIXED`, `E_SEGMENT_ENTRY`, `E_SEGMENT_PROCESS_FULL`,
`E_DISPATCH_TABLE_UNKNOWN`, `E_DISPATCH_TARGET_UNKNOWN`, `E_DISPATCH_TABLE_IN_EXPRESSION`,
`E_DISPATCH_HIT_POLICY`, `E_DISPATCH_KIND`, `E_DISPATCH_ARGS`, `E_DISPATCH_INPUT_UNBOUND`,
`E_CALL_ARG_UNKNOWN` (a segment row binding an input the table does not declare, e.g.
`outputStrategy` on a table without it), and in the Output preview
`E_DISPATCH_NO_MATCH` and `W_DISPATCH_PROVIDES` (computed in the editor from the questions and
calculates each target reaches, as tricc_oo does). `intervention.not-a-process-activity` is replaced by `E_SEGMENT_MIXED`.

- `E_SEGMENT_MIXED` (C4): an intervention with `segments:` lists a page rooted by `start` that no
  entry runs. A listed `start` page that an entry runs is fine (tricc_oo reads it as
  `activity_start`).
- `E_DISPATCH_INPUT_UNBOUND` (C7): an input the entry does not bind and whose column has no
  `concept`. Binding names match input names exactly, case included (C11).
- `E_DISPATCH_KIND` (C10): any non-null `runtime_abstract` (abstract blocks are not built).
- `E_DISPATCH_ARGS` (C12): an `args.<p>` value in a row whose target does not declare `p` (in its
  `params` as saved, as tricc_oo reads them: a parameter only computed from what the target calls
  does not count), or that calls nothing.
- `E_DISPATCH_HIT_POLICY` (C13): a dispatch table whose hit policy is not `unique` or `first`
  (`collect` is refused when the table is read).
- A page rooted by `start` with no `process:` and several process labels is `E_SEGMENT_PROCESS`;
  with neither, a segment row that runs it gives its process, else it is
  `process-activity.no-process` as before segments (also when an intervention without
  `segments:` lists it).

### 3. Editor (`@tricc/editor`)

- **Navigator.** One Activities list. Process labels show as process chips, other labels as plain
  tags (a misspelt process name stays a plain tag, which shows the typo); a "Segment in" line
  lists the interventions (and processes) that use the activity. The search matches the title,
  the name and the labels, so typing "registration" finds the registration activities.
- **Activity properties.** A **Labels** picker, the same as an intervention's, offering the CPG
  process names first, with an **X** that clears the process labels (other labels stay). No
  process label means an ordinary activity. A drawn segment page (rooted by `start`) shows
  "Starts <process>" (its `process:`); its **X** makes it an ordinary activity: the root becomes
  `activity_start`, its `process:` goes, and each intervention that listed it gets `segments:`
  with all its listed drawn pages as rows at once (C5), in one undoable command.
- **Intervention editor.** A Segments table: number, process, activity or dispatch, args. Add
  row, reorder within a process, remove row. The activity picker sorts the activities with a
  matching process label first. A dispatch row shows its table inline (read-only rows with links, and
  **Edit table** opening the table editor), and its input bindings (empty: read its concept;
  `null`: an explicit null). Dispatch is offered only when the project has a dispatch table.
- **Turning segments on (C5).** An intervention without `segments:` that lists drawn pages keeps
  its list; its **Add segment** gives it `segments:`: every listed drawn page becomes a row
  (process from its `process:`, in run order) and leaves the list, and a new row is added, in one
  undo step. No drawn start page is created any more.
- **Dispatch node.** Palette entry next to Go to and Use block. The node draws as a Go to with its
  table inside, one row per target; each row has the Open button of a Go to. Selecting it shows
  the table picker, the binding form (one row per table input: expression, or "from its concept")
  and, for block targets, the argument form.
- **Static functions.** The CQL editor offers `OutputStrategy()`, `HasCapability(name)` (names from
  the capability statements) and `OutputOption(path)` (paths from the statements' `options`).
  `Output()` was renamed `OutputStrategy()` with no alias: it is an unknown function, which does not
  fold.
- **Preview with values** (snippets RFC §7) gains an **Output** picker: it evaluates the static
  bindings for that output with tricc_oo's resolution (`resolveEntry`, contract C1, C8), highlights
  the rows each dispatch takes, and dims the activities and segments that output does not build:
  - under `first`, the rows after the first one that always holds are not read; a first row with a
    `null` target builds nothing;
  - one target left with "nothing" as the alternative (a `null` row, or no row and
    `on_no_match: skip`) is an **on / off**: the segment is marked conditional ("if") on every
    output, with no `W_DISPATCH_FIRST`;
  - two or more targets: outputs with `runtime_segment_dispatch` (FHIR, OpenSRP) build each,
    gated, and write the choice (**switch**); the others (ODK, CHT, …) build each too, every target
    its own segment page with its row condition, made exclusive by the hit policy, as its relevance
    (**inline**, shown "inline with relevance"). A target is an activity with one set of `args.*`
    values: rows that call one activity with different values are a target each, told apart by row;
    an empty, `-` or `null` `args.*` cell gives no argument;
  - an activity or target whose applicability folds to false for the output is not built (a
    target counts as `null`).
  Static functions and `runtime_segment_dispatch` read the output's statement pinned in
  `tricc.yaml` `capabilities:` (an active entry) as it is, else the output's bundled statement
  (C14, tricc_oo `StaticContext.for_output`, `runner.runtime_segment_dispatch`); only a bundled
  statement gets `runtime_segment_dispatch` for FHIR and OpenSRP until the statements that
  declare it are published. The preview is in the Segments table only. Its folder (`foldStatic`)
  folds what tricc_oo `fold_text` folds: an expression folds only when all of it is constant
  (literals, unary minus, arithmetic, comparisons, parentheses, `and` / `or` / `not`, `is null`,
  `if`, the static calls), with tricc_oo's parse-time absorption of a literal `and` / `or`
  operand (`"x" and false` is false).

### 4. Tests

- Core: YAML round trip of `segments`, dispatch nodes and the new table fields; an intervention
  without `segments:` unchanged; a legacy project with `process:` (CPG and custom names) byte for
  byte; validation rules. tricc's `tests/data/dispatch_vectors.json` is copied unchanged into
  `packages/core/src/segments/fixtures/` and every resolution and numbering case must pass (C8);
  tricc's `message_cases` check the pending messages (C15). The vectors cover `inline` (2+ targets
  without `runtime_segment_dispatch`), `OutputStrategy()`, and
  `E_CALL_ARG_UNKNOWN` for a binding to an input the table does not declare.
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
- 2026-12-24: shared contract with tricc (`.desk-runs/dmn-dispatch/contract.md`), recorded here
  rule by rule (@delcroip):
- 2026-12-24: C1 — one target left with "nothing" as the alternative is an on / off: every output
  writes the row condition as the segment's start condition; only 2+ targets need
  `runtime_segment_dispatch`, other outputs keep the first row with `W_DISPATCH_FIRST` (@delcroip).
- 2026-12-24: C2 — `PROCESS_ORDER` in hundreds; `tricc.yaml` `processes:` declares custom
  processes (after X: X + 10k; without after: 0, 10, 20 …); `main` is reserved; repeats + 1, more
  than nine is `E_SEGMENT_PROCESS_FULL`. Replaces the "next free ten" rule (@delcroip).
- 2026-12-24: C3 — a page rooted by `start` keeps its `process:` as written, on read and on write;
  `labels` are for pages rooted by `activity_start`. Replaces "an old `process` is read as a
  label" (@delcroip).
- 2026-12-24: C4 — a listed `start` page that an entry runs is read as `activity_start`; one no
  entry runs is `E_SEGMENT_MIXED` (@delcroip).
- 2026-12-24: C5 — the first action that gives a legacy intervention `segments:` converts all its
  listed drawn pages into rows at once, in one undo step; `segments: []` is never written
  (@delcroip).
- 2026-12-24: C6 — a dispatch entry without `process` takes the one process label its real
  targets share; none or several is `E_SEGMENT_PROCESS` (@delcroip).
- 2026-12-24: C7 — an unbound input whose column has no concept is `E_DISPATCH_INPUT_UNBOUND`;
  `inputs: {x: null}` is a bound null and round-trips (@delcroip).
- 2026-12-24: C8 — the exporter's resolution is the reference; tricc's dispatch vectors are copied
  unchanged into the editor's tests and the preview uses the same algorithm (@delcroip).
- 2026-12-24: C9 — an empty cell, `null` or `-` in an `activity` column is `null`, written as YAML
  `null`; targets are ids only (@delcroip).
- 2026-12-24: C10 — any non-null `runtime_abstract` is `E_DISPATCH_KIND` until phase 4
  (@delcroip).
- 2026-12-24: C11 — binding names match input names exactly, case-sensitive (@delcroip).
- 2026-12-24: C12 — an `args.<p>` value for a parameter the target does not declare is
  `E_DISPATCH_ARGS` (@delcroip).
- 2026-12-24: C13 — `hit_policy: collect` on a dispatch table is `E_DISPATCH_HIT_POLICY`
  (@delcroip).
- 2026-12-24: C14 — static functions read the output's bundled capability statement when
  `tricc.yaml` has no `capabilities:`; `HasCapability()` is never unresolved for a known output
  (@delcroip).
- 2026-12-24: C15 — the pending messages are copied verbatim from tricc's `lang/errors.json`, so
  `@tricc/lang` 1.4.0 changes nothing visible (@delcroip).
- 2026-12-24: second review — the editor folds every constant expression the exporter folds
  (C8); a pinned statement's own features decide `runtime_segment_dispatch` and
  `HasCapability()` (C14); `args.<p>` is checked against the target's saved `params` (C12); a
  binding keeps its YAML type; an `activity_start` page's `process:` counts as a process label;
  `process-activity.no-process` is back for a `start` page no segment row runs (@delcroip).
- 2026-12-27: rename the static function `Output()` to `OutputStrategy()` (the input column authors
  write becomes e.g. `outputStrategy: OutputStrategy()`), with no deprecated alias and no warning:
  `Output()` was never released or used, so it is simply an unknown function now. Reason: an input
  called "output" next to the table's output column (`target`) confuses authors; `HasCapability` is
  the main tool, `OutputStrategy()` an option (@delcroip).
- 2026-12-27: a segment row passing an input the dispatch table does not declare stays an error
  (`E_CALL_ARG_UNKNOWN`): no change; both repos agree and a test covers it (a shared vector)
  (@delcroip).
- 2026-12-27: live dispatch fallback: a dispatch whose inputs are only known on the device, on an
  output without the feature `runtime_segment_dispatch` (ODK, CHT, …), no longer takes the first row
  with `W_DISPATCH_FIRST`. Every target is inlined as its own segment page with its row's condition as
  relevance, made exclusive per the hit policy (`first`: a row's condition and not the earlier rows'
  conditions, as tricc_oo `exclusive_conditions(rows, "first")` computes; `unique`: the row's
  condition). This generalises the `onoff` kind (one target, relevance on every output) to several
  targets; the kind is `inline` (replaces `first`; `static`, `onoff`, `switch` stay). Outputs with
  `runtime_segment_dispatch` (FHIR, OpenSRP) keep `switch`. Activities reachable from several inlined
  targets: each target page keeps its own instance; nothing reachable from a target is dropped any
  more, so the preview dims none of them. `W_DISPATCH_FIRST` is retired: removed from the pending
  messages and the message cases (@delcroip).
- 2026-12-27 (choices made while amending, closest to the decisions above): the frontend catches up
  with tricc's 2026-12-26 / 2026-12-27 review of #208, which the shared vectors require: a target is
  an activity with one set of `args.*` values (`rows` in a switch or inline vector), and an empty,
  `-` or `null` `args.*` cell gives no argument. An inline vector's `expected` has the shape of a
  switch one. An inline dispatch reports `W_DISPATCH_PROVIDES` as a switch does. The completion
  and the Insert menu offer `OutputStrategy()`. The preview badge reads "inline with
  relevance". The spec keeps its file name, as tricc's does.
- 2026-12-27: in the project's intervention table, a dispatch entry is plain text ("Dispatch
  <table>:", not a button), followed by the activities its rows can run, comma separated, each
  one opening that activity; a row that runs nothing shows "nothing" (@delcroip).
