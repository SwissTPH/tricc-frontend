# Offline building blocks: app shell, held changes, edit modes, proposal outbox

| Field             | Value                                                                                       |
| ----------------- | ------------------------------------------------------------------------------------------- |
| **Status**        | Implemented (2026-12-23, not merged)                                                        |
| **Branch target** | `feature/offline-building-blocks` → `develop`                                               |
| **Scope**         | `@tricc/core`, `@tricc/editor`, `@tricc/adapters-local`, new `@tricc/app-shell`, `apps/local` |
| **Related**       | `tricc_platform` `feature/20261223-offline-proposals.md` (the platform side, which uses all of this); `20261213-proposed-changes.md` (proposals, `ProposalFilesPort`); `20261216-organisations-sharing.md` (`proposal.write`, `branchCapabilities`) |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Business description

### The problem

The hosted platform is getting offline work: moving around the app and opening a guideline
without a connection, and choosing between working in a proposal, reconnecting or reading only
(see the platform spec). Most of what that needs is not specific to the platform: keeping the app
in the browser, holding back a change until the author says what to do with it, the three ways of
working on a guideline, and sending proposal files later. Built once in the libraries, the local
app gets them too and the two apps behave the same.

### What changes for an author

- **Local app:** once opened, it also starts without a connection (it never needed a server
  besides loading). Nothing else changes for it today.
- **Platform:** everything in the platform spec; this spec only provides the parts.

### Out of scope

- The platform's own pieces: who is signed in, the project list from the server, the project
  setting, the server API (platform spec).
- The local app's git sync offline (it could use the outbox later; not here).

---

## Part II — Technical specification

### 1. Design

**A. `@tricc/app-shell` (new package): the app kept in the browser.**
A Vite plugin and a register function, used by `apps/local` and the platform's `apps/web`.

- `triccAppShell({ exclude: string[] })` (Vite plugin) writes `sw.js` at build time with the
  list of the build's files (`index.html`, hashed `assets/*`, icons). The app passes paths the
  service worker must never answer (`/api/`, `/collab`, `/mcp`, `/.well-known/` on the
  platform; nothing on the local app).
- `sw.js`: **network first** for page loads (a new deploy shows at once; offline, the kept
  `index.html`), **cache first** for hashed `assets/` (they never change under the same name).
  On a new version: the new files are fetched, old caches deleted on `activate`. Only the app's
  own files are kept, never data or API answers.
- `registerAppShell(base)`: registers `sw.js` at the app's base path (the local app runs under
  a sub-path on GitHub Pages). No-op without `navigator.serviceWorker`, in dev (`vite dev`) and
  in tests.
- No `vite-plugin-pwa` / Workbox: the whole job is ~100 lines, and both apps need the same
  exclusions and update rule.

**B. `@tricc/core`: held changes.**
Every change goes through `ProjectDocument.transact`, which checks `project.write`. The UI
disables controls through `can()`, so the editor never expects `transact` to refuse.
"Ask when a change is attempted" needs `transact` to be the place that asks:

- `ProjectDocumentOptions.hold?: () => boolean`. Consulted at the start of every `transact`,
  after the capability check. `true`: nothing is applied, `onHeld` listeners fire, and
  `ChangeHeldError` (new, in `document/errors.ts`) is thrown.
- `ProjectDocument.onHeld(fn): Unsubscribe`, for the host to open its question.
- `can()` ignores `hold`, so controls stay enabled while a change would be held.

**C. `@tricc/core`: edit modes.**
In `proposal/policy.ts`, next to `branchCapabilities`:

- `type EditMode = 'live' | 'proposal' | 'read'`
- `capabilitiesFor(mode, capabilities)`: `live` → as given; `proposal` → without the direct
  writes on the guideline (`project.write`, `terminology.write`, and the others listed in
  `ports/identity.ts` as guideline writes), keeping `proposal.write`, so `branchCapabilities`
  gives them back on a branch only; `read` → `REVIEW_CAPABILITIES`.
- The platform's `identity()` read-only flag becomes a mode; the local app stays `live`.

**D. `@tricc/editor`: held changes and the question.**

- A held change is not an error: `ChangeHeldError` is swallowed where the editor runs actions
  (the command runner, the canvas and form handlers, a top-level `unhandledrejection` /
  error-boundary filter). A text field whose change was held goes back to the stored value.
- `OfflineChoiceDialog` (in `proposal/`): *Reconnect*, *Work in a proposal* (shown when the
  host passes `canPropose`), *Read only*. Props: `open`, `canPropose`, `onReconnect` (async,
  shows progress), `onPropose`, `onRead`, `onClose`. *Work in a proposal* opens the existing
  start-proposal flow (`ProposalsApi.start`), or lists the open proposals to pick one.
- The texts are the editor's (translations, same voice in both apps); the host decides when to
  show it.

**E. `@tricc/adapters-local`: proposal outbox.**
`OutboxProposalFiles` wraps any `ProposalFilesPort`:

- `new OutboxProposalFiles(inner, { dbName, unreachable: (error) => boolean })`.
- `write` / `remove` call `inner`; when `unreachable(error)` (no answer), the call is queued in
  IndexedDB (`dbName`), **last call per proposal id wins** (a write carries the whole file; a
  remove after a write replaces it), and the promise resolves, so the editor goes on.
- `read` goes to `inner`; offline, the editor already falls back to the local store.
- `flush()` sends the queue in order; an entry leaves the queue only on success. Errors that
  are answers (401, 403, 404, 409) stay queued with the reason. `pending()` and
  `onChange(fn)` feed the header count and the "not sent" list. `clear()` for sign-out.
- The platform calls `flush()`; the local app does not use it yet.

**F. `apps/local`.** Registers the app shell. Nothing else.

### 2. Validation and errors

- `hold` never applies a part of a change: it is checked before `Mutations` is built.
- An outbox entry is never dropped silently: answered errors stay until the host clears them.
- The service worker never answers an excluded path, never keeps a non-GET or non-200 answer,
  and a broken `sw.js` falls back to the network.

### 3. Tests

- core: `hold` → nothing applied, `onHeld` fired, `ChangeHeldError`; `can()` unaffected;
  `capabilitiesFor` per mode; a branch editable in `proposal`, the guideline not.
- editor: a held change shows no error, a text field reverts; `OfflineChoiceDialog` hides
  *Work in a proposal* without `canPropose` and calls each handler.
- adapters-local: outbox queues on unreachable, keeps the last call per id, flushes in order,
  keeps answered errors, `clear()`.
- app-shell: the generated file list matches the build; excluded paths are passed through
  (unit test on the fetch handler with a fake cache).
- `apps/local` e2e: load, go offline (`context.setOffline`), reload → the app starts.

### 4. Phases

1. `@tricc/app-shell`, used by `apps/local` (the platform's phase 1 needs it). **Done 2026-12-23.**
2. `hold` / `ChangeHeldError` / `onHeld`, `capabilitiesFor`, editor handling of held changes.
   **Done 2026-12-23.**
3. `OfflineChoiceDialog`, `OutboxProposalFiles`. **Done 2026-12-23.**

Each phase is a release (`0.4.0`, …) that `tricc_platform` picks up.

---

## Decisions

- 2026-12-23: the app shell is a new package, `@tricc/app-shell` (a build plugin and a service
  worker do not belong with the browser adapters).
- 2026-12-23: held changes are a `transact` option in `@tricc/core`, not a wrapper in the host:
  the editor never catches a refused change today.
- 2026-12-23 (implementation): the plugin is the subpath export `@tricc/app-shell/vite` (it uses
  Node's `fs`), `registerAppShell` the package root. The plugin marks the built `index.html` with
  `<meta name="tricc-app-shell">`; `registerAppShell` registers only when it is there, which is how
  it stays a no-op in `vite dev` and tests without reading `import.meta.env` in a library.
- 2026-12-23 (implementation): kept files other than `assets/` (icons) go to the network first,
  like pages; the worker matches the cache with `ignoreVary`, since a module script sends `Origin`
  and a server may answer `Vary: Origin` (the local e2e failed offline without it).

- 2026-12-23 (implementation): undo and redo change the guideline without `transact`, so a held
  document holds them too (`UndoController` takes a check run before each; nothing to undo asks
  nothing).
- 2026-12-23 (implementation): the guideline writes are listed in `ports/identity.ts` as
  `GUIDELINE_WRITE_CAPABILITIES` (`project.write`, `terminology.write`, `settings.write`).
  `capabilitiesFor('read', …)` is `REVIEW_CAPABILITIES` intersected with what was given, so a
  viewer does not gain `comment.write` by reading offline.
- 2026-12-23 (implementation): the editor drops held changes in one place for event handlers and
  canvas callbacks: `OpenProjectProvider` cancels a `ChangeHeldError` reaching `window` (`error`,
  `unhandledrejection`). The palette and Ctrl+Z run through `unlessHeld`. A controlled field shows
  the stored value again by itself; `NameInput` (a draft field) resets its draft. `isChangeHeld`
  also recognises the error from another copy of `@tricc/core`.
- 2026-12-23 (implementation): `ProposalFilesPort` moves from `@tricc/editor` to `@tricc/core`
  (`proposal/port.ts`), so `@tricc/adapters-local` can implement it without the editor; the editor
  still exports the type. `remove` takes `Pick<Proposal, 'tag'> & { id?: string }`, as the editor
  already passes the whole proposal.
- 2026-12-23 (implementation): `OutboxProposalFiles.read` shows the queued calls over the inner
  answer (a queued write as its file, a queued remove hides it). The editor drops a stored
  proposal whose file the server does not list, so without this an offline proposal would vanish
  at the first read after reconnecting, before `flush()`. A call that reaches the server removes an
  older queued call for the same proposal. An answered error on a direct call is thrown as before
  (not queued); `OutboxEntry.error` keeps `status` when the error carries a numeric `status`.
- 2026-12-23 (implementation): `onReconnect` resolves to a boolean (`true`: the server answered);
  `false` or a failure shows *Still offline*. The host closes the dialog. *Read only* calls `onRead`
  then `onClose`; *Work in a proposal* calls `onPropose`, then shows a New proposal form and the
  open proposals, and `onClose` once one is started or opened.

## Open questions

None.
