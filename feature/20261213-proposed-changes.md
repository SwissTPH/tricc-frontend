# Proposed changes — edit as a proposal, review the differences, merge

| Field             | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status** | Approved (2026-12-13, RFC #141) |
| **RFC** | [#141](https://github.com/SwissTPH/tricc-frontend/issues/141) |
| **Branch target** | `feature/proposed-changes` → `develop`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **Packages**      | `@tricc/core`, `@tricc/editor`, `@tricc/adapters-local`, `apps/local`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Related**       | #140 (element keys and element changes, built first; a merge writes an audit entry), #142 (who may merge; the building blocks are here), #133 (Assistant foundation: an assistant run becomes a proposal, its review overlay this review, Open question 1), SwissTPH/tricc_platform#1 (MCP edits land as proposals), `20260825-assisted-authoring.md` (never auto-apply), `20261021-discussions.md` (a separate Yjs document), `20261013-hosting-groundwork.md` (`join`: a proposal is a server document on the platform), `20261015-git-host-import-and-pull-requests.md` |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Business description

### The problem

Every change lands directly in the guideline. That is right for the author at the keyboard, and
wrong for a change that should be looked at before it counts: a reviewer who wants to show a fix
rather than describe it, a bulk update of many concepts, a change suggested by an AI assistant,
or any change to a guideline whose team wants a second pair of eyes. Today there is nowhere to
make such a change aside, and nowhere to review it.

### What changes for an author

- **Propose mode.** Next to Edit and View, the top bar offers **Propose**. The author names the
  proposal (a short tag and a title) or picks an open one, and edits as usual. The guideline
  everyone else sees does not change. A band says "Proposing: <title>". Switching back to Edit
  or to another proposal is one click; nothing is lost.
- **Proposals** in the top bar shows how many are open. A proposal shows its title, its
  explanation, who worked on it (people, or an assistant and its model), and when.
- **Review** lists every element the proposal adds, changes or removes (questions, answers,
  links, concepts, decision tables, logic entries, interventions, project settings), grouped by
  activity, dictionary, table and library. Layout changes are folded away.
- Picking an item shows it **side by side**: the guideline as it is now, and with the proposal.
- If someone changed the same element in the guideline since the proposal started, the item is a
  **conflict**: the review shows both values and the reviewer picks one.
- **Merge** applies the proposal in one step (one Undo takes it back) and records it in the audit
  log with the proposal's authors, the person who merged and a note. **Discard** closes it
  without changes. Closed proposals can be deleted.
- Proposals are saved with the project (a `proposals/` folder), so a repository or an export
  carries them. **Download** and **Import** pass one to a colleague as a file, and a branch of
  the project's git repository can be opened as a proposal and reviewed the same way.
- The review warns about problems the proposal would add to the guideline (the same checker as
  the issue list) before Merge.
- Nothing in a proposal reaches the guideline without someone pressing Merge.

### Out of scope

- Who may merge and how many approvals it needs (#142). Here anyone who can edit
  the guideline can merge.
- Accepting only some items of a proposal (phase 3).
- Assistant connections: a local bridge for MCP clients and the platform assistant each get
  their own RFC (phases 4 and 5 below); #133 covers the in-app assistant.

---

## Part II — Technical specification

### 1. A proposal is a branch document

```ts
interface Proposal {
  id: string; // p-<base36>
  tag: string; // short, unique among open proposals
  title: string;
  summary?: string;
  authors: {
    kind: "person" | "assistant";
    id: string;
    name: string;
    model?: string;
  }[];
  createdAt: string;
  updatedAt: string;
  /** Base64 of Y.encodeStateVector of the main document when the proposal was forked. */
  base: string;
  status: "open" | "merged" | "discarded";
  /** Set on merge: the audit entry it wrote. */
  merged?: { at: string; by: Proposal["authors"][number]; auditEntry: string };
  /** Reviews, used by #142; recorded from phase 2, enforced there. */
  reviews?: {
    by: Proposal["authors"][number];
    at: string;
    verdict: "approve" | "changes";
    note?: string;
  }[];
}
```

- `forkProposal(main, meta)` (`packages/core/src/proposal/branch.ts`): a new `Y.Doc` with
  `gc: false`, `Y.applyUpdate(main.encodeState())`, `ProjectDocument.fromDoc` (as
  `connectedPair` in `document/document.test.ts`). Its own undo; nothing syncs back.
- The proposal's content is its Yjs state, not a list of operations and not a text patch: the
  branch keeps every editor feature (undo, collaboration, validation) for free.
- The **base snapshot** is kept beside it (`Y.snapshot` of main at fork, or its encoded state),
  so the three-way comparison (§3) has the common ancestor.
- Editing in propose mode is ordinary `transact` on the branch document. Each person who edits
  it is added to `authors` (the audit recorder of #140 is not attached to a branch:
  nothing is logged until the merge).

### 2. What a proposal changes

`proposalChanges(base, proposal)` = `elementChanges(elementsOf(base), elementsOf(proposal))` from
#140 §1. The same function compares main with a proposal, or two proposals (each
rebased on main first, §3).

### 3. Three-way merge (`packages/core/src/proposal/merge.ts`)

For each key in `proposalChanges(base, proposal)`, with `b` = base value, `m` = current main
value, `p` = proposal value:

| Case                  | Result                        |
| --------------------- | ----------------------------- |
| `m == b`              | take `p`                      |
| `m == p`              | nothing to do                 |
| `m != b` and `m != p` | **conflict**: pick `m` or `p` |

Layout keys (`…#layout`) never conflict: the proposal's layout is taken when main's is unchanged,
otherwise main's is kept without asking, so moving boxes does not bury real conflicts.

- `planMerge(main, proposal)` → `{ items: MergeItem[], conflicts, addedIssues }`. `addedIssues`:
  `validateProject` on a preview (a fork of main with the plan applied) minus the issues of
  main, matched by rule and location.
- `applyMerge(main, plan, choices, { by, note })`: `main.undo.breakGesture()`, one
  `main.transact` that writes each element value through `Mutations` (`addNode`, `updateNode`,
  `removeNode`, `addEdge`, …, `upsertConcept`, `setDecisionTable`, `setLibraryEntry`,
  `updateIntervention`, `setMeta`, …), `breakGesture()`. One undo step. Then one audit entry
  with `proposal` set (#140 §3) and the status `merged`.
- Element writes are ordered so they hold: code systems and concepts, then activities, then
  nodes, then edges; removals in reverse.
- `rebase(proposal, main)`: a new branch from current main with the proposal's chosen values
  applied; used before comparing two proposals and offered when conflicts pile up.
- `mergeAllowed(proposal, policy, actor)` is a pure function returning `{ ok } | { ok: false,
reason }`. In this RFC it checks `project.write` only; #142 fills in the policy.

### 4. Storing (`ProposalStore`, `packages/core/src/proposal/port.ts`)

```ts
interface ProposalStore {
  list(ref: ProjectRef): Promise<Proposal[]>;
  load(
    ref: ProjectRef,
    id: string,
  ): Promise<{ proposal: Proposal; state: Uint8Array; base: Uint8Array }>;
  save(ref: ProjectRef, proposal: Proposal, state?: Uint8Array): Promise<void>;
  remove(ref: ProjectRef, id: string): Promise<void>;
}
```

- `MemoryProposals` (core, tests and editor default); `BrowserProposals` (`adapters-local`,
  IndexedDB `tricc-proposals` with `idb`, like `BrowserStoragePersistence`; the branch's edits
  persist like the main edit log).
- Platform: a proposal is a second server document joined like the main one, so several people
  can work on it live and others can review it. Spec in `tricc_platform`, linked here.
- **Project files.** Each proposal is `proposals/<tag>.proposal.json` (`PATHS.proposals`,
  `codec.ts`): the metadata and its element changes (`elementChanges` of base → proposal, bytes
  as base64). The `before` of each change is the base value, so the file alone is enough for §3
  without any Yjs state. `writeProject` writes them like `discussions/`; `tricc_oo` ignores the
  folder. The live branch state (Yjs, for undo and collaboration) is kept by the store; the file
  is rewritten from it on save. Opening a project rebuilds each open branch from current main and
  its file.
- **Delete.** A closed proposal can be deleted, or all merged and discarded ones at once; the
  file is removed on the next save. The audit entry of a merge stays.
- **Git branches.** `proposalFromFiles(baseFiles, branchFiles, meta)` reads two file sets
  (`readProject`) and gives a proposal: a git branch or pull request (fetched with the existing
  repository tools, `20261015-git-host-import-and-pull-requests.md`) is reviewed and merged here
  with the same three-way check, and the merge is audited.
- Import/Download move one proposal file between people who do not share a repository.

### 5. Editor (`packages/editor/src/proposal/`)

- `ProposalsProvider({ store })`, `useProposals()`, `useActiveDocument()`: the document the
  editor shows (main or the active branch). `OpenProjectProvider` takes the active document, so
  every view works unchanged in propose mode.
- `ModeSwitch` gains **Propose** (`project.write`); `ProposalBand` shows the active proposal and
  a way back to Edit.
- `ProposalsButton` (open count) → `ProposalsDialog` (list, Import, New proposal).
- `ProposalReview`: items grouped by activity / dictionary / table / library / project, layout
  folded; `SideBySide` (`lineDiff`, `sideBySide` in `core/src/changes/line-diff.ts`: LCS after
  trimming the common prefix and suffix, "all removed, all added" above 4 000 × 4 000 lines) of
  the element values; conflicts with a pick; added issues; Merge (with a note) / Discard /
  Download. The History panel of #140 reuses `SideBySide`.
- Styles `tricc-proposal-*` in `packages/editor/styles.css`. Mounted in `apps/local/src/App.tsx`
  next to `DiscussionsButton`.

### 6. Validation and errors

- Import: an unreadable file, an unknown element key or a value that fails the format schema →
  refused with the reason; nothing stored.
- Merge: refused while a conflict has no choice; re-planned against main just before applying.
- An element write that throws during `applyMerge` aborts before the transaction (writes are
  checked on the preview first).

### 7. Tests

- Branch: editing a branch leaves main unchanged; authors collected.
- Merge: the three cases of §3 per element kind; conflict detection after a main edit; one undo
  step removes the merge; one audit entry with `proposal` and the merger; added issues listed.
- Rebase and proposal vs proposal comparison.
- Codec: round trip with an image; a bad key refused.
- `lineDiff`: insert, delete, change, empty sides, the size fallback.
- Editor: propose mode edits the branch only; the review lists items and conflicts; Merge
  updates the project and Undo removes it; Discard; Import/Download.

### 8. Phases

1. Core: branch, `proposalChanges`, three-way merge, store, codec; tests. (Needs #140
   phase 1.)
2. Editor: propose mode, proposals list, review with the item list and side-by-side values,
   Merge / Discard / Import / Download; `BrowserProposals`.
3. Partial merge (pick items; items changed in the same transaction are grouped); the activity
   canvas diff (nodes and links coloured added / changed / removed) for one selected item;
   `proposalFromFiles` for git branches and pull requests.
4. Local assistant bridge (own RFC): a local MCP server process that the open app connects to by
   websocket, so MCP clients (Claude Code, Claude Desktop) can read the project and write a
   proposal through allowlisted `Mutations`. This answers why #25 was dropped: the browser
   connects out to the process, so the process never needs the browser's storage.
5. Platform assistant (own RFC): server-side, proposals are already server documents.

---

## Open questions

None.

## Decisions

- 2026-12-13: Fit with #133: #133's `ChangeSet` stays the assistant's input (allowlisted
  operations); staging creates a proposal, its review overlay is this review and its commit this
  merge. Provenance is kept at the proposal level: the assistant and model are proposal authors
  and are copied into the merge's audit entry (§1, §3). (@delcroip)
- 2026-12-13: Proposals are project files, `proposals/<tag>.proposal.json`, ignored by
  `tricc_oo`, so they travel with git; a git branch or pull request can be turned into a proposal
  to review it here (§4, phase 3). (@delcroip)
- 2026-12-13: Several proposals may be open on the same element; the second merge sees the first
  as a main change. Layout-only differences never make a conflict (§3). (@delcroip)
- 2026-12-13: Merged and discarded proposals are kept with their status, and can be deleted one
  by one or all closed ones at once; the audit entry stays the permanent record (§4, §5).
  (@delcroip)
