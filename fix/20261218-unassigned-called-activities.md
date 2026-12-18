<!-- fix: slug=unassigned-called-activities -->

# Activities a segment calls are listed as unassigned

| Field             | Value                                                         |
| ----------------- | ------------------------------------------------------------- |
| **Status**        | Approved (2026-12-18, in conversation)                        |
| **Branch target** | `fix/unassigned-called-activities` → `develop`                |
| **Scope**         | `@tricc/core`, `@tricc/editor`                                |
| **Related**       | —                                                             |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

The project overview lists, under "Unassigned activities", activities that a segment calls. For
example, HIV ART Treatment appears there although the HIV Medication segment calls it. The
"Not on any intervention" count in the project info counts them too.

### Who is affected

Every project whose segments (process activities) call normal activities, which is the usual
shape: only the segment is listed on the intervention.

### Expected vs actual

- Expected: an activity is unassigned only when no intervention lists it and no activity calls
  it. Validation (`activity.unassigned`) already works this way.
- Actual: the overview only looks at the activities each intervention lists.

### How to reproduce

1. List a segment on an intervention, and have it call a normal activity.
2. Open the project overview: the called activity is under "Unassigned activities".

### Out of scope

Whether the calling segment is itself reachable: an activity called by an unassigned segment is
not listed, the segment is.

---

## Part II — Fix approach

### 1. Root cause

`InterventionTable` and `ProjectInfo` computed "unassigned" from `activityUsage`, which only reads
intervention lists. `validateInterventions` had its own, correct rule.

### 2. Fix

One rule in core, `unassignedActivities(project)` (`model/activity-kind.ts`): not listed by an
intervention, not called by any activity (`calledActivities`: segment calls, `goto` and block
nodes), and not a building block. Validation, the table and the info count all use it. Building
blocks leave the unassigned group as well, as validation already did; an unused one is still
reported by validation.

### 3. Code checklist

- `packages/core/src/model/activity-kind.ts`: `unassignedActivities`.
- `packages/core/src/validate/project.ts`: use it.
- `packages/editor/src/project/InterventionTable.tsx`, `Overview.tsx`: use it; `ProjectInfo` drops
  its `usage` prop.

### 4. Tests

- `integration.test.tsx`: an activity a listed segment calls is not under unassigned, and the
  info count is hidden.
- Existing `validate.test.ts` case keeps covering the validation rule.

### 5. Acceptance criteria

- HIV ART Treatment no longer shows under "Unassigned activities" in the global project.
- Validation reports the same activities the overview lists.

## Open questions

None.
