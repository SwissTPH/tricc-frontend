# Shared expression languages in the editor (CQL and FEEL from tricc)

| Field             | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**        | Implemented (2026-11-25; mirror of SwissTPH/tricc#98, approved 2026-11-25)                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| **Branch target** | `feature/lang-and-capabilities` → `develop`                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Scope**         | `@tricc/core` (`@tricc/lang` dependency, generated parsers, `@tricc/core/lang` entry, validation), `@tricc/editor` (CQL field lint), `tricc_oo` (cross-repo: the package's home)                                                                                                                                                                                                                                                                                                                                   |
| **Related**       | Mirror of `tricc/feature/20261125-expression-languages.md` (SwissTPH/tricc#98, phase 4). tricc-frontend#52 (block arguments as CQL text: its token rule is replaced by the parser). `20260825-cql-authoring.md` (the CQL profile; `presentCql` stays for highlighting). `20261120-decision-table-editor.md` (cells on the FEEL grammar). `20261014-answer-options-in-cql.md` (answer codes in conditions, unchanged). `20261125-output-capabilities.md` (statements name the catalogue's operators and functions). |
| **RFC**           | SwissTPH/tricc#98                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Business description

### The problem

The editor splits CQL into words and guesses; the build parses it with a full grammar. So the
editor accepts expressions the build refuses, and cannot tell reliably whether a block argument
is calculated or a fixed text. Decision-table cells are parsed by hand on each side.

### What changes for an author

- An expression is checked with the build's own grammar while it is typed. One that will not
  build is flagged with a message naming the construct ("A query is not supported in a form;
  read that data with a prefilled value.").
- Constructs the build now refuses (queries, retrieves, `union`, indexers, member access, units,
  plural precisions) are refused in new edits from the start.
- Whether a block argument is calculated (`AgeInDays()`, `"weight"`) or a fixed value
  (`axillary`, `'axillary'`, `38`) is decided by a real parse, the same as the build.
- Decision-table cells are read by the same FEEL grammar as the build.
- Highlighting does not change: the fast tokenizer still draws the chips.

### Out of scope

- New CQL or FEEL features. Running CQL. FEEL beyond cells.
- The decision-table editor itself (`20261120-decision-table-editor.md`); only its cell parser
  moves to the shared grammar (§1.5).

---

## Part II — Technical specification

### 1. Design

**1.1 `@tricc/lang` from npm.** tricc publishes `tricc_oo/lang/` as `@tricc/lang` (grammars,
`functions.json`, `meaning.json`, `errors.json`, `feel/cells.json`, `statement.schema.json`,
`VERSION`, READMEs; MPL-2.0). It is a `dependency` of `@tricc/core` at an exact version, locked
by `pnpm-lock.yaml`; no file of it is copied into this repository (fix #95,
`../fix/20261204-fixture-sync-check.md`, which replaced the pinned copy and its
`lang.lock.json`). The code imports the JSON by its package path
(`import functions from '@tricc/lang/functions.json' with { type: 'json' }`): `tsc` keeps the bare
specifier in `dist/`, Node resolves it through the package's `exports` (`"./*"`), Vite bundles it
for the browser. `LANG_VERSION` is the installed package's `version`.

**1.2 Updating.** A new tricc-lang is a version bump: `pnpm --filter @tricc/core add --save-exact
@tricc/lang@<version>`, then regenerate the parsers (§1.3). The bump shows in `package.json` and
`pnpm-lock.yaml`.

**1.3 Generated TypeScript.** `scripts/generate-lang-parsers.mjs` runs the ANTLR 4.13.2 tool
(`-Dlanguage=TypeScript -visitor -no-listener`, Java; the jar from `ANTLR_JAR` or the antlr4-tools
cache) on `cql/tricc_cql.g4`, `feel/tricc_feel.g4` (lexer kept) and `feel/TriccFeelParser.g4` of
the installed `@tricc/lang` (resolved from `packages/core`), into
`packages/core/src/lang/generated/`, committed. Each file starts with `// @ts-nocheck`
(generated code; the repository's strict options do not apply), `// tricc-lang <version>
(@tricc/lang)` and an MPL-2.0 notice naming its source grammar (and the Apache-2.0 upstream
grammar it imports). The `antlr4@4.13.2` runtime declares a few names the generated code
imports (`DecisionState`, `TokenStream`) only as types, so the script moves them to an
`import type` (an ES module import of a missing name fails). `--check` regenerates into a temp
folder and fails on drift (`pnpm --filter @tricc/core lang:check`, CI `lang-drift.yml`).
`@tricc/core` pins `antlr4` to exactly `4.13.2`.

**1.4 The `@tricc/core/lang` entry.** A package subpath (`exports["./lang"]`), so the main
entry loads no ANTLR; the editor imports it lazily (`import('@tricc/core/lang')`) and prefetches
it when the browser is idle. Main-entry code that needs a parser receives it from this module
(§1.5, §1.6); `packages/core/src/entry-graph.test.ts` fails if a static import chain from the main
entry reaches ANTLR (fix #93, `../fix/20261204-lazy-antlr.md`). It exports:

- `parseCql(text)` → `{ ok, errors: CqlError[] }`; a `CqlError` has `code` (`E_CQL_SYNTAX` /
  `E_CQL_PROFILE`), `message`, `line`, `column`, `construct`. A construct outside the profile
  is named by the first token matching `errors.json` (the algorithm in its `description`).
- `isExpressionArg(arg)` and `literalValue(text)`: tricc_oo's rules, replacing #52's token rule.
- `cqlOperators(text)`: the `TriccOperator` names and catalogue functions an expression uses
  (for `20261125-output-capabilities.md`).
- `parseCell(cell, type)` / `cellMatches(test, value)`: decision-table cells on the FEEL
  grammar, with `E_DMN_CELL` / `E_DMN_TYPE`; `parseTableCell(cell, type)`, the same parser as a
  `CellParser` for the decision-table code (§1.5).
- `FUNCTIONS` (the catalogue), `LANG_VERSION`, `validateExpressions(project)`.

**1.5 Decision-table cells.** `parseCell` is the FEEL-grammar cell parser. `parseTableCell`
(`lang/table-cell.ts`) adapts it to the `CellParser` port of `decision-table/cell.ts` (mapping its
`CellError` to the `{ ok, error }` result the table code uses). The parser is injected:
`compileTable(table, cells?)`, `tableProblems(table, { cells })`, `validateTables(project, cells?)`
check input cells only when given it (as CQL without `lang`); `matchingRows` on a raw table and
`evaluateTable(table, inputs, cells, policy?)` require it; `validateProject` takes it from
`lang.parseTableCell` (`langValidation` carries it). The decision-table tests read
`feel/cells.json` of `@tricc/lang`; the old `__vectors__/cells.json` copy is deleted.

**1.6 Validation.** `validateProject(project, { lang })` takes the loaded `@tricc/core/lang`
module as an option. With it: every CQL field (`relevance`, `calculate`, `expression`,
`constraint`) and every expression argument of a call is parsed (`expression.cql`, error,
the message from `errors.json`), and a call argument that is an expression skips the value
check of its parameter type. Without it the rules are as before. The editor passes it once
loaded. `CqlExpressionField` shows the parser's errors under the field (the tokenizer's
wording for a plain syntax error it already names, such as a missing closing quote; the
tokenizer's messages until the parser is loaded); `presentCql` keeps the tokens and chips.

### 2. Validation and errors

| Rule             | Severity | When                                                                                                |
| ---------------- | -------- | --------------------------------------------------------------------------------------------------- |
| `expression.cql` | error    | an expression does not parse with the TRICC profile; the message names the construct and the column |

### 3. Tests

- `LANG_VERSION` is the installed `@tricc/lang` version, pinned exactly; `package.json` pins
  `antlr4` to `4.13.2`; the generated files carry that version, the licence notice and "by ANTLR
  4.13.2"; a fresh generation equals the committed files (skipped without Java).
- `meaning.json` through `isExpressionArg` and `literalValue`; `feel/cells.json` through
  `parseCell` / `cellMatches`; the profile's accepted and rejected constructs with their
  messages.
- `validateProject` with `lang`: an outside-profile expression and an expression argument.
- Editor: the CQL field shows the parser's message.

### 4. Phases

1. Copy, lock, sync script, generated TypeScript on `antlr4@4.13.2`.
2. `@tricc/core/lang`: parser API, meaning and cells vectors.
3. Validation option and the editor's lint.

---

## Open questions

None.

## Decisions

- 2026-11-25: Mirror of SwissTPH/tricc#98, approved there for implementation with #102 on one
  branch, frontend included (@delcroip).
- 2026-12-04: the pinned copy, `lang.lock.json` and `sync-lang.mjs` are replaced by `@tricc/lang`
  from npm at an exact version (§1.1–1.3; fix #95, `../fix/20261204-fixture-sync-check.md`).
