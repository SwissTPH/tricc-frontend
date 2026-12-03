# Searching for a variable name misses the decisions and conditions that use it in CQL

| Field             | Value                                                                                                                                                                                                     |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Implemented                                                                                                                                                                                               |
| **Issue**         | #39                                                                                                                                                                                                       |
| **Branch target** | `fix/87-88-91-39-core-bundle` → `develop`                                                                                                                                                                 |
| **Scope**         | `@tricc/core`, `@tricc/editor`                                                                                                                                                                            |
| **Related**       | `feature/20261014-project-search-and-dictionaries.md` (project search), `feature/20261124-project-search-command-palette.md` (Ctrl+F opens the search); #88 (one list of CQL sites, `projectExpressions`) |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

An author looks for every place a variable is used, for example `age_in_days`, before changing or
renaming it. Neither way of searching finds the decisions and conditions whose CQL uses it:

- **Ctrl+F in the browser** finds nothing on a decision link or rhombus that uses the variable.
  The canvas shows the CQL with each variable replaced by its concept's display ("Age in days"),
  cut to the label length preference, so the variable name is not on screen. CQL held on a node
  (relevance, calculation, expression) is not drawn on the canvas at all. In a large activity
  (over 150 nodes), the parts off screen are not drawn either, so the browser cannot find them.
- **The project search box** lists concepts, processes, activities and nodes whose label, display
  or name match, but it never looks inside CQL. A node that only uses the variable in its
  relevance, calculation or expression, and a decision link whose condition uses it, are not
  listed.

### Who is affected

Every author working with CQL decisions, conditions, relevance and calculations, especially when
checking the impact of changing a variable. Display and search only: the saved project and the
export are correct.

### Expected vs actual

| Expected                                                                                                      | Actual                                                                                     |
| ------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Searching for a variable name lists every node and decision link whose CQL uses it, with a way to jump there. | Only the variable's own concept and node are found; the places that use it in CQL are not. |
| Ctrl+F on the canvas finds the variable in a decision condition.                                              | The condition shows the display label instead, so the browser finds nothing.               |

### How to reproduce

1. In an activity, add an integer question `age_in_days` with a concept whose display is
   "Age in days".
2. Add a decision (rhombus) after it, and give one of its links the condition
   `"age_in_days" < 60`. Give another node the relevance `"age_in_days" >= 60`.
3. Press Ctrl+F and type `age_in_days`: the decision link and the node with the relevance are not
   highlighted (the link reads "Age in days < 60").
4. Type `age_in_days` in the project search box: the results list the concept and the question,
   but not the decision link nor the node with the relevance.

Reproduced on `develop` at `368f5bd`, and again at `410e916`: a project search for a variable that appears only in a
node's relevance or a link condition returns neither.

### Out of scope

- Search and replace (renaming a variable everywhere).
- Searching texts other than CQL (hints, help, rich texts).

---

## Part II — Fix approach

### 1. Root cause

- **Project search.** `searchProject` (`packages/core/src/terminology/project-search.ts:22`) matches a node on its
  label, its concept display and its `name` only (line 59). It never reads the node's expressions and never walks
  `activity.edges`, so a node that uses the variable only in CQL, and a decision link whose `value` uses it, are
  not results. `ProjectSearchResult` (line 13) has no kind for a link at all.
- **Ctrl+F.** Since the command-palette spec (`feature/20261124-project-search-command-palette.md`), the editor
  already takes over Ctrl+F / Cmd+F: `ActivityNavigator.tsx:148-169` opens the project search on the first press
  and lets browser find through only on a second press. So the canvas captions are no longer the main path; the
  project search missing CQL is what the author hits. The link caption (`renderCqlLabels`,
  `editor/src/cql/names.ts:105`) shows displays, and the raw CQL is only in the label's `title` tooltip
  (`activity/canvas/BranchEdge.tsx:81-103`), which browser find does not search; with `onlyRenderVisibleElements`
  above 150 nodes (`Canvas.tsx:853`) off-screen links are not in the DOM anyway. Nothing to fix there once the
  project search finds them.

### 2. Fix

Rule: a project search for text `q` also lists every expression site whose CQL text contains `q` (case ignored):
node expressions as **Nodes** hits (with the field that matched), decision-link conditions as **Links** hits,
activity / intervention applicability as their activity or intervention. The sites come from
`projectExpressions` (`terminology/retrieval.ts:201`), the same list the usage and validation code use (#88).

Change:

- `project-search.ts`: build a `Map` from `projectExpressions(project)` once; for each node, if no label, display
  or name matches, look for a matching site of that node and push the hit with `text` = the expression (trimmed)
  and `field` = the site's field. Add `links: { activityId, activityTitle, edgeId, text }[]` to
  `ProjectSearchResult`, filled from sites with an `edgeId`. Count links under the same `limit`.
- `editor/src/project/ProjectSearch.tsx`: a **Links** group after **Nodes**; picking one calls a new
  `onOpenEdge(activityId, edgeId)` prop. Thread it from `ActivityNavigator` (prop, like `onOpenNode` at line 704)
  to `ProjectWorkspace.openEdge` (line 112), which already focuses an edge.
- A node hit found through CQL shows the field ("relevance: \"age_in_days\" >= 60") so the author sees why it
  matched.

### 3. Code checklist

- [x] `core/src/terminology/project-search.ts`: CQL matches for nodes; `links` for edges; `field` on node hits.
- [x] `core/src/index.ts`: result type exported as before (new fields only).
- [x] `editor/src/project/ProjectSearch.tsx`: Links group, `onOpenEdge`; the empty-state text mentions links.
- [x] `editor/src/project/ActivityNavigator.tsx`, `ProjectWorkspace.tsx`: pass `onOpenEdge` = `openEdge`.
- [x] `feature/20261014-project-search-and-dictionaries.md` §1: say the search also reads CQL (Related row).

### 4. Tests

- New `packages/core/src/terminology/project-search-cql.test.ts`: a question `age_in_days`, a note with relevance
  `"age_in_days" >= 60`, a rhombus link with condition `"age_in_days" < 60`. Searching `age_in_days` must list
  the note among the nodes and the link under `links`. Seen failing on `develop` (`410e916`): nodes are `['q']`
  only; `links` is undefined.
- Playwright (`e2e/`): Ctrl+F, type the variable, the Links group lists the condition, picking it selects the
  link in the activity editor.

### 5. Acceptance criteria

- Searching a variable name lists every node and decision link whose CQL uses it, and picking one opens it.
- Searches that matched before return the same hits, in the same order, before the new ones.

---

## Open questions

None.

---

## Decisions

- 2026-12-03: reproduced on `develop` `410e916` with a Vitest case; the Ctrl+F takeover already exists, so the fix
  is in the project search (bug-analysis desk session).
- 2026-12-03: approved in conversation (@delcroip).
- 2026-12-03: Open questions 1–3, recommendations accepted: a fix (spec §1 of
  `feature/20261014-project-search-and-dictionaries.md` updated in the same PR); the Ctrl+F takeover is kept
  unchanged; plain substring matching.
- 2026-12-03: built on #88 — the hits come from the shared `projectExpressions` (same branch). Node hits found only
  through CQL follow the label / name / display hits, so earlier searches keep their order (acceptance
  criterion 2). Links are capped by the same `limit`, counted on their own.
- 2026-12-03: an intervention whose applicability matches is not listed: the search has no Interventions group,
  and adding one is a new capability, not this fix (bug-fix session).
