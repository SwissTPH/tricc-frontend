import type { Concept } from '../../model/types.js'
import type { CallProblem } from '../../lang/call-binding.js'
import {
  FUNCTION_PARAMETER_URL,
  FUNCTION_BODY_URL,
  type ProjectFunction,
  type FunctionParam,
  E_PARAM_TAG_UNKNOWN,
} from './types.js'

/** A function declared on a calculate concept (dictionary function), and CQL type names. */

type Ext = { url?: string; extension?: Ext[]; [key: string]: unknown }

function extensionsOf(concept: Concept): Ext[] {
  const list = concept.extra?.['extension']
  return Array.isArray(list) ? (list as Ext[]) : []
}

/** Whether a concept carries a function (parameters or a body as dictionary extensions). */
export function hasDictionaryFunction(concept: Concept): boolean {
  return extensionsOf(concept).some(
    (e) => e.url === FUNCTION_PARAMETER_URL || e.url === FUNCTION_BODY_URL,
  )
}

/** A dictionary function (a project written by another tool), as the engine reads it. */
export function dictionaryFunction(concept: Concept): ProjectFunction | undefined {
  const exts = extensionsOf(concept)
  if (!hasDictionaryFunction(concept)) return undefined
  const problems: CallProblem[] = []
  const params: FunctionParam[] = []
  for (const e of exts.filter((x) => x.url === FUNCTION_PARAMETER_URL)) {
    const p: FunctionParam = { name: '', type: '' }
    for (const sub of e.extension ?? []) {
      const v = (sub['valueString'] ?? sub['valueCode']) as string | undefined
      if (sub.url === 'name') p.name = String(v ?? '')
      else if (sub.url === 'type') p.type = String(v ?? '')
      else if (sub.url === 'fallback') {
        const coding = sub['valueCoding'] as { code?: string } | undefined
        const code = coding?.code ?? v
        if (code) p.fallback = String(code)
      } else if (sub.url === 'retrieval' || sub.url === 'retrievals') {
        if (v) (p.retrievals ??= []).push(...String(v).split(/\s+/).filter(Boolean))
      } else {
        problems.push({
          code: E_PARAM_TAG_UNKNOWN,
          message: `Function ${concept.code}: "${sub.url}" is not a parameter field.`,
        })
      }
    }
    params.push(p)
  }
  const body = exts.find((x) => x.url === FUNCTION_BODY_URL)?.['valueExpression'] as
    { expression?: string } | undefined
  return {
    code: concept.code,
    params,
    returns: concept.dataType ?? '',
    body: body?.expression ?? '',
    library: '',
    sources: ['dictionary'],
    tags: {},
    external: !body?.expression,
    pure: false,
    problems,
  }
}

/** The concept with the function extensions removed (they move to the library). */
export function withoutDictionaryFunction(concept: Concept): Concept {
  const kept = extensionsOf(concept).filter(
    (e) => e.url !== FUNCTION_PARAMETER_URL && e.url !== FUNCTION_BODY_URL,
  )
  const extra = { ...(concept.extra ?? {}) }
  if (kept.length) extra['extension'] = kept
  else delete extra['extension']
  const next: Concept = { ...concept }
  if (Object.keys(extra).length) next.extra = extra
  else delete next.extra
  return next
}

// --- types ---------------------------------------------------------------------

const CQL_TO_DATA_TYPE: Record<string, string> = {
  boolean: 'boolean',
  integer: 'integer',
  long: 'integer',
  decimal: 'decimal',
  string: 'string',
  date: 'date',
  datetime: 'dateTime',
  quantity: 'quantity',
  code: 'coded',
  coding: 'coded',
  concept: 'coded',
  codeableconcept: 'coded',
}

/** The dictionary data type of a CQL type (`Boolean`, `System.Decimal`, `FHIR.decimal`). */
export function dataTypeOfCql(type: string): string | undefined {
  return CQL_TO_DATA_TYPE[type.trim().split('.').pop()!.toLowerCase()]
}

/** The types a function or parameter can have, as the editor offers them. */
