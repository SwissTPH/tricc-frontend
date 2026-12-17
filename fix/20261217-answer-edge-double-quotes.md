<!-- fix: slug=answer-edge-double-quotes -->

# Links on `Answer("code")` start from the node output, not from the answer

| Field             | Value                                                                  |
| ----------------- | ---------------------------------------------------------------------- |
| **Status**        | Approved (2026-12-17, in conversation)                                 |
| **Branch target** | `feature/edge-waypoints` → `develop`                                   |
| **Scope**         | `@tricc/editor`                                                        |
| **Related**       | `feature/20261217-edge-waypoints.md` (same branch)                     |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

On a question with answers, a link whose condition is `Answer("CODE")` is drawn from the node's
own output at the bottom, not from the answer's anchor on the right, and it shows no answer
label. It used to start from the answer.

### Who is affected

Projects that write option codes in double quotes. `global.tricc` switched to that spelling on
2026-12-05 (option codes compared with their select in double quotes, for the CQL parser), so
every answer link there lost its anchor.

### Expected vs actual

| Expected                                                    | Actual                                         |
| ----------------------------------------------------------- | ---------------------------------------------- |
| `Answer("CODE")` and `Answer('CODE')` start from the answer | Only `Answer('CODE')` does; the other from the node output |

### How to reproduce

1. Open `global.tricc`, activity Fever: edge `e10` (`Answer("CHE.B12S1.DE05")`) starts at the
   bottom of the question.

### Out of scope

- Which quote style new links are written with: the canvas still writes `Answer('code')`.
- Compound conditions (`Answer("a") or …`): they are conditions, not answer links.

---

## Part II — Fix approach

### 1. Root cause

`answerCode` in `packages/editor/src/activity/canvas/answer.ts` matched only
`^Answer\('…'\)$`. For a double-quoted code it returned `undefined`, so `answerEdgeCaption` gave
no option and `Canvas.tsx` set `sourceHandle` to `NODE_OUT_HANDLE`.

### 2. Fix

`answerCode` reads `Answer('code')` and `Answer("code")`, with optional spaces inside the
parentheses; a doubled quote of the same kind is the quote itself. Anything else is not an answer
link.

### 3. Code checklist

- [x] `answerCode` accepts both quote styles.

### 4. Tests

- `answer.test.ts`: a double-quoted code (with spaces and an escaped quote) is read, a compound
  condition is not, and the caption carries the option id.

### 5. Acceptance criteria

- `global.tricc` answer links start from their answers and show their labels.

---

## Open questions

None.
