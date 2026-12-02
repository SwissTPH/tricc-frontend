# Calculate functions and a Logic tab over the project's logic library

| Field             | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**        | Implemented (2026-12-01, phases 1–4 on `feature/calculate-functions`, follow-up 2026-12-02; merges after SwissTPH/tricc#110 and the `tricc` phase 4 branch `feature/logic-library-retrievals`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **RFC**           | [#79](https://github.com/SwissTPH/tricc-frontend/issues/79)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Branch target** | `feature/calculate-functions` → `develop`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Packages**      | `@tricc/core`, `@tricc/editor`, `tricc_oo` (retrievals in a library, phase 4)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| **Related**       | Mirror (phase 3) of `tricc/feature/20261125-calculate-functions.md` (SwissTPH/tricc#101, implementation in SwissTPH/tricc#110, not merged yet). `20261109-project-retrievals.md` (new retrievals are written to the logic library, phase 4; a retrieval dictionary is still read). `20261120-decision-table-editor.md` and RFC #59 (same call binding; table inputs gain retrievals; `E_DMN_ARITY` becomes `E_CALL_ARITY`). `20261128-cql-editor-and-readable-view.md` (Insert menu, completion, readable view). `20261125-expression-languages.md` (catalogue functions stay apart from project functions). Retrievals read from a library: new `tricc_oo` input, mirror into `../tricc_oo/feature/` on approval. |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Business description

### The problem

The build engine can now take a calculation written once as a **function**, such as
`IsAdult(age, declared)`, and called wherever it is needed. When a call leaves a value out, the
engine fills it in at the place of the call: from a concept already collected, from an earlier
call of the same function, or from a record (a retrieval). This fixes the loops that appear
when several drawn versions of the same calculation wait for each other.

None of this can be done in the editor. Authors cannot create a function, list its parameters,
say where a missing value comes from, or see it in the Insert menu. Retrievals are in the
Dictionary tab next to concepts, although they say how a value is obtained, not what it means.

### What changes for an author

- A new **Logic** tab in the left panel lists three entries with their counts, **Tables**,
  **Functions** and **Retrievals**, like the Dictionary tab lists its dictionaries. Each opens its
  list in the main area: a table with a search, a **+** button and one row per table, function or
  retrieval; a row opens it. Retrievals move there from the Dictionary tab; the Dictionary tab
  keeps only concepts (terminology).
- The **Tables** tab is removed: decision tables are the Tables list of the Logic tab, and every
  link that opened the Tables tab (the overview, the command palette, the breadcrumbs) opens it
  there. Tables keep their own files; only where they are listed changes.
- What the Logic tab shows is saved in the project's **logic library**, a CQL file. The author
  edits it through forms; the file is also what the build and other tools read, and it can be
  opened as text.
- **+ Function** opens a function page:
  - name, label and what it returns (yes/no, number, text, date…);
  - its parameters, each with a name, a type, a **fallback concept** ("if not given, use the
    latest value of…") and the **retrievals allowed** for it ("else read it from the record");
  - the formula, in the same CQL editor as a calculate, with its readable view; the parameters
    can be inserted like concepts, and other functions can be called, as in any expression.
    A function may not end up calling itself.
- A function already written in another CQL library of the project opens on the same page and
  can be edited the same way; it stays in its own file.
- Retrievals keep the same form as today (where, what, which concept, how far back). Once the
  engine reads them from a library (phase 4), new retrievals are saved in the logic library. A
  project that still has a retrieval dictionary keeps it as it is; nothing is moved
  (retrievals were not in use yet).
- Where the library names a concept (a fallback, what a retrieval reads), it gives the concept's
  code, or its dictionary and code when the code alone could name another concept.
- In any expression, the Insert menu and completion offer the project's functions next to the
  built-in ones. A call is shown in the readable view as the function's label with its values,
  for example "is adult (age estimated)".
- Clicking a call, in a calculate or in another function, shows each parameter and where its
  value will come from: given in the call, "no value" (`null`), or left out → fallback concept,
  earlier call, retrieval, nothing. From there, **Open function** goes to the function's page.
  A call to a decision table (`DMN('table', …)`) shows its inputs the same way (left out → the
  column's concept, earlier call, retrieval, nothing), and **Open table** opens it in Logic ›
  Tables, as a row of the Tables list does. A call to an unknown table has no link; its error
  stays.
- A decision table input can also list the retrievals allowed for it, next to its concept.
- Mistakes are shown in plain words: a call with too many values, an unknown parameter name,
  a value given twice, a fallback or retrieval that does not exist, a function defined twice.
- The function page lists where the function is called.

### Out of scope

- Running a build from the editor, so the per-build "data needs" report written by the engine
  is not shown yet; the call view shows what the author declared, not the build's result.
- Turning existing drawn calculations into functions.
- A function calling itself, directly or through other functions (the engine rejects it).
- Prerequisites (`requires`, tricc#104).
- Moving decision tables into the logic library: they stay in their own files (`tables/`).

---

## Part II — Technical specification

### 1. The logic library (`@tricc/core`)

- `cql/logic.cql`, library `Logic`, listed in `tricc.yaml` `libraries` and held in
  `project.libraries` (`Y.Text`, as today). Created with the first function.
- A library `tricc.yaml` lists outside `cql/` (the engine's `libraries: [libraries/*.cql]`) is
  read under its file name and written back to the same path (`project.libraryPaths`).
- A `/* */` comment right before a `define` is its doc comment, blank lines between included,
  as the engine reads it (the last hidden token before `define`).
- `terminology/logic-library.ts` reads every library in `project.libraries` into
  `LibraryEntry[]`: each `define function` and `define "#code"` with its range in the text and
  its doc-comment tags. It writes an entry back by replacing that range only, so comments,
  other defines and the order of the file are kept, and two authors editing two entries do not
  conflict.
- A function, read from its `define function F(p T, …) returns R: <body>` and tags as the
  engine reads them (`tricc_oo/converters/cql_library.py`):
  ```cql
  /*
   * @param.age: fallback=age_years retrievals=#age_years
   * @param.declared: fallback=declared_adult
   */
  define function IsAdult(age Integer, declared Boolean) returns Boolean:
    Coalesce(declared, age >= 18)
  ```
  ```ts
  interface FunctionParam {
    name: string
    type: string
    fallback?: string // concept code
    fallbackSystem?: string // its dictionary, when the tag says `fallback=system|code`
    retrievals?: string[] // '#code'
  }
  interface ProjectFunction {
    code: string
    params: FunctionParam[]
    returns: string
    body: string
    library: string // file it is defined in
  }
  ```
  `projectFunctions(project)` is the one list the editor reads.
- A concept in a tag (`@param.<name>: fallback=`, `@retrieval.reads`) is `code` or
  `system|code`, the system a dictionary url, id or name, the code after the last `|`
  (`terminology/concept-ref.ts`: `parseConceptRef`, `conceptRefSystem`, `conceptRefText`). A
  bare code is the first dictionary that holds it, as the engine reads it
  (`lookup_codesystems_code`). The editor writes the code alone only when the concept is in the
  default or the calculate dictionary and in no other one (`bareCodeIsEnough`), else
  `url|code`; the function page's fallback picker lists each dictionary's concepts and follows
  that rule. A `system."code"` fallback keeps the code, as in the engine.
- Label and translations stay on a concept of the calculate dictionary with the same code, as
  the engine links them (tricc#101 §1). The editor creates that concept with the function and
  keeps its `dataType` equal to `returns`. The dictionary-side `function-parameter` /
  `function-body` extensions are read (a project written by another tool) and moved into the
  library on the first edit; the editor does not write them.
- `TableColumn` gains `retrievals?: string[]` (inputs only), read and written next to `concept`
  in `decision-table/file.ts`.
- Mutations (`document/mutations.ts`): `setLibraryEntry(library, code, text)`,
  `removeLibraryEntry(library, code)`, on the library `Y.Text`.

### 2. Calls

- `lang/call-binding.ts` finds calls and binds them, for both `DMN(...)` (and aliases) and
  project function calls: positional arguments, then a trailing `Tuple{ name: value }`, `null`
  kept as "no value". (`decision-table/calls.ts` did not read the `Tuple{…}` before; its
  bracket helpers move there.)
- `bindingPlan(call, fn)` returns, per parameter, `passed | null | fallback(concept) |
earlierCall | retrieval(code) | none` as declared. "Earlier call" is shown as possible, not
  resolved: only the build knows the walk order.
- `usage.ts` counts function calls in every expression, for "Called in" and for search (#39).

### 3. Editor (`@tricc/editor`)

- `project/ActivityNavigator.tsx`: tab `logic` ("Logic") between Dictionary and Media. Its
  panel lists three entries, Tables, Functions and Retrievals (`nav-logic-<list>`, with a
  count), styled and behaving like the dictionary chips: a click opens that list in the main
  area, `aria-current` on the open one; the tab itself opens the list last open (Tables at
  first). The `retrieve` dictionary is no longer listed under Dictionary. The top-level Tables
  tab is removed.
- `logic/LogicView.tsx`: `LogicList` (`tables | functions | retrievals`) and the three lists,
  built like `terminology/DictionaryView.tsx` (a header with a search and a **+** button, a
  table, Enter or a click on a row opens it):
  - Tables: `tables/TablesView.tsx` unchanged (+ Table, Import, the table editor). Tables stay
    `tables/<id>.yaml` files listed under `decision_tables`, not in the logic library.
  - Functions: name, label, parameters, returns, call sites; **+ Function**; a row opens
    `FunctionView`.
  - Retrievals: code, label, what it reads (the dictionary's one-liner, `retrievalReads`), uses;
    **+ Retrieval** (written to the logic library, §4); a row opens the retrieval form.
  - The Functions and Retrievals headers keep an "Open … as text" button per CQL library (the
    `CqlEditor` over the whole file).
- `project/ProjectWorkspace.tsx`: the open list (`logicList`) and the table open in it. The
  overview's Decision tables link and `OverviewView` `'tables'` (also `'functions'`,
  `'retrievals'`) open Logic with that list; breadcrumbs read Logic › Tables › `<table>`, Logic ›
  Functions › `<function>`; the palette has Go to logic, Go to decision tables, Go to functions
  and Go to retrievals. Nothing of this is persisted, so no stored value needs mapping.
- `logic/FunctionView.tsx` (new folder `logic/`; `terminology/RetrievalFields.tsx` moves
  there): name, label, return type, a parameters table (name, type, fallback concept picker,
  retrievals multi-pick), the body in the same `CqlEditor` as calculates (parameters offered in
  completion and Insert as a "Parameters" group; project functions offered as in any
  expression, minus the function itself and those that call it), "Called in" (calculates and
  other functions). Saving writes the `define` and its tags.
- `cql/InsertMenu.tsx`: a "Project functions" group above the catalogue functions;
  `functionCallText` gets the parameter names from `projectFunctions`. `cql/readable.ts` labels a
  project function call with the concept's display; `CqlReadable` opens a call popover with the
  `bindingPlan` rows and an **Open function** link (`onOpenFunction(code)`, routed like
  `onOpenDictionary`). Same popover in a calculate and in a function body. A `DMN('table', …)`
  call to a known table opens the same rows from `bindTableCall` (an input's `concept` is its
  fallback, then its `retrievals`) and an **Open table** link (`onOpenTable(id)`, routed like
  `onOpenFunction`: Logic › Tables › `<table>`, as a Tables list row); `TableAssist`'s signature
  of the call being edited has the same link. An unknown table has no popover or link; its
  error stays.
- `tables/`: the input column settings get a retrievals multi-pick next to the concept.

### 4. Retrievals in the logic library (phase 4, needs `tricc_oo`)

- A retrieval becomes `define "#code": <expression>` with tags for what the form edits today:
  ```cql
  /*
   * @retrieval.context: history
   * @retrieval.function: Latest
   * @retrieval.reads: weight
   * @retrieval.period: P30D
   */
  define "#prev_weight":
    ValueAsDecimal(First((("HistoryObservations") O where ObservationHasCode(O, 'weight') and (O.effective as FHIR.dateTime).value >= Now() - 30 days sort by (effective as FHIR.dateTime).value desc)).value)
  ```
  Tags, agreed with tricc (`tricc/feature/20261201-logic-library-retrievals.md`):
  `@retrieval.context`, `@retrieval.function` (the "what"; absent: the context's default),
  `@retrieval.reads` (a concept: `code` or `system|code`, §1),
  `@retrieval.period`, and for `custom` `@retrieval.cql` (the CQL as written, when it has
  `{{code}}` / `{{period}}`) and `@retrieval.xlsform`. A tag value is one line.
  The body is what the engine writes for the define in a logic library
  (`terminology/retrieval-library.ts` `retrievalCqlBody`, a port of
  `populate_helper.retrieval_library_body`, checked against the shared vectors in
  `terminology/__vectors__/retrieval-cql.json`, a copy of tricc's
  `tests/data/retrieval_cql_vectors.json`): the FHIR Helper read with its records query inlined,
  on one line, since a logic library cannot hold the Helper's shared `"#weight@P3M:records"`
  define. The records query is
  `(("<Encounter|History><Resource>s") <alias> where <HasCode>[ and <time> >= <since>] sort by <field> desc)`,
  the resource from the concept read's `conceptType` (`conceptResource`, the engine's
  `CONCEPT_TYPE_TO_FHIR`: Observation, Condition, Procedure, MedicationRequest,
  MedicationDispense; anything else reads as an Observation). An encounter Observation `Latest`
  keeps the default repeat slot (`ObservationRepeatIndex(O) is null or … = 1`); a drug is matched
  with `IsValidMedicationRequest(M, <since or Now()>, Now())` and no time filter. The read of the
  records is the engine's `_RECORD_READS` (an Observation `Latest` converted to the value type,
  `ValueAsDecimal(…)`); a read the engine does not support is `null`. For `custom`, the body is
  the author's CQL with the placeholders filled (`null` when one cannot be filled: a placeholder
  is not standard CQL).
- Functions of an encounter or history retrieval (`@retrieval.function`), as in tricc's
  catalogue: `Latest` (default), `Exists`, `Count`, `LatestDate` (date of the latest record), and
  the prescription reads `Dosage`, `Drug`, `Duration`, `Quantity`, `Dispensed` (the latest valid
  MedicationRequest of the drug). A prescription read needs a drug concept (recorded as a
  MedicationRequest: `conceptType` drug, medication or treatment): the form shows them disabled
  with that reason until one is read, and validation reports `retrieval.reads-not-drug` (the
  engine's `check_reads_resource`, which has no error code).
  The label and its translations are the calculate concept with the same `#code`.
- `tricc_oo`: `cql_library` reads these defines into `project.retrievals`, as the retrieval
  dictionary does now; the dictionary stays readable for older projects. Mirror into
  `../tricc_oo/feature/` on approval.
- No migration: a retrieval dictionary is read and written as it is (retrievals were not in use
  yet). New retrievals are written to the logic library, also when the project has a retrieval
  dictionary: **+ Retrieval** on the Logic tab (`logic/RetrievalDialog.tsx`) and Move to
  retrieval from a prefilled value node (`retrieval-migration.ts`, `planRetrievalSave`). Move
  to retrieval reuses an identical retrieval of the library or the dictionary; when the code is
  taken by a different one, the new code is numbered (`#prev_weight_2`).
- `projectRetrievals(project)` is the one list (library first, then a dictionary an older
  project still has); names, Insert, validation, capabilities and the Logic tab read it. The
  Logic tab edits a library retrieval in `logic/RetrievalDialog.tsx` (same fields); a dictionary
  one keeps the concept dialog and stays in the dictionary.
- `E_RETRIEVAL_TWICE` (a code twice, or in the library and the dictionary) and
  `E_RETRIEVAL_TAG` (an unknown `@retrieval.*` tag or context), as in tricc.

### 5. Validation and errors (`validate/functions.ts`, `validate/tables.ts`)

Same codes as the engine, plain-word messages:

- `E_FUNCTION_UNKNOWN`, `E_FUNCTION_TWICE`, `E_FUNCTION_SIGNATURE_MISMATCH`,
  `W_FUNCTION_NAME_SHARED`;
- `E_CALL_ARITY`, `E_CALL_ARG_UNKNOWN`, `E_CALL_ARG_TWICE` for functions and tables
  (`E_DMN_ARITY` in `validate/tables.ts` renamed; `E_DMN_TABLE_*`, `E_DMN_TYPE`, `E_DMN_SHAPE`,
  `E_DMN_CONCEPT` keep their names);
- `E_PARAM_FALLBACK_UNKNOWN` (a `system|code` fallback is looked up in that dictionary only),
  `E_PARAM_RETRIEVAL_UNKNOWN`, `E_PARAM_TAG_UNKNOWN`;
- `E_FUNCTION_RECURSIVE`: a function that calls itself through the call graph of the
  libraries, with the path (`A > B > A`). Checked in the editor; the engine stops on it only
  at depth 16 (`tricc_oo/visitors/calls.py`, `MAX_CALL_DEPTH`), with a plain error. The same
  check in the engine is tracked in SwissTPH/tricc#113;
- a library that does not parse: the entry is shown as text with the error, never rewritten
  (`E_CQL_SYNTAX`, the shared lang code). The main entry checks comments, strings, brackets and
  the `define` headers without loading the parser;
- a table input left out with neither a concept nor a retrieval stays an editor error
  (`E_CALL_ARITY`), though the engine binds it to no value with `W_PARAM_NO_VALUE`.

`W_PARAM_NO_VALUE` and `E_FUNCTION_NOT_EXPORTABLE` stay build-time only.

### 6. Tests

- core: library read and write (an edit changes only its entry; comments and other defines
  kept; a file that does not parse is left alone); `@param` tags; dictionary extensions read
  and moved; `call-binding` on positional, named, `null`, mixed; `bindingPlan`; every
  validation code (a call chain `A > B > C` passes, `A > B > A` fails); table input retrievals
  round-trip; usage counts, including calls from function bodies.
- editor: the Logic tab lists Tables, Functions and Retrievals with their counts and each opens
  its list; there is no Tables tab; the overview's Decision tables link opens Logic › Tables; the
  Dictionary tab no longer lists retrievals; create a function, add parameters with fallback and retrievals, write a body
  with a parameter and a call to another function; edit a function from another library;
  Insert offers the project function (not the function itself in its own body); the call
  popover and **Open function**; a table call's popover rows and **Open table** (also from the
  signature while editing), none for an unknown table.
- Fixture: the `is_adult` two-activity case of `tricc/tests/data/projects/calculate_functions/`
  loads, saves unchanged and validates clean. The copy in
  `packages/core/src/terminology/__fixtures__/` is identical to tricc's (tricc's activities now
  carry edge ids, which the editor's activity format requires).
- Phase 4: the retrieval dictionary is read and written as it is (no move); new retrievals and
  Move to retrieval write to the logic library, also next to a dictionary; `system|code` in
  `@retrieval.reads` and `@param` fallbacks (read with a url, id or name; written only when
  needed; checked in that dictionary). tricc's `calculate_functions_library` fixture (written in
  library form) builds to the same output as `calculate_functions`. The bodies match tricc's shared vectors, the 4 cases
  `LatestDate`, procedure `Latest`, drug `Latest` and drug `Dosage` included; a prescription
  function is offered disabled without a drug concept and reported on a concept that is not one.

### 7. Phases

1. Core: logic library read/write, `ProjectFunction`, `call-binding`, validation, `E_CALL_*`
   rename.
2. Logic tab, retrievals listed there (still stored in the retrieval dictionary), function page.
3. Calls in the CQL editor: Insert, completion, readable label, call popover; table input
   retrievals.
4. Retrievals stored in the logic library, with the `tricc_oo` change (no migration).

---

## Open questions

None.

## Decisions

- 2026-12-01: The tab is named **Logic**: it holds how a value is obtained (functions,
  retrievals, later perhaps decision tables), not data. (@delcroip)
- 2026-12-01: Functions are stored in the project's logic library (`cql/logic.cql`) and
  edited read-write; functions in other libraries are editable in place. The dictionary keeps
  only their label and translations. (@delcroip)
- 2026-12-01: A function body is edited in the same CQL editor as a calculate and can call
  other functions; only recursion is excluded. A call links to its function. (@delcroip)
- 2026-12-01: Retrievals move to the logic library too, once `tricc_oo` reads them from there
  (phase 4). (@delcroip)
- 2026-12-01: Decision tables stay in the Tables tab; revisit once #59 lands. (@delcroip)
- 2026-12-01: A non-custom retrieval is written to the library with its generated CQL body, so
  the file is a complete library; the tags stay the source of truth for the form. (@delcroip)
- 2026-12-01: Work starts now; the frontend PR merges after SwissTPH/tricc#110. Phase 4's
  `tricc_oo` change builds on `feature/calculate-functions`. (@delcroip)
- 2026-12-01: Approved for implementation, phases 1–4. (@delcroip)
- 2026-12-02: The retrieval tag names are accepted as picked. (@delcroip)
- 2026-12-02: `system|code` works for a concept in general: every tag that names a concept in the
  logic library (`@param.<name>: fallback=`, `@retrieval.reads`) accepts `code` or
  `system|code`, in the editor and in tricc. (@delcroip)
- 2026-12-02: No migration: retrievals were not in use yet. The retrieval dictionary is not
  moved into the logic library on read; new retrievals are written there directly. (@delcroip)
- 2026-12-02: The tricc YAML fixtures carry edge ids, so the editor can open them and the copy
  here is identical to tricc's. (@delcroip)
- 2026-12-02: The status stays Implemented. Recursion detection in the engine is tracked in
  SwissTPH/tricc#113, not here. (@delcroip)
- 2026-12-02: A table input with neither a concept nor a retrieval stays an error (E_CALL_ARITY):
  naming a concept keeps a table comprehensive, although the value is meant to come from the call
  sites. Revisit if it gets in the way. (@delcroip)
- 2026-12-02: The Logic tab has three entries, Tables, Functions and Retrievals, each opening its
  list in the main area like the dictionaries; the top-level Tables tab is removed. Tables keep
  their own files. (@delcroip)
- 2026-12-02: A decision-table call links to its table (Open table), like Open function. (@delcroip)
- 2026-12-02: A retrieval's library body inlines its records query, as tricc writes it (tricc#127). (@delcroip)
