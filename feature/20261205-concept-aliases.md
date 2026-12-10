# Concept aliases (synonym, broader, narrower)

| Field             | Value                                                                                                                                                                                                                                                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Status**        | Approved (2026-12-05)                                                                                                                                                                                                                                                                                                                                  |
| **Branch target** | `feature/concept-code-change-and-aliases` → `develop` (built with RFC #74)                                                                                                                                                                                                                                                                             |
| **Packages**      | `@tricc/core`, `@tricc/editor`                                                                                                                                                                                                                                                                                                                         |
| **Related**       | `20260825-terminology.md` (§1 storage: TRICC attributes go in `concept.property`), `20261014-project-search-and-dictionaries.md` (dictionaries, search), `20261209-concept-code-change-and-aliases.md` (RFC #74, adds **Keep the old code as a synonym**), RFC "Target CodeSystem per export strategy" (draft; reads these aliases to translate codes) |
| **Cross-repo**    | None in v1: `tricc_oo` already keeps CodeSystem properties it does not use. The export RFC will use them.                                                                                                                                                                                                                                              |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Business description

### The problem

A concept has only one code. The same idea is often known under other codes: an old code kept
after a correction, the code another guideline uses, or a code in an external terminology
(SNOMED CT, LOINC, ICD-11). Today there is nowhere to record that another code means the same
thing, or that it is broader or narrower than the concept.

### What changes for an author

- The concept window has an **Aliases** section. Each row says how another code relates to the
  concept:
  - **Same as.** Another code for this concept.
  - **Broader.** The other code covers more (for example, "fever" for "high fever").
  - **Narrower.** The other code covers less.
- The other code can come from the same dictionary, another dictionary of the project, or an
  external terminology (its system address, for example `http://snomed.info/sct`). The author
  types an external code; no terminology server is queried.
- Concept cards and search show aliases, and project search finds a concept by an alias code.
- After the code-change feature is in, renaming a concept offers **Keep the old code as a
  synonym** (ticked by default).

An alias is information kept next to the concept. Flows keep using the main code.

### Out of scope

- Using an alias in place of the main code in a flow (binding, CQL, table input).
- ConceptMap files, and other relationships (related-to, inexact, not-related-to).
- Looking codes up in an external terminology server.
- Using aliases at export: RFC "Target CodeSystem per export strategy".

---

## Part II — Technical specification

### 1. Storage: CodeSystem properties

A ConceptMap is the FHIR resource for this, but aliases only sit next to a concept, so they are
kept as `concept.property` entries with a `valueCoding`, like `reads` today. Three property
codes, declared in the CodeSystem `property` list when used:

| Property code | UI label | Meaning                                   | Common term                                                    |
| ------------- | -------- | ----------------------------------------- | -------------------------------------------------------------- |
| `synonym`     | Same as  | the coding means the same as this concept | FHIR R5 standard concept property `synonym`; SKOS `exactMatch` |
| `broader`     | Broader  | the coding is broader than this concept   | SKOS `broader` / `broadMatch`                                  |
| `narrower`    | Narrower | the coding is narrower than this concept  | SKOS `narrower` / `narrowMatch`                                |

```jsonc
"property": [
  { "code": "synonym", "uri": "http://hl7.org/fhir/concept-properties#synonym", "type": "Coding" },
  { "code": "broader", "uri": "http://www.w3.org/2004/02/skos/core#broader", "type": "Coding" },
  { "code": "narrower", "uri": "http://www.w3.org/2004/02/skos/core#narrower", "type": "Coding" }
],
"concept": [{
  "code": "fever_high",
  "property": [
    { "code": "synonym", "valueCoding": { "system": "https://tricc.org/CodeSystem/dm", "code": "temp_high" } },
    { "code": "broader", "valueCoding": { "system": "http://snomed.info/sct", "code": "386661006", "display": "Fever" } }
  ]
}]
```

- Model: `Concept.aliases?: ConceptAlias[]` in `core/src/model/types.ts`, with
  `ConceptAlias = { relation: 'synonym' | 'broader' | 'narrower'; system: string; code: string; display?: string }`,
  in file order.
- `core/src/format/codec.ts`: decode the three properties into `aliases`, encode them back in
  order, and add the property declarations when a concept uses them. A round trip leaves other
  properties as they are.
- Yjs document (`document/codec.ts`): kept with the concept like its other fields.
- `conceptAliases(project, key)` and `findByAlias(project, system, code)` in
  `core/src/terminology/` for the dialog and search.

### 2. Editor

An **Aliases** section in `ConceptDialog.tsx`: rows of _relationship_ (Same as / Broader /
Narrower, with a tooltip saying the direction in full: "<other> is broader than <this>"),
_system_ (this dictionary, another project dictionary, or a typed URI with suggestions for SNOMED
CT, LOINC, ICD-11 and UCUM), _code_ (picked from the project dictionaries, typed for an external
system), and optional display. Add, edit and remove rows; each change is one undo step. Hidden
edits for read-only projects. The concept card and project search show alias codes, and search
finds a concept by an alias code.

**Keep the old code as a synonym** in `ChangeCodeDialog` (RFC #74), shown only when every
reference is picked, ticked by default: `changeConceptCode` gets `keepSynonym` and adds a
same-dictionary `synonym` row with the old code.

### 3. Validation

| Rule                      | Severity | When                                                                       |
| ------------------------- | -------- | -------------------------------------------------------------------------- |
| `concept.alias-target`    | warning  | an alias points at a project dictionary code that does not exist           |
| `concept.alias-clash`     | error    | a same-dictionary `synonym` code is also a concept code of that dictionary |
| `concept.alias-ambiguous` | error    | one same-dictionary `synonym` code is on two concepts                      |
| `concept.alias-self`      | warning  | an alias points at the concept itself                                      |

### 4. Tests

- Codec round trip: the three properties, declarations added once, order kept, other properties
  untouched.
- `findByAlias`, validation rules above.
- Aliases section: add, edit and remove rows for each target kind; undo.
- `changeConceptCode` with `keepSynonym` (when RFC #74 is in).

### 5. Phases

1. Model, codec, helpers, validation, with tests.
2. Aliases section, card and search; **Keep the old code as a synonym** in the change-code dialog.

---

## Implementation notes

Choices made while building, where the spec did not say or did not match the code (2026-12-05):

- The CodeSystem schema now accepts `uri` on a property declaration (it refused it). Encoding
  writes the declarations of the alias properties the concepts use, in the order synonym,
  broader, narrower. The reader still does not keep other declarations or unknown concept
  properties (as before this feature); a CodeSystem that had them loses them on save.
- `concept.alias-target` does not apply to a same-dictionary `synonym`: such a synonym is another
  code for the concept (an old code kept after a rename) and is expected not to be a concept;
  `alias-clash` is the check for it.
- The checks live in `core/src/validate/aliases.ts` (`validateAliases`, run by
  `validateProject`); the helpers (`conceptAliases`, `findByAlias`, `aliasDirection`,
  `ALIAS_LABELS`, `ALIAS_SYSTEMS`) in `core/src/terminology/aliases.ts`.

- The Aliases section is in the **Details** tab of the concept window and edits the concept's
  draft like its other fields: the rows are saved with **Save**, which is one undo step, rather
  than one undo step per row change (the window has no undo of its own).
- The code of a project dictionary is typed with that dictionary's codes suggested (up to 500);
  a same-dictionary code need not exist (an old code). An external system is typed, with SNOMED
  CT, LOINC, ICD-11 and UCUM suggested.
- Concept card: one line, e.g. `Same as temp_high · Broader SNOMED CT 386661006 (Fever)`. Project
  search: the concept index matches alias codes (after code and display), and a concept hit
  lists its alias codes (`also …`).
- **Keep the old code as a synonym** (`change-code-keep-synonym`) shows only while every place is
  picked; `changeConceptCode({ …, keepSynonym })` adds the synonym on a rename and ignores it on a
  split.

## Open questions

None.

## Decisions

- 2026-12-05: Aliases are stored as CodeSystem concept properties, not ConceptMap files: they
  stay next to the concept, and the FHIR R5 `synonym` property exists for the main case.
- 2026-12-05: Labels and codes use the common terms: Same as (`synonym`), Broader, Narrower.
- 2026-12-05: An alias cannot replace the main code in a flow (out of scope for now).
