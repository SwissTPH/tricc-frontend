# Bug: two different `CapabilityError` classes, so `instanceof` fails

| Field             | Value                                                                                                                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Implemented                                                                                                                                                                                          |
| **Issue**         | #84                                                                                                                                                                                                  |
| **Branch target** | `fix/84-85-86-core-bundle` → `develop`                                                                                                                                                               |
| **Scope**         | `@tricc/core` (`document/doc.ts`, `document/errors.ts`)                                                                                                                                              |
| **Related**       | Found by the code quality pass (PR #83, `refactor/code-quality`: report, `docs/codebase-inventory.md`, Opus coherence check); location read in the code, not yet reproduced as a test unless stated. |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

`document/doc.ts:14` and `document/errors.ts:4` each declare a `CapabilityError`. Code that catches the exported one with `instanceof` misses the other, e.g. the discussion moderation error.

### Who is affected

Hosts and the editor when they react to a refused action (read-only, moderation).

### Expected vs actual

| Expected                                                                      | Actual                                                   |
| ----------------------------------------------------------------------------- | -------------------------------------------------------- |
| One `CapabilityError` class; `instanceof` works for every capability refusal. | The check fails for errors thrown from the other module. |

### How to reproduce

1. Trigger a moderation refusal in discussions.
2. `err instanceof CapabilityError` (exported) is false.

### Out of scope

- The other findings of the same pass have their own issues.

---

## Part II — Fix approach

### 1. Root cause

`packages/core/src/document/doc.ts:14` declares `class CapabilityError`, and `packages/core/src/document/errors.ts:4`
declares a second, identical one. `doc.ts` imports `discussion/store.ts`, so `store.ts` cannot import from
`doc.ts` without a cycle; it imports `CapabilityError` from `errors.ts` instead (`store.ts:13`) and throws it in
`DiscussionMutations.ownOrModerate` (`store.ts:390`). The public export (`core/src/index.ts:91`) and
`ProjectDocument.require` (`doc.ts:117`) use the `doc.ts` copy. So a moderation refusal (`edit` or `remove` on
somebody else's comment without `canModerate`) is not `instanceof` the exported class, even though its `name` is
`'CapabilityError'`. No editor or app code catches it by `instanceof` today, so nothing visible breaks yet; the
public API is wrong.

### 2. Fix

Rule: `@tricc/core` has exactly one `CapabilityError` class, declared in `document/errors.ts`; every throw and
every export refers to it.

Change: delete the class from `doc.ts`, import it from `./errors.js` there, and keep the re-export from `doc.ts`
(`export { CapabilityError } from './errors.js'`) so `index.ts` and existing imports keep working. `errors.ts` has
no imports from `doc.ts` or `store.ts`, so no cycle appears.

### 3. Code checklist

- [x] `document/doc.ts`: remove the local class; `import { CapabilityError } from './errors.js'`; re-export it.
- [x] `index.ts`: unchanged export name (or export straight from `./document/errors.js`).
- [x] `grep -rn "class CapabilityError" packages/` returns one hit.

### 4. Tests

- New `packages/core/src/document/capability-error.test.ts`: bob edits alice's comment without moderation; the
  thrown error must be `instanceof` the `CapabilityError` exported from `index.ts`, with `required` =
  `comment.moderate`. Seen failing on `develop` (`410e916`): "expected CapabilityError … to be an instance of
  CapabilityError".
- The existing `document.test.ts:245` (`toThrow(CapabilityError)` for a read-only transact) still passes.

### 5. Acceptance criteria

- One `CapabilityError` class in `@tricc/core`.
- Every capability refusal, document or discussion, passes `instanceof CapabilityError` with the exported class.

---

## Open questions

None.

---

## Decisions

- 2026-12-03: reproduced on `develop` `410e916` with a Vitest case (bug-analysis desk session).
- 2026-12-03: approved in conversation (@delcroip), fixed in bundle PR with #84, #85, #86.
