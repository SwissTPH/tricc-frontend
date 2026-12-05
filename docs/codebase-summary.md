# Codebase summary

What is in this repository and how it fits together, as of the quality pass of 2026-12-02
(branch `refactor/code-quality`). Names below are files, functions and types you can search for.
The per-file detail, coverage and smells are in [codebase-inventory.md](./codebase-inventory.md);
the specs that explain intent are in [`feature/`](../feature/README.md).

## Purpose

DrawTRICC is a browser app for authoring TRICC clinical decision-support guidelines. It replaces
draw.io as the authoring surface and writes a native project folder (`tricc.yaml`, one YAML file per
activity, FHIR `CodeSystem` JSON, decision tables, CQL libraries) that the Python converter
`tricc_oo` (sibling repository `tricc`) reads. The code is a set of libraries plus one thin app.

## Layout

A pnpm 9 workspace driven by Turborepo (`pnpm-workspace.yaml`, `turbo.json`); Node 20+.

| Path                       | Package                   | Role                                                                              |
| -------------------------- | ------------------------- | --------------------------------------------------------------------------------- |
| `packages/core`            | `@tricc/core`             | Model, project format, Yjs document, validation, terminology, ports. No React.    |
| `packages/editor`          | `@tricc/editor`           | React UI: activity canvas, inspector, CQL, tables, logic, discussion, runtime.    |
| `packages/adapters-local`  | `@tricc/adapters-local`   | Browser implementations of the core ports (folder, IndexedDB, download).          |
| `packages/adapters-memory` | `@tricc/adapters-memory`  | In-memory ports; private, used by the conformance, runtime and editor tests.      |
| `apps/local`               | `@tricc/app-local`        | The shell: `createLocalRuntime()`, home page, git host import, `tricc-local` CLI. |
| `docs`                     | `@tricc/docs` (VitePress) | User docs. `codebase-*.md` here are excluded from the site (`srcExclude`).        |
| `e2e`                      | Playwright specs          | One spec per journey, run against the built app.                                  |
| `scripts`                  | Node scripts              | `generate-lang-parsers.mjs` (see Cross-repo contracts).                           |

## Architecture and layers

Dependencies point one way: `apps/local` -> `@tricc/editor` and `@tricc/adapters-local` ->
`@tricc/core`. `@tricc/core` imports nothing from the others (its `src/index.ts` header says
"Framework-free"); `@tricc/editor` imports `@tricc/adapters-memory` in its tests only (a
devDependency) and takes React, MUI and `@xyflow/react` as peer dependencies, which the app
supplies. No package imports another's `src/` or `dist/` by path. Package entry points are the barrels `packages/core/src/index.ts` (plus the
subpaths `@tricc/core/lang` and `@tricc/core/testing`) and `packages/editor/src/index.ts`.

Inside core, by folder under `packages/core/src`:

- `model/` domain types (`types.ts`: `Project`, `Activity`, `TriccNode`, `DecisionTable`, ...).
- `format/` the on-disk format: `schema/` (zod schemas, node specs), `serialize/` (`readProject`,
  `writeProject`, `writeChanged`), `codec.ts`, `drawio.ts` and `import-activity.ts` (importers).
- `document/` the collaborative document: `ProjectDocument` (`doc.ts`), `Mutations`
  (`mutations.ts`), `UndoController` (`undo.ts`), Yjs codecs (`codec.ts`).
- `discussion/` comments in a second `Y.Doc` (`store.ts`, `DiscussionMutations`), their YAML files,
  anchors, attention and the decision log; `port.ts` holds `DiscussionPort` and `LocalDiscussions`.
- `notifications/derived.ts` `DerivedNotifications`: the default `NotificationsPort`, worked out
  from the projects' discussions.
- `capabilities/` output capability statements (validator, `extends` resolution, npm registry
  client `createNpmRegistry`), behind the `CapabilityRegistry` port.
- `validate/`, `params/`, `terminology/`, `decision-table/`, `lang/`, `text/`, `units/`
  domain logic over a `Project` value.
- `ports/` the interfaces an environment supplies; `runtime.ts` composes them and wires
  `LocalDiscussions` and `DerivedNotifications`. `testing/` is the `@tricc/core/testing` entry
  (port conformance suites, and `largeProjectFiles`, the large synthetic project that
  `scripts/bench-rescans.mjs` measures).

The folders do not form strict layers: `model/types.ts` imports types from `format/schema/*`, which
import values back from `model/types.ts`; `format/serialize/index.ts` and `tricc-yaml.ts` import each
other; `discussion/port.ts` imports types from `runtime.ts`; `document/mutations.ts` calls the
`params/` and `terminology/` planners (inventory §4.1).

### Patterns in use

- Ports and adapters. Interfaces in `core/src/ports/`: `PersistencePort`, `ProjectCatalogPort`,
  `IdentityPort`, `CollaborationPort`, `NotificationsPort`, `PreferencesPort`, `TelemetryPort`,
  `CapabilityRegistry`. Adapters: `adapters-local` (`FileSystemPersistence`, `DownloadPersistence`,
  `BrowserStoragePersistence` / `LocalPersistence`, `LocalProjectCatalog`, `LocalIdentity`,
  `IndexedDbCollaboration`, `LocalPreferences`, `localReadState` for the bell), `adapters-memory`
  (`MemoryPersistence`, `MemoryCatalog`, `MemoryIdentity`, `MemoryCollaboration`,
  `memoryAdapters()`), and in core `DerivedNotifications` and `createNpmRegistry`. `PreferencesPort`
  is not part of `TriccRuntimeConfig`; the editor receives preferences through
  `TriccRuntimeProvider`. Conformance suites in `@tricc/core/testing` (`testPersistencePort`,
  `testCatalogPort`, `testIdentityPort`) run against every persistence, catalog and identity
  adapter of both adapter packages; collaboration, preferences and notifications have none.
- Composition root: `TriccRuntime` / `createTriccRuntime` in `core/src/runtime.ts`; the app builds
  one in `apps/local/src/adapters.ts` (`createLocalRuntime`).
- Command/mutation object: every document change goes through `ProjectDocument.transact(fn)`, which
  hands a `Mutations` instance to `fn` and checks the `project.write` capability.
- Observer: `ProjectDocument` notifies listeners after each transaction; React reads it through
  `useProjectSnapshot`, `useActivity`, `useMutate` (`editor/src/runtime/context.tsx`).
- Registry: the editor command palette (`editor/src/commands/registry.tsx`); node type specs
  (`NODE_TYPE_SPECS` in `core/src/format/schema/node-spec.ts`).
- Generated parsers: ANTLR lexers/parsers in `core/src/lang/generated/` (not edited by hand). The
  generated `*Visitor` classes are not used: `lang/cql.ts` walks the parse tree by hand (`walk`,
  `operatorOf`, `instanceof` on the context classes).
- Context/provider: `TriccRuntimeProvider`, `OpenProjectProvider` in `editor/src/runtime/context.tsx`.

## Main data flows

### Project folder -> Yjs document -> editor -> folder

1. A persistence adapter returns `ProjectFiles` (`Record<path, string | bytes>`).
2. `TriccRuntime.open(ref)` calls `readProject(files)` (`format/serialize/index.ts`), which parses
   `tricc.yaml` and per-activity files with the zod schemas and returns `{ project, migratedFrom }`.
3. `ProjectDocument.fromProject(project)` loads it into a `Y.Doc` through `projectToDoc`
   (`document/codec.ts`). Discussions live in a second doc, `discussionDoc`, so undo never removes a
   comment.
4. The editor reads `document.snapshot()` (cached `projectFromDoc`) and writes only through
   `transact`. Components import `useOpenProject`, `useProjectSnapshot`, `useMutate`.
5. `useSave` (`editor/src/runtime/useSave.ts`) debounces and calls `TriccRuntime.save(open)`:
   `writeChanged(snapshot, baseline)` returns the files that changed or were removed, the
   persistence port writes only those, `baseline` is updated, the catalog description refreshed.
6. `hasUnsavedChanges` compares the same way. A project migrated on read (`migratedFrom`) opens with
   the on-disk files as baseline, so the first save writes the migrated form.

### CQL text -> parser -> validation and readable view

- Expressions are stored as strings on nodes (`relevance`, `calculate`, `expression`, `constraint`).
- `core/src/lang/cql.ts`: `parseCql`, `cqlErrors`, `cqlUses`, `cqlKind` over the ANTLR parser
  generated from the grammars of `@tricc/lang` (tricc's `tricc_oo/lang/` on npm, pinned exactly).
- `validateProject` (`validate/project.ts`) runs, in this order, `validateActivity` per activity (five
  named passes), the project-level checks in the same file (duplicate names, cross-activity,
  interventions, terminology, flavours), `validateParams`, `validateRetrievals`, `validateTables`,
  `validateFunctions`, `validateUnits`, and, when the caller passes the `lang` bundle
  (`langValidation` in `lang/index.ts`), its `validateExpressions` (`lang/validate.ts`) and
  `checkCapabilities`. The editor loads `@tricc/core/lang` lazily (`editor/src/cql/lang.ts`).
  Issues are `Issue` values with a rule id (`validate/types.ts`).
- In the editor, `cql/lint.ts` and `cql/CqlEditor.tsx` show errors while typing;
  `cql/readable.ts` and `cql/CqlReadable.tsx` render the chip view; `cql/names.ts` resolves names.

### Decision tables

- Model `DecisionTable` (`model/types.ts`). Files `tables/<id>.yaml` through `encodeTableFile` /
  `decodeTableFile` (`decision-table/file.ts`). Evaluation: `compileTable`, `evaluateTable`,
  `tableProblems` (`decision-table/evaluate.ts`). Calls from expressions: `tableCalls`,
  `bindTableCall` (`decision-table/calls.ts`), checked by `validateTables` (`validate/tables.ts`).
- Import and export: `tableToRows`/`rowsToTable`, CSV, XLSX and DMN XML (`decision-table/interchange.ts`).
- UI: `editor/src/tables/TablesView.tsx`, reached from the Logic tab.

### Logic library: functions and retrievals

- A project keeps CQL libraries as text (`Project.libraries`). `readLibrary`, `projectLibraries`,
  `libraryEntries` (`terminology/logic-library.ts`) split them into tagged entries.
- Functions: `projectFunctions`, `planFunctionSave`, `recursionPath`, `callersOf`
  (`logic-library.ts`); checked by `validateFunctions` (`validate/functions.ts`).
- Retrievals: `projectRetrievals`, `planRetrievalSave`, `retrievalCqlBody`
  (`terminology/retrieval-library.ts`); `retrieval-migration.ts` moves old prefilled values.
- Call binding by name or position for functions and table calls: `lang/call-binding.ts`
  (`bindFunctionCall`, `planRows`; error codes `E_CALL_ARITY`, `E_CALL_ARG_UNKNOWN`,
  `E_CALL_ARG_TWICE`).
- UI: `editor/src/logic/` (`LogicView`, `FunctionView`, `RetrievalDialog`, `LibraryTextView`).
  Spec: `feature/20261201-calculate-functions.md`.

## Extension points

- A new environment: implement the ports and pass them to `createTriccRuntime`; run the
  conformance suites from `@tricc/core/testing`.
- A new node type: `core/src/format/schema/node-spec.ts` and the schemas beside it.
- A new validation rule: add it to `validate/*` and register the call in `validateProject`.
- A new palette command: `editor/src/commands/registry.tsx`.
- Capability statements (output formats): `CapabilityRegistry` port, `core/src/capabilities/`,
  `editor/src/project/CapabilitiesPanel.tsx`.

## Cross-repo contracts

- No file is copied from tricc (fix #95, `fix/20261204-fixture-sync-check.md`); its data comes
  from npm at exact versions, so a tricc update is a version bump in `package.json` and
  `pnpm-lock.yaml`. Grammar, function catalogue, error codes, meaning rules, cell vectors and
  `statement.schema.json`: `@tricc/lang`, a `dependency` of `@tricc/core` (`dist/` imports its JSON
  at runtime; `LANG_VERSION` is its version). `generate-lang-parsers.mjs --check` (run by
  `pnpm --filter @tricc/core lang:check`, and in CI by `.github/workflows/lang-drift.yml`)
  regenerates the committed parsers from the installed grammars and fails on drift; it needs Java,
  and `lang/lang.test.ts` skips its regeneration test without it.
- The project format (`FORMAT_VERSION` in `format/schema/project.ts`) is what `tricc_oo` reads; a
  format change needs a mirror spec in `tricc/feature/`.
- Shared test data (the `calculate_functions` and `capabilities` projects, retrieval CQL vectors,
  display-text fixtures, decision-table vectors and `drugs.cjs`): `@tricc/test-data`; capability
  statements: `@tricc/capabilities-*`. Both are devDependencies of `@tricc/core` (the statements
  also of `@tricc/editor`), read from `node_modules` by the tests (`src/__fixtures__/tricc-test-data.ts`).
  `package-files.test.ts` fails on a tracked file with the content of a tricc package file.
- Behaviour ported from `tricc_oo` with no shared data, only comments: `lang/call-binding.ts`,
  `terminology/logic-library.ts`, `retrievalCqlBody`, `text/*`, `units/ucum.ts`.
- `tricc_platform` has no TypeScript today. What the hosted platform would take from these packages
  is in `feature/20261013-hosting-groundwork.md` and `feature/20261021-hosted-platform.md` (this
  repo); `tricc_platform/feature/20261013-hosted-platform.md` is its counterpart.

## Testing and checks

- Unit tests: Vitest, colocated `*.test.ts(x)`. core runs in node, editor in jsdom
  (`packages/editor/vitest.config.ts`, `vitest.setup.ts`). `packages/editor/src/integration.test.tsx`
  drives the whole editor over memory adapters. A package's tests import the other workspace
  packages through their `exports`, i.e. their built `dist/` (Turborepo's `test` depends on
  `^build`), so run `pnpm build` before testing one package alone.
- Browser tests: `e2e/*.spec.ts` (Playwright, `playwright.config.ts`, against the built app on port
  4173). Chrome-like and Firefox projects in this branch's config; run them in the Playwright Docker
  image, not on the host.
- Commands (root `package.json`): `pnpm build`, `pnpm typecheck`, `pnpm test`,
  `pnpm format:check`, `pnpm test:e2e`. `pnpm lint` runs Turborepo but no package defines a `lint`
  script, so it runs zero tasks (no ESLint in the repo).
- Coverage: `pnpm exec vitest run --coverage` inside a package (`@vitest/coverage-v8` 4.1.11 at the
  root). Core's thresholds in `packages/core/vitest.config.ts` count the generated parsers, so they
  fail when coverage is on (add `--coverage.exclude='src/lang/generated/**'` plus the config's own
  excludes to get the figures without them); the numbers are in the inventory and the report.
- CI (`.github/workflows/`): `ci.yml` runs `format:check`, `typecheck`, `test`, `build`, then the e2e
  suite (chromium and firefox) in a second job; its `contract` job is a placeholder until the
  `tricc_oo` interop lands. `lang-drift.yml` (above), `pages.yml` (docs site with the app under
  `/app`), `release.yml` (publishes `@tricc/app-local` to npm on a tag), `rfc-to-feature.yml`.

## Conventions

- The README's design-era sections ("Shape of the deliverable", "What it produces", the Status box)
  predate the code: they list a `packages/cql` package that does not exist (CQL lives in
  `@tricc/core/lang`), omit `adapters-memory`, show `project.json` where the project file is
  `tricc.yaml`, and link `../tricc_oo` paths that do not resolve. This summary follows the code.

- Commit messages `<Type>: :<gitmoji>: <summary>`; specs in `feature/` and `fix/` follow
  `.claude/skills/tricc-workflow` of the workspace (Draft -> Approved -> Implemented).
- Prettier (`.prettierrc.json`) formats ts, tsx, json and yaml; Markdown is not checked.
- ESM everywhere (`"type": "module"`, `.js` suffix on relative imports), `strict`,
  `noUncheckedIndexedAccess`, `verbatimModuleSyntax` (`tsconfig.base.json`).
- Text for authors is plain language, no internal names; error codes mirror `tricc_oo`.

## Known debt (listed, not fixed)

The full list with file and line is in the inventory and in `REPORT-code-quality.md`. The main items:

- Behaviour bugs found while reading: two `CapabilityError` classes (`document/doc.ts`,
  `document/errors.ts`); the undo scope omits the `images` map (`document/undo.ts`);
  `readProject` never checks `formatVersion` (`migrations/index.ts` is dead machinery);
  `anchorFromParam` cannot read a `concept` anchor whose system contains a slash;
  `lang/validate.ts` `nodeExpressions` checks fewer fields than `terminology/retrieval.ts`.
- Large files (#97 split most of them): still above ~600 lines are `ConceptDialog.tsx` (1105) and
  `Canvas.tsx` (981), each one large function, and `ActivityEditor.tsx` (875) and
  `ActivityNavigator.tsx` (720); the next step is moving their state into hooks.
- Repeated whole-project scans (`projectFromDoc` per mutation, CQL libraries re-parsed per
  validation, `ConceptIndex` rebuilt per search keystroke).
- The main `@tricc/core` entry loads the ANTLR runtime because `decision-table/cell.ts` imports
  `lang/feel.ts`.
- Duplicated helpers (FileReader wrappers, e2e `createProject` / `placeNode` per spec).
- No linter; CI (`.github/workflows/ci.yml`) does not run `pnpm lint`.
- Test hygiene: `editor/src/activity/SequencePaths.test.tsx` can end before the lazy
  `@tricc/core/lang` import started by `cql/lang.ts` resolves; vitest then reports
  `EnvironmentTeardownError` as unhandled rejections and exits 1 although every test passed (seen
  intermittently under `--coverage`).
