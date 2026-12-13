import type { Project } from '../model/types.js'
import { resolve } from '../format/schema/localized.js'
import { lookupConcept, nodeConceptKey } from '../terminology/usage.js'
import { elementOf, isLayoutKey, kindOf, type ElementKey } from './keys.js'
import type { ElementValue } from './elements.js'

const KIND_NAMES: Record<string, string> = {
  project: 'Project setting',
  intervention: 'Intervention',
  activity: 'Activity',
  node: 'Node',
  edge: 'Link',
  group: 'Group',
  comment: 'Sticky note',
  codesystem: 'Dictionary',
  concept: 'Concept',
  table: 'Decision table',
  library: 'Logic library',
  image: 'Image',
  capabilities: 'Output capabilities',
  aliases: 'Function aliases',
}

/** The word for an element's kind, for lists ("Concept", "Decision table"…). */
export function elementKindName(key: ElementKey): string {
  return KIND_NAMES[kindOf(key)] ?? 'Element'
}

/**
 * A readable name for an element, from the project when it is still there, else from the value
 * recorded with the change (a removed element), else from its key.
 */
export function elementLabel(
  project: Project,
  key: ElementKey,
  lang: string,
  value?: ElementValue,
): string {
  const k = elementOf(key)
  const layout = isLayoutKey(key) ? ' (layout)' : ''
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const text = (t: unknown) =>
    t && typeof t === 'object' ? resolve(t as Record<string, string>, lang, lang) : undefined
  const activityTitle = (id: string) =>
    text(project.activities[id]?.title) ?? project.activities[id]?.name ?? id
  let m: RegExpExecArray | null
  if ((m = /^activity:([^/]+)\/node:(.+)$/.exec(k))) {
    const node = project.activities[m[1]!]?.nodes[m[2]!]
    const concept = node ? lookupConcept(project, nodeConceptKey(project, node)) : undefined
    const label =
      concept?.display ??
      text(node?.label) ??
      node?.name ??
      text(v['label']) ??
      (v['name'] as string | undefined) ??
      m[2]!
    return `${label} — ${activityTitle(m[1]!)}${layout}`
  }
  if ((m = /^activity:([^/]+)\/(edge|group|comment):(.+)$/.exec(k))) {
    return `${m[3]} — ${activityTitle(m[1]!)}${layout}`
  }
  if ((m = /^activity:(.+)$/.exec(k))) return `${activityTitle(m[1]!)}${layout}`
  if ((m = /^intervention:(.+)$/.exec(k))) {
    const iv = project.interventions.find((i) => i.id === m![1])
    return text(iv?.title) ?? text(v['title']) ?? m[1]!
  }
  if ((m = /^concept:(.*)#([^#]*)$/.exec(k))) {
    const concept = project.codeSystems[m[1]!]?.concepts[m[2]!]
    const cs = project.codeSystems[m[1]!]
    const display = concept?.display ?? (v['display'] as string | undefined)
    return `${display ? `${display} (${m[2]})` : m[2]} — ${cs?.title ?? cs?.name ?? cs?.id ?? m[1]}`
  }
  if ((m = /^codesystem:(.+)$/.exec(k))) {
    const cs = project.codeSystems[m[1]!]
    return cs?.title ?? cs?.name ?? (v['title'] as string | undefined) ?? m[1]!
  }
  if ((m = /^table:(.+)$/.exec(k))) {
    return project.decisionTables?.[m[1]!]?.title ?? (v['title'] as string | undefined) ?? m[1]!
  }
  if ((m = /^library:([^#]+)#(.+)$/.exec(k))) return `${m[2]} — ${m[1]}`
  if ((m = /^(library|image):(.+)$/.exec(k))) return m[2]!
  if ((m = /^project:(.+)$/.exec(k))) return m[1]!
  return k
}
