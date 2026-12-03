# a node placed from the palette can land outside the visible canvas

| Field             | Value                                                                                                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Implemented                                                                                                                                                                 |
| **Approved**      | 2026-12-03, issue #92 (`fix:approved`)                                                                                                                                      |
| **Issue**         | #92                                                                                                                                                                         |
| **Branch target** | `fix/89-90-92-app-canvas-bundle` → `develop`                                                                                                                                |
| **Scope**         | `@tricc/editor` (canvas, Nodes palette)                                                                                                                                     |
| **Related**       | #46 (the Ctrl+click e2e failure was this placement; worked around in `f87a6da`); #90 (same canvas tests); found by the code quality pass (PR #83, `refactor/code-quality`). |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

Placing several nodes from the palette puts them below the visible area. In a 1280×720 window a
new activity opens at 200 % zoom; the first placed node is visible, the second lands at
y ≈ 782 and the third at y ≈ 974, below the window. Chromium's test click reached the third one
only by scrolling an `overflow: hidden` pane; WebKit could not. Found while making e2e pass on
Safari (PR #81); the test now fits the view first.

### Who is affected

Authors adding nodes by clicking the palette, on any screen size once the diagram is taller than
the view: the new node is selected and its Details open, but it is not visible until they fit
or pan.

### Expected vs actual

| Expected                                                           | Actual                |
| ------------------------------------------------------------------ | --------------------- |
| A placed node is visible (placed in view, or the view follows it). | It can be off-screen. |

### How to reproduce

1. New activity, place three nodes from the palette in a 1280×720 window.

Reproduced with a Playwright test on `develop` at `410e916` (see Part II §4).

### Out of scope

- Nodes dragged from the palette: they land under the pointer, so in view.
- The other findings of the same pass have their own issues.

---

## Part II — Fix approach

### 1. Root cause

Two things combine.

- `packages/editor/src/activity/ActivityEditor.tsx:473-492`, `addNode()`: a click-add (no `at`)
  puts the node at `{ x: 80, y: lowest + 96 }` in diagram coordinates, below the lowest node,
  and only selects it (`chooseNode`). Nothing moves the view to it. The canvas already has a
  `reveal` mechanism (`Canvas.tsx:192-212`, `fitTo`), used by validation links and "open
  caller", but `addNode` does not use it.
- `packages/editor/src/activity/canvas/Canvas.tsx:849`, `<ReactFlow fitView>` with no
  `fitViewOptions`: React Flow fits the start node at its default `maxZoom` of 2. Measured in
  Chromium at 1280×720: canvas 549 px tall, viewport `scale(2)`, nodes 96 px tall on screen,
  each new one 192 px lower. So the second node is already off-screen.

### 2. Fix

Rule: after a click-add, the new node is fully inside the visible canvas. The view moves only
when it has to, by panning; the zoom stays as the author set it.

Change:

1. `addNode` asks the canvas to bring the new node into view (a `reveal` with a "pan only"
   flag, or a `placement.ensureVisible(id)` on `CanvasPlacement`).
2. The canvas waits until React Flow has measured the new node (its `measured` size is not set
   on the next frame; retry a few frames), then, if the node is not fully inside the frame
   with a small margin, calls `setViewport` with the same zoom and the smallest shift. No
   animation, so tests that measure right after placing stay stable.

Checked locally: with this change the new test passes and the other 44 tests of
`e2e/canvas.spec.ts` stay green. Reusing `fitTo` as it is (zoom to 100 %, animated 300 ms)
also makes the new test pass but breaks 6 existing canvas tests that measure nodes right after
placing them, so it is not the change to make.

### 3. Code checklist

- [x] `ActivityEditor.addNode`: request "bring into view" for a click-add
      (`placement.ensureVisible(id)`).
- [x] `Canvas.tsx`: `CanvasPlacement.ensureVisible`, pan-only, after the node is measured (up to
      10 frames), zoom unchanged, 16 px margin, no animation.
- [x] Open question 1 (initial zoom): `fitViewOptions={{ maxZoom: 1 }}` on `<ReactFlow>`.
- [x] `e2e/canvas.spec.ts`: the regression test; the fit-view workaround in "Ctrl+click adds an
      element to the selection" stays (harmless).

### 4. Tests

- Regression: `e2e/canvas.spec.ts` › "a node placed from the palette lands in view (issue #92)":
  at 1280×720, place integer, note, decimal and text; each must be fully inside the canvas.
  Seen failing on `develop` in Chromium (2 of 2): the second node (note) is below the canvas.
  Passes with the pan-only change.
- The full `e2e/canvas.spec.ts` stays green (checked with the pan-only change).
- With the 100 % start and no pan, the regression test still fails (the fourth node is below
  the canvas), so it keeps covering the pan.
- WebKit, Chrome and Edge channels not run here (only Playwright's bundled Chromium is installed
  on this desk); run them in CI.

### 5. Acceptance criteria

- Every node placed by clicking the palette is visible without fitting or panning by hand.
- The view does not move when the new node is already visible; the zoom never changes.
- `pnpm test` and the canvas e2e specs green in Chrome and Safari.

---

## Open questions

None.

## Decisions

- 2026-12-03: approved in conversation (@delcroip).
- 2026-12-03: open question 1 (a new activity opens at 100 % instead of 200 %): recommendation
  accepted, `fitViewOptions={{ maxZoom: 1 }}` in the same PR (@delcroip).
