/**
 * The project's CQL libraries read as entries (feature/20261201-calculate-functions.md §1).
 *
 * Every `define function` and `define "name"` of every library in `project.libraries`, with its
 * range in the text and the tags of its doc comment, read as the engine reads them
 * (`tricc_oo/converters/cql_library.py`):
 *
 * ```cql
 * /*
 *  * @param.age: fallback=age_years retrievals=#age_years
 *  *\/
 * define function IsAdult(age Integer, declared Boolean) returns Boolean:
 *   Coalesce(declared, age >= 18)
 * ```
 *
 * An entry is written back by replacing its range only (`replaceEntry`), so comments, the other
 * defines and the order of the file are kept. A library that does not scan (an unclosed comment,
 * string or bracket) is never rewritten.
 */

export * from './types.js'
export * from './text.js'
export * from './dictionary-function.js'
export * from './functions.js'
export * from './save.js'
