import type { CodeSystem, Concept, Project } from '../../model/types.js'
import { calculateCodeSystem, emptyCodeSystem, projectDictionaries } from '../dictionaries.js'
import { type FunctionDraft, functionEntryText } from './functions.js'
import { LOGIC_LIBRARY } from './types.js'
import { withoutDictionaryFunction, dataTypeOfCql } from './dictionary-function.js'

export interface FunctionSave {
  library: string
  code: string
  /** The entry text (doc comment and `define function`). */
  text: string
  /** The code it had, when renamed: that entry is removed. */
  previous?: string
  /** The calculate dictionary, when it must be created first. */
  createCodeSystem?: CodeSystem
  system: string
  /** The calculate concept: label kept, `dataType` = the return type, dictionary extensions moved out. */
  concept: Concept
  /** The concept code it had, when renamed: that concept is removed. */
  previousConcept?: string
}

/**
 * Plan the save of a function from its page. It goes to its own library, else the logic
 * library. The calculate concept with the same code holds its label (created when missing, its
 * `dataType` kept equal to the return type); `function-parameter` / `function-body` extensions
 * a project written by another tool left on it are dropped, since the library now holds them.
 */
export function planFunctionSave(
  project: Project,
  draft: FunctionDraft & { label?: string },
  opts: { library?: string; previous?: string } = {},
): FunctionSave {
  const library = opts.library || LOGIC_LIBRARY
  const dictionary = calculateCodeSystem(project)
  let createCodeSystem: CodeSystem | undefined
  let system = dictionary?.url
  if (!dictionary) {
    createCodeSystem = emptyCodeSystem(
      projectDictionaries(project).find((d) => d.kind === 'calculate')!,
    )
    system = createCodeSystem.url
  }
  const renamed = opts.previous && opts.previous !== draft.code ? opts.previous : undefined
  const existing =
    dictionary?.concepts[draft.code] ?? (renamed ? dictionary?.concepts[renamed] : undefined)
  const base: Concept = existing
    ? withoutDictionaryFunction(existing)
    : { system: system!, code: draft.code, designations: [] }
  const concept: Concept = { ...base, system: system!, code: draft.code }
  const dataType = dataTypeOfCql(draft.returns)
  if (dataType) concept.dataType = dataType
  if (draft.label !== undefined) {
    if (draft.label) concept.display = draft.label
    else delete concept.display
  }
  return {
    library,
    code: draft.code,
    text: functionEntryText(draft),
    ...(renamed ? { previous: renamed } : {}),
    ...(createCodeSystem ? { createCodeSystem } : {}),
    system: system!,
    concept,
    ...(renamed && dictionary?.concepts[renamed] ? { previousConcept: renamed } : {}),
  }
}
