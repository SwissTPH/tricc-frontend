# Answers in their own dialog, relevance only on answers

| Field             | Value |
| ----------------- | ----- |
| **Status**        | Implemented (2026-12-29; approved in conversation) |
| **Branch target** | `feature/answers-dialog` → `develop` |
| **Scope**         | `@tricc/core` (`validate/activity.ts`), `@tricc/editor` (`activity/ActivityEditor.tsx`, new `activity/AnswersDialog.tsx`, `cql/CqlEditor.tsx`, `cql/CqlExpressionField.tsx`, `activity/canvas/TriccNode.tsx`) |
| **Related**       | `20261014-none-answer-repeat-instance.md` (the none answer), `20261125-concept-text-flavours.md` (flavours; see Open question 1), `20261224-segments-and-dispatch.md` (the segments table whose row buttons this reuses), `20261008-data-dictionary-and-concept-texts.md` (an answer's text lives on its concept) |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Business description

### The problem

- **The answers crowd the node panel.** Each answer of a question takes a text box, a name box, a
  "None of these" checkbox and a Remove button, one under the other, under another "None of these"
  list. A question with eight answers fills several screens, and the node's other fields scroll
  away.
- **An answer cannot be shown only sometimes.** The file format has a condition on an answer
  (`relevance`), and tricc reads it, but the editor never shows it.
- **Relevance sits on every node, but the flow is the logic.** A node is reached by following the
  flow, an activity has its applicability, and a segment its decision table. A relevance on a node
  is a second, hidden way to skip it that nobody sees on the diagram. Global ALMANACH has none.
- **"None of these" says what the author means, not what happens.** The answer is processed as
  `None`: choosing it means no other answer is selected.
- **The expression editor's Cancel / Open large / Done buttons are words** that take a third of
  the toolbar in the narrow node panel.

### What changes for an author

- In the node panel, a question shows a one-line summary of its answers and a **Manage answers**
  button. It opens a dialog with one row per answer:

  | Concept | Code | Flavour | Enable when | |
  |---|---|---|---|---|
  | the answer's text, opens the concept | read only | the text variant shown | a condition (CQL, with its intent) | up, down, remove |

  with **Add answer** under the table (the current answer picker) and, per row, a **processed as
  `None`** checkbox. The row buttons look like the segments table's (icon buttons: open, up,
  down, bin).
- **Enable when** is the answer's condition: the answer is offered only when it holds. Empty: always
  offered.
- The **Relevance** field is gone from the node panel. A node that still has one (an older file) is
  flagged under **Needs attention** with a **Remove the relevance** fix; the condition still converts
  until it is removed.
- The expression editor's buttons become icons with a tooltip: **Done** a check mark, **Open large**
  a square with an arrow leaving it (up right), **Cancel** an ×.

### Out of scope

- Applicability of activities and the segment tables: unchanged.
- Answer texts for one intervention.
- tricc_oo reading flavours: it skips every flavoured text today
  (`tricc_oo/converters/datadictionnary.py`, `is_unscoped`), for nodes as for answers. A tricc fix
  of its own.

---

## Part II — Technical specification

### 1. Design

#### 1.1 Manage answers (`activity/AnswersDialog.tsx`, new)

- `ActivityEditor`'s `Answers` fieldset keeps its legend, the "nothing to choose" message and the
  number of answers, with the texts of the first three; the per-answer fields, the `None of these`
  select and the inline `AnswerPicker` move to the dialog. Button `data-testid="manage-answers"`.
- The dialog is a `Dialog` (`components/Dialog.tsx`), one transaction per edit as today (undo works
  per edit). It closes with Escape; there is nothing to save.
- Table `data-testid="answers-table"`, row `answer-row-<optionId>`:
  - **Concept**: the answer's display text (`conceptText(…, 'display')`, else its label, name, id),
    a button that opens the concept dialog (`ConceptDialog`, `answer-concept-<id>`). An answer with
    no concept keeps the inline label field and a **Create concept** button, as on a node.
  - **Code**: the concept code (`optionConceptKey(...).code`), else the answer name, read only
    (`answer-code-<id>`).
  - **Flavour**: which flavour of the answer's concept the answer shows, as a node's flavour
    select (`ConceptCard`): `conceptFlavours`, `Default` first (`answer-flavour-<id>`). New
    `SelectOption.flavour?: string` (model, `optionSchema`, YAML and Yjs codecs), written as
    `flavour` on the option like on a node.
  - **Enable when**: `CqlExpressionField` on `option.relevance` with its intent
    (`answer-relevance-<id>`), names from the question's page.
  - **processed as `None`** checkbox (`option-none-<id>`), at most one per question (`withNone`).
  - Row buttons as `SegmentsTable`: up / down (`arrow_upward`, `arrow_downward`), remove
    (`BinIcon`), each an icon button with a tooltip.
- `select_yesno` has no dialog (its answers are fixed), as today.

#### 1.2 Relevance

- `ActivityEditor` no longer renders the relevance intent and expression fields
  (`field-relevance-intent`, `field-relevance-expression`) for any node type.
- New rule `node.relevance` (warning) in `validate/activity.ts`: "This node has a relevance, which
  the diagram does not show. Use the flow (a decision, an edge condition) instead, then remove it."
  With fix `{ label: 'Remove the relevance', kind: 'remove-relevance' }`, applied by the editor
  (`updateNode` without `relevance`).
- The format keeps `relevance` on nodes (older files load and convert unchanged).

#### 1.3 Wording

`None of these` → `processed as \`None\`` in the dialog checkbox and in the canvas tooltip
(`TriccNode.tsx`: "Processed as None: choosing it means no other answer is selected").

#### 1.4 Expression editor buttons

`EditorButton` gains an `icon` form: `check` (Done), `open_in_new` (Open large), `close` (Cancel),
with the old words as `aria-label` and `title`. Same `data-testid`s.

### 2. Validation and errors

| Rule | Severity | Condition | Fix |
|---|---|---|---|
| `node.relevance` | warning | a node has a non-empty `relevance` | Remove the relevance |

The open-handoff check (`expression.open-handoff`) now reads an answer's condition too (field
`options.<id>`, as the CQL check already did). The shared `Dialog` gained `autoFocus={false}`: the
answers dialog does not focus the answer search on open, whose list would cover *New answer*.

### 3. Tests

- `AnswersDialog` (editor): opens from `manage-answers`; edits a label, the none answer (only one),
  order and removal, each one undo step; Enable when writes `option.relevance`; a `select_yesno`
  has no button.
- `ActivityEditor`: no relevance field on any node type; the panel shows the answers summary.
- `validate/activity.test.ts`: `node.relevance` on a node with one, none without; the fix removes it.
- `CqlEditor`: the three buttons are icons with the same test ids and accessible names.
- e2e: add answers through the dialog and give one an Enable when.

### 4. Phases

1. Wording and icon buttons (§1.3, §1.4).
2. Answers dialog, with the Flavour column (§1.1).
3. Relevance hidden and flagged on every node (§1.2).

---

## Open questions

None.

## Decisions

- 2026-12-29: Relevance is hidden and flagged, not shown when set: Global ALMANACH has no node
  relevance (checked on the dt-test export) (in conversation).
- 2026-12-29: An answer's flavour picks the text variant of the concept the answer is attached to,
  as on a node; it is in phase 2 (in conversation).
- 2026-12-29: Relevance is hidden on every node type, calculations and notes included (in
  conversation).
