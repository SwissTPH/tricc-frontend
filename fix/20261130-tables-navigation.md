# An open decision table cannot be left from the breadcrumbs or the Tables tab

| Field             | Value                                                                         |
| ----------------- | ----------------------------------------------------------------------------- |
| **Status**        | Implemented                                                                   |
| **Approved**      | 2026-11-30, in conversation                                                   |
| **Branch target** | `fix/tables-navigation` → `develop`                                           |
| **Scope**         | `@tricc/editor`                                                               |
| **Related**       | `feature/20261120-decision-table-editor.md`, `feature/20261014-navigation.md` |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

With a decision table open, the breadcrumbs read `Project › Decision tables › <table>` as one
piece of text: "Decision tables" cannot be clicked. Clicking the **Tables** tab in the navigator
leaves the table open, while clicking the **Activities** tab goes back to the activity list.
The only way back to the list is the table's own back button.

### Who is affected

Every author working on decision tables.

### Expected vs actual

| Expected                                                                   | Actual                                        |
| -------------------------------------------------------------------------- | --------------------------------------------- |
| "Decision tables" in the breadcrumbs is a link back to the list of tables. | It is plain text, together with the table id. |
| The Tables tab shows the list of tables, as the Activities tab does.       | The open table stays on screen.               |

### How to reproduce

1. Open a project with a decision table; open the Tables tab and click the table.
2. Click "Decision tables" in the breadcrumbs: nothing happens.
3. Click the Tables tab: the table stays open.

### Out of scope

- The `quantity` column type with units (`feature/20261127-decision-table-quantities.md`):
  approved but not built yet; a feature, not this fix.
- The same parent crumb for a concept open in the data dictionary.

---

## Part II — Fix approach

### 1. Root cause

- `project/Breadcrumbs.tsx`: the `extra` prop is a single string, shown as a `<span>`.
  `ProjectWorkspace` passes `Decision tables › <id>` in it, so the list has no crumb of its own.
- `project/ProjectWorkspace.tsx`, `showView`: `if (view !== 'tables') setTableId(undefined)`
  keeps the open table when the view asked for is the tables view itself, which is what the
  Tables tab (and the "Go to tables" command) ask for.

### 2. Fix

- `Breadcrumbs` `extra` takes a string or a list of crumbs `{ label, onClick?, testId? }`; every
  crumb but the last one is a button. With a table open, the workspace passes
  `[Decision tables (back to the list), <table id>]`.
- Showing a view from the navigator or a command always shows its list: `showView` clears the
  open table for every view.

### 3. Code checklist

- [x] `project/Breadcrumbs.tsx`: `extra` as a string or a list of crumbs.
- [x] `project/ProjectWorkspace.tsx`: the tables crumb list; `showView` clears `tableId` always.

### 4. Tests

- `project/ProjectWorkspace.test.tsx`: open a table, click the "Decision tables" crumb → the
  list; open it again, click the Tables tab → the list.

### 5. Acceptance criteria

- With a table open, the breadcrumbs show "Decision tables" as a link and the table id as the
  current page; the link shows the list.
- The Tables tab always shows the list.

---

## Open questions

None.
