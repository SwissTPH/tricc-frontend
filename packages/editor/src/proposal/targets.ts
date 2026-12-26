import { elementOf, type ElementKey } from '@tricc/core'

/**
 * Where an element of a proposal is shown in the editor, for "Open in the proposal"
 * (feature/20261226-merge-conflicts.md): the activity canvas with a node or link selected, a
 * concept, a dictionary, a decision table or an intervention. Undefined for elements no view
 * opens on (project fields, libraries, pictures).
 */
export type ElementTarget =
  | { kind: 'node'; activity: string; id: string }
  | { kind: 'edge'; activity: string; id: string }
  | { kind: 'activity'; activity: string }
  | { kind: 'concept'; system: string; code: string }
  | { kind: 'dictionary'; system: string }
  | { kind: 'table'; id: string }
  | { kind: 'intervention'; id: string }

export function targetOf(key: ElementKey): ElementTarget | undefined {
  const k = elementOf(key)
  let m: RegExpExecArray | null
  if ((m = /^activity:([^/]+)\/node:(.+)$/.exec(k)))
    return { kind: 'node', activity: m[1]!, id: m[2]! }
  if ((m = /^activity:([^/]+)\/edge:(.+)$/.exec(k)))
    return { kind: 'edge', activity: m[1]!, id: m[2]! }
  if ((m = /^activity:([^/]+)/.exec(k))) return { kind: 'activity', activity: m[1]! }
  if ((m = /^concept:(.*)#([^#]*)$/.exec(k))) return { kind: 'concept', system: m[1]!, code: m[2]! }
  if ((m = /^codesystem:(.+)$/.exec(k))) return { kind: 'dictionary', system: m[1]! }
  if ((m = /^table:(.+)$/.exec(k))) return { kind: 'table', id: m[1]! }
  if ((m = /^intervention:(.+)$/.exec(k))) return { kind: 'intervention', id: m[1]! }
  return undefined
}
