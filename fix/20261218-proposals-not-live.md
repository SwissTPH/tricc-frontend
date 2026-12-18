# Proposals made by someone else only appear after a page reload

| Field             | Value                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------- |
| **Status**        | Approved (2026-12-18, in conversation)                                                        |
| **Branch target** | `fix/173-proposals-not-live` → `develop`                                                      |
| **Scope**         | `@tricc/editor` (proposal provider, `ProposalFilesPort`), platform `apps/web`, `services/server` (cross-repo) |
| **Issue**         | #173                                                                                          |
| **Related**       | `feature/20261213-proposed-changes.md` (RFC #141), `tricc_platform/fix/20261218-proposals-live.md` (the platform part: the `proposals` event and the web app's `subscribe`), `tricc_platform/feature/20261218-mcp-server.md` (assistant proposals), `tricc_platform/feature/20261218-notifications.md` (the `/api/events` stream) |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

On the hosted platform, while a project is open, a proposal saved by someone else (an assistant
through MCP, or another person) does not show up:

- the Proposals button keeps its old count (no "(1)");
- opening the Proposals list still does not show it;
- only a page reload shows it.

The same goes for changes to a proposal that is already listed: new edits an assistant adds to it,
a merge or discard done by someone else, or a proposal withdrawn by the assistant. These can stay
stale even after a reload.

### Who is affected

Everyone reviewing proposals on the hosted platform, mostly owners and editors who review an
assistant's work while it runs. The local app is not affected in practice (one person, one browser).

### Expected vs actual

| Expected | Actual |
| -------- | ------ |
| A new proposal appears in the list and the count within seconds, without a reload. | It appears only after a reload. |
| Opening the Proposals list shows what the server has now. | It shows what was loaded when the project was opened. |
| A proposal changed, merged, discarded or withdrawn elsewhere shows its new state. | The old state stays, in some cases even after a reload. |

### How to reproduce

1. Open a project on the platform (e.g. dt-test) as its owner, MCP mode `propose`.
2. From an MCP client, make any edit (e.g. `set_designation`) without a `proposal` tag; it returns
   a new proposal tag.
3. In the open editor: the Proposals count does not change; open the list: the proposal is not
   there.
4. Reload: it is there.
5. Withdraw it from MCP (`withdraw_proposal`) and reload: it is still listed.

Steps 1–4 as reported by a user; step 5 follows from the code and is not yet confirmed. Code read
at platform `main` 4791267 and tricc-frontend `develop` 7507271.

### Out of scope

- Being told about a new proposal (bell, email): a missing feature, proposed in a separate RFC on
  `tricc_platform`.
- Live co-editing of one proposal's branch by two people.

---

## Part II — Fix approach

Code read at `develop` dad9319.

### 1. Root cause

- `ProposalsProvider` (`packages/editor/src/proposal/context.tsx`) reads the proposal files
  (`ProposalFilesPort.read`) once, in the effect that runs when the project opens. Nothing reads
  them again: `refresh()` lists the browser store only (`ProposalStore.list`, `BrowserProposals` on
  the platform), and the Proposals button (`ProposalsButton`, `Proposals.tsx`) only opens the
  panel. A file saved later by someone else never reaches the store, so neither the count nor the
  list shows it until the page is loaded again.
- In that one read, a proposal whose id is already in the browser store is skipped
  (`if (stored.has(proposal.id)) continue`). A newer file (more edits from an assistant, a merge or
  discard elsewhere) never replaces the stored copy, and a stored proposal whose file is gone is
  never dropped. `BrowserProposals` is IndexedDB, so this survives a reload: step 5 of the
  reproduction.
- Nothing tells the editor that a file changed: the port has no way to say so.

### 2. Fix

Rules, for a provider with a `ProposalFilesPort`:

1. **When** — the provider reads the files again (`sync()`) when the project opens, when the
   Proposals list opens, when the tab gets the focus back (`focus`, `visibilitychange` to visible),
   and when the port says they changed. `ProposalFilesPort` (in `@tricc/editor`, not `@tricc/core`
   as the issue guessed) gains an optional `subscribe(ref, onChange): () => void`; the platform
   implements it with its `proposals` event (`tricc_platform/fix/20261218-proposals-live.md`). One
   read runs at a time; a request during a read causes one more read after it.
2. **New** — a file whose proposal is not in the store joins it (as before).
3. **Newer** — a file whose `updatedAt` is later than the stored copy's replaces it: the stored
   branch state is dropped (`ProposalStore.remove` then `save`), the branch is rebuilt from the
   file when next loaded (`branchFromSource`), and an open review loads it again. If it is the
   proposal being edited here, the editor switches to the rebuilt branch, or back to the guideline
   when it is no longer open.
4. **Unsaved here** — when this browser has branch edits not yet handed to the file (an edit
   waiting for the save delay, a write in flight, or a write that failed), the file never replaces
   or drops them. If the file is newer, the proposal is listed in `changedElsewhere` and the list
   says "Changed elsewhere … Reload it"; `reload(id)` cancels the pending save and takes the file.
   (Open question 1.)
5. **Gone** — a stored proposal without a file, and without unsaved edits here, is dropped from
   the store (withdrawn or deleted elsewhere).
6. A failed read changes nothing (offline: keep what the browser has). A failed save of the open
   branch keeps the edits marked unsaved instead of an unhandled rejection.

### 3. Code checklist

- [ ] `context.tsx`: `ProposalFilesPort.subscribe?`; `ProposalsApi.sync`, `changedElsewhere`,
      `reload`; `sync` / `readFiles` / `replace` / `drop` replace the one-time effect; `dirty`
      and `writing` track unsaved edits (`persist` and `remove` count as writes).
- [ ] `Proposals.tsx`: the Proposals button calls `sync()` as the list opens; a row in
      `changedElsewhere` shows the note and Reload it (`proposal-changed-elsewhere`,
      `proposal-reload`).
- [ ] Platform: `apiProposalFiles.subscribe` on the `proposals` event
      (`tricc_platform/fix/20261218-proposals-live.md`).

### 4. Tests

`packages/editor/src/proposal/proposal.test.tsx`, "proposals saved elsewhere (bug #173)", with a
port whose files others write to (`LiveFiles`):

- a file added after the project opened shows on list open (count "(1)"); renamed elsewhere, it
  shows on focus; discarded elsewhere, on `subscribe`; removed elsewhere, it is gone from the list
  and the store. Fails on `develop` (the list stays empty).
- edits here that could not be written are kept when the file changes elsewhere, the row says
  "Changed elsewhere", Reload it takes the file and the band shows its title. Fails on `develop`.

### 5. Acceptance criteria

- On the platform, a proposal saved by an assistant shows in the open editor's count within
  seconds, without a reload; opening the list shows what the server has.
- A proposal merged, discarded, changed or withdrawn elsewhere shows its new state (or goes), also
  after a reload.
- Unsaved edits made in this browser are never thrown away without the person's Reload.

---

## Open questions

None open (see Decisions).

## Decisions

- 2026-12-18: both mechanisms: the editor re-reads the server's proposals when the list opens and
  when the tab regains focus (every host); the platform pushes a `proposals` event on
  `/api/events` when a proposal is saved or deleted. (@delcroip)
- 2026-12-18: open question 1 taken as recommended: a newer file wins unless this browser has
  unsaved branch edits on that proposal; then they are kept and the list says "Changed
  elsewhere" with Reload it. (@delcroip, recommendation)
- 2026-12-18: open question 2 taken as recommended: the platform pushes to everyone connected with
  `project.read` on the project. (@delcroip, recommendation)
