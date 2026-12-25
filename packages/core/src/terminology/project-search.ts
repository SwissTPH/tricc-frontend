import type { Project } from '../model/types.js'
import { activityKind, processOf } from '../model/activity-kind.js'
import { resolve } from '../format/schema/localized.js'
import { NODE_TYPE_SPECS } from '../format/schema/node-spec.js'
import { conceptIndexFor, type ConceptMatch } from './index-search.js'
import { lookupConcept, nodeConceptKey } from './usage.js'
import { projectDictionaries } from './dictionaries.js'
import { projectExpressions, type ExpressionSite } from './retrieval.js'

/**
 * Search the whole project: dictionary concepts, processes, activities, nodes and interventions,
 * and the CQL of every expression site (`projectExpressions`): node expressions, decision-link
 * conditions and activity and intervention applicability (feature/20261014-project-search-and-dictionaries.md §1). Matching
 * ignores case.
 */
export interface ProjectSearchResult {
  /** Concepts, best match first, each with the id of its dictionary. */
  concepts: (ConceptMatch & { dictionary: string })[]
  processes: { activityId: string; title: string; process?: string }[]
  activities: { activityId: string; title: string }[]
  /**
   * Nodes by activity, then node order. `text` is what matched: label, name or concept display.
   * Nodes found only through their CQL come after, with `field` the expression field and `text`
   * the expression.
   */
  nodes: {
    activityId: string
    activityTitle: string
    nodeId: string
    type: string
    text: string
    field?: string
  }[]
  /** Decision links whose condition (CQL) matches, by activity. `text` is the condition. */
  links: { activityId: string; activityTitle: string; edgeId: string; text: string }[]
  /**
   * Interventions, in project order. `text` is what matched: title, name, id or label. One found
   * only through its applicability has `field: 'applicability'` and `text` the CQL or intent.
   */
  interventions: {
    interventionId: string
    title: string
    name?: string
    text: string
    field?: string
  }[]
}

export function searchProject(
  project: Project,
  query: string,
  opts: { limit?: number } = {},
): ProjectSearchResult {
  const q = query.trim().toLowerCase()
  const limit = opts.limit ?? 200
  const empty: ProjectSearchResult = {
    concepts: [],
    processes: [],
    activities: [],
    nodes: [],
    links: [],
    interventions: [],
  }
  if (!q) return empty
  const lang = project.languages.default
  const has = (value: string | undefined) => Boolean(value && value.toLowerCase().includes(q))

  const dictionaryOf = new Map(projectDictionaries(project).map((d) => [d.url, d.id]))
  const concepts = conceptIndexFor(project)
    .search(q, { limit })
    .map((m) => ({ ...m, dictionary: dictionaryOf.get(m.concept.system) ?? m.concept.system }))

  // The CQL sites that match, by activity and by intervention: the same list the usage and
  // validation code read.
  const cql = new Map<string, ExpressionSite[]>()
  const cqlInterventions = new Map<string, ExpressionSite>()
  for (const site of projectExpressions(project)) {
    if (!has(site.text)) continue
    if (site.activityId === undefined) {
      if (site.interventionId !== undefined && !cqlInterventions.has(site.interventionId))
        cqlInterventions.set(site.interventionId, site)
      continue
    }
    const list = cql.get(site.activityId) ?? []
    list.push(site)
    cql.set(site.activityId, list)
  }

  const out: ProjectSearchResult = {
    concepts,
    processes: [],
    activities: [],
    nodes: [],
    links: [],
    interventions: [],
  }
  const cqlNodes: ProjectSearchResult['nodes'] = []
  for (const activityId of Object.keys(project.activities).sort()) {
    const activity = project.activities[activityId]!
    const title = resolve(activity.title, lang, lang) ?? activityId
    const sites = cql.get(activityId) ?? []
    const applicable = sites.some((site) => !site.nodeId && !site.edgeId)
    // The title, the id, the name and the labels: "registration" finds the registration activities.
    const named =
      has(title) || has(activityId) || has(activity.name) || (activity.labels ?? []).some(has)
    if (activityKind(activity) === 'process') {
      const process = processOf(activity)
      if (named || has(process) || applicable) {
        out.processes.push({ activityId, title, ...(process ? { process } : {}) })
      }
    } else if (named || applicable) {
      out.activities.push({ activityId, title })
    }
    for (const nodeId of activity.nodeOrder) {
      if (out.nodes.length >= limit) break
      const node = activity.nodes[nodeId]
      if (!node) continue
      const label = resolve(node.label, lang, lang)
      const display = lookupConcept(project, nodeConceptKey(project, node))?.display
      const type = NODE_TYPE_SPECS[node.type]?.label ?? node.type
      const text = [label, display, node.name].find(has)
      if (text) {
        out.nodes.push({
          activityId,
          activityTitle: title,
          nodeId,
          type,
          text: text === node.name ? (display ?? label ?? text) : text,
        })
        continue
      }
      const site = sites.find((item) => item.nodeId === nodeId)
      if (site) {
        cqlNodes.push({
          activityId,
          activityTitle: title,
          nodeId,
          type,
          text: site.text.trim(),
          field: site.field,
        })
      }
    }
    for (const site of sites) {
      if (out.links.length >= limit) break
      if (site.edgeId)
        out.links.push({
          activityId,
          activityTitle: title,
          edgeId: site.edgeId,
          text: site.text.trim(),
        })
    }
  }
  // Hits found before CQL was searched keep their place; the CQL ones follow.
  out.nodes.push(...cqlNodes.slice(0, Math.max(0, limit - out.nodes.length)))

  // Interventions in authored order (the overview table's), found by title, name, id or label;
  // those found only through their applicability (CQL, then intent) follow.
  const cqlInterventionHits: ProjectSearchResult['interventions'] = []
  for (const iv of project.interventions) {
    const title = resolve(iv.title, lang, lang) ?? iv.id
    const base = { interventionId: iv.id, title, ...(iv.name ? { name: iv.name } : {}) }
    const text = [title, iv.name, iv.id, ...(iv.labels ?? [])].find(has)
    if (text) {
      out.interventions.push({ ...base, text })
      continue
    }
    const site = cqlInterventions.get(iv.id)
    const intent = resolve(iv.applicability?.intent, lang, lang)
    const matched = site ? site.text.trim() : has(intent) ? intent : undefined
    if (matched) cqlInterventionHits.push({ ...base, text: matched, field: 'applicability' })
  }
  out.interventions = [...out.interventions, ...cqlInterventionHits].slice(0, limit)
  return out
}
