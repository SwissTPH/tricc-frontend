# Bug: discussion links to a concept whose system is a URL do not round-trip

| Field             | Value                                                                                                                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Implemented                                                                                                                                                                                          |
| **Issue**         | #87                                                                                                                                                                                                  |
| **Branch target** | `fix/87-88-91-39-core-bundle` → `develop`                                                                                                                                                            |
| **Scope**         | `@tricc/core` (`discussion/anchor.ts`)                                                                                                                                                               |
| **Related**       | Found by the code quality pass (PR #83, `refactor/code-quality`: report, `docs/codebase-inventory.md`, Opus coherence check); location read in the code, not yet reproduced as a test unless stated. |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

`anchorFromParam` splits a concept anchor at the first `/`, so a concept whose system is a URL (every FHIR CodeSystem url) does not come back from `anchorToParam`. Found by a test of the pass, which pins the slash-free case. Public API (`core/src/index.ts:43`); in-app callers are tests only so far.

### Who is affected

Deep links to concepts in discussions, and hosts using the API.

### Expected vs actual

| Expected                                                         | Actual                                |
| ---------------------------------------------------------------- | ------------------------------------- |
| `anchorFromParam(anchorToParam(a))` equals `a` for every anchor. | A URL system is cut at its first `/`. |

### How to reproduce

1. `anchorToParam({kind:'concept', system:'http://x/cs', code:'a'})`.
2. Parse it back: wrong system and code.

### Out of scope

- The other findings of the same pass have their own issues.

---

## Part II — Fix approach

### 1. Root cause

`anchorToParam` (`packages/core/src/discussion/anchor.ts:52`) is just `anchorKey`, which writes a concept as
`concept:${system}/${code}` (line 22) with no escaping. `anchorFromParam` (line 56) splits a concept at the
**first** `/` (lines 64–67). A FHIR CodeSystem url always holds slashes, so
`concept:http://x/cs/a` parses back as system `http:`, code `/x/cs/a`. Splitting at the last `/` is not enough:
a FHIR code may itself hold a `/` (`FHIR_CODE`, `format/schema/concept.ts:4`, only forbids leading, trailing and
double spaces). The same unescaped join is used for `node`/`edge`/`group`/`comment`, where ids are slash-free
today, so those work.

In-app there is no caller yet (only `index.ts:43`, `:47` export it); `anchorKey` itself is used as an in-memory
equality key (`editor/src/discussion/marks.ts:13`, `Discussion.tsx:659`) and is never written to disk.

### 2. Fix

Rule: `anchorFromParam(anchorToParam(a))` deep-equals `a` for every valid anchor, whatever characters its system,
code or ids hold.

Change: make `anchorToParam` its own function that writes each id part with `encodeURIComponent`
(`concept:${enc(system)}/${enc(code)}`, `node:${enc(activityId)}/${enc(nodeId)}`, …), so the separator `/` can
only be the one it adds; `anchorFromParam` splits at that `/` and `decodeURIComponent`s each part. A slash-free
id encodes to itself, so existing params of the form `node:weight_check/n-weight` stay valid. Leave `anchorKey`
unchanged (it is only an equality key). A part that fails to decode returns `undefined` instead of throwing.

### 3. Code checklist

- [x] `discussion/anchor.ts`: `anchorToParam` encodes each part; `anchorFromParam` decodes; malformed `%`
      sequences give `undefined`.
- [x] Update the doc comment above `anchorToParam` (it says "Undefined when the text is not an anchor", which
      belongs to `anchorFromParam`).

### 4. Tests

- New `packages/core/src/discussion/anchor-param.test.ts`: round-trip of every anchor kind, including a concept
  with system `http://example.org/fhir/CodeSystem/tricc` and one whose code is `a/b c`. Seen failing on `develop`
  (`410e916`): the two URL-system cases fail, the nine others pass.
- Add: `anchorFromParam('concept:%E0')` returns `undefined`.

### 5. Acceptance criteria

- Every anchor round-trips through the param form, including concepts from FHIR CodeSystems.
- Params already in the slash-free form parse as before.

---

## Open questions

None.

---

## Decisions

- 2026-12-03: reproduced on `develop` `410e916` with a Vitest case (bug-analysis desk session).
- 2026-12-03: approved in conversation (@delcroip).
