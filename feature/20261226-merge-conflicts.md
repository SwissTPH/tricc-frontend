# Merge changes: show only the conflicts, and resolve a conflict in place

| Field | Value |
| --- | --- |
| **Status** | Approved (2026-12-26, in conversation) |
| **Issue** | #188 |
| **Branch target** | `feature/merge-conflicts` → `develop` |
| **Scope** | `@tricc/editor` (`proposal/Proposals.tsx` `ProposalReview`, `proposal/context.tsx`), `@tricc/core` (merge planning, only if needed) |
| **Related** | RFC #167 (proposal review in three tabs), `feature/20261213-proposed-changes.md` |

## Part I — Business description

### The problem
Reviewing a large proposal, the Changes tab lists every added, changed and removed element. The few conflicts (an element changed both in the guideline and in the proposal) are hard to find among them, and resolving one only offers "keep the guideline" or "keep the proposal": a reviewer who needs a bit of both has to discard, edit and re-propose.

### What changes for an author
- **Display only conflicts:** a checkbox above the list of changes. Ticked, the list shows only the conflicts (and the groups that hold them), with the count; unticked, everything as today. It is ticked automatically when the review opens on a conflict waiting for a choice.
- **Resolve in place**, for a conflict, next to the two choices:
  - **Edit the proposal's value:** the proposal side of the side-by-side view becomes editable for what it shows (a text, a label, an expression, an option list). Saving writes the change into the proposal itself; the merge plan is recomputed and the conflict disappears when the proposal now matches, or becomes a plain change.
  - **Open in the proposal:** jumps to the element in the proposal (the activity canvas with the node or link selected, or the concept), in proposal editing mode, with a way back to the review where it was left.
- Both edit the proposal, never the guideline directly: the merge still goes through the review.

### Out of scope
Three-way merging of long texts line by line; editing the guideline side.

## Part II — Technical specification
- `ProposalReview`: `const [onlyConflicts, setOnlyConflicts] = useState(...)`; filter `groups` / items by `item.state === 'conflict'` (the layout sub-list too); count in the checkbox label; `data-testid="review-only-conflicts"`.
- Inline edit: for a conflict item whose change is a scalar or a known field (title, label, expression, options), the proposal side of `SideBySide` gets an edit mode writing to `branch.document` through the proposal's normal mutations (so it is recorded in the proposal like any edit). `branchVersion` already re-plans on branch edits.
- Open in the proposal: switch the open document to the proposal branch (as the proposals panel does), select the element (`activityOf(item.key)`, `elementIdOf(item.key)`), and remember the review (`id`, selected item, filter) to return to it.
- Read-only proposals (not editable by the reviewer, closed): the two actions are hidden.

### Tests
- Unit: the filter shows only conflicts and their groups, and the count; an inline edit that makes the proposal equal to the guideline removes the conflict from the plan; an edit that differs turns it into a plain change; the actions are hidden on a read-only proposal.
- E2E: a proposal with a conflict among other changes: tick the filter, edit the proposal's label in place, merge; and "Open in the proposal" then back.

## Decisions

Taken while implementing, on points the RFC left open (to confirm in review):

- 2026-12-26: saving an inline edit also moves that element's base in the proposal to the
  guideline's value now (`resolveInProposal` in `@tricc/core`, `ProposalsApi.resolve`): the
  proposal then reads "from the guideline as it is, to this". Equal to the guideline, the element
  leaves the plan; different, it is a plain change (`take`) merged as edited. Without this a
  different value would stay a conflict.
- 2026-12-26: the editable parts are the element's title, name, label, display, definition, text,
  hint, help, link condition, the CQL of relevance / calculation / expression / constraint, the
  constraint message (default language), each option's label and a concept's designations; a
  plain-text element (a library entry) is one text. An empty text removes the part. Nothing
  editable (a picture, the project id): only "Open in the proposal".
- 2026-12-26: "Open in the proposal" is offered for nodes, links, activities (groups and notes open
  their activity), concepts, dictionaries, decision tables and interventions. The band then has
  **Back to the review**: the review comes back with its tab, filter and selected item, in the mode
  it was opened from (the guideline, or the proposal). An edit made on the canvas does not move
  the base: the item stays a conflict unless it now equals the guideline.
- 2026-12-26: the checkbox is always shown, with the count of conflicts (decided or not); ticked
  with nothing to show, the list says "No conflicts left.".
