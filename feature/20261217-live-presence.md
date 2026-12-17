# Live presence — see where other people are pointing and what they have selected

| Field             | Value                                                                                          |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| **Status** | Implemented (not merged) — approved 2026-12-17, RFC #157; phases 1–4 on `feature/live-presence` here and in `tricc_platform` |
| **RFC** | [#157](https://github.com/SwissTPH/tricc-frontend/issues/157) |
| **Branch target** | `feature/live-presence` → `develop`                                                            |
| **Scope**         | `@tricc/core` (collaboration port), `@tricc/editor` (canvas, CQL editor), adapters; `tricc_platform` `apps/web` (cross-repo) |
| **Related**       | `20261021-hosted-platform.md` (live collaboration through Hocuspocus); mirror: `tricc_platform/feature/20261217-live-presence.md` (`apps/web`) |

---

## Part I — Business description

### The problem

When several people edit the same project on the hosted platform, each of them sees the others'
changes appear, and the header lists who is connected. They cannot see **where** the others are
working: which activity they have open, where their mouse is, or which element or expression
they are about to change. On a call ("look at the node I'm pointing at") they have to describe
the place in words. Two people can also start editing the same node or expression without
knowing it.

### What changes for an author

- **Pointers.** On an activity's diagram, every other person who has the **same activity** open
  appears as an arrow in their colour with their name. It follows their mouse and goes away when
  they leave the diagram, open another activity or disconnect. It stays on the same place in the
  diagram whatever zoom or scroll each person uses.
- **Selections.** A node or link someone else has selected gets an outline in their colour with
  a small name tag, so you can see who is working on what before you change it.
- **Expressions.** When someone has a CQL expression open, the people who open the same
  expression see that person's text cursor and any text they have selected, in their colour with
  their name.
- **Header.** The header names the people connected, as today. Each name shows the person's
  colour and the activity they are on; clicking a name opens that activity.
- Presence is for live sessions on the hosted platform only. The local app (one person) shows
  nothing new.

### Out of scope

- Following someone's view automatically ("follow mode"), and syncing zoom or scroll.
- Pointers on the other screens (dictionaries, project settings, tables).
- Locking: seeing someone's selection is a hint, not a lock. Anyone can still edit.
- Keeping presence in history or the audit log: it is never saved.

---

## Part II — Technical specification

### 1. Design

**Port (`packages/core/src/ports/collaboration.ts`).** Extend `Participant` and
`CollaborationSession`:

```ts
export interface Presence {
  activityId?: string                       // activity whose canvas is open
  pointer?: { x: number; y: number }        // flow coordinates, absent when off the canvas
  selection?: { nodeIds: string[]; edgeIds: string[] }
  text?: { field: string; anchor: number; head: number } // open CQL field, character offsets
}
export interface Participant { id: string; displayName: string; colour?: string; presence?: Presence }
export interface CollaborationSession {
  // … existing members
  /** Merge into this person's presence; `undefined` values clear the field. */
  setPresence?(patch: Partial<Presence>): void
}
```

`participants()` returns the **other** people (not the local client), one entry per client, with
their latest presence. `onParticipantsChange` fires on every change. `setPresence` is optional, so
`adapters-local` and the memory adapter keep working; the memory adapter gets an in-process
implementation (a shared map per project) so the editor can be tested with two sessions.

**Editor (`packages/editor`).**

- `presence/PresenceProvider.tsx` (new): takes the `CollaborationSession`, exposes
  `usePeers()` (participants, re-rendered on change) and `usePresenceWriter()` (throttled
  `setPresence`, at most one pointer update every 50 ms, trailing call kept). Exported from the
  package so `apps/web` can wrap the `Shell` with it. Without a provider the hooks return
  `[]` / a no-op.
- `activity/canvas/Canvas.tsx`: on `onPointerMove` over the pane, convert with
  `flow.screenToFlowPosition` (no grid snap) and write `{ activityId, pointer }`; on
  `onPointerLeave` write `pointer: undefined`. When `selectedId` / `selectedEdgeId` / the box
  selection change, write `selection`. On unmount or activity change, clear `pointer` and
  `selection` and set the new `activityId`.
- `activity/canvas/RemoteCursors.tsx` (new): rendered inside `<ReactFlow>` with `<ViewportPortal>`
  so positions are flow coordinates. One arrow + name label per peer whose
  `presence.activityId === activityId` and has a `pointer`. CSS transition (~80 ms) smooths the
  50 ms updates. `pointer-events: none`.
- Remote selection: the node and edge renderers read `usePeers()` through a small
  `useRemoteSelectors(id)` hook and draw an outline in the first peer's colour with a name tag
  (`+n` when several). Not merged into React Flow's own `selected`.
- CQL (`cql/CqlEditor.tsx`, `cql/codemirror.ts`): the editor binds to a string, not a `Y.Text`,
  so `y-codemirror.next` does not apply. Add a `remoteCursors` CodeMirror extension (a
  `StateField` of decorations fed by an effect): a widget caret and a mark for the selection per
  peer, clamped to the document length. `CqlEditor` gets a `presenceField` prop (stable key such
  as `<activityId>/<nodeId>/<property>`, set by `CqlExpressionField` and `CqlDialog`); on
  selection change it writes `text`, on unmount it clears it, and it shows the peers whose
  `text.field` matches.
- Colours: `Participant.colour` from the identity; a fallback from a hash of the id when missing.

**Platform (`tricc_platform/apps/web/src/hosted.ts`, cross-repo).** `LiveCollaboration.connect`
already sets the awareness field `user`. Add a `presence` awareness field written by
`setPresence`; implement `participants()` from `provider.awareness.getStates()` (skip
`awareness.clientID`, map `user` + `presence`) and `onParticipantsChange` from the awareness
`change` event. Keep `onPeople` for the header, now fed with names, colours and activities.
`App.tsx` wraps `Shell` in `PresenceProvider` with the joined session. The header's
`ConnectionState` shows coloured names; clicking one opens their activity. Hocuspocus already
relays awareness: no server change.

### 2. Validation and errors

- Presence from other clients is untrusted input: ignore entries with a wrong shape, clamp text
  offsets, ignore unknown node / edge ids, and render names as text (no HTML).
- A peer whose awareness state disappears (disconnect, 30 s timeout) is removed at once.
- Throttling keeps awareness traffic to ≤ 20 messages/s per person while the mouse moves.

### 3. Tests

- `@tricc/core`: memory adapter — two sessions on one project see each other's presence,
  `setPresence` merge/clear semantics, the local client is not in `participants()`.
- `@tricc/editor` (Vitest): `RemoteCursors` renders only peers on the same activity;
  remote selection outline; `remoteCursors` extension places the caret and clamps offsets;
  throttling of `usePresenceWriter`.
- `tricc_platform`: unit test of the awareness → `participants()` mapping (malformed states
  ignored); Playwright two-browser spec: B sees A's pointer move on the same activity, sees A's
  selected node outlined, sees A's caret in the same CQL expression, and the pointer disappears
  when A opens another activity.

### 4. Phases

1. Port + memory adapter + `PresenceProvider` (core, editor), with tests.
2. Canvas pointers and remote selections.
3. CQL editor cursors and selections.
4. Platform: awareness mapping, `PresenceProvider` wiring, header names with colour and
   activity; two-browser e2e.

---

## Open questions

None.

## Decisions

- 2026-12-17: No badge on other activities; only the header shows which activity each person is on.
- 2026-12-17: No "hide my pointer" toggle for now; presence is limited to people with access to the project.
- 2026-12-17: Everyone connected is shown, read-only people included.
- 2026-12-17 (implementation): `@tricc/core` also exports `readPresence` (keeps only well-formed
  fields of untrusted presence, offsets made whole numbers ≥ 0), `mergePresence` (the
  `setPresence` merge/clear rule) and `participantColour` (the identity's colour when it is a
  plain `#rgb` / `#rrggbb`, else one picked from a hash of the id), so the editor and the
  platform read presence the same way.
- 2026-12-17 (implementation): the memory adapter's shared map is a `MemoryPresenceHub` given to
  several `MemoryCollaboration`s (a private hub by default); `memoryAdapters()` names the client
  after its identity.
- 2026-12-17 (implementation): `selection.nodeIds` holds canvas flow ids, so a selected comment
  or group is sent as `comment:<id>` / `group:<id>`; a box selection sends the swept ids, and the
  links it covers are not sent. Leaving the canvas clears `activityId` as well as `pointer` and
  `selection`, so the header shows no activity for someone on another screen.
- 2026-12-17 (implementation): the 50 ms throttle covers every presence write, merged (the
  trailing call is kept), and a patch that changes nothing is not sent again.
- 2026-12-17 (implementation): remote selections reach the renderers through a
  `RemoteSelectionContext` the canvas fills per activity (`useRemoteSelectors(id)` reads it);
  nodes, comments and groups draw `RemoteSelectionMark`, a link draws a wide line in the colour
  under itself with the name at its label.
- 2026-12-17 (implementation): `presenceField` is passed by the callers, not derived in
  `CqlExpressionField`, because the field ids (`node-calculate`, …) are not unique per node.
  Set for the activity editor's calculation, decision / applies-when, constraint, relevance,
  link condition and wait condition; the other CQL fields (functions, interventions, activity
  settings) show no presence yet.
- 2026-12-17 (implementation): the platform's awareness `user` field also carries the person's
  id, so `Participant.id` is the account id (`client-<n>` for an older client without it).
- 2026-12-17 (implementation): `PresenceProvider` listens to the session while
  `useSyncExternalStore` subscribes, not for the store's lifetime: under React StrictMode the
  provider's effect cleanup ran between its two mounts and froze the peers (found by the
  two-browser test).
