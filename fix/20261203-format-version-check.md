# Bug: a project written in a newer format opens without warning

| Field             | Value                                                                                                                                                                                                |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Implemented                                                                                                                                                                                          |
| **Issue**         | #86                                                                                                                                                                                                  |
| **Branch target** | `fix/84-85-86-core-bundle` → `develop`                                                                                                                                                               |
| **Scope**         | `@tricc/core` (`format/migrations/index.ts`, `format/serialize/index.ts`)                                                                                                                            |
| **Related**       | Found by the code quality pass (PR #83, `refactor/code-quality`: report, `docs/codebase-inventory.md`, Opus coherence check); location read in the code, not yet reproduced as a test unless stated. |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Issue analysis

### Symptoms

`readProject` never checks `formatVersion`. `FormatVersionError` is imported and re-exported but never thrown; `needsMigration`/`migrate` are unused and `MIGRATIONS` is empty.

### Who is affected

Anyone opening a project saved by a newer DrawTRICC (shared repos, platform vs local app).

### Expected vs actual

| Expected                                                                       | Actual                                                              |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------- |
| A newer `formatVersion` is refused (or opened read-only) with a clear message. | It opens silently; a save may drop what this version does not know. |

### How to reproduce

1. In an activity file (`activities/<id>.activity.yaml`), set `formatVersion: '2.0.0'` (the current one is
   `1.0.0`). `tricc.yaml` itself carries no format version.
2. Open or import the project: no warning.

### Out of scope

- The other findings of the same pass have their own issues.

---

## Part II — Fix approach

### 1. Root cause

Since the move from `project.json` to `tricc.yaml`, the format version lives only in each activity file:
`encodeActivity` writes `formatVersion` (`format/codec.ts:477`) and `activitySchema` accepts it as optional
(`format/schema/activity.ts:217`), but `decodeActivity` drops it. `tricc.yaml` has no `formatVersion` key at all.
`readFromTriccYaml` (`format/serialize/index.ts:251`) starts the project with the build's `FORMAT_VERSION`
(line 255) and `attachFiles` (line 492) decodes every activity without looking at the declared version. So the
checks already written in `format/migrations/index.ts` — `parseVersion`, `needsMigration` (refuses another major
with an actionable `FormatVersionError` message) and `migrate` — are never called. `FormatVersionError` is only
imported to be re-exported (`serialize/index.ts:47`, `:647`). On save, `writeProject` stamps every activity with
`project.formatVersion` (= `1.0.0`), so a newer file is silently relabelled as the old format.

The design rule in `feature/20260825-project-format.md` §8 (accept the same major, refuse a higher major, migrate
lower minors and mark dirty) is not implemented on the read path.

### 2. Fix

Rule: every activity or block file that declares `formatVersion` is checked on read. An unreadable version or a
major other than `FORMAT_VERSION`'s throws `FormatVersionError` naming the file, and nothing is opened. A file
without `formatVersion` (hand-written, `tricc_oo` output) is read as the current version. Lower versions of the
same major go through `migrate` and set `migratedFrom` so the next save writes the current form.

Change: in `attachFiles`, before `decodeActivity`, read `raw.formatVersion`; if present call
`needsMigration(declared)` (it throws for another major and for an unreadable value); when it returns `true`, pass
the raw object through `migrate(raw, declared)` and remember it. Wrap the `FormatVersionError` with the file path
but keep its class (re-throw a `FormatVersionError` whose message starts with the path), so callers can tell it
apart from a broken file — today any decode error is rewrapped as a plain `Error` (line 507). In
`readFromTriccYaml`, set `result.migratedFrom = 'format-version'` when a file was migrated. Apply the same check in
`importActivityFile` (`format/import-activity.ts:109`). With `MIGRATIONS` empty, only the refusal changes
behaviour today.

### 3. Code checklist

- [x] `format/serialize/index.ts` `attachFiles`: check `formatVersion` per activity/block file; keep
      `FormatVersionError` (with the path) instead of the generic rewrap.
- [x] `readFromTriccYaml`: `migratedFrom = 'format-version'` when a migration ran; add the value to
      `ReadResult.migratedFrom`'s doc.
- [x] `format/import-activity.ts`: same check for a single imported activity.
- [x] `apps/local/src/home/HomePage.tsx` (`adoptFiles`) and the project open path show the message unchanged
      (they already show `e.message`).

### 4. Tests

- New `packages/core/src/format/migrations/format-version.test.ts`: `readProject` of the sample project with every
  activity file at `formatVersion: '2.0.0'` must throw `FormatVersionError`; `'banana'` must throw it too;
  `'1.0.0'` still reads. Seen failing on `develop` (`410e916`): the first two "expected function to throw an error,
  but it didn't"; the third passes.
- Add: a file without `formatVersion` reads; a dummy migration registered in a test bumps a `1.0.0` file and sets
  `migratedFrom` (`format-version-migrate.test.ts`, with `FORMAT_VERSION` mocked to `1.1.0`, since `1.0.0` has no
  older minor); a `1.1.0` file reads with a warning; the error names the file and keeps its class; a single
  imported activity at `2.0.0` is refused.

### 5. Acceptance criteria

- Opening or importing a project whose activity files declare another major format shows "This project uses
  format version …, which needs a newer version of TRICC" with the file name, and does not open it.
- Projects saved by this build and files without `formatVersion` open as before.

---

## Open questions

None.

---

## Decisions

- 2026-12-03: Part I corrected — `tricc.yaml` has no `formatVersion`; the version is in each activity file
  (bug-analysis desk session).
- 2026-12-03: reproduced on `develop` `410e916` with a Vitest case.
- 2026-12-03: approved in conversation (@delcroip), fixed in bundle PR with #84, #85, #86.
- 2026-12-03: a newer minor of the same major (e.g. `1.1.0`) is accepted with a warning in the read result
  (`ReadResult.warnings`); revisit when the first minor bump ships (@delcroip, recommendation accepted).
- 2026-12-03: `tricc.yaml` gets no `formatVersion` in this fix; the activity files are the format that changes,
  and `tricc_oo` reads `tricc.yaml` as well (@delcroip, recommendation accepted).
