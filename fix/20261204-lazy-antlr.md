# Enhancement: keep the ANTLR runtime out of @tricc/core's main entry

| Field             | Value                                                                                                                                                                    |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**        | Implemented                                                                                                                                                              |
| **Issue**         | #93                                                                                                                                                                      |
| **Branch target** | `fix/93-lazy-antlr` → `develop` (stacked on `fix/94-eslint`)                                                                                                             |
| **Scope**         | `@tricc/core` (`decision-table/cell.ts`, `lang/feel.ts`)                                                                                                                 |
| **Related**       | Found by the code quality pass (PR #83, merged on `develop`; `docs/codebase-inventory.md` S18). `feature/20261125-expression-languages.md` §1.4–1.6. #91 (core `dist/`). |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

`decision-table/cell.ts` imports `lang/feel.ts`, so the main `@tricc/core` entry pulls `antlr4`,
although the editor loads `@tricc/core/lang` lazily for first paint
(`feature/20261125-expression-languages.md` section 1.4).

### Who is affected

The first load of the app, and hosts embedding core.

### Expected vs actual

| Expected                             | Actual                    |
| ------------------------------------ | ------------------------- |
| `antlr4` only in `@tricc/core/lang`. | It is in the main bundle. |

### How to reproduce

1. Build the app and inspect the main chunk.

### Out of scope

- Other findings of the same pass.

---

## Part II — Fix approach

### 1. Root cause

Measured on `develop` at `d3a50bf` (`pnpm build`; minified sizes attributed per source module
through the source maps).

| Bundle                                            | Raw (bytes) | Gzip (bytes) | ANTLR + FEEL inside                                                                             |
| ------------------------------------------------- | ----------- | ------------ | ----------------------------------------------------------------------------------------------- |
| App main chunk `index-*.js` (Vite)                | 2 803 263   | 853 480      | `antlr4` runtime 115 615, `tricc_feelLexer` 18 262, `TriccFeelParser` 10 835, `lang/feel` 3 716 |
| App lazy `@tricc/core/lang` chunk                 | 246 791     | 47 344       | CQL lexer + parser only (the runtime is already in the main chunk)                              |
| Host: `@tricc/core` main entry, esbuild, minified | 1 522 896   | 447 613      | `antlr4` 114 439, FEEL 32 007                                                                   |
| Host: same, unminified                            | 2 832 890   | 617 866      | `antlr4` 156 761, FEEL 72 929                                                                   |

**One edge** brings ANTLR into the main entry: `decision-table/cell.ts:1-5` value-imports
`CellError` and `parseCell` from `../lang/feel.js`, which imports `antlr4` and
`lang/generated/{tricc_feelLexer,TriccFeelParser}`. Every static chain from `index.ts` goes
through it (traced on the built `dist/`, type-only imports excluded):

```
index -> decision-table/index -> decision-table/cell -> lang/feel
index -> decision-table/index -> decision-table/evaluate -> decision-table/cell -> lang/feel
index -> decision-table/index -> decision-table/interchange -> decision-table/cell -> lang/feel
index -> validate/index -> validate/tables -> decision-table/evaluate -> decision-table/cell -> lang/feel
index -> validate/index -> validate/functions -> validate/tables -> decision-table/evaluate -> …
index -> validate/index -> validate/project -> validate/tables -> decision-table/evaluate -> …
index -> validate/index -> validate/project -> validate/functions -> validate/tables -> …
```

No other main-entry module reaches `antlr4`, `lang/cql`, `lang/index` or `lang/generated/`
(`lang/call-binding.ts`, imported by `validate/functions`, `decision-table/calls` and
`terminology/usage`, is ANTLR-free). `interchange.ts` only needs `parseLiteral`, which is
ANTLR-free, but it imports the whole `cell.ts` module.

Why it is there: `parseCell` (FEEL grammar) is synchronous and called by `compileTable`
(`decision-table/evaluate.ts:44`), hence by `tableProblems`, `matchingRows`, `evaluateTable`,
`validateTables` (`validate/tables.ts:55`) and `validateProject`. §1.4 of
`feature/20261125-expression-languages.md` **records this as a deliberate exception** ("so it
and the ANTLR runtime are in the main entry, about 150 KB unminified"); the comment at the top
of `lang/index.ts` and `editor/src/cql/lang.ts` still says the main entry does not load ANTLR.
`antlr4@4.13.2` ships one pre-bundled file per platform (`dist/antlr4.web.mjs`) and neither it
nor `@tricc/core` declares `sideEffects: false`, so a host bundler cannot drop it even when the
host never touches a decision table.

`@tricc/core` is built with plain `tsc` (one `dist/` file per module, `dist/index.js` is
2.6 KB); the weight appears when a host or the app bundles the main entry. The rule below holds
the same if core later moves to a bundler with one chunk per module.

### 2. Fix

**Rule.** No module reachable from `packages/core/src/index.ts` through static, non-type imports
imports `antlr4`, `lang/generated/*`, `lang/feel.ts`, `lang/cql.ts` or `lang/index.ts`. Code that
needs the FEEL cell parser receives it from the loaded `@tricc/core/lang`, as CQL validation does
already (`ValidateOptions.lang`, §1.6).

**Change (recommended, option A: inject the cell parser).**

- `decision-table/cell.ts` keeps the cell model and every ANTLR-free function (`CellTest`,
  `ParsedCell`, `parseLiteral`, `parseOutput`, `testCell`, `testsOverlap`, `isNumeric`) and
  declares a port `type CellParser = (text: string, type: TableColumnType) => ParsedCell`. Its
  import of `lang/feel.js` goes.
- `@tricc/core/lang` exports `parseTableCell: CellParser` (today's `decision-table/cell.ts`
  `parseCell` body with `fromFeel`, moved next to `lang/feel.ts`), and `langValidation` gains
  `parseTableCell`.
- `compileTable(table, cells?)`, `tableProblems(table, { cells, listValues })`,
  `validateTables(project, cells?)`: without a parser, input cells are not parsed, so
  `E_DMN_CELL`, `E_DMN_TYPE` and `E_DMN_OVERLAP` are not reported (`E_DMN_SHAPE`, `E_DMN_UNIT`,
  `E_DMN_LIST_VALUE` still are). Same contract as CQL without `lang`.
- `validateProject(project, { lang })` passes `lang.parseTableCell` to `validateTables`.
- `matchingRows(table, inputs, cells)` and `evaluateTable(table, inputs, cells)` need a parser
  (a required argument when given a raw table).

**API impact for callers.**

| Caller                                                    | Today                       | After                                                                          |
| --------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------ |
| `import { parseCell } from '@tricc/core'` (table cell)    | sync, main entry            | `parseTableCell` from `@tricc/core/lang` (lang's own `parseCell` is unchanged) |
| `evaluateTable` / `matchingRows`                          | `(table, inputs)`           | `(table, inputs, cells)`                                                       |
| `compileTable` / `tableProblems` / `validateTables`       | cell errors always          | cell errors only with a parser                                                 |
| `validateProject(project)` without `lang`                 | table cell errors reported  | not reported (as CQL today); `{ lang: langValidation }` restores them          |
| Editor `Overview.tsx`                                     | passes `lang` once loaded   | unchanged, gets table cells through `langValidation`                           |
| Editor `TablesView.tsx` (issues, tester, `tableProblems`) | sync                        | `useLang()`; marks and tester appear when the chunk is loaded                  |
| Editor `BlocksView.tsx`                                   | `validateProject(project)`  | unchanged (filters block rules only)                                           |
| Workspace `scripts/check-tricc-project.mjs`               | `validateProject(project)`  | imports `dist/lang/index.js`, passes `{ lang: langValidation }`                |
| npm host importing `@tricc/core`                          | gets `antlr4` (+146 KB min) | gets none; imports `@tricc/core/lang` (sync or lazy) for cells and CQL         |

Every breaking change lands before the first npm publish (0.1.0), which is the cheapest time.

**Options not recommended.**

- **B. ANTLR-free hand-written cell parser in core.** No API change, a few KB. But it is a second
  implementation of the FEEL cell grammar that §1.5 removed on purpose (same parser and
  messages as `tricc_oo`); `feel/cells.json` vectors would catch syntax drift, not message
  drift.
- **C. Dynamic `import()` inside core with a preload (`await loadCells()`, then sync calls).**
  Same API, but module-level state: a caller that forgets the preload gets a throw or silent
  missing errors, and order bugs appear only at run time.
- **D. Move all table checking and evaluation to `@tricc/core/lang` (or a new
  `@tricc/core/tables` subpath).** Clean split, but `validateProject` in the main entry still
  needs the table checks, so it needs the injection of A anyway; more moved API for no gain.
- **E. Accept and document.** Keep the §1.4 exception, fix the comments. Costs every host
  ~146 KB minified / ~40 KB gzip.

**Settled with the open questions (2026-12-04).**

- Approach A (inject the parser); B, C, D and E are not done.
- The injected function is `parseTableCell`, beside lang's own `parseCell`; merging the two cell
  models (inventory S19) stays its own issue.
- Tables view before the chunk loads: the table shows without cell marks and the tester is
  disabled until `@tricc/core/lang` is loaded; the editor shell also prefetches `loadLang()` once
  the browser is idle after first paint, so the gap is rarely seen.
- `sideEffects: false` in `packages/core/package.json`: a separate issue, with the core bundle
  split for the npm publish.
- No size guard on the built app in this fix: the graph test states the rule; a size budget goes
  with the publish / bundle-split work.

### 3. Code checklist

- [x] `packages/core/src/decision-table/cell.ts`: drop the `../lang/feel.js` import; add
      `CellParser`; remove `parseCell` and `fromFeel`.
- [x] New `packages/core/src/lang/table-cell.ts`: `parseTableCell` (adapter to `ParsedCell`,
      quantity read as decimal); exported from `lang/index.ts` and added to `langValidation`.
- [x] `packages/core/src/decision-table/evaluate.ts`: `compileTable(table, cells?)`,
      `tableProblems(table, { cells, listValues })`, `matchingRows(compiled, inputs)` or
      `matchingRows(table, inputs, cells)`, `evaluateTable(table, inputs, cells, policy?)`.
- [x] `packages/core/src/validate/tables.ts` and `validate/project.ts`: `LangValidation` gains
      `parseTableCell?`; `validateTables(project, cells?)`.
- [x] `packages/editor/src/tables/TablesView.tsx`: the parser from `useLang()`; no cell marks,
      tester inputs disabled and "Loading the cell parser…" until it is loaded.
- [x] Editor shell: `ProjectWorkspace` prefetches `loadLang()` with `requestIdleCallback`
      (`setTimeout` where there is none).
- [x] Tests passing the parser: `decision-table/{decision-table,project}.test.ts` (core);
      `editor/src/tables/tables.test.tsx` loads `@tricc/core/lang` first. `quantities.test.ts`
      and `assist.test.tsx` needed no change (they assert no cell rule).
- [x] Comments: `lang/index.ts:1-5`, `editor/src/cql/lang.ts:3-6`.
- [x] `feature/20261125-expression-languages.md` §1.4 (FEEL exception removed) and §1.5
      (the parser is injected); `docs/codebase-inventory.md` S18 marked fixed.
- [ ] Workspace repo: `scripts/check-tricc-project.mjs` passes `langValidation`. Not done: a
      workspace-repo commit, and that file has uncommitted changes from other work. Until then
      it reports no `E_DMN_CELL` / `E_DMN_TYPE` / `E_DMN_OVERLAP` (CQL was already unchecked
      there). The change: also import `dist/lang/index.js` and call
      `validateProject(project, { lang: langValidation })` at both call sites (lines 68, 79).

### 4. Tests

- **Regression (fails today):** `packages/core/src/entry-graph.test.ts`. It walks the static, non-type imports of `src/index.ts` with the TypeScript
  parser (`import type` / `export type` are the only forms `verbatimModuleSyntax` erases) and
  expects no chain to `antlr4`, `lang/generated/*`, `lang/{feel,cql,index}.ts`. Today it fails
  with `index.ts -> validate/index.ts -> validate/project.ts -> validate/tables.ts ->
decision-table/evaluate.ts -> decision-table/cell.ts -> lang/feel.ts`. A second case checks
  that the walk does see `antlr4` from `lang/index.ts`, so the test cannot pass vacuously.
- Existing cell vectors (`lang/feel/cells.json`) run against `parseTableCell`.
- `validateProject` without `lang` reports no `E_DMN_CELL`; with `{ lang: langValidation }` it
  reports the same issues as today on the decision-table fixtures.
- The tables e2e spec still shows a cell error and a tester result.

Results (2026-12-04): `entry-graph.test.ts` failed before the change with the chain above and
passes after. New core case: `validateProject` without `lang` reports no `E_DMN_CELL`, with
`{ lang: langValidation }` it does. `pnpm format:check`, `pnpm lint`, `pnpm knip`,
`pnpm typecheck`, `pnpm test` (1 088 core, 287 editor, 143 others), `pnpm build` green. e2e
`tables`, `cql-editor`, `logic` (bundled Chromium): 8 of 9 pass; "a calculation calls a table,
completed from its name" is flaky on this branch and on `fix/94-eslint` alike (2 of 3 runs fail
on both, the lint shows a message of a half-typed expression), so not caused by this change.

Sizes (`pnpm build`; `fix/94-eslint` as before, this branch as after):

| Bundle                                   | Before raw / gzip     | After raw / gzip    | Target                 |
| ---------------------------------------- | --------------------- | ------------------- | ---------------------- |
| App main chunk `index-*.js`              | 2 803 351 / 854 209   | 2 654 486 / 813 970 | ≤ 2 660 000 / 815 000  |
| ANTLR / FEEL sources in its source map   | 4                     | 0                   | 0                      |
| App lazy `@tricc/core/lang` chunk        | 246 791 / 47 344 (\*) | 394 418 / 87 677    | about 394 000 / 87 000 |
| Host: core main entry, esbuild, minified | 1 525 307 / 447 795   | 1 378 621 / 407 547 | ≤ 1 380 000 / 410 000  |
| ANTLR inputs in the host bundle          | 5                     | 0                   | 0                      |

(\*) measured on `d3a50bf` in §1.

### 5. Acceptance criteria

- `entry-graph.test.ts` passes; `pnpm typecheck`, `pnpm lint`, `pnpm test`, the
  decision-table e2e spec green.
- App main chunk (`pnpm build`, Vite): no byte attributed to `antlr4` or `lang/generated` in its
  source map; at most **2 660 000 bytes raw / 815 000 bytes gzip** on the `d3a50bf` baseline
  (today 2 803 263 / 853 480; measured target with FEEL stubbed out: 2 654 262 / 813 428). The
  lazy `@tricc/core/lang` chunk grows to about 394 000 / 87 000 (it now carries the runtime).
- Host bundle of `@tricc/core` main entry (esbuild, browser, minified): no `antlr4` input; at
  most **1 380 000 bytes raw / 410 000 bytes gzip** (today 1 522 896 / 447 613; target measured
  1 376 404 / 408 020).
- Cell errors and messages identical to today once `@tricc/core/lang` is loaded.

---

## Open questions

None: answered 2026-12-04 with the recommendations, folded into Part II §2 (see Decisions).

---

## Decisions

- 2026-12-04: approved, label `fix:approved` on #93 (user).
- 2026-12-04: open questions answered with the recommendations (user, in conversation): option A;
  `parseTableCell`; tables without marks until the chunk loads, plus an idle prefetch; `sideEffects`
  and a size budget left to the publish / bundle-split work.
