import type { Project } from '../model/types.js'
import {
  findFunction,
  functionCallGraph,
  functionCycles,
  projectFunctions,
  projectLibraries,
  recursionPath,
  type ProjectFunction,
} from '../terminology/logic-library/index.js'
import { projectRetrievalCodes } from '../terminology/retrieval-library.js'
import { projectExpressions } from '../terminology/retrieval.js'
import {
  bindFunctionCall,
  findCalls,
  isNamedArguments,
  maskStrings,
  matchingParen,
  splitArgs,
} from '../lang/call-binding.js'
import { TABLE_FUNCTIONS } from '../decision-table/calls.js'
import { effectiveAliases } from '../decision-table/file.js'
import { conceptRefExists } from '../terminology/concept-ref.js'
import { findCodeSystem } from '../terminology/dictionaries.js'
import { conceptExists } from './tables.js'
import { issue, type Issue, type IssueLocation } from './types.js'

/**
 * Project functions and the calls to them (feature/20261201-calculate-functions.md §5). Rule ids
 * are the engine's codes (`tricc_oo/converters/cql_library.py`, `tricc_oo/visitors/calls.py`),
 * so both tools name a problem the same way. `W_PARAM_NO_VALUE` and `E_FUNCTION_NOT_EXPORTABLE`
 * are build-time only.
 */
export const E_FUNCTION_UNKNOWN = 'E_FUNCTION_UNKNOWN'
export const E_FUNCTION_RECURSIVE = 'E_FUNCTION_RECURSIVE'
export const E_PARAM_FALLBACK_UNKNOWN = 'E_PARAM_FALLBACK_UNKNOWN'
export const E_PARAM_RETRIEVAL_UNKNOWN = 'E_PARAM_RETRIEVAL_UNKNOWN'
export const W_FUNCTION_NAME_SHARED = 'W_FUNCTION_NAME_SHARED'
/** A library that does not scan, or a define that cannot be read (shared CQL code). */
export const E_CQL_SYNTAX = 'E_CQL_SYNTAX'

export function validateFunctions(project: Project): Issue[] {
  const issues: Issue[] = []
  for (const lib of projectLibraries(project)) {
    const at: IssueLocation = { library: lib.key }
    if (lib.error) {
      issues.push(
        issue(
          E_CQL_SYNTAX,
          'error',
          `The library ${lib.key} cannot be read: ${lib.error} It is shown as text and not changed until it is fixed.`,
          at,
        ),
      )
    }
    for (const e of lib.entries) {
      if (e.error)
        issues.push(
          issue(E_CQL_SYNTAX, 'error', `${lib.key}: ${e.error}`, { ...at, field: e.code }),
        )
    }
  }

  const functions = projectFunctions(project)
  const retrievals = projectRetrievalCodes(project)
  const names = new Set<string>()
  for (const a of Object.values(project.activities))
    for (const n of Object.values(a.nodes)) if (n.name) names.add(n.name.toLowerCase())
  for (const lib of projectLibraries(project))
    for (const e of lib.entries) if (e.kind === 'define') names.add(e.code.toLowerCase())

  // One call graph for every function; a path is looked for only where there is a cycle.
  const calls = functionCallGraph(functions)
  const recursive = functionCycles(functions, calls)
  for (const fn of functions) {
    const where = functionLocation(fn)
    for (const p of fn.problems) issues.push(issue(p.code, 'error', p.message, where))
    issues.push(...paramIssues(project, fn, retrievals, where))
    if (names.has(fn.code.toLowerCase())) {
      issues.push(
        issue(
          W_FUNCTION_NAME_SHARED,
          'warning',
          `The function ${fn.code} has the name of a calculation or define. They do not clash (a call is always written ${fn.code}(…)), but readers may confuse them.`,
          where,
        ),
      )
    }
    const path = recursive.has(fn.code) ? recursionPath(functions, fn.code, calls) : undefined
    if (path) {
      issues.push(
        issue(
          E_FUNCTION_RECURSIVE,
          'error',
          `The function ${fn.code} calls itself (${path.join(' > ')}). A function may call others, but not itself, directly or through them.`,
          where,
        ),
      )
    }
    issues.push(...callIssues(project, fn.body, functions, { ...where, field: 'body' }))
  }

  for (const site of projectExpressions(project)) {
    const where: IssueLocation = {
      ...(site.activityId ? { activityId: site.activityId } : {}),
      ...(site.nodeId ? { nodeId: site.nodeId } : {}),
      ...(site.edgeId ? { edgeId: site.edgeId } : {}),
      ...(site.interventionId ? { interventionId: site.interventionId } : {}),
      field: site.field,
    }
    issues.push(...callIssues(project, site.text, functions, where))
  }
  return issues
}

function functionLocation(fn: ProjectFunction): IssueLocation {
  return { functionCode: fn.code, ...(fn.library ? { library: fn.library } : {}) }
}

/** `E_PARAM_FALLBACK_UNKNOWN`, `E_PARAM_RETRIEVAL_UNKNOWN` for one function's parameters. */
function paramIssues(
  project: Project,
  fn: ProjectFunction,
  retrievals: Set<string>,
  where: IssueLocation,
): Issue[] {
  const out: Issue[] = []
  for (const p of fn.params) {
    if (p.fallback && p.fallbackSystem) {
      if (!conceptRefExists(project, { system: p.fallbackSystem, code: p.fallback })) {
        out.push(
          issue(
            E_PARAM_FALLBACK_UNKNOWN,
            'error',
            `Function ${fn.code}, parameter ${p.name}: the fallback "${p.fallbackSystem}|${p.fallback}" is not a concept of that dictionary${findCodeSystem(project, p.fallbackSystem) ? '' : ' (no dictionary has that url, id or name)'}. Pick another concept, or clear it.`,
            { ...where, field: `param.${p.name}` },
          ),
        )
      }
    } else if (p.fallback && !conceptExists(project, p.fallback)) {
      out.push(
        issue(
          E_PARAM_FALLBACK_UNKNOWN,
          'error',
          `Function ${fn.code}, parameter ${p.name}: the fallback "${p.fallback}" is not in any dictionary, and no question or calculation has that name. Pick another concept, or clear it.`,
          { ...where, field: `param.${p.name}` },
        ),
      )
    }
    const unknown = (p.retrievals ?? []).filter((r) => !retrievals.has(r))
    if (unknown.length) {
      out.push(
        issue(
          E_PARAM_RETRIEVAL_UNKNOWN,
          'error',
          `Function ${fn.code}, parameter ${p.name}: ${unknown.join(', ')} ${unknown.length === 1 ? 'is not a retrieval' : 'are not retrievals'} of the project. Add ${unknown.length === 1 ? 'it' : 'them'} on the Logic tab, or remove ${unknown.length === 1 ? 'it' : 'them'} from the parameter.`,
          { ...where, field: `param.${p.name}` },
        ),
      )
    }
  }
  return out
}

/**
 * The problems of the function calls in one expression: `E_CALL_*` for a project function, and
 * `E_FUNCTION_UNKNOWN` for named arguments given to a function the project does not define.
 */
export function expressionFunctionIssues(
  project: Project,
  text: string,
  where: IssueLocation = {},
  functions: readonly ProjectFunction[] = projectFunctions(project),
): Issue[] {
  return callIssues(project, text, functions, where)
}

function callIssues(
  project: Project,
  text: string,
  functions: readonly ProjectFunction[],
  where: IssueLocation,
): Issue[] {
  if (!text) return []
  const out: Issue[] = []
  for (const call of findCalls(
    text,
    functions.map((f) => f.code),
  )) {
    const fn = findFunction(functions, call.name)!
    const at: IssueLocation = { ...where, range: [call.start, call.end] }
    for (const p of bindFunctionCall(call, fn).problems)
      out.push(issue(p.code, 'error', p.message, at))
  }
  // `Name(…, Tuple{…})` where Name is neither a function, a table function nor an alias.
  const known = new Set([
    ...functions.map((f) => f.code.toLowerCase()),
    ...TABLE_FUNCTIONS.map((t) => t.toLowerCase()),
    ...Object.keys(effectiveAliases(project.aliases)).map((a) => a.toLowerCase()),
    'tuple',
  ])
  const masked = maskStrings(text)
  for (const m of masked.matchAll(/(?<![\w."'])([A-Za-z_][A-Za-z0-9_]*)\s*\(/g)) {
    if (known.has(m[1]!.toLowerCase())) continue
    const open = m.index! + m[0].length - 1
    const close = matchingParen(masked, open)
    if (close < 0) continue
    const args = splitArgs(text, masked, open + 1, close)
    if (!isNamedArguments(args[args.length - 1])) continue
    out.push(
      issue(
        E_FUNCTION_UNKNOWN,
        'error',
        `${m[1]}(…, Tuple{…}): the project has no function ${m[1]}. Check the name, or add the function on the Logic tab.`,
        { ...where, range: [m.index!, close + 1] },
      ),
    )
  }
  return out
}
