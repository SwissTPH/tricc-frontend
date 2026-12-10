# Changing a concept code (rename everywhere, split, or merge)

| Field             | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Status**        | Approved (2026-12-05, RFC #74; merge 2026-12-09, in conversation)                                                                                                                                                                                                                                                                                                                                                                                                            |
| **Branch target** | `feature/concept-code-change-and-aliases` → `develop`                                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Packages**      | `@tricc/core`, `@tricc/editor`                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **Related**       | `20260825-terminology.md` (§8 "code rename rewriting references", §10 phase 5: specified here), `20261008-data-dictionary-and-concept-texts.md` (a node's `name` is its concept code in the default dictionary), `20261014-project-search-and-dictionaries.md` (dictionaries), `20261125-expression-languages.md` (CQL references), `20261205-concept-aliases.md` (split out of this RFC: synonym / broader / narrower), RFC "Target CodeSystem per export strategy" (draft) |
| **Cross-repo**    | None: the project files keep their shape, only codes change.                                                                                                                                                                                                                                                                                                                                                                                                                 |

Valid status values: `Draft` → `Approved` → `Implemented` → `Superseded`.

---

## Part I — Business description

### The problem

A concept's code is fixed once the concept exists. A code that was badly chosen, imported from
draw.io, or made from a generic name cannot be corrected. The only way out is a new concept,
then finding and fixing every question, answer, condition and calculation by hand.

The same maintenance need appears when one concept turns out to cover two ideas: some of its
uses should move to a new code, the others keep the old one.

### What changes for an author

- **Change code…** in the concept window asks for the new code. It then lists every place that
  uses the concept: questions and answers, conditions and calculations written in CQL,
  decision-table inputs, prefilled values. Each place has a checkbox. **All** and **None** set
  every box, and boxes can be picked one by one. The places are grouped by activity, with the
  text around each CQL use shown.
  - **All places picked (rename):** the concept takes the new code everywhere.
  - **Some places picked (split):** the old concept stays for the places left out. A copy with
    the new code takes the picked places.
  - **The new code is an existing concept (merge):** under the code field the window says
    "Concept code … exists. How do you want to proceed?" with two buttons side by side:
    - **Replace concept details:** the existing concept takes the texts, flavours and details
      of the concept being changed.
    - **Migrate usage to existing concept:** the existing concept keeps its details; the
      flavours it does not have are copied over, so the moved questions keep their texts.

    Either way the picked places then use the existing concept. When all places are picked, the
    old concept is removed. Changing the code or Cancel stops the merge: the change button stays
    disabled until a choice is made, and reads **Merge** (all places) or **Move** (some).

  - One click on Undo reverts the whole change.
- When the Concept aliases feature is in, a rename also offers **Keep the old code as a
  synonym** (ticked by default). That option belongs to the aliases RFC; this feature works
  without it.

### Out of scope

- Aliases (synonym, broader, narrower): separate RFC.
- Using an old code or an alias in place of the main code.
- Changing a code in another project or in a shared dictionary used by several projects.
- Merging into a retrieval code (`#…`): an existing retrieval code is still refused.

---

## Part II — Technical specification

### 1. References

`conceptUsage` (`core/src/terminology/usage.ts`) covers node and answer bindings only. A new
`conceptReferences(project, key): ConceptRef[]` lists every reference, in activity and node
order:

```ts
type ConceptRef =
  | { kind: 'node'; activityId: string; nodeId: string; via: 'concept' | 'name' }
  | {
      kind: 'option'
      activityId: string
      nodeId: string
      optionId: string
      via: 'concept' | 'name'
    }
  | { kind: 'source'; activityId: string; nodeId: string } // populate `source`
  | { kind: 'cql'; where: CqlFieldRef; from: number; to: number } // a quoted "code"
  | { kind: 'table'; tableId: string; column: string } // TableColumn.concept
  | { kind: 'retrieval'; code: string } // a retrieval reading it
```

- `via: 'name'`: the implicit binding (the node or answer `name` is the code, default or
  calculate dictionary). Changing the code renames it.
- `CqlFieldRef` names the field: node `relevance` / `calculate` / `constraint` / `expression` /
  `reference`, an edge condition, activity and intervention `applicability`, and a block-call
  argument. CQL references are found with `presentCql` name tokens, so text inside strings
  never matches. A name that is both a node name and the code counts once.
- `conceptUsage` stays as it is for the counts it feeds today.

### 2. Mutation

`tx.changeConceptCode({ key, to, refs })` in `core/src/document/mutations.ts`, as one
transaction (one undo step):

- `to` must pass the dictionary's code rule (`CODE`, or `RETRIEVAL_CODE` for `#…`), and must not
  already be a code in that dictionary.
- All references picked (rename): the concept is re-keyed (`concepts`, `conceptOrder` keep
  their place).
- Some references picked (split): the concept is copied under `to` (designations, flavours,
  properties, retrieval), and only the picked references are rewritten. The copy is not linked
  to the original.
- Rewriting: `concept.code`, node or answer `name` (when `via: 'name'`), `source`,
  `TableColumn.concept`, and the CQL text, replaced at `from..to` and applied from the end of each
  field. Flavour codes and translations keyed by concept move with it.
- A `keepSynonym` option is added by the aliases RFC; it is not part of this one.
- **Merge** (`merge: 'migrate' | 'replace'`): `to` may be an existing code of the same
  dictionary only with `merge` set (`conceptCodeTaken` returns that concept;
  `conceptCodeProblem(…, merge)` accepts it). `replace` writes the changed concept over it,
  `migrate` keeps it and appends the designations of the flavours it lacks. The existing concept
  keeps its place in the order; a rename (all picked) removes the old concept instead of
  re-keying it, and `keepSynonym` puts the old code on the existing concept as a synonym. Never
  for retrieval codes.

### 3. Dialog

`editor/src/terminology/ChangeCodeDialog.tsx`, opened from **Change code…** in
`ConceptDialog.tsx`. The code field there stays read-only. The dialog has the new code field with
the same checks as creation, the reference list (a checkbox per row, grouped by activity,
tri-state group boxes, **All** / **None**, CQL rows showing about 40 characters around the use in
the readable form), and **Change** / **Cancel**. The button reads **Rename** when everything is
picked and **Split** otherwise. Hidden for parameter concepts and read-only projects.

A code the dictionary already has shows a box under the code field (`change-code-merge`):
"Concept code … exists (display). How do you want to proceed?", then **Replace concept details**
(`change-code-merge-replace`) and **Migrate usage to existing concept**
(`change-code-merge-migrate`) side by side, as toggle buttons. Editing the code clears the choice.
With no choice, the change button is disabled; with one it reads **Merge** (all picked) or
**Move**.

### 4. Tests

- `conceptReferences`: each kind, a CQL name inside a string not matched, a name used both as
  node name and code counted once.
- `changeConceptCode`: rename everything, split with some references, code clash refused, one undo
  step, the YAML and CodeSystem written as expected, no change outside the picked references.
- `ChangeCodeDialog`: All / None / one by one, group boxes, Rename / Split label.
- Merge: an existing code refused without a choice; migrate with every place (old concept
  removed, flavours copied, synonym kept); replace with some places; one undo step; in the dialog,
  the choice box, the choice cleared when the code changes, Merge / Move labels.
- Playwright: change a code used by a question, a condition and a table input, keep one place,
  then undo.

### 5. Phases

1. `conceptReferences` and `changeConceptCode`, with tests.
2. The Change code dialog and the Playwright test.

---

## Implementation notes

Choices made while building, where the spec did not match the code (2026-12-05):

- The reference type is `ConceptReference` (`core/src/terminology/references.ts`): the model
  already exports a `ConceptRef` (a `{ system, code }` binding).
- `presentCql` lives in `@tricc/editor`, which core cannot import. Core reads quoted names with
  `cqlNames`, written to the same rules (`'…'` strings skipped, so a name inside a string never
  matches). `CqlFieldRef` is an `ExpressionSite` without its text, so every field
  `projectExpressions` lists is covered (node fields, block-call arguments, answer relevance, edge
  conditions, activity and intervention applicability).
- A bare code (CQL name, table column `concept`) is taken to mean the concept only when it is in
  the default, calculate or retrieval dictionary: names do not read other dictionaries.
- One more reference kind, `value`: a node's `notAvailable.concept`, and a call argument
  (`args.<name>`) bound to the concept on a node or an intervention. Leaving them out would leave
  dangling bindings after a rename.
- `mutations.ts` is now the folder `core/src/document/mutations/`: the plan is
  `planConceptCodeChange` (pure, in `references.ts`), applied by `changeConceptCode` in
  `mutations/terminology.ts`. A split copy goes right after the original in the dictionary order.
- A retrieval code (`#…`) defined in a logic library: a rename rewrites the `define` in place, a
  split adds a copy. Retrievals that read the concept get their `@retrieval.reads` rewritten.
- Dialog: **Change code…** sits beside the read-only code field. The change is applied at once
  and closes the concept window, which was opened on the old code (its unsaved edits are
  discarded; the button's tooltip says so). With places to pick and none picked, the button is
  disabled ("Pick at least one place, or all of them to rename"). The undo gesture is broken
  before and after, so the change is one undo step of its own.
- Not rewritten (outside the spec's list): function bodies in the logic library, decision table
  cells, page parameter defaults, and discussions anchored to the concept (they live in a
  separate document, outside undo).

## Open questions

None.

## Decisions

- 2026-12-05: Renaming / splitting and aliases are two features. This RFC keeps renaming and
  splitting (maintenance); aliases move to their own RFC.
- 2026-12-05: A split does not link the copy to the original automatically.
- 2026-12-09: A new code that already exists asks under the code field: replace concept details,
  or migrate usage to the existing concept; changing the code or Cancel stops it (user, in
  conversation). Merging was out of scope before.
- 2026-12-05: Using an alias in place of the main code is out of scope for now.
- 2026-12-05: Choosing a target CodeSystem at export goes to its own draft RFC (frontend and
  `tricc_oo`).
