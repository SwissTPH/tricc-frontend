# Bug: the `expression.cql` capability check skips most expression fields

| Field             | Value                                                                                                                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Implemented                                                                                                                                                                                          |
| **Issue**         | #88                                                                                                                                                                                                  |
| **Branch target** | `fix/87-88-91-39-core-bundle` → `develop`                                                                                                                                                            |
| **Scope**         | `@tricc/core` (`lang/validate.ts`, `terminology/retrieval.ts`)                                                                                                                                       |
| **Related**       | Found by the code quality pass (PR #83, `refactor/code-quality`: report, `docs/codebase-inventory.md`, Opus coherence check); location read in the code, not yet reproduced as a test unless stated. |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

`lang/validate.ts:12` `nodeExpressions` checks 4 fields; `terminology/retrieval.ts:162` lists more. `default`, `condition`, `reference` and `options.*` are not checked against the output capability statement, nor are decision-link conditions and activity applicability. The CQL syntax check (`expression.cql`) uses the same short list. (`args.*` are checked when they read as an expression.)

### Who is affected

Authors targeting an output that cannot write some CQL: the editor does not warn for those fields.

### Expected vs actual

| Expected                              | Actual             |
| ------------------------------------- | ------------------ |
| Every CQL field of a node is checked. | Only 4 fields are. |

### How to reproduce

1. Activate a capability statement without an operator.
2. Use it in a `default`, an option's relevance, a decision-link condition or the activity applicability: no warning.

### Out of scope

- The other findings of the same pass have their own issues.

---

## Part II — Fix approach

### 1. Root cause

There are two `nodeExpressions` functions in `@tricc/core`:

- `lang/validate.ts:12` reads only `relevance`, `calculate`, `expression`, `constraint` (`FIELDS`, line 9). It feeds
  both the CQL syntax rule `expression.cql` (`validateExpressions`, line 22) and the capability rules
  `output.unsupported` / `output.limit` (`uses()` in `lang/capabilities.ts:50`). `uses()` adds `args.*` values
  that pass `isExpressionArg` (lines 57–59), nothing else.
- `terminology/retrieval.ts:162` also reads `default`, `condition`, `reference` (string or `{expression}`),
  `args.*` and `options.<id>` (option relevance). `activityExpressions` (line 184) adds the activity
  `applicability` and every edge `value` (decision-link condition), and `projectExpressions` (line 201) the
  intervention `applicability`. This one feeds retrievals, functions, tables and usage.

So the drawing check skips `default`, `condition`, `reference`, option relevance, decision-link conditions and both
applicabilities. A decision-link condition is the most common place for CQL in a drawing. `tricc_oo`'s check
(`converters/capabilities.py` `check_project` over `EXPRESSION_ATTRIBUTES` + `reference`) sees these, because by
then link conditions and applicability are node `relevance` / `applicability`; the editor promises "the same
rules as tricc_oo's load-time check" (`lang/capabilities.ts:1-4`) and does not keep it.

### 2. Fix

Rule: one list of expression sites in `@tricc/core` — `projectExpressions` in `terminology/retrieval.ts`. Every
check that reads CQL (`expression.cql`, `output.unsupported`, `output.limit`, retrievals, functions, tables) walks
that list. A `default` or `args.*` value is checked only when it reads as an expression (`isExpressionArg`),
since a plain literal default (`fever`, `hello world`) is not CQL.

Change:

- `lang/validate.ts`: drop the local `FIELDS` / `nodeExpressions`; `validateExpressions` walks
  `projectExpressions(project)` and reports with `activityId`, `nodeId` or `edgeId`, or `interventionId`, plus
  `field`. Keep `nodeExpressions` exported from `lang/index.ts:38` as a re-export of the retrieval one if anything
  outside core uses it (nothing in `editor/` or `apps/` does today).
- `lang/capabilities.ts` `uses()`: build from `projectExpressions`, drop the separate `args` loop; the location
  passes `edgeId` / `interventionId` through; `nodeName` falls back to "the condition of a link in <activity>" /
  "the applicability of <activity|intervention>". `contextOf`: treat `value` (link condition), `applicability` and
  option relevance as `inline`, like `relevance` (`INLINE_ATTRIBUTES` in `tricc_oo` includes `applicability`).
- `terminology/retrieval.ts` `nodeExpressions`: `default` and `args.*` only when `isExpressionArg` — or leave it as
  is and filter in the two lang checks (see Open question 1).

### 3. Code checklist

- [x] `lang/validate.ts`: walk `projectExpressions`; remove the duplicate field list.
- [x] `lang/capabilities.ts`: `uses()` from `projectExpressions`; locations and messages for edges and
      applicability; inline context for `value`, `applicability`, `options.*`.
- [x] Dedup keys in `checkCapabilities` (`${node.id}:${op}`) use the site id (node, edge or intervention).
- [x] Literal `default` values are not parsed as CQL.
- [x] Existing `lang/capabilities.test.ts` and `lang/*.test.ts` stay green.

### 4. Tests

- New `packages/core/src/lang/capability-fields.test.ts`: plain XLSForm statement active; a patient retrieval
  `"#age_months" < 6` in a relevance, a `default`, an option relevance, a wait `reference`, a `continue_with`
  `condition`, a decision-link condition and the activity applicability. Expects `output.unsupported` at each of
  the seven sites; a second case expects `expression.cql` on a broken `default` and a broken link condition.
  Seen failing on `develop` (`410e916`): only `rel` is reported; `expression.cql` reports nothing.
- Add: a literal `default: 'hello world'` gives no `expression.cql` issue.

### 5. Acceptance criteria

- Every CQL site the retrieval/usage code knows is checked for syntax and against the active capability
  statements, with an issue that points at the node, link or intervention.
- No new issue on literal defaults.

---

## Open questions

None.

---

## Decisions

- 2026-12-03: Part I corrected — `args.*` are already checked when they read as an expression; decision-link
  conditions and applicability are missing too, and `expression.cql` has the same gap (bug-analysis desk session).
- 2026-12-03: reproduced on `develop` `410e916` with a Vitest case.
- 2026-12-03: approved in conversation (@delcroip).
- 2026-12-03: Open question 1, recommendation accepted with its fallback: `isExpressionArg` needs the ANTLR
  parser, so `projectExpressions` (light core entry) is unchanged and the two lang checks filter through
  `cqlSites` in `lang/validate.ts`. `args.*` count when `isExpressionArg`; a `default` counts when
  `isExpressionArg` or when it holds a quoted reference (`"x"`), so a broken expression default is still
  reported while `hello world` is not.
- 2026-12-03: Open question 2, recommendation accepted: intervention `applicability` is checked.
- 2026-12-03: the dedup keys of `checkCapabilities` include the activity (`node:<activity>/<id>`), so the
  same node id in two activities is no longer reported once (bug-fix session).
