# Bug: undo does not cover images

| Field             | Value                                                                                                                             |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Implemented                                                                                                                       |
| **Issue**         | #85                                                                                                                               |
| **Branch target** | `fix/84-85-86-core-bundle` → `develop`                                                                                            |
| **Scope**         | `@tricc/core` (`document/undo.ts`)                                                                                                |
| **Related**       | `feature/20261012-images.md` (images are in the document undo); found by the code quality pass (PR #83, `refactor/code-quality`). |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

The undo manager's scope omits `doc.getMap('images')`, though `feature/20261012-images.md` says image changes are in document undo.

### Who is affected

Authors adding, renaming or replacing images.

### Expected vs actual

| Expected                        | Actual                          |
| ------------------------------- | ------------------------------- |
| Ctrl+Z reverts an image change. | Image changes are not undoable. |

### How to reproduce

1. Add or rename an image in Media.
2. Undo: nothing happens.

Reproduced with a Vitest case on `develop` at `410e916` (see Part II §4).

### Out of scope

- The other findings of the same pass have their own issues.

---

## Part II — Fix approach

### 1. Root cause

`packages/core/src/document/undo.ts:14-26`, `UndoController` constructor: the `Y.UndoManager`
scope lists eleven root types by hand. `images` is not among them, though `codec.ts:603`
(`projectToDoc`) and `mutations.ts:491` (`images()`) write it, and the document test
"stores only the keys the model declares" (`document.test.ts:350`) counts it as a root key. The
images feature added the map but not the scope line.

A Yjs undo manager ignores changes to types outside its scope, so `addImage`, `replaceImage`,
`renameImage` and `removeImage` are not undoable. It is worse than "nothing happens" for rename
and remove: they also rewrite the texts that show the image (`retargetImages`, in
`codeSystems` and `activities`, which are in scope). Undo then reverts the texts to the old id
while the image keeps its new id (or stays deleted), so the picture points at an image that does
not exist.

### 2. Fix

Rule: every root type of the project `Y.Doc` is in the undo scope, except what is deliberately
kept out (discussions live in a separate `discussionDoc`).

Change: add `doc.getMap('images')` to the scope in `UndoController`. To stop the list drifting
again, keep the root keys in one exported constant in `document/` that the undo scope and the
"stores only the keys the model declares" test both use, or add a test that compares the scope
with `doc.share.keys()`.

### 3. Code checklist

- [x] `document/undo.ts`: `images` in the scope.
- [x] One list of root keys (or a guard test) so a new root type cannot be left out of undo:
      `UNDO_ROOTS` in `document/undo.ts` builds the scope, and a guard test compares it with
      `doc.share`.
- [x] Regression test in `document/document.test.ts`.

### 4. Tests

- Regression: `document/document.test.ts` › undo › "reverses an image change (issue #85)": add an
  image, rename it, undo twice. Seen failing on `develop`: after the first undo the image is still
  `cough-2` (expected `cough`). It passes with the one-line scope change (all 29 tests green).
- Guard: every key in `doc.share` except a named exclusion list is in the undo scope.

### 5. Acceptance criteria

- Undo reverses add, replace, rename and remove of an image; redo re-applies them.
- After undoing a rename or a remove, texts and the image list agree (no picture pointing at a
  missing image).
- `pnpm test` green.

---

## Open questions

None.

---

## Decisions

- 2026-12-03: approved in conversation (@delcroip), fixed in bundle PR with #84, #85, #86.
