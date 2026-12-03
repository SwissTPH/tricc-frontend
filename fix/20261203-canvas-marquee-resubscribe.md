# the canvas marquee effect re-subscribes on every change and can drop a right-drag

| Field             | Value                                                                                                                                               |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Implemented                                                                                                                                         |
| **Approved**      | 2026-12-03, issue #90 (`fix:approved`)                                                                                                              |
| **Issue**         | #90                                                                                                                                                 |
| **Branch target** | `fix/89-90-92-app-canvas-bundle` → `develop`                                                                                                        |
| **Scope**         | `@tricc/editor` (`activity/canvas/Canvas.tsx`)                                                                                                      |
| **Related**       | Right-drag selection and Ctrl+click (`1de2ded`); #46 and #92 (same canvas tests); found by the code quality pass (PR #83, `refactor/code-quality`). |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

The marquee (right-drag selection) effect re-subscribes on every document transaction; a change
arriving during a right-drag (an undo, a collaborator) drops the drag in progress. The rectangle
stays painted on the canvas after the release, and nothing is selected.

### Who is affected

Authors selecting with right-drag while the project changes: in a shared (hosted) project, any
collaborator's edit; locally, Ctrl+Z or any other change made while the right button is held.
The local app has no cross-tab channel, so a second tab does not trigger it there.

### Expected vs actual

| Expected                                                                      | Actual                                                                                            |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| A right-drag survives document changes and selects what is inside on release. | The gesture is lost mid-drag: the release does nothing and the marquee rectangle stays on screen. |

### How to reproduce

1. Place two nodes, then a third one (its own undo step).
2. Start a right-drag around the first two; while holding the button press Ctrl+Z.
3. Finish the drag: the rectangle stays, nothing is selected.

Reproduced with a Playwright test on `develop` at `410e916`, 3 out of 3 (see Part II §4).

### Out of scope

- The other findings of the same pass have their own issues.

---

## Part II — Fix approach

### 1. Root cause

`packages/editor/src/activity/canvas/Canvas.tsx:598-777`, the `useEffect` that installs the
right-drag listeners on the canvas frame. Its dependency list is `[activity, onBoxSelect]`
(line 777). The gesture state (`gesture`, `panFrame`, `panning`, `pointer`, `swallowMenu`) lives
in the effect's closure.

`activity` is a new object after every transaction: `ProjectDocument` bumps its version on each
`afterTransaction` of the guideline or discussion doc (`core/src/document/doc.ts:50-56`) and
`snapshot()` rebuilds the whole project. So any change, even to another activity or a
discussion, re-runs the effect. The cleanup removes the listeners and the new run starts with
`gesture = null`. The `pointermove` and `pointerup` of the drag in progress then return early
(`!gesture`), `setMarquee(null)` is never called, and `onBoxSelect` never runs. The pointer
capture taken on the old run is also left without a handler.

`activity` is only read in `finish` (`parentFlowId(id, activity)`), and `onBoxSelect` is
`ActivityEditor.chooseBox`, already stable (`useCallback(..., [])`). Neither needs to restart
the listeners.

### 2. Fix

Rule: the right-drag listeners are installed once per mounted canvas frame. Values that change
with the document are read at the moment they are needed, never captured when the listeners
are installed.

Change: keep `activity` and `onBoxSelect` in a ref updated on each render
(`latest.current = { activity, onBoxSelect }`), read them from the ref in `finish`, and give the
effect an empty dependency list (`frameRef` and `instance` are already refs). Checked locally:
with this change the new test and the five existing right-drag / Ctrl+click tests pass.

### 3. Code checklist

- [x] `Canvas.tsx`: latest-value ref for `activity` and `onBoxSelect`; `finish` reads it.
- [x] Effect dependencies `[]`; a comment saying why (a re-run drops the gesture).
- [x] Check the other canvas effects that hold gesture state for the same pattern: none does
      (the reveal, issues and handle effects keep no gesture; drag and resize state is in refs).
      The default `onBoxSelect = () => {}` is a new function on each render when the prop is
      not passed, which the ref also covers.
- [x] Regression test in `e2e/canvas.spec.ts`.

### 4. Tests

- Regression: `e2e/canvas.spec.ts` › "a right-drag survives a document change in the middle of
  the gesture (issue #90)": right-drag around two nodes, Ctrl+Z mid-drag (removes a third node),
  release. Seen failing on `develop` in Chromium, 3 of 3: `selection-marquee` still present after
  the release. Passes with the change above.
- The existing right-drag tests and "Ctrl+click adds an element to the selection" stay green.

### 5. Acceptance criteria

- A document change during a right-drag does not end it; the release selects the elements fully
  inside the rectangle and removes the rectangle.
- Edge panning during the drag keeps working.
- `pnpm test` and the canvas e2e specs green.

---

## Open questions

None.

## Decisions

- 2026-12-03: approved in conversation (@delcroip).
