# A link-out is matched to its link-in by name instead of by `reference` (false "Nothing receives this link")

| Field             | Value                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------- |
| **Status**        | Implemented (approved 2026-11-23, in conversation)                                          |
| **Branch target** | `fix/<n>-link-out-by-reference` → `develop`                                                 |
| **Scope**         | `@tricc/core` (`validate/project.ts`), `@tricc/editor` (properties panel)                   |
| **Issue**         | #<n>                                                                                        |
| **Related**       | tricc_oo `DrawioStrategy.walkthrough_link_out_node` (`tricc_oo/strategies/input/drawio.py`) |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

In the Global ALMANACH, the nine link-outs in `treatment-3` show the error "Nothing receives this
link. Add a matching link-in named "lk_"". They do have a receiver: each carries
`reference: is_ceftriaxone`, and the link-in is named `is_ceftriaxone`. tricc_oo resolves them
that way and builds the page. The link-in itself gets the warning "Nothing sends to this link".

### Who is affected

Every drawing that uses the draw.io convention (generic link-out name `lk_`, target in
`reference`). Authors also had no way to set or see a link-out's target in the editor.

### Expected vs actual

| Expected                                                                              | Actual                                    |
| ------------------------------------------------------------------------------------- | ----------------------------------------- |
| A link-out is matched by its `reference` (falling back to its name), as tricc_oo does | It is matched by `node.name ?? node.link` |
| The properties panel shows and edits the link-in a link-out goes to                   | No field for it                           |

### How to reproduce

An activity with a link-in `name: target` and a link-out `name: lk_, reference: target`:
`validateProject` reports `link.unmatched-out` and `link.unmatched-in`.

### Out of scope

- Several link-ins with the same name (tricc_oo warns and skips); not checked here today either.
- A canvas marker or navigation from a link-out to its link-in.

---

## Part II — Fix approach

### 1. Root cause

`validateCrossActivity` in `packages/core/src/validate/project.ts` keyed both link-ins and
link-outs by `node.name ?? node.link`. The draw.io importer (`format/drawio.ts`) does keep a
link-out's `reference`, and tricc_oo pairs on it (`x.name == node.reference`), but the validator
never read it. No other code pairs links: the canvas only shows the validation severity, and
navigation and search do not follow links. The properties panel had no field for a link-out's
`reference`, so an author could not set the target.

### 2. Fix

- `linkTarget(node)` (exported from `@tricc/core`): a link-in's key is its `name` (then `link`);
  a link-out's key is its trimmed string `reference`, then its `name`, then `link`; any other node
  has none. The validator pairs on `linkTarget` only.
- The `link.unmatched-in` message says "Add a link-out that goes to …", since the link-out's
  own name no longer needs to match.
- Properties panel: a link-out gets **Goes to link-in**, a text field with the project's link-in
  names as suggestions, writing `reference` (empty removes it). Its placeholder is the node's
  name, the fallback target.

### 3. Code checklist

- [x] `validate/project.ts`: `linkTarget`, used for pairing; message wording.
- [x] `validate/index.ts`: export `linkTarget`.
- [x] `ActivityEditor.tsx`: **Goes to link-in** field for `link_out`, `linkInNames(project)`.
- [x] `docs/concepts/nodes.md`: Link in / Link out row.

### 4. Tests

- `validate.test.ts`: link-outs `lk_` with `reference: is_ceftriaxone` and a link-in
  `is_ceftriaxone` give neither `link.unmatched-out` nor `link.unmatched-in` (failed before);
  a link-out whose reference has no link-in is flagged and names the reference, even when a
  link-in shares the link-out's name; `linkTarget` cases.
- `integration.test.tsx`: the link-out panel offers the project's link-ins and sets `reference`.

### 5. Acceptance criteria

- The Global ALMANACH snapshot (`global.tricc`) has 0 `link.unmatched-out` errors
  (`scripts/check-tricc-project.mjs --warnings <path>` with this branch's core): before 9, after
  0; the `link.unmatched-in` warning on `is_ceftriaxone` is gone too.
- `pnpm typecheck` and `pnpm test` green; Prettier applied.

---

## Open questions

None.

## Decisions

- 2026-11-23: approved in conversation; match on `reference`, falling back to the name.
