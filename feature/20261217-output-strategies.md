# Choosing the outputs of a project, with their options

| Field             | Value |
| ----------------- | ----- |
| **Status** | Approved (2026-12-17, RFC #159); phase 1 implemented (2026-12-17) |
| **RFC** | [#159](https://github.com/SwissTPH/tricc-frontend/issues/159) |
| **Branch target** | `feature/output-strategies` → `develop` |
| **Scope**         | `@tricc/core` (project format `output_strategies` / `outputs`, check, bundled statements), `@tricc/editor` (Outputs tab), `tricc_oo` (cross-repo) |
| **Related**       | `20261125-output-capabilities.md` (the statements and the check this builds on). SwissTPH/tricc#197 (statement `options`, the common `interventions` option; mirror into `tricc/feature/` on approval). `tricc/feature/20261216-opensrp-app-id.md` (`outputs.opensrp.app_id`). |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Business description

### The problem

An author cannot choose what a project is exported to. Every save from the editor writes
`output_strategies: [XLSFormCHTStrategy]` into `tricc.yaml`. A different output, such as FHIR,
OpenSRP or CHT health facility, has to be given on the command line (`-O`). If someone edits
`tricc.yaml` by hand, the next save from the editor overwrites it.

Output settings are lost the same way. The `outputs` block of `tricc.yaml`, for example
`outputs.opensrp.app_id`, is not read by the editor, so a save removes it.

The **Outputs** tab lists capability statements, which say what each output can write. But
"active" there is not the same as "built for". The "no active statement" message always checks
`XLSFormCHTStrategy`. On a deployment without a package registry (dt-test), the tab is empty, so
there is nothing to choose from.

### What changes for an author

- The **Outputs** tab has an **Export to** list: every output that TRICC provides (FHIR,
  OpenSRP, XLSForm, CHT, CHT health facility, CDSS…), plus the outputs of any other statement
  loaded in the project.
  - The list is never empty: TRICC's own statements ship with the editor.
  - Several outputs can be ticked. Ticking one loads and activates its statement; unticking it
    deactivates the statement.
  - A new project has none ticked.
- **Options of an output.** Each ticked output shows its options with their default values
  filled in. One of them, the OpenSRP app id, belongs to OpenSRP only. One exists for every
  output:
  - **Interventions covered.** "All interventions" is ticked by default. Unticking it shows the
    project's interventions as a checklist, and several can be ticked. Only those are built for
    that output, so a project can, for example, export its health-facility intervention to CHT
    health facility and its community one to CHT.
- **Problems list.** The drawing is checked against the outputs ticked. A construct an output
  cannot write is an error and a limit is a warning, as today. An option value that does not fit
  is an error. A ticked output with no statement is a warning.
- **Hand edits are kept.** Settings written by hand in `tricc.yaml` (`output_strategies`,
  `outputs`) survive a save.

### Out of scope

- Running the export from the editor.
- Statements for outputs that do not exist.

---

## Part II — Technical specification

### 1. Design

**1.1 Project format.** `readTriccYamlMeta` (`packages/core/src/format/serialize/tricc-yaml.ts`)
reads two `tricc.yaml` keys into the `Project`, and `encodeTriccYaml` writes them back. Both are
plain values in the Yjs `meta` map, like `capabilities`.

- `output_strategies` becomes `Project.outputStrategies?: string[]`.
  - When absent (an existing project), nothing is ticked in the editor and the key stays absent
    on save. tricc_oo then builds its default, `XLSFormCHTStrategy`, so existing projects build
    the same.
  - When the author unticks everything, `output_strategies: []` is written, and tricc_oo needs
    `-O`. See the tricc RFC.
  - A name that no statement gives is kept, and shown as "no statement".
- `outputs` becomes `Project.outputs?: Record<string, Record<string, unknown>>`. It is written
  back unchanged, unknown keys included.
- `BUILT_OUTPUTS` in `packages/core/src/lang/capabilities.ts` is removed.

**1.2 Bundled statements.** The `@tricc/capabilities-*` packages become runtime dependencies of
`@tricc/core`; today they are test-only. `bundledStatements()` returns them. The Export to list
is:

- the bundled statements,
- the statements loaded in the project,
- the registry's newer versions, when there is a registry.

Ticking an output whose statement is not yet in the project adds the bundled copy with
`addCapability`. The copy is kept in the project as today, so the build stays offline.

**1.3 Ticking and `active`.** An output is ticked when its strategy is in `outputStrategies`.
Ticking it adds the strategy and sets `active: true` on the statements of that strategy;
unticking does the reverse. `active` is still written to `tricc.yaml` for tricc_oo. When two
statements share a strategy, such as `@tricc/capabilities-fhir` and an in-house strict one,
both are checked. The per-statement checkbox goes away, and the list shows the statements under
their output.

**1.4 Options** (statement field from the tricc RFC):

- A statement's `options` is `{ key, schema }`. `key` names the `tricc.yaml` `outputs` block;
  `schema` is a JSON Schema with `default` values.
- The common `interventions` option (a list of intervention ids; absent means all) is defined
  once, in `@tricc/lang` `statement.schema.json` `$defs.output_options`, and merged into every
  output's schema.
- The form (`OutputOptions.tsx`, new) is generated from the schema for strings, numbers,
  booleans, enums and string lists. A field without a value shows the schema's `default`. A
  default is not written to `tricc.yaml` until the author changes it.
- `interventions` is rendered as "All interventions" (ticked when absent) plus a checklist of
  `project.interventions`.
- A schema the form cannot render falls back to a JSON text field. So does a block in
  `outputs` with no schema.
- Validation uses `ajv` (draft 2020-12) in `@tricc/core`. The same vectors as tricc_oo's
  `jsonschema` check apply.

**1.5 The check** (`checkCapabilities`):

- The statements checked are the active ones whose strategy is ticked.
- `output.unsupported` (error) and `output.limit` (warning) stay as they are.
- `output.no-statement` becomes a warning for each ticked name with no active statement.
- New `output.options` (error, `E_OUTPUT_OPTIONS`): `outputs.<key>` does not fit its schema,
  or `interventions` names an id the project does not have. The message gives the path and the
  reason.
- New `output.options-unused` (info): a block in `outputs` that no ticked output reads.
- With `interventions` set, the constructs are checked only in the activities those
  interventions reach.

### 2. Validation and errors

| Rule                    | Severity | Code                      |
| ----------------------- | -------- | ------------------------- |
| `output.unsupported`    | error    | `E_OUTPUT_UNSUPPORTED`    |
| `output.limit`          | warning  | `W_OUTPUT_LIMIT`          |
| `output.no-statement`   | warning  | `W_OUTPUT_NO_STATEMENT`   |
| `output.options`        | error    | `E_OUTPUT_OPTIONS`        |
| `output.options-unused` | info     | `I_OUTPUT_OPTIONS_UNUSED` |

### 3. Tests

- **`tricc-yaml` round trip.** `output_strategies` (absent, empty, several, an unknown name)
  and `outputs` (unknown keys too) survive a load and save byte for byte.
- **`capabilities.test.ts`:**
  - only the ticked outputs are checked;
  - a ticked output with no statement gives a warning;
  - `outputs.opensrp.app_id: "bad id"` gives `E_OUTPUT_OPTIONS`, and `[bkm, cdss]` passes;
  - `interventions: [nope]` gives `E_OUTPUT_OPTIONS`;
  - `interventions: [hf]` checks only `hf`'s activities;
  - `options` is inherited through `extends`.
- **Shared vectors** from `@tricc/test-data` for `E_OUTPUT_OPTIONS`.
- **Editor:**
  - with no registry, Export to lists the bundled outputs;
  - ticking two outputs writes both and activates their statements;
  - the defaults show and are not written;
  - unticking "All interventions" shows the checklist and writes the ids ticked.
- **e2e:** tick OpenSRP and CHT, set the app id, limit CHT to one intervention, save, reload.

### 4. Phases

1. Read and write `output_strategies` / `outputs`; the bundled statements; Export to (several);
   tick = active; the check on the ticked outputs.
2. Once the tricc RFC is published (statement `options`, the new statement versions, the
   `@tricc/lang` codes): the options form with defaults, the interventions checklist,
   `E_OUTPUT_OPTIONS` with `ajv`, and the per-intervention check.

---

## Decisions

- 2026-12-17:
  - Ticking an output activates its statements; there is one concept, not two.
  - Defaults are always shown, and the list is never empty (dt-test).
  - Every output has an `interventions` option: all by default, otherwise a checklist.
  - Several outputs can be ticked, and several interventions per output.
  - A new project has no output ticked.
  - The options' description and JSON Schema live in the capability statement (tricc RFC).
  - Validation uses a JSON Schema validator (`ajv`), not a hand-written subset.

- 2026-12-17 (phase 1 implementation, spec edits):
  - Export to lists the bundled statements and those loaded in the project; a registry's newer
    version is reached through the statement's Update button (and "Add a statement"), not listed
    in Export to: the registry lists package names, not statements. `exportTargets` takes extra
    statements for when it does.
  - A statement added from a registry or a file is active only when its output is ticked.
  - `output.no-statement` is a warning for every ticked name with no active statement, also when
    the project has no active statement at all.
  - `output_strategies` / `outputs` change with the statements, in the `capabilities` change
    element (proposals, history).
  - `outputs`: an empty block (`opensrp:`) is read as `{}`, as tricc_oo does; a block that is not
    a mapping is dropped (tricc_oo rejects it).
  - The tab badge counts the outputs ticked.

## Open questions

None.
