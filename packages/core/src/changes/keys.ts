/**
 * Element keys (feature/20261213-audit-log.md §1): one string per element of a project, built
 * from the ids the model already has, so an audit entry, a proposal and a diff name the same
 * element the same way.
 */

/** A key ending in `#layout` holds only the element's position, size or colour on screen. */
export type ElementKey = string

export const LAYOUT_SUFFIX = '#layout'

export const elementKey = {
  project: (field: string): ElementKey => `project:${field}`,
  intervention: (id: string): ElementKey => `intervention:${id}`,
  activity: (id: string): ElementKey => `activity:${id}`,
  node: (activityId: string, nodeId: string): ElementKey => `activity:${activityId}/node:${nodeId}`,
  edge: (activityId: string, edgeId: string): ElementKey => `activity:${activityId}/edge:${edgeId}`,
  group: (activityId: string, groupId: string): ElementKey =>
    `activity:${activityId}/group:${groupId}`,
  comment: (activityId: string, commentId: string): ElementKey =>
    `activity:${activityId}/comment:${commentId}`,
  codeSystem: (url: string): ElementKey => `codesystem:${url}`,
  concept: (systemUrl: string, code: string): ElementKey => `concept:${systemUrl}#${code}`,
  table: (id: string): ElementKey => `table:${id}`,
  library: (name: string): ElementKey => `library:${name}`,
  libraryEntry: (name: string, code: string): ElementKey => `library:${name}#${code}`,
  image: (id: string): ElementKey => `image:${id}`,
  capabilities: (): ElementKey => 'capabilities',
  aliases: (): ElementKey => 'aliases',
  layout: (key: ElementKey): ElementKey => `${key}${LAYOUT_SUFFIX}`,
} as const

export type ElementKind =
  | 'project'
  | 'intervention'
  | 'activity'
  | 'node'
  | 'edge'
  | 'group'
  | 'comment'
  | 'codesystem'
  | 'concept'
  | 'table'
  | 'library'
  | 'image'
  | 'capabilities'
  | 'aliases'

export function isLayoutKey(key: ElementKey): boolean {
  return key.endsWith(LAYOUT_SUFFIX)
}

/** The key of the element a layout key belongs to (the key itself otherwise). */
export function elementOf(key: ElementKey): ElementKey {
  return isLayoutKey(key) ? key.slice(0, -LAYOUT_SUFFIX.length) : key
}

/** What kind of element a key names. */
export function kindOf(key: ElementKey): ElementKind {
  const k = elementOf(key)
  if (k.startsWith('activity:')) {
    const sub = /\/(node|edge|group|comment):/.exec(k)?.[1] as ElementKind | undefined
    return sub ?? 'activity'
  }
  const prefix = k.split(':', 1)[0] as ElementKind
  return prefix
}

/**
 * The project entry an element lives in, as `collectChanges` names it (`activities/<id>`,
 * `codeSystems/<url>`…), or the root name for project-level elements. The audit recorder
 * matches the entries a transaction touched with the elements to flush through it.
 */
export function entryOf(key: ElementKey): string {
  const k = elementOf(key)
  if (k.startsWith('activity:')) return `activities/${k.slice(9).split('/', 1)[0]}`
  if (k.startsWith('intervention:')) return `interventions/${k.slice(13)}`
  if (k.startsWith('codesystem:')) return `codeSystems/${k.slice(11)}`
  if (k.startsWith('concept:')) return `codeSystems/${k.slice(8, k.lastIndexOf('#'))}`
  if (k.startsWith('table:')) return `decisionTables/${k.slice(6)}`
  if (k.startsWith('library:')) {
    const rest = k.slice(8)
    const hash = rest.indexOf('#')
    return `libraries/${hash < 0 ? rest : rest.slice(0, hash)}`
  }
  if (k.startsWith('image:')) return `images/${k.slice(6)}`
  if (k === 'project:title') return 'title'
  if (k === 'project:description') return 'description'
  if (k === 'project:languages') return 'languages'
  if (k === 'project:contexts') return 'contexts'
  if (k === 'project:interventionOrder') return 'interventionOrder'
  return 'meta'
}
