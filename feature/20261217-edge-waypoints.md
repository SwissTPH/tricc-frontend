<!-- rfc: slug=edge-waypoints -->

# Bends on links (edge waypoints)

| Field             | Value                                                         |
| ----------------- | ------------------------------------------------------------- |
| **Status**        | Approved (2026-12-17, in conversation)                        |
| **Branch target** | `feature/edge-waypoints` → `develop`                          |
| **Scope**         | `@tricc/editor`                                               |
| **Related**       | `fix/20261217-answer-edge-double-quotes.md` (same branch)     |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Business description

### The problem

A link is always drawn as a step line between its two ends. Where links cross nodes or each
other, the author cannot route one around them, so large activities are hard to read.

### What changes for an author

- Double-click a link to add a bend where you clicked. The link then runs straight through its
  bends.
- Select the link to see its bends: drag one to move it, double-click one to remove it.
- **Tidy layout** removes every bend in the activity, in the same undo step as the new layout.
- Bends are saved with the project. They are drawing only: conversion ignores them.

### Out of scope

- Moving bends with the nodes when a node or a group is dragged.
- Importing bends from draw.io files.

---

## Part II — Technical specification

### Design

- Storage already exists: `TriccEdge.ui.waypoints` (`EdgeUi`), written by `encodeEdge`, shifted
  by paste in `clipboard.ts`. No format change.
- `canvas/waypoints.ts`: `insertWaypoint` (new bend on the stretch it lengthens least, source
  and target taken at the node centres), `removeWaypoint`, `withWaypoints` (drops an empty
  `ui`), `waypointPath` (straight segments, 8 px rounded corners, label halfway along the
  route), and `EdgeWaypointsContext`.
- `Canvas.tsx`: `onEdgeDoubleClick` adds a bend and selects the link; the provider is set only
  when the viewer may write. Branch edges carry the class `nopan`, so React Flow's
  double-click zoom ignores them.
- `BranchEdge.tsx`: draws `waypointPath` when the edge has bends, else `getSmoothStepPath`.
  When selected, each bend is a `WaypointHandle`; a drag updates a local draft and is written
  once, on release (one undo step).
- `ActivityEditor.tsx` `tidyLayout`: clears `ui.waypoints` on every edge in the layout
  transaction.

### Tests

- `waypoints.test.ts`: insertion order, removal, path and label point, empty `ui` dropped.
- `e2e/canvas.spec.ts`: double-click adds a bend without zooming, drag moves it, double-click
  removes it, Tidy layout clears it.

### Phases

One phase.

---

## Open questions

None.

## Decisions

- 2026-12-17: double-click adds a bend; Tidy layout removes all of them. (in conversation)
