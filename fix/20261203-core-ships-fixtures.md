# Bug: `@tricc/core` ships its test fixtures in `dist/`

| Field             | Value                                                                                                                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Implemented                                                                                                                                                                                          |
| **Issue**         | #91                                                                                                                                                                                                  |
| **Branch target** | `fix/87-88-91-39-core-bundle` → `develop`                                                                                                                                                            |
| **Scope**         | `packages/core/tsconfig.json`                                                                                                                                                                        |
| **Related**       | Found by the code quality pass (PR #83, `refactor/code-quality`: report, `docs/codebase-inventory.md`, Opus coherence check); location read in the code, not yet reproduced as a test unless stated. |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

The exclude pattern `**/__fixtures__/**` does not match the file `format/__fixtures__.ts`, so `dist/format/__fixtures__.js` is built and published.

### Who is affected

Package consumers (size, a test-only module in the public tree).

### Expected vs actual

| Expected                             | Actual                                      |
| ------------------------------------ | ------------------------------------------- |
| No fixture in the published package. | `dist/format/__fixtures__.js` is published. |

### How to reproduce

1. `pnpm --filter @tricc/core build`; `ls packages/core/dist/format/__fixtures__.js`.

### Out of scope

- The other findings of the same pass have their own issues.

---

## Part II — Fix approach

### 1. Root cause

`packages/core/tsconfig.json` excludes `**/*.test.ts` and `**/__fixtures__/**`. The second pattern matches the
folders `capabilities/__fixtures__/`, `decision-table/__fixtures__/` and `terminology/__fixtures__/`, but not the
single file `src/format/__fixtures__.ts` (the sample projects used by the tests). `include: ["src/**/*"]` picks it
up, so `tsc -p tsconfig.json` (the `build` script) emits `dist/format/__fixtures__.{js,d.ts,maps}`, and
`"files": ["dist"]` publishes them. Only test files import it (no `src` module, editor, app, e2e or script does),
so excluding it does not break the build. `src/testing/conformance.ts` also imports `vitest`, but that is the
`@tricc/core/testing` export and is meant to ship.

### 2. Fix

Rule: nothing that only tests use is compiled into `packages/core/dist/`; a fixture is either a `__fixtures__/`
folder or a file named `__fixtures__.ts`.

Change: add `"**/__fixtures__.ts"` to `exclude` in `packages/core/tsconfig.json`. (Alternative: move the file to
`src/format/__fixtures__/index.ts`; that touches every test import, so the exclude is the smaller change.)

### 3. Code checklist

- [x] `packages/core/tsconfig.json`: exclude `**/__fixtures__.ts`.
- [x] `pnpm --filter @tricc/core build` from a clean `dist/` has no `__fixtures__` file.

### 4. Tests

- New `packages/core/src/package-files.test.ts`: runs `tsc -p tsconfig.json --listFilesOnly` and expects no
  `src/` file matching `__fixtures__` or `.test.ts`. Seen failing on `develop` (`410e916`): it lists
  `src/format/__fixtures__.ts`. With the exclude added it passes (checked locally, then reverted).

### 5. Acceptance criteria

- `ls packages/core/dist/format/__fixtures__.js` fails after a clean build.
- `pnpm build`, `pnpm typecheck` and `pnpm test` stay green.

---

## Open questions

None.

---

## Decisions

- 2026-12-03: reproduced on `develop` `410e916` (build lists and emits the file) (bug-analysis desk session).
- 2026-12-03: approved in conversation (@delcroip).
- 2026-12-03: Open question 1, recommendation accepted: a `tsconfig.test.json` that type-checks tests and
  fixtures is a separate small change, not in this fix (follow-up).
