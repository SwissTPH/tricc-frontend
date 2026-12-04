# Flow nodes (wait, bridge, link in / out, create task): one meaning in the editor and in tricc_oo

| Field             | Value                                                                                                                                                                                                                                                                                                                             |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Approved (2026-12-04, RFC #105); frontend of phases 1 and 3 implemented (2026-12-04)                                                                                                                                                                                                                                              |
| **RFC**           | [#105](https://github.com/SwissTPH/tricc-frontend/issues/105)                                                                                                                                                                                                                                                                     |
| **Branch target** | `feature/flow-nodes-contract` → `develop`                                                                                                                                                                                                                                                                                         |
| **Scope**         | `@tricc/core` (`format/schema/node-spec.ts`, `model/types.ts`, `validate/project.ts`), `@tricc/editor` (inspector of the five nodes), `tricc_oo` (cross-repo: `strategies/input/yaml.py`, the CHT and FHIR follow-up builders)                                                                                                    |
| **Related**       | `20260825-tricc-oo-interop.md`, `20261008-authoring-continuation.md` ("`YamlStrategy` still skips `continue_with` and `bridge`"); SwissTPH/tricc#152 (`YamlStrategy` reads wait, bridge, link in / out; continue with as a pass-through); SwissTPH/tricc#97 (after-test interventions). Mirror into `tricc/feature/` on approval. |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Business description

### The problem

The editor offers five flow nodes: **Wait**, **Bridge**, **Link in**, **Link out** and
**Continue with**. Authors draw them and the editor saves them, but the converter did not read
any of them from a saved project: it dropped each one, with every arrow through it, and only
logged a line. A form then lost whole branches with no error. In the Global ALMANACH project
the dropped Wait in "Respiratory rate" stopped the child consultation after the cough questions,
and nine Link outs in "Treatment 3" lost their jump back to the ceftriaxone question.

The converter now reads Wait, Bridge, Link in and Link out (SwissTPH/tricc#152). What the editor
saves and what the converter understands still differ for three of them:

- **Link out** — the editor pairs a Link out with the Link in **of the same name**, anywhere in
  the project; the converter pairs it with the Link in named in its **reference**, in the same
  activity (draw.io's rule). A project written by the converter's tools (Global: Link outs named
  `lk_`, reference `is_ceftriaxone`) shows "Nothing receives this link" in the editor, and a
  project drawn in the editor may not link in the converter.
- **Wait** — the editor lets an author wait for **an activity** (`reference: {activity: …}`) or
  an expression; the converter understands a list of names or an expression, not an activity.
- **Continue with** — the editor saves it (intervention, condition, delay); the converter reads
  it only as a pass-through: nothing is triggered. Two different things start an intervention:
  - the intervention's own **start** (`start: on: follow_up`, `condition`, `due`) is a _static_
    trigger: an event rule, the same for every encounter of the source intervention;
  - **Continue with** is a _dynamic_ trigger: the flow itself, when it reaches the node, creates
    a task for another intervention. In Global ALMANACH the Order test block requests a lab test
    (the request and its data are saved by the block), and its Continue with creates the task of
    the after-test intervention that will manage the result; which one (child or young infant)
    is a parameter of the block call.

  The next intervention does not open at once: it becomes a task the health worker picks up when
  the result is there. Today only the static trigger is built, so Global writes the same
  follow-up a second time as an intervention start (`"test_ordered" is true`, `0 d`), which loses
  where and why it was raised.

### What changes for an author

- A Link out says which Link in **of the same activity** it jumps to (picked from a list), and
  the editor and the converter agree on it.
- A Wait waits for answers, a condition, or **a whole activity** (until it ends); the converter
  builds all three.
- The Continue with node is renamed **Create task**: when the flow reaches it, under its
  condition, it creates a task for its intervention, due after its delay. Projects saved with
  Continue with open unchanged and are saved with the new name. The intervention
  start stays for event rules; both can be used, also for the same pair of interventions.
- Any node type the converter does not know stops the build with a message naming the file and
  the node, instead of being dropped.

### Out of scope

- New flow nodes.
- The lab request itself: the Order test block records the order; how a request is exported is
  not changed here.
- Passing values to the triggered intervention: it reads what the source saved (the order, the
  answers), as SwissTPH/tricc#97 builds it.
- The draw.io import of these nodes (unchanged).

---

## Part II — Technical specification

### 1. Design

**Link out / Link in** (within one activity: a jump across activities would make activity
relevance unmanageable; a goto is the way between activities).

- Model: `TriccNode.reference` on a `link_out` is the **name of a Link in of the same activity**
  (draw.io and `tricc_oo` `walkthrough_link_out_node`). The Link out's own `name` is free.
- `validate/project.ts`: pair by `link_out.reference` → `link_in.name` within the activity
  (today: `node.name ?? node.link` across the project). `link.unmatched-out` /
  `link.unmatched-in` keep their codes; a Link out whose reference names a Link in of another
  activity is `link.other-activity`. Reading a file whose Link out has no `reference` but a
  `name` equal to a Link in of its activity: take the name as the reference and save it as
  `reference` (migration, one warning `link.reference-from-name`).
- Inspector: a "Jumps to" picker listing the activity's Link ins.

**Wait.** `WaitReference` keeps its three kinds, all built by `tricc_oo`:

- `string[]` (names) and `{expression}` / a CQL string: the wait is ready when they are
  (draw.io's wait).
- `{activity: id}`: the wait is ready when that activity has ended (all its end nodes processed),
  as `get_activity_wait` already chains processes. `tricc_oo` `YamlNode.reference` accepts the
  mapping (today a string only) and resolves the activity instance reached on the same path.

**Bridge.** No change in the editor (a merge point without fields); `tricc_oo` reads it as
`TriccNodeBridge`.

**Create task (dynamic trigger).** YAML type `create_task`; `continue_with` is a deprecated
alias: read as `create_task` (warning `node.deprecated-continue-with` in the editor,
`W_CONTINUE_WITH_DEPRECATED` in `tricc_oo`) and written as `create_task` by the editor. Palette
label "Create task", node text "Create task: <intervention> (after <delay>)". Its fields: `intervention` (target), `condition` (CQL, evaluated where the node is), `delay`
(ISO-8601 period). It fires when the flow reaches it and its condition holds: its trigger
condition is the path to the node and `condition`. The trigger only: no value is passed; the
target reads the source's saved data (#97). `tricc_oo` builds, per output:

- CHT: a task for the target form, emitted by the report of the source form, with the trigger
  condition and the delay (the mechanism `link_follow_up` builds today for static starts);
- FHIR / OpenSRP: a `Task` for the target intervention (status `requested`), raised by the
  source Questionnaire's extraction.

The static start (`start: on: follow_up`) is unchanged. When a static start and a Continue with
target the same pair, both are built, with the warning `create_task.also-static`. The editor
shows, per intervention, its static start and the Continue with nodes that target it.

**Unknown types.** `tricc_oo` `YamlStrategy`: an unknown node type is an error
(`E_YAML_NODE_TYPE`, file and node id) instead of a skipped node (#152).

### 2. Validation and errors

- `link.unmatched-out` / `link.unmatched-in`: by reference, per activity; `link.other-activity`.
- `link.reference-from-name` (warning, migration).
- `wait.dangling-activity` (kept).
- `create_task.missing-intervention`, `create_task.delay` (were `continue_with.*`);
  `create_task.also-static` (warning); `node.deprecated-continue-with` (warning, on read).
- `tricc_oo`: `E_YAML_NODE_TYPE`; `W_CONTINUE_WITH_DEPRECATED`; the same `create_task.also-static`
  warning.

### 3. Tests

- `@tricc/core`: Link out by reference (match, no match, other activity, migration from name);
  round trip of the five nodes through `tricc.yaml` + activity YAML.
- `@tricc/editor`: the "Jumps to" picker; the Wait inspector with the three reference kinds.
- `tricc_oo`: YAML fixtures with each node, built to XLSForm and FHIR; a wait on an activity; a
  Continue with building one CHT task and one FHIR `Task`, with and without a static start for
  the same pair.
- Shared vectors: a small project with the five nodes, read by both sides.

### 4. Phases

1. Link out by reference within the activity (core validation, migration, inspector).
2. Wait on an activity in `tricc_oo`.
3. Create task: the rename with the `continue_with` alias (editor and `tricc_oo`), then the task
   per output (CHT task, FHIR `Task`).
4. `tricc_oo` mirror of the validation.

---

## Open questions

None.

## Decisions

- 2026-12-04: a Wait can wait for an activity; `tricc_oo` builds it (@delcroip).
- 2026-12-04: a static start and a Continue with for the same pair are both built, with a
  warning (@delcroip).
- 2026-12-04: Continue with is a trigger only; the content is carried by what the source saved
  (Global: the Order test) (@delcroip).
- 2026-12-04: Links stay within one activity, else activity relevance gets messy (@delcroip).
- 2026-12-04: Continue with stays (dynamic trigger, next to the static intervention start); the
  next intervention should not pop up directly (@delcroip).
- 2026-12-04: Continue with is renamed **Create task** (YAML `create_task`); `continue_with` stays
  readable as a deprecated alias (@delcroip).
- 2026-12-04: the read-time warnings (`node.deprecated-continue-with`, `link.reference-from-name`)
  go to `ReadResult.warnings` and `OpenProject.warnings`, one line per node starting with its
  code; the project opens as migrated (`migratedFrom: 'flow-nodes'`), so the next save writes
  `create_task` and `reference`. The app does not show these warnings yet.
- 2026-12-04: `create_task.also-static` and the static start shown beside the Create task nodes
  of an intervention need the intervention follow-up start in the model (PR #108,
  `fix/20261123-follow-up-start-lost.md`); they follow once it is merged. The intervention view
  already lists the Create task nodes that target it.
- 2026-12-04: a Link out with no reference reports `link.unmatched-out` ("does not say where it
  jumps"); its own name is never a target. The canvas shows its target (`↦ name`). PR #109
  (pairing by reference with a name fallback, across the project) is superseded.
