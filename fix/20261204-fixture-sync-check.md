# Enhancement: check that shared tricc fixtures stay in sync

| Field             | Value                                                                                                                                                                                                                                                                                                                                                                                                     |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Implemented                                                                                                                                                                                                                                                                                                                                                                                               |
| **Issue**         | #95                                                                                                                                                                                                                                                                                                                                                                                                       |
| **Branch target** | `fix/95-fixture-sync-check` → `develop` (stacked on `fix/96-project-rescans`)                                                                                                                                                                                                                                                                                                                             |
| **Scope**         | CI, `@tricc/core` (`lang/`, `capabilities/`, `terminology/`, `text/`, `decision-table/` test data), `@tricc/editor` (capability statements in tests, `Retrieve` label), `tricc_oo` (cross-repo: `@tricc/lang` and `@tricc/test-data` on npm)                                                                                                                                                              |
| **Related**       | Found by the code quality pass (PR #83, `docs/codebase-inventory.md` §5). `.github/workflows/lang-drift.yml`, `scripts/sync-lang.mjs`, `feature/20261125-expression-languages.md` §1.1. #91 (fixtures in `dist/`), #93 (ANTLR out of the main entry). SwissTPH/tricc#117 (Spice dropped). SwissTPH/tricc branch `feature/npm-lang-test-data` (`@tricc/lang` 1.1.0, `@tricc/test-data` 1.0.0, publishing). |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

The calculate_functions fixture is copied from tricc by hand; the coherence check found it already
differing from a pushed tricc branch. Other hand-kept tricc data (retrieval vectors, text
fixtures, decision-table vectors) have the same risk; lang already has
`.github/workflows/lang-drift.yml`.

### Who is affected

Maintainers of both repos.

### Expected vs actual

| Expected                                                                 | Actual                 |
| ------------------------------------------------------------------------ | ---------------------- |
| A drift check like `lang-drift.yml` for the copied fixtures and vectors. | Copies drift silently. |

### How to reproduce

1. Compare the copy (`packages/core/src/terminology/__fixtures__/calculate_functions/`) with
   tricc's `tests/data/projects/calculate_functions/`.

### Out of scope

- Other findings of the same pass.

---

## Part II — Fix approach

Analysed on tricc-frontend `origin/develop` `d3a50bf` and tricc `origin/develop` `2753b9b`
(2026-12-04), npmjs on the same day. Revised on 2026-12-04 for the decision "everything from
npm, no interim lock" (see **Decisions**).

### 0. What is copied, and where it comes from after this fix

| Item                              | Source of truth in tricc                                                                                          | Copy in tricc-frontend (deleted by this fix)                                                          | Used by     | Differs from tricc `develop`? (2026-12-04)                                                                                                          | After this fix                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| tricc-lang (grammars, JSON rules) | `tricc_oo/lang/` (now `1.1.0`)                                                                                    | `packages/core/src/lang/` + `lang.lock.json` (pinned `12ef4e00`, `1.0.0`)                             | **runtime** | **Yes.** `functions.json` lacks `Retrieve`; `feel/cells.json` lacks 2 string-cell vectors. tricc changed both under `1.0.0`; bumped to `1.1.0` now. | `@tricc/lang@1.1.0` (`dependency`)                                                    |
| Capability statement schema       | `tricc_oo/lang/statement.schema.json` (moved there; `capabilities/statement.schema.json` is a copy for `$schema`) | `packages/core/src/capabilities/statement.schema.json`                                                | **runtime** | No (byte-identical).                                                                                                                                | `@tricc/lang@1.1.0/statement.schema.json`                                             |
| `calculate_functions` project     | `tests/data/projects/calculate_functions/` (11 files)                                                             | `terminology/__fixtures__/calculate_functions/`                                                       | tests       | No on `develop`.                                                                                                                                    | `@tricc/test-data@1.0.0/data/projects/calculate_functions/` (`devDependency`)         |
| Retrieval CQL vectors             | `tests/data/retrieval_cql_vectors.json`                                                                           | `terminology/__vectors__/retrieval-cql.json`                                                          | tests       | No.                                                                                                                                                 | `@tricc/test-data/data/retrieval_cql_vectors.json`                                    |
| Display-text fixtures             | `tests/text/fixtures/*.json` (42)                                                                                 | `text/fixtures/` (`fixtures-frontend/` is ours and stays)                                             | tests       | No (42/42).                                                                                                                                         | `@tricc/test-data/text/fixtures/*.json`                                               |
| Decision-table vectors            | `tests/data/decision_tables/{tables,units}.json`                                                                  | `decision-table/__vectors__/{tables,units}.json`                                                      | tests       | No.                                                                                                                                                 | `@tricc/test-data/data/decision_tables/{tables,units}.json`                           |
| `drugs.cjs`                       | `tests/data/decision_tables/drugs.cjs` (global-almanach `L4/drugs.js` at `51f2505`)                               | `decision-table/__fixtures__/drugs.cjs`                                                               | tests       | Formatting only (quotes, semicolons). Same code.                                                                                                    | `@tricc/test-data/data/decision_tables/drugs.cjs`                                     |
| Capability statements             | `capabilities/<strategy>/statement.json` (`@tricc/capabilities-*@1.0.0`)                                          | `capabilities/__fixtures__/{xlsform,xlsform-cdss,xlsform-cht,fhir}.json` (`fhir-strict.json` is ours) | tests       | Formatting only. npm `1.0.0` equals tricc `develop` for all 9.                                                                                      | `@tricc/capabilities-{xlsform,xlsform-cdss,xlsform-cht,fhir}@1.0.0` (`devDependency`) |
| `capabilities` project            | `tests/data/projects/capabilities/`                                                                               | none: redrawn in `lang/capabilities.test.ts`                                                          | tests       | n/a                                                                                                                                                 | Shipped in `@tricc/test-data`; using it is optional (open question 4)                 |
| Published package list            | `capabilities/*` (9; Spice dropped in tricc#117)                                                                  | `TRICC_CAPABILITY_PACKAGES` in `capabilities/npm-registry.ts` (10, includes `spice`)                  | **runtime** | **Yes**: lists `@tricc/capabilities-spice`.                                                                                                         | 9 entries, `spice` removed                                                            |
| Ports with no data file           | `retrieval_library_body`, `call_binding.py`, `ucum.py`, `text/*.py`                                               | `retrieval-library.ts`, `call-binding.ts`, `units/ucum.ts`, `text/*`                                  | runtime     | Not comparable by diff; covered by the vectors above.                                                                                               | Out of scope.                                                                         |

### 1. Root cause

Each item was copied by hand. Only the lang copy has a lock (`scripts/sync-lang.mjs`), and
`lang-drift.yml` runs `pnpm lang:check`, which checks the copy against its own lock and
regenerates the ANTLR parsers. Nothing compares any copy with tricc, so the lang drift on tricc
`develop` went unseen. The other copies have neither a lock nor a check. In tricc, nothing
enforced the lang VERSION bump, so two different contents carried `1.0.0`.

### 2. Fix

**Rule: no hand copies; exact versions from npm.** tricc-frontend keeps no file copied from
tricc. Each item comes from a package tricc publishes, pinned at an exact version (no `^` or
`~`) and locked by `pnpm-lock.yaml`:

1. **Runtime data**: `@tricc/lang` (grammars, `functions.json`, `meaning.json`, `errors.json`,
   `feel/cells.json`, `statement.schema.json`) is a `dependency` of `@tricc/core`. `src/lang/`
   keeps only our TypeScript and the generated parsers.
2. **Capability statements used in tests**: `@tricc/capabilities-*` are `devDependencies`.
3. **Shared test data**: `@tricc/test-data` is a `devDependency`.
4. Nothing from 2 or 3 reaches `dist/`, and no tricc JSON is compiled into `dist/`: the build
   imports it from `@tricc/lang` at runtime. The #91 test (`package-files.test.ts`) stays green.

There is no interim lock and no drift job. A copy cannot drift when there is no copy; a new
tricc version reaches the frontend as a visible version bump in `package.json` and
`pnpm-lock.yaml`.

**Why packages over drift checks.** Versioning and pinning come for free (exact version,
lockfile integrity, a bump visible in a PR). CI needs only `pnpm install`: no tricc checkout,
no Java except for parser regeneration. Offline work runs from the pnpm store. The MPL-2.0 tricc
files stay in MPL-2.0 packages instead of inside this Apache-2.0 repo and its `dist/`. The
version-bump guard now lives where the data is changed, in tricc.

**Rejected alternatives.**

- **Interim lock plus a drift job until the packages exist** (the previous revision of this
  issue): the packages are published now, so the lock would live for one PR.
- **Fetching at test time from a pinned tricc ref**: needs the network in `pnpm test` and adds
  a second pinning mechanism next to pnpm.
- **tricc as a git submodule**: a full tricc clone for less than 300 KB of data.
- **One drift check per copy** (the issue as first written): duplicates what pnpm does.

**`lang-drift.yml`.** The sync half goes: `sync-lang.mjs`, `lang.lock.json` and
`sync-lang --check` are deleted, because pnpm's lockfile replaces them. The parser regeneration
stays while the generated TypeScript is committed here (open question 1): it reads the grammars
from `node_modules/@tricc/lang` and triggers on `pnpm-lock.yaml`, `packages/core/package.json`,
`packages/core/src/lang/generated/**`, `scripts/generate-lang-parsers.mjs` and the workflow.

**What tricc provides** (SwissTPH/tricc branch `feature/npm-lang-test-data`, to be merged and
published first):

- `@tricc/lang@1.1.0`: `tricc_oo/lang/package.json`, no dependencies, `exports` `"./*"` so
  every file is importable by its path (`@tricc/lang/functions.json`,
  `@tricc/lang/feel/cells.json`, `@tricc/lang/cql/tricc_cql.g4`, `@tricc/lang/package.json`).
  `VERSION` and `package.json` agree (tested). `1.1.0` = `1.0.0` + `Retrieve` + 2 cell vectors
  - `statement.schema.json` (unchanged content).
- `@tricc/test-data@1.0.0`: `tests/package.json` with a `files` list; paths in the package are
  the tricc paths below `tests/` (table in §0).
- `publish-capabilities.yml` publishes both from `develop`, skipping a version already on npm.
  `npm-packages.yml` fails a tricc PR that changes a packed file without a version bump.
- The first publish of each new package is done by hand by the npm owner, then trusted
  publishing takes over.

**Order.**

| Step | When                               | tricc-frontend                                                                                                                                                                                                                 |
| ---- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1    | Now                                | Capability fixtures → `@tricc/capabilities-{xlsform,xlsform-cdss,xlsform-cht,fhir}@1.0.0` devDeps; delete the 4 copies. Remove `spice` from `TRICC_CAPABILITY_PACKAGES`.                                                       |
| 2    | `@tricc/lang@1.1.0` is on npm      | `@tricc/core` depends on `@tricc/lang@1.1.0`. Delete the lang copy, the schema copy, `sync-lang.mjs`, `lang.lock.json`. Regenerate parsers from `node_modules`. **Before `@tricc/core` 0.1.0** (public API: `LANG_LOCK` goes). |
| 3    | `@tricc/test-data@1.0.0` is on npm | devDependency; delete the test-data copies; tests read `node_modules`. tricc then deletes `scripts/sync-text-fixtures.sh`.                                                                                                     |

Steps 1 to 3 can land as one PR if both packages are on npm when it is opened; otherwise step 1
lands first, alone.

### 3. Code checklist

Step 1 — capabilities and Spice:

- [x] `packages/core/package.json` `devDependencies`: `@tricc/capabilities-xlsform`,
      `-xlsform-cdss`, `-xlsform-cht`, `-fhir`, each exactly `1.0.0`
      (`pnpm add -D --save-exact`). Their parents come in through their own `dependencies`.
- [x] `capabilities/capabilities.test.ts`, `lang/capabilities.test.ts`,
      `lang/capability-fields.test.ts`: read the statements through
      `createRequire(import.meta.url)('@tricc/capabilities-<x>/statement.json')`. Delete
      `capabilities/__fixtures__/{xlsform,xlsform-cdss,xlsform-cht,fhir}.json`; keep
      `fhir-strict.json`.
- [x] `capabilities/npm-registry.ts`: drop `spice` from `TRICC_CAPABILITY_PACKAGES` (9 left),
      and its test.

Step 2 — `@tricc/lang`:

- [x] `packages/core/package.json` `dependencies`: `"@tricc/lang": "1.1.0"` (exact). Not a
      devDependency: `dist/` imports it at runtime.
- [x] `lang/cql.ts`, `lang/index.ts`, `lang/capabilities.ts`, `capabilities/statement.ts`:
      `import functions from '@tricc/lang/functions.json' with { type: 'json' }` (and
      `errors.json`, `meaning.json`, `feel/cells.json`, `statement.schema.json`). `tsc` keeps
      the bare specifier in `dist/`: Node resolves it through the package's `exports` (`"./*"`),
      and Vite bundles it for the browser build of `apps/local` (resolved from
      `packages/core`, so the app needs no direct dependency).
- [x] `LANG_VERSION` from `import pkg from '@tricc/lang/package.json' with { type: 'json' }`.
      Remove `LANG_LOCK` and every `lang.lock.json` import (`lang/index.ts`,
      `lang/capabilities.ts`).
- [x] Delete `src/lang/{VERSION,CHANGELOG.md,README.md,errors.json,functions.json,meaning.json}`,
      `src/lang/cql/`, `src/lang/feel/`, `src/lang/lang.lock.json`,
      `src/capabilities/statement.schema.json`, `scripts/sync-lang.mjs`. `src/lang/` keeps
      `*.ts`, `*.test.ts` and `generated/`.
- [x] `scripts/generate-lang-parsers.mjs`: `LANG_DIR` =
      `path.dirname(createRequire(<packages/core>/package.json).resolve('@tricc/lang/package.json'))`;
      the version from that `package.json`; header `// tricc-lang <version> (@tricc/lang)`.
      Regenerate: only the headers change (`1.1.0`, grammars unchanged).
- [x] `packages/core/package.json` script `lang:check` → `node ../../scripts/generate-lang-parsers.mjs --check`.
- [x] `.github/workflows/lang-drift.yml`: only the regeneration; paths as in §2.
- [x] `lang/lang.test.ts`: drop the lock assertions; assert `LANG_VERSION` equals the
      installed `@tricc/lang/package.json` version and the generated headers name it.

Step 3 — `@tricc/test-data`:

- [x] `packages/core/package.json` `devDependencies`: `"@tricc/test-data": "1.0.0"` (exact).
- [x] `src/__fixtures__/tricc-test-data.ts` (excluded from `dist/` by `tsconfig.json`):
      `triccTestData(path)` = `path.join(dirname(createRequire(import.meta.url).resolve('@tricc/test-data/package.json')), path)`.
- [x] Readers: `terminology/logic-library.test.ts` (`data/projects/calculate_functions`),
      `terminology/retrieval-library.test.ts` (`data/retrieval_cql_vectors.json`),
      `text/fixtures.test.ts` (`text/fixtures/`; `fixtures-frontend/` unchanged),
      `decision-table/decision-table.test.ts` (`data/decision_tables/tables.json`,
      `drugs.cjs`), `units/ucum.test.ts` (`data/decision_tables/units.json`); `cells.json` from
      `@tricc/lang`. JSON through `createRequire`, folders through `triccTestData`.
- [x] Delete `terminology/__fixtures__/calculate_functions/`, `terminology/__vectors__/`,
      `text/fixtures/`, `decision-table/__vectors__/`, `decision-table/__fixtures__/drugs.cjs`.

Everywhere:

- [x] `.prettierignore`: remove the `packages/core/src/lang/**` block, the schema line,
      `drugs.cjs` and `calculate_functions/` (nothing copied is left to keep byte-identical).
- [x] `package-files.test.ts` (#91): stays green; add that no `src/**/*.json` is compiled, that
      `@tricc/lang` is a `dependency` and `@tricc/capabilities-*` / `@tricc/test-data` only
      `devDependencies`, all at exact versions.
- [x] `docs/codebase-inventory.md` §5, `feature/20261125-expression-languages.md` §1.1–1.3,
      `README.md`: npm packages instead of the copy and the lock.

### 4. Tests

- `pnpm test` green with every copy deleted: the readers use `node_modules`.
- `lang.test.ts`: `LANG_VERSION` = installed `@tricc/lang` version = generated parser headers.
- The 2 new string-cell vectors of `cells.json` 1.1.0 (escaped quote) pass in
  `decision-table.test.ts`; catalogue tests see `Retrieve`.
- `package-files.test.ts`: the checks above.
- `lang-drift.yml` (`pnpm --filter @tricc/core lang:check`): regeneration from
  `node_modules/@tricc/lang` matches the committed parsers.
- `pnpm build` and `pnpm test:e2e`: the built app loads `@tricc/lang` JSON in the browser
  (expression validation in the inspector).

### 5. Acceptance criteria

- No file copied from tricc is left in the repo; `sync-lang.mjs` and `lang.lock.json` are
  gone.
- `@tricc/lang` (dependency), `@tricc/capabilities-*` and `@tricc/test-data` (devDependencies)
  at exact versions; a tricc update is a version change in `package.json` and
  `pnpm-lock.yaml`.
- `TRICC_CAPABILITY_PACKAGES` has 9 entries, no `spice`.
- `lang-drift.yml` only regenerates the parsers, from `node_modules`.
- The `@tricc/core` tarball contains no tricc test data and no tricc JSON.
- `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm format:check` and the
  touched e2e specs are green.

### 6. Results (2026-12-04)

On `fix/96-project-rescans` (`cd614b6`) with `@tricc/lang@1.1.0`, `@tricc/test-data@1.0.0` and
`@tricc/capabilities-{xlsform,xlsform-cdss,xlsform-cht,fhir}@1.0.0`, all exact.

**Regression test first.** Three checks in `package-files.test.ts` failed on the branch base: 6
JSON files compiled into `dist/`, 73 tracked files with the content of a tricc package file, 12
former copy paths of its first list present. They pass now.

**Deleted (83 files):** `src/lang/{VERSION,CHANGELOG.md,README.md,errors.json,functions.json,meaning.json,lang.lock.json}`,
`src/lang/cql/` (4), `src/lang/feel/` (5), `src/capabilities/statement.schema.json`,
`src/capabilities/__fixtures__/` (5), `src/terminology/__fixtures__/calculate_functions/` (11),
`src/terminology/__vectors__/retrieval-cql.json`, `src/text/fixtures/` (42),
`src/decision-table/__vectors__/{tables,units}.json`, `src/decision-table/__fixtures__/drugs.cjs`,
`packages/editor/src/project/__fixtures__/` (3), `scripts/sync-lang.mjs`. Before deleting, each
copy was compared with the package: equal (JSON without `$schema`) except `functions.json` and
`feel/cells.json`, which 1.1.0 changes as its changelog says.

**Where the code differs from §3.**

- `packages/editor/src/project/__fixtures__/{xlsform,xlsform-cdss,fhir}.json` were copies too
  (missing from §0): `@tricc/editor` gets the 3 statements as devDependencies, and
  `CapabilitiesPanel.test.tsx` reads them from `node_modules`.
- `capabilities/__fixtures__/fhir-strict.json` is not ours only: `@tricc/test-data` ships the
  same statement (`data/projects/capabilities/capabilities/@acme/capabilities-fhir-strict@1.0.0.json`),
  so it is read from there and deleted. `capabilities/__fixtures__/` is gone.
- `LANG_VERSION` is in `lang/version.ts` (read by `lang/index.ts` and `lang/capabilities.ts`).
- One test helper, `src/__fixtures__/tricc-test-data.ts`: `triccTestData(path)`,
  `triccTestJson(path)`, `triccStatement(name)`, `fhirStrictStatement()`. JSON is resolved with
  `createRequire` and read fresh with `readFileSync` (tests change the objects), with small types
  in place of the inferred JSON types. Capability specifiers are literal, so knip sees each
  devDependency. `decision-table.test.ts` reads `cells.json` through `CELL_VECTORS`.
- The generator resolves `@tricc/lang` with a resolver named `fromCore` (from
  `packages/core/package.json`), so the pin stays in one `package.json` and knip does not ask for
  a root dependency; root `antlr4` is unchanged (#94).
- Open question 3: the generated files carry an SPDX `MPL-2.0` line, the MPL notice and the source
  grammar (with the Apache-2.0 upstream grammar it imports). With the version line, these are the
  only changes of the regeneration from 1.1.0 (grammars unchanged).
- `.prettierignore` keeps `packages/core/src/lang/generated/` (the removed `lang/**` block covered it).
- `LANG_LOCK` is no longer exported from `@tricc/core/lang` (open question 2: before 0.1.0).

**Lang 1.1.0 in the code.** The 2 new string-cell vectors pass in `decision-table.test.ts` and
`lang.test.ts` with no change. `Retrieve` broke the editor's `readable.test.ts` ("names every
catalogue function"): `cql/function-labels.ts` gets a `Retrieve` label (`code`, `window`,
`field`; reads history), so the Insert menu offers it. `lang.test.ts` checks the catalogue entry.
`Retrieve(...)` shown as a readable `#name` chip is tricc's frontend mirror (tricc
`feature/20261125-requires-and-implied-retrievals.md`), not this fix.

**Checks.** `pnpm format:check`, `lint`, `knip`, `typecheck`, `build`, `test` (core 1126, editor
310, adapters-local 90, adapters-memory 35, app-local 20) green; `lang:check` matches a fresh ANTLR
4.13.2 generation. The packed `@tricc/core` (`pnpm pack`; pnpm 9.15 has no `--dry-run`, `npm pack
--dry-run` gives the same 481 files) holds `package.json`, `LICENSE` and `dist/` JS and typings
only, with `"@tricc/lang": "1.1.0"` in `dependencies`; the built `dist/lang/index.js` loads under
Node. `pnpm test:e2e`: 145 passed on Playwright's bundled Chromium (the configured Chrome, Edge
and WebKit browsers are not installed on the machine that ran it).

---

## Open questions

None open: 1 to 5 answered 2026-12-04 with their recommendations (see Decisions).

1. **Who generates the TypeScript parsers.** _Recommendation:_ the frontend keeps generating
   them, as committed files with the regeneration check. tricc stays free of the JS `antlr4`
   runtime pin. The alternative is that `@tricc/lang` ships generated TypeScript, which makes
   `lang-drift.yml` fully obsolete but puts a TypeScript toolchain in tricc's publish job.
2. **Order against `@tricc/core` 0.1.0.** _Recommendation:_ step 2 before `@tricc/core` 0.1.0,
   so 0.1.0 never embeds the lang copy and never exports `LANG_LOCK`. If 0.1.0 must ship first,
   change the API in 0.2.0 (pre-1.0, allowed).
3. **Licence of the generated parsers.** `@tricc/core` (Apache-2.0) ships parsers generated from
   `tricc_cql.g4` / `TriccFeelParser.g4` (MPL-2.0). Step 2 moves the JSON out of `dist/`.
   _Recommendation:_ add an MPL-2.0 header naming the source grammar to the generated files,
   unless the maintainer decides they are not covered.
4. **The `capabilities` project.** `@tricc/test-data` now ships `data/projects/capabilities/`,
   which `lang/capabilities.test.ts` redraws by hand. _Recommendation:_ a follow-up reads it
   from the package; not required by this fix.
5. **`drugs.cjs` in an MPL-2.0 package.** It is SwissTPH/global-almanach code.
   _Recommendation:_ the maintainer confirms the global-almanach licence allows it, or tricc
   drops it from `@tricc/test-data` and the frontend keeps its vendored copy outside this rule.

Answered by the decision of 2026-12-04:

- ~~tricc-lang version~~: tricc bumped to `1.1.0`; `@tricc/lang` is first published as `1.1.0`.
- ~~Where `statement.schema.json` lives~~: in `@tricc/lang` (moved to `tricc_oo/lang/`).
- ~~Versioning of `@tricc/test-data`~~: its own semver and changelog, pinned exactly here; tricc
  CI fails a change without a bump.
- ~~Spice~~: removed from `TRICC_CAPABILITY_PACKAGES` in this fix; `npm deprecate` is a tricc
  owner action.
- ~~Interim lock and drift job~~: none.

## Decisions

- 2026-12-04: no hand copies of tricc data; everything from npm at exact versions, no interim
  lock or drift job. Capability statements from `@tricc/capabilities-*@1.0.0` now, lang (with
  `statement.schema.json`) from `@tricc/lang` and shared test data from `@tricc/test-data` once
  tricc publishes them. `lang-drift.yml` keeps only the parser regeneration, from
  `node_modules`. `spice` is removed from `TRICC_CAPABILITY_PACKAGES`. (maintainer, in
  conversation)
- 2026-12-04: approved (issue #95); open questions 1 to 5 take their recommendations: the
  frontend keeps generating the TypeScript parsers, committed, with the regeneration check;
  this fix lands before `@tricc/core` 0.1.0; the generated parsers get an MPL-2.0 header naming
  the source grammar; reading the `capabilities` project from `@tricc/test-data` is a
  follow-up; the maintainer confirms the global-almanach licence of `drugs.cjs` in
  `@tricc/test-data` (or tricc drops it and the frontend keeps a vendored copy). (user, in
  conversation)
