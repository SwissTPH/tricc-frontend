# Enhancement: avoid whole-project rescans on each change

| Field             | Value                                                                                                                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Implemented                                                                                                                                                                                                                        |
| **Issue**         | #96                                                                                                                                                                                                                                |
| **Branch target** | `fix/96-project-rescans` → `develop` (stacked on `fix/93-lazy-antlr`)                                                                                                                                                              |
| **Scope**         | `@tricc/core`, `@tricc/editor`, `@tricc/adapters-local`                                                                                                                                                                            |
| **Related**       | `docs/codebase-inventory.md` §4 S-1, §5 S4 / S10 / S22, §6 S17, §7 S3 / S8 and the `persistence.ts:59` finding (PR #83); `feature/20260825-document-model.md` §12; `feature/20260825-terminology.md` §3 (20 ms at 50 000 concepts) |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

- Scope: @tricc/core, @tricc/editor, @tricc/adapters-local. Branch target fix/project-rescans -> develop. Found by the code quality pass (PR #83, now merged on develop): see docs/codebase-inventory.md sections 4-7.
- Symptoms (read from code, not measured except validateTables, already fixed in PR #83: 130 -> 11 ms): projectFromDoc runs on every mutation; libraries are re-parsed about 6+T times per validateProject; ConceptIndex is rebuilt on every keystroke; planParamRename clones per work item; autosave re-stats every file (adapters-local/src/persistence.ts:59).
- Affected: authors of large projects (typing lag, save time). Expected: incremental or memoized work, measured on a large project. Actual: full rescans. Reproduce: profile typing and saving in a large project. Out of scope: other findings of the same pass.

---

## Part II — Fix approach

### 0. Measurements (`develop` at `d3a50bf`)

`scripts/bench-rescans.mjs` (committed on `fix/96-project-rescans`) times each hot spot through the built
packages, median of 11 runs, Node 22 on a Linux workstation. It counts library parses with a proxy on
`project.libraries` and file stats with a counting `DirHandle`. Projects:

- **Synthetic** (`node scripts/bench-rescans.mjs`): 158 pages, 2 730 nodes, 5 159 concepts, a 45 kB library
  (150 functions, 100 retrievals), 40 tables, a chain of 8 blocks whose parameter all 150 pages inherit.
- **Real A**: a 139-page guideline (2 002 nodes, 875 concepts, 33 tables, 1 240 CQL sites, no library).
- **Real B**: a 34-page guideline (698 nodes, 466 concepts).
- **50k**: the synthetic generator with `--concepts 50000 --activities 20` (the terminology spec's size).

| Hot spot (what runs it)                                      |   Synthetic |    Real A |  Real B |    50k |
| ------------------------------------------------------------ | ----------: | --------: | ------: | -----: |
| Label keystroke, `transact` only                             |      0.2 ms |    0.2 ms |  0.2 ms |      — |
| `snapshot()` after any change (every subscriber, every edit) |       27 ms |     12 ms |    4 ms | 197 ms |
| Call-node edit (`updateNode` on a goto / block)              |       60 ms |     29 ms |   10 ms |      — |
| Rename a parameter (`updateParam`)                           |      137 ms |     60 ms |       — |      — |
| `planParamRename` alone                                      |       23 ms |      7 ms |       — |      — |
| Rename a page with parameters (`setActivityName`)            |       82 ms |     51 ms |       — |      — |
| `validateActivity` (activity editor, per change)             |     0.04 ms |   0.05 ms | 0.03 ms |      — |
| `validateProject` core only (`BlocksView`, per change)       |      305 ms |     54 ms |   14 ms |      — |
| `validateProject` + lang (`Overview`, per change)            |      306 ms |    275 ms |  199 ms |      — |
| — of which `validateFunctions`                               |      208 ms |    3.6 ms |  2.3 ms |      — |
| — of which library parses (count × one parse)                | 7 × 1.35 ms |         0 |       0 |      — |
| — of which lang `validateExpressions` (ANTLR, from profile)  |       ~5 ms |   ~220 ms | ~185 ms |      — |
| `ConceptIndex.fromProject` (`DictionaryView`, per change)    |      1.4 ms |    0.4 ms |  0.2 ms |  35 ms |
| `searchProject`, one query (`ProjectSearch`, per keystroke)  |      3.9 ms |    2.5 ms |  1.1 ms |  39 ms |
| Autosave: `writeChanged` (serialise all, diff)               |      105 ms |    117 ms |   45 ms |      — |
| Autosave: `persistence.write` of 1 changed file (Node fs)    |      6.6 ms |    6.2 ms |  1.3 ms |      — |
| — `getFile` calls / directory lookups for that 1 file        |   202 / 202 | 208 / 241 | 36 / 36 |      — |

Reading the table: what an author feels per keystroke is the `snapshot()` (paid on every edit, 197 ms at 50k
concepts) plus whatever the open view recomputes because the project changed identity: the overview re-runs the
whole `validateProject` + lang (≈ 275 ms on real A), the dictionary rebuilds its index. Library re-parsing (the
suspected 6 + T) is real but small (7 parses, ≈ 10 ms at 45 kB; the T table parses were removed by PR #83);
the expensive parts of `validateProject` are the lang re-parse of every expression and an O(F²) recursion check.
`ConceptIndex` is cheap up to 5 000 concepts and only matters at 50 000. Autosave cost is the full YAML
serialisation, not the stats (those are cheap in Node, but each one is an async IPC round trip in Chromium's
File System Access, so they still scale with project size there).

### 1. Root cause

1. **The snapshot is rebuilt whole on every transaction.** `ProjectDocument.snapshot()`
   (`core/src/document/doc.ts:72`) calls `projectFromDoc` (`document/codec.ts:621`), which re-reads every
   activity, intervention, code system, table and library from Yjs. Nothing is shared with the previous
   snapshot. ≈ 75 % of it is `codeSystemFromY` → `conceptFromY` → `designationsFromY`, which
   `structuredClone`s every concept's designations (`codec.ts:404`). Because every sub-object is new, every
   identity-keyed cache downstream misses on every edit: the editor's `useMemo(…, [project])` (S17, S3) and the
   core `WeakMap<Project>` caches (`params/effective.ts:61`, `params/resolve.ts:72`, `model/dangling.ts:39`).
2. **Mutations materialise the project several times inside one transaction.** `document/mutations.ts`:
   `updateNode` / `removeNode` of a call node read the whole project before (`:340`, `:366`) and `syncParams`
   reads it again once or twice (`:207`, `:210`); `updateParam` reads it 4 to 5 times (`:153`, `:167`, `:207`,
   `:210`, plus `moveParamConcept` `:233`); `setActivityName` once, plus once per parameter in
   `moveParamConcept`, plus `syncParams`. The profile of `updateParam` puts 78 % in `projectFromDoc`. What these
   need is narrow: the call graph and the `params` rows (`syncedParams`), and the calculate code system
   (`syncedParamConcepts`, `moveParamConcept`).
3. **`validateProject` redoes pure work whose inputs did not change.**
   - `validateExpressions` (`core/src/lang/validate.ts:47`) runs the ANTLR parser (`parseCql`,
     `lang/cql.ts:104`) on every CQL site on every run: 1 240 sites (488 distinct texts) on real A. The result
     depends on the text only. 57 % of the parse time is ANTLR's full-context retry
     (`execATNWithFullContext`).
   - `validateFunctions` (`validate/functions.ts:24`) calls `recursionPath` (`terminology/logic-library.ts:801`)
     once per function, and each call rebuilds the call graph of all functions (`calledFunctions` × F): O(F²)
     body scans, 180 of the 208 ms at F = 150 (would be ≈ 1.5 s at F = 400).
   - Libraries are parsed 7 times per run (measured): `validateRetrievals` → `projectRetrievals` (1),
     `validateFunctions` → `projectLibraries` ×2, `projectFunctions` → `libraryEntries`, `projectRetrievalCodes`
     (4), `checkCapabilities` → `projectRetrievals` (1), `validateTables` → `projectRetrievalCodes` (1, once
     since PR #83). Nothing memoises `projectLibraries` on `project.libraries`.
4. **`ConceptIndex` is built from scratch for every query and every change.** `searchProject`
   (`terminology/project-search.ts:56`) and `DictionaryView.tsx:53` call `ConceptIndex.fromProject(project)`,
   which lower-cases every concept again; `upsert` / `remove` (`terminology/index-search.ts:68`, `:77`) are O(n)
   scans. At 50 000 concepts, 35 ms per build, so a search keystroke is 39 ms instead of 3.
5. **`planParamRename` clones the whole project and rescans it per work item.** `params/rename.ts:85`: for each
   work item it loops over every activity and calls `page(callerId)`, which `structuredClone`s each activity on
   first access (`:41`) whether or not it calls the renamed page. So a rename clones every activity once, then
   scans every node of every activity per work item and compares every node of each worked page with
   `JSON.stringify` (`:70`). (The inventory's "clones per work item" is slightly off: the clone is cached, the
   scan is not.)
6. **Autosave serialises the whole project, then stats every file.** `TriccRuntime.save` (`core/src/runtime.ts:117`)
   calls `writeChanged` (`format/serialize/index.ts:194`) → `writeProject`, which turns every activity into YAML
   and every code system into JSON to find the one file that changed (105–117 ms). `hasUnsavedChanges`
   (`runtime.ts:149`, on `beforeunload`) does it again. Then `FileSystemPersistence.write`
   (`adapters-local/src/persistence.ts:59`) calls `recordMtimes` over `Object.keys(req.files)`, i.e. a directory
   walk and a `getFile()` for every file of the project (`:100`), although only `req.changed` moved.

### 2. Fix

Rules the code follows after the fix:

- **R1 Structural sharing.** After a transaction, `snapshot()` re-reads only the top-level entries the
  transaction touched (an activity, code system, intervention, table, image, library, or the meta / languages /
  title maps). Every other entry of the new snapshot is the _same object_ as in the previous one
  (`next.activities[b] === prev.activities[b]`; `next.codeSystems === prev.codeSystems` when no code system
  changed). The snapshot stays a plain, deep-equal-to-today value (`toEqual(projectFromDoc(doc))`).
- **R2 Narrow reads in mutations.** No mutation calls `projectFromDoc`. "Before" is the document's memoised
  snapshot (free under R1); what a mutation needs mid-transaction is read narrowly: the call graph and `params`
  rows of every page, and the calculate code system.
- **R3 Pure derivations are memoised on their input's identity**, with a `WeakMap` like
  `params/effective.ts:61`: `projectLibraries` / `projectFunctions` / `projectRetrievals` on `project.libraries`;
  the `ConceptIndex` on `project.codeSystems`; per-file serialisation on the activity / code system / table
  object. CQL parse results are memoised on the text (bounded LRU). Under R1 these caches hit across edits.
- **R4 No O(n²) where O(n) does.** One function call graph per `validateFunctions`, cycles found in one pass;
  `ConceptIndex` entries in a `Map` keyed `system|code`; `planParamRename` clones only pages it writes.
- **R5 Autosave cost follows the change.** `writeChanged` re-serialises only entries whose object changed since
  the baseline (R3 cache); `recordMtimes` updates only `changed` and drops `removed`.

The change that gets there:

1. **Incremental snapshot** in `ProjectDocument`: keep the last snapshot and a `dirty` set filled from
   `transaction.changedParentTypes` in the existing `afterTransaction` handler (Yjs puts every ancestor of a
   changed type there before `afterTransaction`, checked in `yjs.mjs` `callTypeObservers`), mapped to the
   top-level entry (child of the root `activities` / `codeSystems` / … maps), plus keys added or deleted on the
   root maps (`transaction.changed`). `snapshot()` rebuilds the `Project` shell and only the dirty entries,
   reusing the per-entry readers `activityFromY`, `codeSystemFromY`, … already in `codec.ts`. `projectFromDoc`
   stays as the full reader (import, tests, `fromDoc`).
2. **Mutations**: give `Mutations` the document's `snapshot` as `before`; add `paramGraphFromDoc(doc)` (per page:
   `id`, `name`, `params`, call nodes `{ id, type, link, args }`) and make `syncedParams` /
   `effectiveParams` / `syncedParamConcepts` accept that slice (they read nothing else, plus the calculate code
   system, read alone with `codeSystemFromY`). `setActivityName` computes `calculateCodeSystem` once.
3. **validateProject**: `parseCql` memo (LRU, e.g. 5 000 texts) in `lang/cql.ts`; `recursionPath` replaced in
   `validateFunctions` by one `functionCycles(functions)` (Tarjan) — `recursionPath` stays for the single-function
   callers; `projectLibraries` memoised on `project.libraries`, so the 7 parses become 1 per library change.
4. **ConceptIndex**: `entries` as `Map<string, Entry>`; `conceptIndexFor(project)` memoised on
   `project.codeSystems`, used by `searchProject` and `DictionaryView`.
5. **planParamRename**: find callers with `callsOf(project.activities[id])` on the original (no clone); clone a
   page only on its first write; build the placeholder `RegExp` once per `(from)`.
6. **Autosave**: a per-entry file cache in `writeChanged` (`WeakMap<Activity | CodeSystem | DecisionTable,
string>`, keyed also on `lang` / `formatVersion`); `FileSystemPersistence.write` updates `mtimes` for
   `req.changed`, deletes `req.removed`, keeps the rest.
7. **Editor**: nothing structural is needed for the measured costs once R1–R3 hold (the views' `[project]` memos
   still recompute, but their inner work hits the caches). Per-activity memo keys (`[activity]` instead of
   `[project]`) where a view only reads one activity are a follow-up (see Q3).

8. **Settled with the open questions (2026-12-04).**
   - One branch, one commit per part, in the order snapshot → mutations → validation →
     index / rename → autosave; the PR is split only if review asks.
   - R2 uses narrow readers (`paramGraphFromDoc` plus one code system), public Yjs API only; no
     dirty-aware full reader on `doc._transaction`.
   - The editor's `[project]` memos and a `useProjectSelector` (S17, S3) are a follow-up issue.
   - `designationText` is memoised per concept object here (R3, with the validation part);
     `validateParams` is left to a follow-up unless the after-table misses the 60 ms target.
   - No ANTLR SLL-first parsing here (the prediction mode must stay in step with `tricc_oo`).
   - The synthetic generator moves from `scripts/bench-rescans.mjs` to `@tricc/core/testing`
     (`largeProjectFiles(size)`), so tests can use a large project too; the bench imports it.

9. **As implemented (2026-12-04).** Where the code differs from items 1–7:
   - Snapshot: the dirty entries come from `transaction.changed`, each changed type walked up through
     `_item.parent` / `parentSub` to its top-level key (`collectChanges` in `document/codec.ts`); a change the
     walk cannot place marks the whole document dirty. `projectFromDoc(doc, { prev, changes })` reads only
     those entries; without `reuse` it is the full reader as before.
   - Mutations: the narrow call graph of item 2 is not enough, because `effectiveParams` also reads every
     `{{placeholder}}` in the nodes and edges of each page (`paramPlaceholders`). The mutations read a
     _params view_ instead: `paramProjectFromDoc` (all pages, code systems without concepts, no libraries,
     tables or images) plus the concepts of the calculate dictionary only. `params/sync.ts` and
     `params/effective.ts` are unchanged. `transact` hands `Mutations` the document's snapshot as `before`
     and drops it from the second call of a batch on, so later calls read the batch's own writes.
     `moveToRetrieval` keeps its one full read (it needs concepts and libraries; it runs on an explicit
     command, not while typing).
   - Validation: `projectLibraries` is memoised on the `libraries` record and returns a copy of the array;
     a caller that changes `project.libraries` in place gets stale results (documented on the function;
     snapshots never do that). The bench's library counter counts reads of `project.libraries`: the 2 left
     per `validateProject` are the memo lookup and `validateTerminology`'s regex scan, not parses
     (`projectLibraries` 0.0 ms). `validateParams`' cycle search also skips pages that cannot reach the
     start, because a deep call graph made it follow every path (263 147 page reads on a 16-layer DAG, now
     under 20 000); this was found by the part's tests, not left to the follow-up.
   - Index and rename: `conceptIndexFor` is memoised on the `codeSystems` record (a snapshot gives a new
     record when any code system changes). `planParamRename` finds callers from a reverse call index built
     once, and a page's first write copies only its parameter rows and its nodes and edges records (all the
     plan writes), not the whole page with `structuredClone`.
   - Autosave: the cache is a `FileCache` passed to `writeChanged(project, previous, { cache })`, not a
     module-level `WeakMap`, because some callers change a project in place between two writes.
     `TriccRuntime` keeps one per open `ProjectDocument`, whose snapshots are never changed in place.

### 3. Code checklist

- [x] `core/src/document/doc.ts`: dirty-entry tracking in `afterTransaction`; incremental `snapshot()`.
- [x] `core/src/document/codec.ts`: per-entry readers used by `doc.ts`; `paramProjectFromDoc` in place of
      `paramGraphFromDoc` (§2 item 9).
- [x] `core/src/document/mutations.ts`: 10 of the 11 `projectFromDoc` calls removed (R2); `before` from the
      snapshot. `moveToRetrieval` keeps its full read (§2 item 9).
- [ ] `core/src/params/sync.ts`, `params/effective.ts`: accept the narrow graph. Not needed: the params view
      is a `Project` (§2 item 9).
- [x] `core/src/lang/cql.ts`: memoised `parseCql`.
- [x] `core/src/validate/functions.ts`, `terminology/logic-library.ts`: one call graph, `functionCycles`;
      `projectLibraries` memo.
- [x] `core/src/terminology/index-search.ts`, `project-search.ts`: `Map` entries, `conceptIndexFor`.
- [x] `core/src/params/rename.ts`: clone on write, precompiled regex.
- [x] `core/src/format/serialize/index.ts`: per-entry serialisation cache in `writeChanged`.
- [x] `adapters-local/src/persistence.ts`: `recordMtimes` for `changed` only, delete `removed`.
- [x] `editor/src/terminology/DictionaryView.tsx`: `conceptIndexFor(project)`.
- [x] `core/src/text/designation.ts`: `designationText` memoised per designation object (Q4),
      `sharedDesignationText`.
- [x] `core/src/testing`: `largeProjectFiles(size)`, moved from the bench script (Q6).
- [x] `scripts/bench-rescans.mjs`: rerun, paste the after-table into this spec.
- [x] `docs/codebase-inventory.md` §8: mark S-1, S4, S10, S22 and the `persistence.ts:59` item fixed.

### 4. Tests

Behaviour and call-count tests (deterministic, they fail on `develop` today), then the benchmark:

- `document/document.test.ts` _snapshot shares unchanged entries_: `moveNode` on page A; expect
  `next.activities.B` `toBe` `prev.activities.B`, `next.codeSystems` `toBe` `prev.codeSystems`, and
  `next` `toEqual(projectFromDoc(doc))`. Today: not the same object. Plus a convergence case: a remote update
  touching B only re-reads B; undo / redo restore the shared entries.
- `document/mutations` _no full read_: with `vi.mock('./codec.js')` spying `projectFromDoc`, `updateNode` on a
  goto, `updateParam` (rename) and `setActivityName` call it 0 times and give the same document as today
  (compare to a fixture run of the old path). Today: 2–3, 5 and 2 + one per parameter.
- `validate/functions.test.ts` _libraries parsed once_: proxy-count reads of `project.libraries` during
  `validateProject` (as the bench does): ≤ 1 per library. Today: 7.
- `lang/validate` _expressions parsed once_: spy `parseCql` (module mock); a second `validateExpressions` on
  the same project parses 0 texts; after editing one node, 1. Today: every site, every run.
- `validate/functions.test.ts` _recursion check is linear_: 400 functions calling each other in a chain;
  `functionCycles` still reports the one cycle; and the count of body scans is F, not F².
- `terminology/terminology.test.ts` _index reused_: `vi.spyOn(ConceptIndex.prototype, 'rebuild')`; two
  `searchProject` calls on one project rebuild once. Today: twice. `upsert` / `remove` keep `search` results equal
  to a rebuild.
- `params/rename.test.ts` _clones only written pages_: `vi.spyOn(globalThis, 'structuredClone')` on a project of
  50 pages where one calls the owner: ≤ 2 clones. Today: 50.
- `format/serialize` _writeChanged after one edit_: same files as `writeProject` (byte-equal), and only the
  edited activity is re-serialised (spy on `toYaml`). Today: every activity.
- `adapters-local/src/adapters.test.ts` _autosave stats only what changed_: `FakeDir` with 50 files, one
  changed: `getFile` called ≤ 2 times; an external change to an untouched file is still detected on focus.
  Today: 50.
- Benchmark: `node scripts/bench-rescans.mjs` before / after (synthetic and `--concepts 50000`), numbers in
  §5. Not run in CI (timings vary by machine).

### 5. Acceptance criteria

Behaviour unchanged: `pnpm test`, the touched e2e specs and `check-tricc-project.mjs` on the workspace projects
give the same results as `develop`; saved files byte-identical. Timings with `scripts/bench-rescans.mjs` on the
same machine (synthetic default project unless stated):

| Hot spot                                               | Today                  | Target                             |
| ------------------------------------------------------ | ---------------------- | ---------------------------------- |
| `snapshot()` after a one-node edit                     | 27 ms (197 ms at 50k)  | ≤ 3 ms (≤ 5 ms at 50k)             |
| Call-node edit                                         | 60 ms                  | ≤ 10 ms                            |
| `updateParam` rename                                   | 137 ms                 | ≤ 30 ms                            |
| `setActivityName` with parameters                      | 82 ms                  | ≤ 20 ms                            |
| `planParamRename`                                      | 23 ms                  | ≤ 5 ms                             |
| `validateProject` + lang, second run, one node changed | 306 ms (real A 275 ms) | ≤ 60 ms (real A ≤ 60 ms)           |
| `validateFunctions`                                    | 208 ms                 | ≤ 20 ms                            |
| Library parses per `validateProject`                   | 7                      | 1 per changed library, 0 otherwise |
| `searchProject` second query, 50k concepts             | 39 ms                  | ≤ 8 ms                             |
| `writeChanged` after a one-page edit                   | 105 ms (real A 117 ms) | ≤ 15 ms                            |
| `getFile` calls per autosave of one file               | 202                    | ≤ 2                                |

### 6. Results (2026-12-04)

`node scripts/bench-rescans.mjs --runs 25` (and `--concepts 50000 --activities 20`) on the same machine,
median ms. "Before" is the branch base (`fix/93-lazy-antlr` plus the benchmark), "after" is this branch.

| Hot spot                                              | Synthetic before | Synthetic after | 50k before | 50k after |
| ----------------------------------------------------- | ---------------: | --------------: | ---------: | --------: |
| Label keystroke + `snapshot()`                        |            26.18 |            0.17 |     186.58 |      0.15 |
| `snapshot()` alone, after any change                  |            25.72 |            0.12 |     183.07 |      0.11 |
| Node drag + `snapshot()`                              |            25.33 |            0.16 |     190.64 |      0.14 |
| Call-node edit                                        |            56.74 |            9.86 |     365.30 |      2.88 |
| `updateParam` rename                                  |           133.10 |           20.96 |     725.32 |      5.57 |
| `planParamRename` alone                               |            23.08 |            1.54 |       1.86 |      0.24 |
| `setActivityName` with parameters                     |            75.01 |            7.27 |     543.44 |      2.27 |
| `validateProject` core only                           |           295.25 |           44.62 |     581.80 |     85.40 |
| `validateProject` + lang                              |           299.49 |           42.46 |     583.70 |     85.50 |
| — `validateFunctions`                                 |           202.60 |           14.21 |     202.18 |      8.74 |
| — `projectLibraries`                                  |             1.33 |            0.00 |       1.34 |      0.00 |
| `ConceptIndex.fromProject` (a fresh build, as before) |             1.50 |            1.57 |      31.70 |     34.09 |
| `searchProject`, one query (index reused)             |             3.44 |            1.81 |      35.07 |      3.62 |
| Autosave: `writeChanged` after a one-page edit        |           102.90 |            1.66 |     181.99 |      2.51 |
| Autosave: `persistence.write` of one file (Node fs)   |             6.69 |            0.19 |       2.57 |      0.15 |
| — `getFile` calls / directory lookups                 |        202 / 202 |           1 / 2 |    72 / 72 |     1 / 2 |
| Reads of `project.libraries` per `validateProject`    |                7 |               2 |          7 |         2 |

Real A (139 pages) after: `validateProject` + lang 37.5 ms (275 before), `writeChanged` 2.0 ms (117),
call-node edit 15.8 ms (29), `updateParam` 25.1 ms (60), `snapshot()` 0.08 ms (12). Real B (34 pages):
`validateProject` + lang 10.8 ms (199), call-node edit 5.4 ms (10).

Against §5: every target is met on the synthetic project and real A. `DictionaryView` now reads
`conceptIndexFor`, so its per-change cost is a `WeakMap` hit while no code system changes; the fresh-build row
is kept for comparison. At 50k concepts `validateProject` stays at about 85 ms (no target there; the rest is
terminology checks over 50 000 concepts, outside this fix).

Behaviour: on both real projects, `validateProject` + lang gives the same issues before and after (664 and
255), `writeProject` gives byte-identical files (208 and 36), and an autosave with the file cache after one
edit gives the same files as a full write.

---

## Open questions

None: answered 2026-12-04 with the recommendations, folded into Part II §2 item 8 (see Decisions).

---

## Decisions

- 2026-12-04: approved, label `fix:approved` on #96 (user).
- 2026-12-04: open questions answered with the recommendations (user, in conversation): one branch,
  one commit per part; narrow readers; editor memo keys a follow-up; `designationText` memoised here,
  `validateParams` only if the target is missed; no SLL; the generator moves to `@tricc/core/testing`.
