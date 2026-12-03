# Two local projects in folders with the same name collapse into one

| Field             | Value                                                                                              |
| ----------------- | -------------------------------------------------------------------------------------------------- |
| **Status**        | Implemented                                                                                        |
| **Approved**      | 2026-12-03, issue #89 (`fix:approved`)                                                             |
| **Issue**         | #89                                                                                                |
| **Branch target** | `fix/89-90-92-app-canvas-bundle` → `develop`                                                       |
| **Scope**         | `@tricc/adapters-local` (`catalog.ts`)                                                             |
| **Related**       | `feature/20260825-local-app.md`; found by the code quality pass (PR #83, `refactor/code-quality`). |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

`open()` matches a project by folder name, so two projects in different places with the same
folder name resolve to the same entry. Opening the second folder replaces the first one's folder
handle: the list keeps one entry, and it now opens the second folder.

It also catches a project kept in the browser: opening any folder with the same name as a
browser-stored project attaches the folder to that entry. The browser copy then disappears from
the list (its files stay in IndexedDB, unreachable).

### Who is affected

Local app users with copies of a project (e.g. two clones named `guideline`), or a browser-stored
project and a folder with the same name.

### Expected vs actual

| Expected                                                                       | Actual                                                                                                                           |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| Each folder is its own project; a browser-stored project stays in the browser. | The second folder takes over the first entry (same id, new handle); a browser project of the same name becomes a folder project. |

### How to reproduce

1. Add `a/guideline` and `b/guideline` to the local app (Open folder, twice).
2. The list shows one `guideline`; it opens `b`.

Reproduced with a Vitest case on `develop` at `410e916` (see Part II §4).

### Out of scope

- The other findings of the same pass have their own issues.

---

## Part II — Fix approach

### 1. Root cause

`packages/adapters-local/src/catalog.ts:67-74`, `LocalProjectCatalog.open()`: after the folder
picker it looks up an existing entry with `find((p) => p.name === name)`, where `name` is the
folder's base name (`handle.name`). The name is not an identity: different folders can share it,
and it matches entries without a handle too (projects from `create()`, kept in browser storage).
On a match it reuses that entry's `id` and `put`s the new `handle` over the old one.

Everything else keys on the id (`handleFor`, `FileSystemPersistence` handles and mtimes,
`apps/local` git repo state via `saveRepoState(ref.id)`), so the two folders share one project
id and the first folder is no longer reachable from the list. For a browser project,
`LocalPersistence.storeFor` switches from `browser` to `folder` once the entry has a handle.

The name match also misses the one case it was meant for after a rename: an entry renamed in the
list (`rename()`) is no longer found when its folder is opened again, so it is listed twice.

### 2. Fix

Rule: `open()` reuses a catalog entry only when that entry holds a directory handle for the same
folder (`FileSystemHandle.isSameEntry`). The folder name is a label, never a key. An entry without
a handle is never matched.

Change: in `open()`, walk the stored entries that have a `handle` and pick the first for which
`await handle.isSameEntry(p.handle)` is true; otherwise create a new entry with a new generated id,
stored in the catalog. There is no name fallback: when the picked handle has no `isSameEntry`,
the folder is a new entry. The
`isSameEntry` method exists wherever `showDirectoryPicker` does (Chromium) and does not need a
permission prompt. Keep the stored `name` of a matched entry (a rename in the list survives).

### 3. Code checklist

- [x] `catalog.ts` `open()`: match by `isSameEntry` on stored handles, not by name.
- [x] A short note in the doc comment that the name is a label.
- [x] Regression tests in `adapters.test.ts`.

### 4. Tests

Regression, in `packages/adapters-local/src/adapters.test.ts` › LocalProjectCatalog ›
"open() with folders of the same name (issue #89)", with a stubbed `showDirectoryPicker` and a
cloneable fake handle whose `isSameEntry` compares paths:

- "keeps two folders with the same name as two projects": seen failing on `develop`
  (`expected 'same-…' not to be 'same-…'`: both folders get the same id).
- "does not take over a browser-stored project of the same name": seen failing on `develop`
  (the folder gets the browser project's id).
- The first test also renames the entry and reopens its folder: same id, the new name kept.

Both pass with the `isSameEntry` change; the package's 88 tests stay green.

### 5. Acceptance criteria

- Opening `a/guideline` then `b/guideline` lists two projects, each opening its own folder.
- Opening the same folder again reuses its entry, also after the entry was renamed in the list.
- A browser-stored project is never turned into a folder project by opening a folder.
- `pnpm test` green.

---

## Open questions

None.

## Decisions

- 2026-12-03: approved in conversation (@delcroip).
- 2026-12-03: catalog only. Two projects may have the same name in the list (other fields may
  differ); they are told apart by the generated catalog id. `open()` matches by `isSameEntry`
  only, an unmatched folder gets a new generated id stored in the catalog, no name fallback, and
  no `tricc.yaml` / `@tricc/core` format change (@delcroip).
- 2026-12-03: open question 1 (show the parent folder for same-name entries): recommendation
  accepted, not in this fix; the API does not expose the path (@delcroip).
