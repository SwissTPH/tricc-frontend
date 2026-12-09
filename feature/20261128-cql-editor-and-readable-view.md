# CQL editor with a readable view

| Field             | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Draft — phases 1–3 prototyped (2026-11-28, asked in conversation to fine-tune the spec)                                                                                                                                                                                                                                                                                                                                                                       |
| **Branch target** | `feature/cql-editor` → `develop`                                                                                                                                                                                                                                                                                                                                                                                                                              |
| **Packages**      | `@tricc/editor`, `apps/local` (styles)                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Related**       | `20260825-cql-authoring.md` (§3 picked CodeMirror 6 and §5 described completion; this RFC builds both inside `@tricc/editor`. That file stays Draft for `@tricc/cql` and the `Y.Text` binding), `20261125-expression-languages.md` (the live parser, `FUNCTIONS`), `20261120-decision-table-editor.md` (the `DMN(...)` call), `20261108-resizable-right-panel.md` (the width rules reused here), RFC #52 and RFC #59 (call syntax that insertion must follow) |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Business description

### The problem

Applies-when conditions, calculations, constraints, relevance, branch conditions and
intervention or activity applicability are written in CQL. Today each one is a small text box
with a line of labels under it. A clinical author reviewing a guideline has to read the code to
know what a condition means. A long expression fills the panel. Writing one means remembering
function names and decision-table arguments: the "Insert" lists add text at the end, not where
the author is typing, and there is no list of functions at all.

### What changes for an author

- **A readable version everywhere.** Wherever an expression can appear, the screen shows the
  readable version and hides the code. Questions and concepts show as their labels, settings as
  their names, decision tables as their titles, and functions in words ("age in months").
  Conditions are laid out one per line.
- **Short or folded.** An expression of up to 5 lines is shown in full. A longer one shows its
  first 3 lines and a **Show all** button. Show all opens a large window where the whole
  expression can be read.
- **An editor with two sides.** **Edit** opens the editor. The left side holds the CQL, with
  colours, completion and error marks as you type. The right side holds the readable version,
  updated on every keystroke. Pointing at a part on one side highlights the same part on the
  other side.
- **Either side can be folded.** Fold the code side to read the expression. Fold the readable
  side to give the code all the room. Reading an expression (Show all, or a page you can only
  view) opens the same window with the code side folded. You can unfold it to see the code.
- **Narrow screens show one side at a time.** When there is not room for both sides, as in the
  right panel or on a small window, the editor shows one side with a switch between **CQL** and
  **Readable**. This follows the same width rules as the right panel.
- **Inserting functions and decision tables.** An **Insert** menu in the editor adds the
  following where the cursor is:
  - a function from the catalogue, with its arguments as placeholders and a short explanation;
  - a decision table, with its inputs filled in from their concepts;
  - a question or concept, a setting, or a prefilled value.

  Functions that read stored data are greyed out inside a reusable block, with the reason shown.
  Typing also offers the same choices as completion, and inside a call a line shows which
  argument the cursor is on.

- **Undo and Cancel.** The editor has its own Undo and Redo (buttons, and Ctrl+Z / Ctrl+Shift+Z
  while typing in it), one step per burst of typing or per insertion. **Cancel** puts back the
  expression as it was when the editor opened; **Done** keeps it.
- **Referring to a question.** Typing `"` opens a search of the questions and concepts. What
  follows the quote is looked for in the code (a question's name or a concept's code) as well
  as in the label, so `"DE46` finds the same concept as `"fever`; a concept that has no label
  is found by its code. It offers inputs (questions and collected concepts) and calculated
  values together, the names used most; a calculated value is marked as such. A row of
  buttons switches to prefilled values or everything. The search follows typing only: clicking
  elsewhere or leaving the field closes it, and the reference is then complete. To change it,
  Backspace removes it whole and you type a new one.
- **Errors where they are.** The build's own checks mark the exact spot in the code and repeat
  the message under the editor in plain words ("Error in CQL syntax near "CHE.B23.DE46"
  (column 73). Is an operator such as and / or missing before it?"). The readable side still shows as much as it can and
  marks where the expression breaks.

### Out of scope

- Writing expressions by clicking blocks together instead of typing (a visual builder).
- Two people editing one expression at the same time, character by character (the `Y.Text`
  binding in `20260825-cql-authoring.md`).
- Decision-table cells (FEEL), and condition labels on the canvas arrows. Labels on the canvas
  keep today's one-line form.
- Translating the readable version into other languages. It is in English in this RFC.

---

## Part II — Technical specification

### 1. Design

**1.1 Components.** `packages/editor/src/cql/CqlExpressionField.tsx` is split. The props of
the call sites (`id`, `testId`, `label`, `value`, `readOnly`, `rows`, `activityId`,
`onReveal`, `onChange`) stay the same, so the six call sites in `ActivityEditor.tsx`,
`ActivitySettings.tsx` and `InterventionEditor.tsx` do not change.

| Component            | File                         | Role                                                                                                                                        |
| -------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `CqlExpressionField` | `cql/CqlExpressionField.tsx` | Label, `CqlReadable` (clamped), **Edit** / **Show all** actions, lint list. Hosts `CqlEditor` in place while editing.                       |
| `CqlReadable`        | `cql/CqlReadable.tsx`        | Renders a `ReadableCql` (§1.2). Chips reuse `NameChip` and the param chip from today's field. Optional `clamp`.                             |
| `CqlEditor`          | `cql/CqlEditor.tsx`          | Two panes: `CqlSource` (left) and `CqlReadable` (right), a collapse control on each, and the single-pane switch (§1.4).                     |
| `CqlSource`          | `cql/CqlSource.tsx`          | Textarea over a highlighted copy (§1.5). CodeMirror is open question 6.                                                                     |
| `CqlDialog`          | `cql/CqlDialog.tsx`          | `CqlEditor` in a large `components/ui/dialog.tsx` (92vw × 82vh). `mode: 'read' \| 'edit'`. Read mode starts with the source pane collapsed. |

An empty editable field opens in the editor (there is nothing to read); a filled one opens in
the read view, and **Edit** or a click on the text opens the editor in place. **Done** returns
to the read view. The lint list stays under the field in both views.

The activity summary (`ActivityEditor.tsx`, "Applies when" `<dd>`) uses a read-only
`CqlExpressionField` with `hideLabel` in place of the raw text. Block-call expression
arguments (`ArgumentForm`, `CallArguments`) get the same read view in phase 4.

**1.2 Readable model.** `cql/readable.ts` (pure, no React):

```ts
interface ReadableSegment {
  kind:
    'text' | 'keyword' | 'operator' | 'name' | 'param' | 'function' | 'table' | 'number' | 'error'
  text: string // what is shown
  source: [number, number] // offsets in the CQL text, for the cross-highlight
  code?: string // name / param / table id / function name
}
interface ReadableCql {
  lines: { indent: number; segments: ReadableSegment[] }[]
  broken: boolean
}
function readableCql(text: string, ctx: ReadableContext): ReadableCql
```

- It is built from `presentCql` tokens, so it works before the parser is loaded and on text
  that does not parse (`broken`, an `error` segment from the break onward).
- `name` takes its label from `expressionNames`, and `param` from `paramLabel`. A `DMN(...)` /
  alias call found by `tableCalls` becomes one `table` segment (the table title, or its id).
  Its arguments follow in brackets, each argument rendered the same way.
- `function` takes its label from `cql/function-labels.ts`, a
  `Record<name, { label, help, params, reads? }>` in English for every `FUNCTIONS` entry
  (`params` and `reads` repeat the catalogue so the Insert menu works before the parser module
  loads). A test fails when an entry is missing or disagrees with the catalogue. A call with no
  arguments drops its brackets (`AgeInMonths()` → "age in months"). Without a label, the
  function name is shown.
- Operators: `=` → "is", `!=` / `<>` → "is not", `>=` → "≥", `<=` → "≤". `and`, `or`,
  `not`, `if/then/else` stay words.
- Layout: the author's newlines are kept. A new line starts before each `and` / `or` at
  parenthesis depth 0. Inside a group, a new line starts when the group's readable text is
  longer than 60 characters, indented one step per depth.

**1.3 Clamp.** `CqlReadable clamp` counts the rendered lines: the element's `scrollHeight`
divided by its line height, measured with a `ResizeObserver`. Up to 5 lines are shown in full.
More than 5 shows the first 3 (`max-height: 3 × line height`, faded) and **Show all** (`data-testid
"<testId>-show-all"`). Show all opens `CqlDialog` in read mode, or in edit mode when the field
is editable and the author picks Edit there. jsdom has no layout, so `readableLineCount`
falls back to the logical line count for tests.

**1.4 Two panes and the width rule.** `CqlEditor` measures its own width with a
`ResizeObserver`:

- `width ≥ CQL_DUAL_MIN` (720 px, two panes of at least the right panel's 340 px minimum): both
  panes side by side, source on the left. Each pane header has a collapse chevron. A collapsed
  pane becomes a 28 px rail like `SidePanel`'s. The last open pane cannot be collapsed:
  collapsing it opens the other one.
- `width < CQL_DUAL_MIN`: one pane and a two-button switch (`CQL` / `Readable`,
  `data-testid "<testId>-pane-switch"`). Never both panes.
- Initial pane: in edit mode, both when wide, otherwise `CQL`. In read mode, `Readable`, with
  the source collapsed.
- Inside the right panel the editor is usually narrow, so one pane shows. **Open large**
  (`<testId>-open-dialog`) moves the editor to `CqlDialog` with the same text and cursor.
  `CqlDialog` is under 720 px only when the window is under about 800 px, which matches the
  panel's own 900 px rule.

`CQL_DUAL_MIN` and `paneLayout(width)` live in `cql/CqlEditor.tsx`. The width is the editor's
`offsetWidth`.

**1.5 Source pane.** A CodeMirror 6 view (`@codemirror/state`, `view`, `commands`; the stored
text, unchanged). Tokens are coloured with the `presentCql` token kinds through mark decorations
(`cql/codemirror.ts`); the error mark and the range linked from the readable side are
decorations too. Its theme reads the `--tricc-*` tokens, so it follows the light or dark scheme;
`EditorView.darkTheme` follows `data-theme` on `<html>`. Completion keeps its own list (name
scopes, disabled items) under the cursor, from `cql/complete.ts`; keys go through a
highest-precedence keymap. Bracket matching and the active line everywhere; line numbers in
the large window. `@codemirror/view` is held at 6.43.x (a `pnpm.overrides` entry in the root
`package.json`): 6.44.0 leaves a stray newline when typing over a selection of several lines.
Problems show in the editor as in an IDE: the text underlined, the line
tinted, the message after the code on the same row (cut with … to what is left of it; all of them on
hover), and a mark
in the large window's gutter. Table and function issues carry their call's offsets
(`IssueLocation.range`); one without a place sits at the end of the text. The list under the
field remains for the readable view. No CodeMirror history: Ctrl+Z goes to the editor's own history. The
jsdom tests drive the view through `cql/testing.ts` (open question 6).

- Error mark: `lintCql` (parser once `useLang()` has loaded, tokenizer before) gives the
  parser's `line` / `column` as a range (`offsetRange`: the word there), underlined in the
  layer. The messages, and `expressionTableIssues`, stay in the list under the field.
  A syntax error (`E_CQL_SYNTAX`) is reworded by `syntaxMessage`: "Error in CQL syntax near
  "<text at the error, 24 characters at most>" (column N).", with "Is an operator such as
  and / or missing before it?" when ANTLR expected the end (`expecting <EOF>`), "a bracket is
  not closed" for `missing ')'`, and "the expression is not finished" at the end of the text.
  Profile errors keep the `errors.json` wording.
- Completion at the cursor (`completionAt`), **only while typing**: shown after a text change,
  hidden by a click, an arrow / Home / End / Page key, leaving the field, or accepting an item.
  Kinds: a table id after `DMN('` (`tableNamePrefix`, test ids `<testId>-tables` /
  `<testId>-table-<id>` as before), a quoted name inside `"…` (see the next point), a
  setting after `{{`, a catalogue function on a word of two letters or more (name or label
  matches). The list opens at the caret (a marker span in the layer); ↑ ↓ choose, Enter or Tab
  accept, Esc closes.
- Name scope (`NameScope`: `main` default — kinds `input` and `calculated` in one list,
  labelled "Inputs and calculated" — then `prefilled`, `all`). A `calculated` item's detail
  reads `<code> · calculated`. `expressionNames`
  tags each name with a `kind`: a node is `calculated` when `isCalculated(type)`, otherwise
  `input`; a concept takes its dictionary's (`calculateCodeSystem` → `calculated`,
  `retrieveCodeSystem` or `retrieval` → `prefilled`, otherwise the node's kind or `input`).
  Buttons at the top of the name list (`<testId>-scope-<scope>`) switch it. The text after `"`
  is matched case-insensitively against `code` (node `name`, `concept.code`, dictionary concept
  code) and `label`; a dictionary concept without a display gets its code as label instead of
  being left out. Order (`nameRank`): exact code, code starts with it, label starts with it,
  code contains it, label contains it; within a rank, names of the open page come first. The
  list keeps the first 30. "Nothing matches in Inputs and calculated." when the scope is empty. Typing inside an
  existing reference replaces it up to its closing quote (`Completion.to`).
- A finished reference is atomic: when not typing, Backspace just after its closing quote, or
  Delete just before its opening quote, removes the whole `"…"` (`referenceAround`).
- Signature help: `TableAssist`'s line for table calls, unchanged, and `<testId>-fn-signature`
  for catalogue functions (`functionCallAt`: the current argument in bold, with the help text).
- Cross-highlight: the token at the cursor (or the selection) is outlined on the readable side;
  hovering a readable segment outlines its source range in the layer.
- `rows ≤ 2` call sites outside the large window are single line: Enter does not insert a
  newline.

**1.5b History and Cancel.** `useCqlHistory` in `CqlEditor`: the text before each change since
the editor opened. Changes of at most one character within 800 ms are one step; an insertion
or a completion is a step of its own. Undo / Redo buttons (`<testId>-undo`, `-redo`) and
Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y in the field; the cursor goes to the end of what changed
(`changedEnd`). The field is marked `data-own-undo`, so the app's capture-phase shortcut
(`runtime/context.tsx`, `keepsNativeUndo`) leaves it alone. **Cancel** (`<testId>-cancel`)
writes back the text the editor opened with and closes it (inline: back to the read view;
window: closed). **Done** keeps the text. Each change still reaches the project as it is typed,
so the project's undo can revert the whole edit after Done.

**1.6 Insert menu.** One **Insert** button (`<testId>-insert`) replaces the three `<select>`s.
It opens a `cmdk` list (already a dependency), grouped as Decision tables, Functions, Inputs
(questions and collected concepts), Calculated, Settings, and Prefilled values. Picking an item inserts at the cursor, or replaces
the selection, never at the end:

- function: `Name(arg, arg)` with the catalogue's argument names, the first one selected so
  typing replaces it (`functionCallText`). A space is added before the insertion when the
  previous character is not one. A function whose `reads` is not `none` is disabled when the activity is a
  block, with "Reads stored data; not allowed in a block." (§18.5 of the block spec). The same rule
  greys out the completion item. `isBlock`
  (`model/activity-kind.ts`) says whether the activity is a block.
- decision table: `tableCallText(table)`, kept in step with RFC #59's call form.
- name / setting / retrieval: as today's inserts.

### 2. Validation and errors

No new rules. `expression.cql` and the table issues are shown as lint marks in the source and
as the list under the field, as today. A `broken` readable view shows an `error` segment and
the first message.

### 3. Tests

- `cql/readable.test.ts`: labels, settings, operator words, function labels, table calls (with
  and without inputs, `t.output`), layout (depth-0 breaks, 60-character groups, kept newlines),
  broken text, `source` offsets; every `FUNCTIONS` entry has a label with the catalogue's
  `params` and `reads`; `functionCallText`.
- `cql/editor.test.tsx`: undo in steps (buttons and Ctrl+Z), Cancel, search only while typing and a reference removed whole, name scopes, `referenceAround`, `changedEnd`, `syntaxMessage`; 5 lines in full, 6 folded with Show all opening the window with the
  CQL folded (read-only: no Edit, editor not editable); Edit / Done; `paneLayout` threshold;
  folding one side at a time (the last open side cannot fold); function insert at the cursor;
  completion with Enter; a table call by its title; `completionAt` for each kind and the
  block rule; `functionCallAt`; `offsetRange`.
- Updated: `tables/assist.test.tsx` and `terminology/retrievals.test.tsx` use Edit and the
  Insert menu; `integration.test.tsx` reads "age in months".
- Playwright `e2e/cql-editor.spec.ts`: one side in the panel at 1400 × 900 and both in the
  window (one side in a narrow window is covered by `paneLayout`: under 900 px the panel itself
  collapses); Show all on a seven-line expression.
  `e2e/canvas.spec.ts` presses Edit before reading a filled condition (a branch switched to
  "condition" is prefilled with `true`, so it opens in the read view).

### 4. Phases

1. Readable model, function labels, `CqlReadable` with the clamp, `CqlDialog` read mode, used
   by every field and the activity summary. **Prototyped.**
2. `CqlSource`: highlighting, error marks, completion, signature help, the Insert menu.
   **Prototyped** (CodeMirror 6; first as a textarea overlay).
3. `CqlEditor` two-pane layout, folding, the width rule, Open large, cross-highlight.
   **Prototyped.**
4. Block-call expression arguments use the same read view and editor. Not started.

---

## Open questions

1. **Lines counted: on screen or in the readable layout?** On screen, a single long condition
   that wraps counts as several lines. In the layout, it counts as one. _Recommendation:_ lines
   on screen (§1.3). That is what "5 lines" means to a reader. Tests use the layout count.
2. **Width threshold for two panes.** _Recommendation:_ 720 px of editor width (2 × 360). The
   panel's own breakpoints (1200 / 900 px of window) decide its width, and the editor follows
   from that.
3. **Edits in the large window: live or Apply / Cancel?** _Recommendation:_ live, like every
   other field. Undo reverts them, and the window has a **Done** button only.
4. **Operator words.** `=` as "is" and `>=` as "≥" (§1.2), or keep the symbols?
   _Recommendation:_ words for `=` / `!=`, symbols for comparisons. Clinicians read "≥" easily.
5. **Function labels: frontend file or tricc's `functions.json`?** _Recommendation:_ start with
   `cql/function-labels.ts` here, and propose a `label` / `help` field to tricc's catalogue
   (tricc#98 follow-up) so both sides share it. On approval, mirror into
   `../tricc_oo/feature/` only if that route is chosen.
6. **CodeMirror 6 or the textarea overlay?** _Decided: CodeMirror 6._ The prototype began as a
   textarea over a highlighted copy; `CqlSource` now uses CodeMirror, reusing `complete.ts` and
   `lint.ts`, with a theme on the app's tokens (light and dark). It also leaves room for the
   collaborative `Y.Text` binding of `20260825-cql-authoring.md` §3.
7. **Open in the read view or the editor?** The prototype opens an empty field in the editor and
   a filled one in the read view. _Recommendation:_ keep it; a click on the text edits.

## Decisions

- 2026-11-28: prototype phases 1–3 to fine-tune the spec before approval; the open questions'
  recommendations are what it does (@delcroip, in conversation).
- 2026-11-28: after trying it: the editor keeps its own undo history and has Cancel; syntax
  errors in plain words; the quoted-name search follows typing only and a finished reference is
  removed whole; names default to inputs, with a scope picker (@delcroip, in conversation).
