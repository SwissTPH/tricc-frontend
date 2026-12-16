# Organisations and sharing: the library side (contributor role, people, Sharing, profile)

| Field             | Value |
| ----------------- | ----- |
| **Status**        | Approved (2026-12-16, RFC SwissTPH/tricc_platform#4); implemented on `feature/organisations-sharing`, not merged |
| **Branch target** | `feature/organisations-sharing` → `develop` |
| **Packages**      | `@tricc/core`, `@tricc/editor`, `apps/local` |
| **Related**       | Platform spec: `../../tricc_platform/feature/20261216-organisations-sharing.md` (roles, Keycloak, API; this file mirrors its §4 and §6). `../../tricc_platform/feature/20261028-hosted-platform.md` §7 (discussions written by the server). `20261021-discussions.md` (the discussion model and `DiscussionPort`). `20260825-guided-authoring.md` §2, §9 (authoring roles; translation). Proposals: `feature/20261213-proposed-changes.md` on the proposals branches. |
| **Cross-repo**    | The platform implements `SharingPort` and a hosted `DiscussionPort` over its API, and seeds the profile preferences from its account. |

---

## Part I — Business description

On the platform, people have roles on a project: viewer, reviewer, **contributor**, editor and
owner. A contributor suggests changes, translations included, as **proposals** that an editor
reviews and merges; they never change the guideline directly. Translators who work in TRICC are
contributors. Large translation work still goes out as `.po` files (guided-authoring §9).

In a discussion, typing `@` offers the project's people and the members of its organisation. A
person who is not there is named with **Add external person**: a dialog over the comment being
written, so the draft is kept. No email is sent until an owner or an organisation admin validates
them in Project settings → **Sharing**, which also shows who has access and their role. A
discussion can be assigned to one person, including a pending one.

A person's profile (Clinician, IT / technical, Terminology) suggests how the editor opens: a
clinician sees CQL in its readable version with the code folded. It never gives or removes a
right.

The local app has no accounts and no sharing: none of these controls appear there, except the
profile and the CQL view in Preferences.

## Part II — Technical specification

### 1. Capabilities (`@tricc/core`)

- `CAPABILITIES` gains `proposal.write`: start, edit and save a proposal. `ALL_CAPABILITIES`
  (local) has it; `REVIEW_CAPABILITIES` (Viewing) does not.
- `canPropose(caps)` and `branchCapabilities(caps)` (`proposal/policy.ts`). A branch never changes
  the guideline, so inside it `proposal.write` grants `project.write` and `terminology.write`. The
  proposals provider builds branch documents with `branchCapabilities`.
- `mergeAllowed` still needs `project.write`.

### 2. Runtime injection (hosted-platform §7)

- `TriccRuntimeConfig.discussion?: (runtime) => DiscussionPort`; default `LocalDiscussions`.
- `TriccRuntimeConfig.sharing?: SharingPort`, exposed as `runtime.sharing`.
- `ProjectDocument.fromDoc(doc, opts, discussionDoc?)`: the hosted app passes the discussion
  document it syncs over a second, read-only connection; `destroy` leaves it open.

### 3. `SharingPort` (`packages/core/src/ports/sharing.ts`)

`SharingRole`, `SharedPerson` (`id` is a user id or `pending:<uuid>`; `source` is `member`,
`organisation`, `pending` or `directory`), `ProjectSharing` (`organisation?`, `orgAccess`,
`members`, `pending`, `canShare`, `canValidateOrg`) and the port: `get`, `people`, `addPending`,
`validate` (returns the invitation link), `refuse`, `setOrgAccess`, `setRole`, `remove`. Labels in
`SHARING_ROLE_LABELS`; `ORG_ACCESS_ROLES` never includes owner. `@tricc/core/testing` has
`MemorySharing` and `testSharingPort`.

Tags keep the form `@[Name](user:<id>)`; a pending person is `@[Name](user:pending:<uuid>)`, which
the comment parser and the attention rules already read.

### 4. Editor (`@tricc/editor`)

- `useCanWrite()` is true inside a proposal branch with `proposal.write`; `useCanPropose()` gates
  New proposal, Import, Edit proposal and Delete. Merging asks for `project.write`.
- `discussion/People.tsx`: the `@` picker in the discussion composer (`useMentions`), the
  `AssigneeControl` and `AddPersonDialog`. Shown when `runtime.discussion.people` and
  `runtime.sharing` are both present.
- `project/SharingSettings.tsx`: the Sharing section of Project settings, only with a sharing
  port; read-only without `canShare`.
- `preferences/ProfileFields.tsx`: profile checkboxes and the CQL view, for any Preferences page
  (used by `apps/local`, reusable by the platform).

### 5. Preferences

`EditorPreferences` gains `cqlView: 'readable' | 'both'` (default `both`) and `authoringRoles`
(`clinical`, `technical`, `terminology`). `cqlViewFor(roles)` gives `readable` to a clinician only;
picking a profile sets the view, and a view picked afterwards wins. `CqlEditor` opens on the
readable side with the code folded when `cqlView` is `readable`; read mode always does.

### 6. Tests

- `packages/core/src/organisations-sharing.test.ts`: `testSharingPort(MemorySharing)`,
  `proposal.write` and branch capabilities, runtime injection, `fromDoc` with a synced discussion
  document, pending tags, profile preferences.
- `packages/editor/src/discussion/people.test.tsx`: the `@` picker, Add external person keeping the
  draft, the assignee, Sharing settings, `useCanWrite` in a branch.
- `packages/editor/src/cql/editor.test.tsx`: opening on the readable side with `cqlView`.
