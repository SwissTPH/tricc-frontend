import type { ConceptKey } from '@tricc/core'
import type { LogicList } from '../logic/LogicView.js'

/**
 * Where the author is inside an open project: the overview, an activity (with the trail of gotos
 * that led there) or one of the side views. The workspace reports it so a host can keep it in the
 * URL, and takes it back on back / forward or a pasted link.
 */
export type WorkspaceRoute =
  | { view: 'overview' }
  | { view: 'activity'; trail: string[] }
  | { view: 'segments' | 'activities' | 'blocks' | 'media' }
  /**
   * The Logic tab: one of its lists, and the table, function or retrieval open over it (`open` is
   * a table id on the Tables list, a code on the others).
   */
  | { view: 'logic'; list: LogicList; open?: string }
  | { view: 'dictionary'; system?: string; concept?: ConceptKey }

export const OVERVIEW_ROUTE: WorkspaceRoute = { view: 'overview' }

const SIMPLE = new Set(['segments', 'activities', 'blocks', 'media'])
const LOGIC_LISTS = new Set<string>(['tables', 'functions', 'retrievals'])

/**
 * The route as a relative URL path (with a query for the dictionary), every part encoded:
 * `''`, `activity/a/b`, `segments`, `logic/tables/t1`, `dictionary?system=…&code=…`.
 */
export function routeToPath(route: WorkspaceRoute): string {
  const enc = encodeURIComponent
  switch (route.view) {
    case 'overview':
      return ''
    case 'activity':
      return route.trail.length ? ['activity', ...route.trail.map(enc)].join('/') : ''
    case 'logic':
      return route.open !== undefined
        ? `logic/${route.list}/${enc(route.open)}`
        : `logic/${route.list}`
    case 'dictionary': {
      const query = new URLSearchParams()
      const system = route.concept?.system ?? route.system
      if (system) query.set('system', system)
      if (route.concept) query.set('code', route.concept.code)
      const q = query.toString()
      return q ? `dictionary?${q}` : 'dictionary'
    }
    default:
      return route.view
  }
}

/** Reads what {@link routeToPath} wrote. Anything it does not know is the overview. */
export function routeFromPath(path: string): WorkspaceRoute {
  const at = path.indexOf('?')
  const query = new URLSearchParams(at >= 0 ? path.slice(at + 1) : '')
  const parts = (at >= 0 ? path.slice(0, at) : path)
    .split('/')
    .filter((p) => p !== '')
    .map(decode)
  const [head, ...rest] = parts
  if (head === 'activity' && rest.length) return { view: 'activity', trail: rest }
  if (head === 'logic') {
    const list = rest[0] && LOGIC_LISTS.has(rest[0]) ? (rest[0] as LogicList) : 'tables'
    return rest[1] ? { view: 'logic', list, open: rest[1] } : { view: 'logic', list }
  }
  // The decision tables were a tab of their own; an old link opens Logic › Tables.
  if (head === 'tables') {
    return rest[0]
      ? { view: 'logic', list: 'tables', open: rest[0] }
      : { view: 'logic', list: 'tables' }
  }
  if (head === 'dictionary') {
    const system = query.get('system') ?? undefined
    const code = query.get('code') ?? undefined
    if (system && code) return { view: 'dictionary', system, concept: { system, code } }
    return system ? { view: 'dictionary', system } : { view: 'dictionary' }
  }
  if (head && SIMPLE.has(head)) return { view: head as 'segments' }
  return OVERVIEW_ROUTE
}

function decode(part: string): string {
  try {
    return decodeURIComponent(part)
  } catch {
    return part
  }
}
