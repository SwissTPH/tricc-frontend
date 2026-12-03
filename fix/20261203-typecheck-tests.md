# Enhancement: type-check tests and test fixtures (`pnpm typecheck` skips them)

| Field             | Value                                                                                                                                                         |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Implemented                                                                                                                                                   |
| **Issue**         | #100                                                                                                                                                        |
| **Branch target** | `fix/typecheck-tests` → `develop`                                                                                                                             |
| **Scope**         | `@tricc/core`, `@tricc/editor`, `@tricc/adapters-*` (tsconfig, scripts, tests); `apps/local` and CI need no change                                            |
| **Related**       | #91 (its fix excludes `src/format/__fixtures__.ts` from the core build, so `pnpm typecheck` no longer checks that file; follow-up recorded there), #94 (lint) |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

The packages' `tsconfig.json` files exclude tests (`*.test.ts`) and test fixtures from the build, and `pnpm typecheck` uses the same config. So a type error in a test or a fixture is only seen when Vitest happens to run that code, and a fixture that no test imports is never checked. Since #91, `src/format/__fixtures__.ts` is also out of the type check.

### Who is affected

Maintainers: tests and fixtures can drift from the types they exercise without any check failing.

### Expected vs actual

| Expected                                                                               | Actual                                   |
| -------------------------------------------------------------------------------------- | ---------------------------------------- |
| `pnpm typecheck` checks source, tests and fixtures; the build still ships only source. | Tests and fixtures are not type-checked. |

### How to reproduce

1. Put a type error in a `*.test.ts` file or in `packages/core/src/format/__fixtures__.ts`.
2. `pnpm typecheck` passes.

### Out of scope

- A linter (#94).

---

## Part II — Fix approach

### 1. Root cause

Each package has one `tsconfig.json`, used both by `build` (`tsc -p tsconfig.json`) and by `typecheck`
(`tsc -p tsconfig.json --noEmit`). To keep tests out of `dist/`, that config excludes them: `**/*.test.ts`
(`@tricc/core`, `@tricc/adapters-*`), `**/*.test.ts(x)` (`@tricc/editor`), and since #91 also
`**/__fixtures__/**` and `**/__fixtures__.ts` (`@tricc/core`). The exclude meant for the build therefore also
removes those files from the type check. Vitest strips types without checking them, so nothing else checks
them. `apps/local` is not affected: its `tsconfig.json` has no exclude and is `noEmit` already (its
`src/git/git.test.ts` is checked today).

Turning the check on finds 22 errors on `develop` (`207e697`), all in tests: 16 in `@tricc/core`, 6 in
`@tricc/editor`, none in the adapters. None hides a test that passes for the wrong reason; they are type-only
(see the checklist).

### 2. Fix

Rule: `pnpm typecheck` checks every TypeScript file of a package (source, tests, fixtures, Vitest config);
`pnpm build` compiles and ships only source.

Change: each package (`core`, `editor`, `adapters-memory`, `adapters-local`) gets a `tsconfig.test.json` that
extends its `tsconfig.json`, includes `src/**/*` plus `vitest.config.ts` (and `vitest.setup.ts` in the
editor), clears `exclude`, and sets `noEmit`, `rootDir: "."` and `declaration`/`declarationMap: false`
(nothing is emitted, and declaration-only errors such as TS2742 on test helpers are the build's concern).
The package's `typecheck` script runs `tsc -p tsconfig.test.json`. `tsconfig.json` and `build` are unchanged,
so `dist/` and the #91 test stay as they are. CI already runs `pnpm typecheck` (`ci.yml`, job `check`), so
it needs no change.

### 3. Code checklist

- [x] `packages/{core,editor,adapters-memory,adapters-local}/tsconfig.test.json` (new).
- [x] `typecheck` script of those four packages → `tsc -p tsconfig.test.json`.
- [x] Type errors fixed in tests, type-only, behaviour unchanged:
  - `core/src/format/serialize/serialize.test.ts` (7 lines) and `core/src/params/params.test.ts` (2 lines):
    `ProjectFiles` values are `string | Uint8Array`; the YAML files are narrowed with `as string`.
  - `core/src/notifications/notifications.test.ts`: `Identity` is imported from `ports/identity.js`, not
    `model/types.js` (where it does not exist).
  - `core/src/terminology/retrieval-library.test.ts` (3 lines): the JSON vectors' union type is cast through
    `unknown` to `Record<string, string>`.
  - `core/src/discussion/discussion.test.ts`: `resolveAnchor` returns `unknown`; cast to `{ id?: string }`.
  - `core/src/format/drawio.test.ts`: `filter` is not on every `TriccNode`; read it through a record cast.
  - `editor/src/integration.test.tsx`: `{ hidden: true }` removed from 5 `getByTestId` calls (not a
    `ByTestId` option; test ids match hidden elements anyway); the stub `PreferencesPort` spreads
    `DEFAULT_PREFERENCES`, as the other stub in the same file does.
- [x] `docs/developers.md`: `pnpm typecheck` row says tests are included.

### 4. Tests

- `packages/core/src/package-files.test.ts`: new case "the type check covers tests and fixtures as well as
  source" runs `tsc -p tsconfig.test.json --listFilesOnly` and expects `src/format/__fixtures__.ts` and a
  `.test.ts` file in the list. Fails without `tsconfig.test.json`; passes with it. The #91 case
  (`tsconfig.json` lists no fixture or test) still passes.
- By hand: a type error appended to `src/format/__fixtures__.ts` makes `pnpm typecheck` fail
  (`@tricc/core#typecheck`, TS2322); reverted.

### 5. Acceptance criteria

- A type error in a test or fixture of any package fails `pnpm typecheck` (locally and in CI).
- `packages/core/dist/` holds no fixture or test file; the #91 test passes.
- `pnpm typecheck`, `pnpm test`, `pnpm build` and `pnpm format:check` are green.

---

## Open questions

None.

---

## Decisions

- 2026-12-03: approved in conversation (@delcroip).
- 2026-12-03: separate `tsconfig.test.json` per package (not a solution-style `tsconfig` with references), so
  `build` and its #91 guard keep using the unchanged `tsconfig.json`.
