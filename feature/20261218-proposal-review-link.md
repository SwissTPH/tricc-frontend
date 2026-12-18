# Open a proposal's review from a link

| Field             | Value                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------- |
| **Status**        | Approved (2026-12-18, in conversation)                                                      |
| **RFC**           | [SwissTPH/tricc_platform#20](https://github.com/SwissTPH/tricc_platform/issues/20)          |
| **Branch target** | `feature/proposal-review-link` → `develop` (stacked on `fix/173-proposals-not-live`)        |
| **Scope**         | `@tricc/editor`                                                                             |
| **Related**       | `tricc_platform/feature/20261218-proposal-notifications.md` (RFC tricc_platform#20, the notifications and their `?proposal=` link: the platform part), `feature/20261213-proposed-changes.md` (RFC #141, the review), `fix/20261218-proposals-not-live.md` (#173, the live list it builds on) |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Business description

### The problem

The platform tells owners and editors about a new proposal, and tells its authors when it is
merged, discarded or reviewed. Clicking such a notification, in the bell or in an email, should
land on that proposal's review. The editor only opens a review from its own Proposals list or from
the band shown while proposing; the host application has no way to open one.

### What changes for an author

- A link to a proposal (from the bell, an email) opens the project with that proposal's review
  already open, the same review as from the Proposals list.
- Nothing changes in the Proposals list itself.

### Out of scope

- The notifications, their wording and their link (`tricc_platform`).
- The local app: it has no notifications.

---

## Part II — Technical specification

### 1. Design

- `ProposalsApi` (`packages/editor/src/proposal/context.tsx`) gains `reviewing: string |
  undefined` and `review(id: string | undefined): void`. The state moves from `ProposalsButton`
  (`Proposals.tsx`, a local `useState`) into `ProposalsProvider`; `ProposalsButton` reads and
  sets it there and still renders `ProposalReview`. Without a provider, `review` does nothing.
- A host calls `useProposals().review(id)` from inside the provider once the proposal is listed
  (after the provider's first read, `fix/20261218-proposals-not-live.md`), e.g. the platform's
  `?proposal=<id>` handler and its bell inside a project.
- An unknown id opens the review with its error ("That proposal is not in this project.").

### 2. Validation and errors

None new: the review loads the proposal as before.

### 3. Tests

| Scope | What |
| ----- | ---- |
| Provider (`proposal.test.tsx`) | A component inside the provider calls `review(id)` for a proposal that arrived elsewhere: the review opens with its title and items; Close closes it. |
| Platform | `tricc_platform` e2e (`notifications.spec.ts`): the link opens the project with the review open. |

### 4. Phases

1. `review` / `reviewing` in the provider; `ProposalsButton` on them.

---

## Open questions

None open.

## Decisions

- 2026-12-18: the host opens the review through the provider (`review(id)`) rather than an
  initial id prop, so the bell inside an open project uses the same call. (@delcroip,
  recommendation of RFC tricc_platform#20 "`ProposalsProvider` gains `review(id)`")
