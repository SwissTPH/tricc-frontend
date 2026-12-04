# Enhancement: prune unused public API and split the largest files

| Field             | Value                                                                                                                                   |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Approved (2026-12-04, issue #97)                                                                                                        |
| **Issue**         | #97                                                                                                                                     |
| **Branch target** | `fix/97-public-api-and-god-files` → `develop`                                                                                           |
| **Scope**         | `@tricc/core`, `@tricc/editor`, `apps/local` (one helper)                                                                               |
| **Related**       | Code quality pass (PR #83, `refactor/code-quality`: `docs/codebase-inventory.md` §2 and §4.1, `docs/codebase-summary.md` "Known debt"). |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

Exported but unused in the monorepo: `decodeProjectMeta`/`encodeProjectMeta` and the legacy `project.json` schema chain, `TRICC_PROPERTIES`, `nodeSpec`, `isRetrievalCode`, `cqlTypeOf`, `functionConcept`. Large files: `ActivityEditor.tsx` (2007 lines), `TablesView.tsx`, `ActivityNavigator.tsx`, `ConceptDialog.tsx`, `Canvas.tsx`, `document/mutations.ts` (~70 methods), `logic-library.ts`; `ProjectWorkspace` has 14 `useState` flags (a reducer). Import cycles `model/types` ↔ `format/schema`, `terminology/usage` ↔ `dictionaries`; `slugId` ×3.

### Who is affected

Maintainers. No author-visible change. `tricc_platform` holds no TypeScript (only `feature/` and `README.md`), so it imports nothing from these packages; the only consumers are `packages/editor`, `apps/local`, `packages/adapters-*` and `e2e/`.

### Expected vs actual

| Expected                                                                | Actual     |
| ----------------------------------------------------------------------- | ---------- |
| A smaller public API and files split by responsibility, with no cycles. | As listed. |

### How to reproduce

`git grep -w <name>` on `develop` + `feature/calculate-functions` (3297a5c + fd67483) finds each listed name only at its definition. Line counts: `ActivityEditor.tsx` 2009, `TablesView.tsx` 1170, `ActivityNavigator.tsx` 1157, `ConceptDialog.tsx` 1105, `Canvas.tsx` 981, `logic-library.ts` 914, `mutations.ts` 801 (61 methods).

### Out of scope

- The other findings of the same pass (own issues).
- Behaviour changes of any kind. Every step below is a move or a deletion; tests must pass unchanged.
- Dropping the `export` keyword on symbols used only inside their own file (knip's remaining list): churn for no gain, as the inventory already decided.

---

## Part II — Fix approach

### 1. Root cause

- **Dead public names.** The barrels use `export *` (`core/src/index.ts`, `format/schema/index.ts`, `terminology/index.ts`), so every `export` in those files is public API whether or not anything uses it. Verified dead (only the definition matches, repo-wide, tests and e2e included):
  - `format/codec.ts`: `decodeProjectMeta`, `encodeProjectMeta`, and the private `decodeIntervention` only they call.
  - `format/schema/project.ts`: `projectSchema`, `interventionSchema`, `contextSchema`, `triggerSchema`, `activityRefSchema`, `ProjectInput`, `InterventionInput`, `ActivityRefInput`, `refOf` (the `refOf` in `terminology/usage.ts` is a different local function). The file keeps `FORMAT_VERSION`, `CPG_PROCESSES`, `TRIGGER_MODES`, `IMPLEMENTED_TRIGGER_MODES`, which are used.
  - `format/schema/codesystem.ts` `TRICC_PROPERTIES`; `format/schema/node-spec.ts` `nodeSpec`; `terminology/logic-library.ts` `cqlTypeOf`, `functionConcept`.
  - `terminology/retrieval.ts` `isRetrievalCode` is unused **but duplicated inline**: `code.startsWith('#')` in `retrieval-library.ts:66`, `validate/project.ts:514`, `validate/retrievals.ts:47`, `editor/cql/names.ts:73,76`, `editor/logic/FunctionView.tsx:551`, `editor/project/ProjectWorkspace.tsx:155`.
- **Cycles** (file graph of `core/src` + `editor/src`, tests and generated code excluded):
  1. `terminology/usage.ts` → `dictionaries.ts` (`calculateCodeSystem`) → `usage.ts` (`defaultCodeSystem`, `findCodeSystem`); the loop also runs through `logic-library.ts` and `concept-ref.ts` (one strongly connected set of 4 files).
  2. `format/serialize/tricc-yaml.ts` imports `fileText` from `./index.js`, which imports `tricc-yaml.ts` (value cycle).
  3. `runtime.ts` → `discussion/port.ts` → `runtime.ts` (type only).
  4. `format/schema/node-types.ts` ↔ `node-spec.ts` (`node-spec` imports the `NodeType` type back).
  - `model/types` ↔ `format/schema` is a folder-level loop, not a file cycle: `model/types.ts` imports types from `format/schema/*`, and `format/schema/activity.ts` / `discussion.ts` import the values `PARAM_TYPES` / `COMMENT_COLORS` from `model/types.ts`.
- **Duplicated slug helpers.** Not three `slugId` but five copies of one rule (trim, lower case, non-alphanumerics → `-`, trim dashes): `slugId` in `ActivityNavigator.tsx` and `NewSegmentFields.tsx` (identical, no fallback), `slug` in `apps/local/src/projects.ts` and `format/serialize/tricc-yaml.ts` (fallback `'project'`), `slug` in `format/drawio.ts` (fallback `'page'`). `ParamsSection.tsx` `slugName` is a different rule (`_`, accents stripped) and stays.
- **Large files.** Each holds several components or areas that do not share state:
  - `ActivityEditor.tsx`: `ActivityEditor` (~780 lines), `NodeProperties` (~690), `EdgeProperties`, `NodePalette` (~180), `CallArguments`, `ParamsChip`, `ActivitySummary`, helpers.
  - `TablesView.tsx`: `TableList`, `TableEditor` (~520), `ColumnHeader`, `CommitInput`, `ColumnRetrievals`, pure column helpers (`columnTypeOf`, `columnLabel`, `parseTestValue`, …) already tested on their own in `columns.test.ts`.
  - `ActivityNavigator.tsx`: the navigator (~650), `LibraryPanel`, `LibraryDraftDialog`, `ImportDialog` (+ `readFileText`, `importDetail`).
  - `ConceptDialog.tsx`: one ~980-line component with three tabs (`basic`, `flavours`, `translations`).
  - `Canvas.tsx`: `CanvasInner` is ~800 lines of hooks (selection, drag/branch, keyboard, fit/measure).
  - `document/mutations.ts`: one class, 61 methods across activities, canvas (comments, groups), graph (nodes, edges), params, interventions, terminology, images, decision tables, libraries/functions/retrievals, project metadata.
  - `terminology/logic-library.ts`: CQL library text scanning/editing (`readLibrary`, `replaceEntry`, …), dictionary-function extensions, project function model (`projectFunctions`, `findFunction`, recursion), function save planning.
  - `ProjectWorkspace.tsx`: five booleans (`dictionary`, `media`, `logic`, `blocks`, `library`) encode one "which screen" choice and are reset by hand in seven callbacks; `logicList`, `logicItem`, `tableId`, `concept`, `dictionarySystem` belong to those screens.

### 2. Fix

Rules after the fix:

- **R1.** Every name exported from a barrelled file of `@tricc/core` has a user outside its own file (another core file, a package, an app, a test or e2e), checked by `git grep -w`. The removed names are listed in the PR body. Both packages are still `0.1.0` and unpublished, so no version bump.
- **R2.** A cycle check run in CI reports no file cycle in `core/src` or `editor/src`; `format/schema/*` imports nothing from `model/`.
- **R3.** One slug function, `slugify(text, fallback = '')` in `core/src/model/labels.ts`, exported; all five copies call it.
- **R4.** No source file outside `lang/generated` above ~600 lines; each file holds one component (plus its private helpers) or one area of functions. Public names and import paths through the barrels do not change.
- **R5.** `ProjectWorkspace` holds its screen choice in one `useReducer` with a `view` union (`activity | dictionary | media | logic | blocks | library`); opening a screen is one dispatch.

Changes:

- Delete the dead names in §1; replace the seven inline `startsWith('#')` with `isRetrievalCode`.
- Cycles: (1) move `calculateCodeSystem` (and its siblings `retrieveCodeSystem`, `emptyCodeSystem` if they follow) next to `defaultCodeSystem`/`findCodeSystem` in a leaf `terminology/code-systems.ts` that imports neither `usage` nor `dictionaries`; (2) move `fileText` into `format/serialize/files.ts`; (3) `discussion/port.ts` declares the narrow type it needs instead of importing `TriccRuntime`/`OpenProject`; (4) `node-spec.ts` keeps its types and `node-types.ts` imports from it, not both ways; (5) move `PARAM_TYPES`/`PRIMITIVE_PARAM_TYPES`/`ParamType` into `format/schema/activity.ts` and `COMMENT_COLORS`/`CommentColor` into `format/schema/discussion.ts`, with `model/types.ts` importing their types (same direction as its other schema imports).
- Splits (new files beside the old one, barrel paths unchanged):
  - `activity/NodeProperties.tsx`, `activity/EdgeProperties.tsx`, `activity/NodePalette.tsx`, `activity/ActivitySummary.tsx` (with `CallArguments`, `ParamsChip`).
  - `tables/TableList.tsx`, `tables/TableEditor.tsx`, `tables/ColumnHeader.tsx` (with `CommitInput`, `ColumnRetrievals`), `tables/columns.ts` (pure helpers; `columns.test.ts` imports from it).
  - `project/LibraryPanel.tsx`, `project/LibraryDraftDialog.tsx`, `project/ImportDialog.tsx`.
  - `terminology/ConceptDialog.tsx` → one file per tab (`ConceptBasicTab.tsx`, `ConceptFlavoursTab.tsx`, `ConceptTranslationsTab.tsx`) and `dictionaryLabel` to `terminology/labels.ts`.
  - `canvas/Canvas.tsx` → hooks `useCanvasSelection`, `useBranchDrag`, `useCanvasKeys`, `useFitAndMeasure` in `canvas/hooks/`, plus the pure geometry helpers in `canvas/geometry.ts`.
  - `document/mutations.ts` → `document/mutations/` with one file per area (`activity`, `canvas`, `graph`, `params`, `interventions`, `terminology`, `images`, `tables`, `libraries`, `project`) of functions taking the `Y.Doc`; `Mutations` stays one class in `mutations/index.ts` whose methods delegate, so every `tx.method()` call is unchanged.
  - `terminology/logic-library.ts` → `logic-library/text.ts` (scan, read, replace, remove entries), `logic-library/dictionary-function.ts`, `logic-library/functions.ts` (model, find, recursion, callers), `logic-library/save.ts`, re-exported from `logic-library/index.ts`.

### 3. Code checklist

Phase A — API and cycles (core, small), done 2026-12-04:

- [x] Delete `decodeProjectMeta`, `encodeProjectMeta`, `decodeIntervention`, the project schema chain, `TRICC_PROPERTIES`, `nodeSpec`, `cqlTypeOf`, `functionConcept`.
- [x] `isRetrievalCode` at the seven inline sites.
- [x] Break cycles 1–5; add the cycle check (`scripts/check-cycles.mjs`, in CI).
- [x] `slugify` in `model/labels.ts`; five callers.

Phase B — core splits: `document/mutations/`, `terminology/logic-library/` (done 2026-12-04).

Phase C — editor splits: `ActivityEditor`, `TablesView`, `ActivityNavigator` (done 2026-12-04); `ConceptDialog`, `Canvas` (open, see Decisions).

Phase D — `ProjectWorkspace` reducer (done 2026-12-04).

### 4. Tests

No behaviour changes, so the guard is the existing suite: `pnpm typecheck`, `pnpm lint`, `pnpm test`, the full `pnpm test:e2e` (the splits touch every editor screen). New:

- `model/labels.test.ts`: `slugify` cases (spaces, accents kept as dashes, leading/trailing dashes, empty → fallback).
- `ProjectWorkspace` reducer: pure `workspaceReducer` tests (opening each screen closes the others; `openTable` sets the Logic list to tables and the table id).
- The cycle check fails on today's tree (four cycles) and passes after Phase A.

### 5. Acceptance criteria

- None of the removed names resolves from `@tricc/core`; `apps/local`, adapters and e2e build and pass.
- Cycle check is green in CI.
- No hand-written source file in `core/src` or `editor/src` over ~600 lines.
- Diff of each split commit is moves only (reviewable with `git diff --color-moved`).

---

## Open questions

None.

## Decisions

- 2026-12-04: base is `develop` once `feature/calculate-functions` is merged (#106, merged) (@delcroip).
- 2026-12-04: one PR per phase, A to D, each green on its own (@delcroip).
- 2026-12-04: `isRetrievalCode` is kept and used at the inline `startsWith('#')` sites (@delcroip).
- 2026-12-04: the cycle check is `scripts/check-cycles.mjs`, no new dependency, run in CI (@delcroip).
- 2026-12-04: Phase A. `refOf` (re-exported by `format/codec.ts`) goes with the project schema
  chain. `defaultCodeSystem` / `findCodeSystem` move to `terminology/dictionaries.ts` (and the
  duplicated role constant in `usage.ts` with them); `NODE_TYPES` moves into `node-spec.ts`,
  re-exported by `node-types.ts`; the file helpers into `format/serialize/files.ts`;
  `OpenProject` into `open-project.ts`; `LocalDiscussions` takes `{ identity }`.
  `COMMENT_COLORS` is now exported by name from the core entry (`format/schema/discussion.ts`
  has no barrel). Public names otherwise unchanged.
- 2026-12-04: Phase B. `document/mutations/` holds one file of functions per area, each taking
  the `Y.Doc`; `Mutations` in `index.ts` delegates, so every `tx.method()` call is unchanged. To
  keep the folder free of cycles, the concept writes are in `concepts.ts` and the low-level
  `updateNodeOnly` / `updateEdge` in `context.ts` (re-exported by `terminology.ts` and
  `graph.ts`). `terminology/logic-library/` splits into `types`, `text`, `dictionary-function`,
  `functions`, `save`; the exported names are the same.
- 2026-12-04: Phase C. `ActivityEditor.tsx` → `NodeProperties`, `EdgeProperties`, `NodePalette`,
  `ActivitySummary`, and the answer options out of `NodeProperties` into `SelectOptionsFields`;
  `TablesView.tsx` → `TableList`, `TableEditor`, `ColumnHeader` and `columns.ts` (pure helpers);
  `ActivityNavigator.tsx` → `LibraryPanel`, `LibraryDraftDialog`, `ImportDialog`,
  `library-types.ts`. Still above ~600 lines: `ActivityEditor.tsx` (875) and
  `ActivityNavigator.tsx` (720), each one component's state and wiring; `ConceptDialog.tsx`
  (1105) and `Canvas.tsx` (981), each one large function. Splitting those means moving their
  state into hooks (`useFlavours`, `useCanvasSelection`, …), a design change rather than a
  move: left for a follow-up with its own review, R4 not met for these four yet.
- 2026-12-04: Phase D. `project/workspace-view.ts`: `workspaceReducer` over a `WorkspaceView`
  (`screen`: activity, dictionary, logic, media, blocks, segments, activities; the Logic list,
  item and table; the dictionary and its concept). `ProjectWorkspace` dispatches one action per
  navigation instead of setting five flags. The concept open in the dictionary is cleared on
  leaving it (it was only read while the dictionary was open, and every way in sets it).
