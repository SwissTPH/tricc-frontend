import type { CallProblem } from '../../lang/call-binding.js'

/** Constants and shapes of the logic library: its entries, parsed libraries and functions. */

/** Key of the logic library in `project.libraries`: the file `cql/logic.cql`. */
export const LOGIC_LIBRARY = 'logic'
/** Its CQL library name. */
export const LOGIC_LIBRARY_NAME = 'Logic'

/** The calculate dictionary extensions a function may carry (tricc#101 §1). */
export const FUNCTION_PARAMETER_URL = 'http://tricc.org/fhir/StructureDefinition/function-parameter'
export const FUNCTION_BODY_URL = 'http://tricc.org/fhir/StructureDefinition/function-body'

export const E_FUNCTION_TWICE = 'E_FUNCTION_TWICE'
export const E_FUNCTION_SIGNATURE_MISMATCH = 'E_FUNCTION_SIGNATURE_MISMATCH'
export const E_PARAM_TAG_UNKNOWN = 'E_PARAM_TAG_UNKNOWN'

export interface FunctionParam {
  name: string
  /** As written (`Integer`, `FHIR.decimal`); a dictionary parameter may have the TRICC type. */
  type: string
  /** Concept code whose latest value a left-out argument takes. */
  fallback?: string
  /** The fallback's dictionary when the tag names it (`fallback=system|code`), as written. */
  fallbackSystem?: string
  /** Retrieval codes (`#code`) a left-out argument may read, in order. */
  retrievals?: string[]
}

export type FunctionSource = 'library' | 'dictionary'

export interface ProjectFunction {
  code: string
  params: FunctionParam[]
  /** The return type as written in the library, else the dictionary `dataType`. */
  returns: string
  /** The body as written; empty for a declaration (`external`). */
  body: string
  /** The library it is defined in (key of `project.libraries`); '' when only in the dictionary. */
  library: string
  /** Where it is described: the library, the calculate dictionary, or both. */
  sources: FunctionSource[]
  /** `@description`, if any. */
  description?: string
  /** Every doc-comment tag, names lower-cased, values as written. */
  tags: Record<string, string>
  /** Declared only (`external`, or no body anywhere). */
  external: boolean
  /** `@retrieve: false`: the value depends on its arguments only. */
  pure: boolean
  /** Problems found reading its tags or linking it (`E_PARAM_TAG_UNKNOWN`, …). */
  problems: CallProblem[]
}

/** One `define` of a library. */
export interface LibraryEntry {
  library: string
  kind: 'function' | 'define'
  /** The name, without quotes. */
  code: string
  /** `[from, to)` in the library text: the doc comment (if any) through the end of the body. */
  range: [number, number]
  /** The text of `range`. */
  text: string
  /** Offset of `define`. */
  defineAt: number
  tags: Record<string, string>
  /** The expression after `:`, as written (trimmed); `external` for a declaration. */
  body: string
  /** A function's parameters and return type, as written. */
  params?: { name: string; type: string }[]
  returns?: string
  /** The header could not be read. */
  error?: string
}

export interface ParsedLibrary {
  /** Key in `project.libraries`. */
  key: string
  /** `library <name>`, if declared. */
  name?: string
  entries: LibraryEntry[]
  /** The text does not scan: entries are shown as text and never rewritten. */
  error?: string
}
