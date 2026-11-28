
# The branch that carries on regardless of the answer is labelled "Follow"

| Field             | Value                                                                          |
| ----------------- | ------------------------------------------------------------------------------ |
| **Status**        | Implemented                                                                    |
| **Approved**      | 2026-11-28, in conversation                                                    |
| **Branch target** | `fix/branch-continue-label` → `develop`                                        |
| **Scope**         | `@tricc/editor`                                                                |
| **Related**       | `feature/20261008-authoring-continuation.md` (its "Edge value `continue`" row) |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

When an author connects a yes/no question or a decision diamond, the branch dialog offers Yes, No
and Follow. The edge label on the canvas and the branch menu in the properties panel also say
Follow. Authors read "Follow" as "follow the link", not as "carry on whatever the answer was".

### Who is affected

Every author who draws a branch from a yes/no question or a decision diamond.

### Expected vs actual

| Expected                                                                                      | Actual             |
| --------------------------------------------------------------------------------------------- | ------------------ |
| The button, the edge label and the menu say "Continue", matching the stored value `continue`. | They say "Follow". |

### How to reproduce

1. Draw a link from a yes/no question to another node.
2. The branch dialog offers "Follow"; pick it. The edge label and the properties menu say "Follow".

### Out of scope

- The stored value stays `continue`: no format change, `tricc_oo` is unaffected.
- `follow` / `suivre` are still read as deprecated aliases and warn `edge.deprecated-continue`.
- The "Follows <answer>." line in the edge properties (the answer the edge comes from) keeps its
  wording.

---

## Part II — Fix approach

### 1. Root cause

Three labels in `@tricc/editor` say "Follow" for the `continue` branch kind: the branch kind
options in `ActivityEditor.tsx`, the button in `canvas/BranchChoice.tsx`, and the edge label in
`canvas/BranchEdge.tsx`.

### 2. Fix

The `continue` branch kind is shown as "Continue" everywhere in the editor. Only the label
changes; reading and writing of the value are unchanged.

### 3. Code checklist

- [x] `ActivityEditor.tsx`: branch kind option label `Continue`.
- [x] `canvas/BranchChoice.tsx`: button text `Continue`, doc comment updated.
- [x] `canvas/BranchEdge.tsx`: edge label `Continue`, comment updated.
- [x] `feature/20261008-authoring-continuation.md`: the "Edge value `continue`" row says Continue.

### 4. Tests

- `e2e/canvas.spec.ts`: the edge label, the selected branch menu option and the edge list
  ("n-select_yesno → n-note (Continue)") say Continue.

### 5. Acceptance criteria

- The branch dialog, the edge label and the properties menu say "Continue" for a `continue` edge.
- The saved YAML still stores `continue`.

---

## Open questions

None.
