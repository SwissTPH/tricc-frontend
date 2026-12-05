import type {
  Activity,
  Intervention,
  ParamType,
  ParamValue,
  Project,
  TriccEdge,
  TriccNode,
} from '../model/types.js'
import { callsOf } from '../model/activity-kind.js'
import { argRef } from './effective.js'

/**
 * A parameter renamed in the editor is a rename, not a delete and an add
 * (feature/20261028-snippets-tab-and-params.md §5.3). The new name follows through the whole
 * call chain in one step: the owner's rows and `{{name}}` uses, the values set at every call of
 * the owner, and, where a caller inherits the parameter, that caller's computed row, its uses and
 * its own callers, up to the interventions' values.
 */
export interface ParamRenamePlan {
  /** Pages with their new rows, nodes and edges (only those that changed). */
  activities: {
    id: string
    params?: Activity['params']
    nodes: TriccNode[]
    edges: TriccEdge[]
  }[]
  interventions: Intervention[]
}

export function planParamRename(
  project: Project,
  ownerId: string,
  from: string,
  to: string,
): ParamRenamePlan {
  // A page is copied on its first write only (fix/20261204-project-rescans.md R4); reads see the
  // written copy when there is one, else the project's page. The plan writes a page's parameter
  // rows, its nodes record and its edges record, and replaces nodes and edges whole, so those
  // are what the copy holds of its own; the rest is shared with the project.
  const pages = new Map<string, Activity>()
  const changedNodes = new Map<string, Set<string>>()
  const changedEdges = new Map<string, Set<string>>()
  const changedParams = new Set<string>()
  const view = (id: string): Activity => pages.get(id) ?? project.activities[id]!
  const write = (id: string): Activity => {
    let a = pages.get(id)
    if (!a) {
      const from = project.activities[id]!
      a = {
        ...from,
        ...(from.params ? { params: from.params.map((p) => ({ ...p })) } : {}),
        nodes: { ...from.nodes },
        edges: { ...from.edges },
      }
      pages.set(id, a)
    }
    return a
  }
  const touch = (map: Map<string, Set<string>>, id: string, item: string) => {
    const set = map.get(id) ?? new Set<string>()
    set.add(item)
    map.set(id, set)
  }
  const interventions = new Map<string, Intervention>()
  // Who calls each page, found once on the project's pages (a rename never moves a call).
  const callers = new Map<string, [string, string][]>()
  for (const callerId of Object.keys(project.activities).sort()) {
    for (const call of callsOf(project.activities[callerId]!)) {
      const list = callers.get(call.link!) ?? []
      list.push([callerId, call.id])
      callers.set(call.link!, list)
    }
  }
  const renamers = new Map<string, (value: unknown) => unknown>()
  const renamerFor = (f: string, t: string) => {
    let r = renamers.get(`${f}|${t}`)
    if (!r) renamers.set(`${f}|${t}`, (r = placeholderRenamer(f, t)))
    return r
  }

  const work: [string, string, string][] = [[ownerId, from, to]]
  const seen = new Set<string>()
  while (work.length > 0) {
    const [id, f, t] = work.pop()!
    if (seen.has(`${id}|${f}`) || !project.activities[id]) continue
    seen.add(`${id}|${f}`)
    const rename = renamerFor(f, t)
    if (view(id).params?.some((p) => p.name === f)) {
      for (const p of write(id).params ?? []) if (p.name === f) p.name = t
      changedParams.add(id)
    }
    for (const node of Object.values(view(id).nodes)) {
      const next = rename(node) as TriccNode
      if (next !== node) {
        write(id).nodes[node.id] = next
        touch(changedNodes, id, node.id)
      }
    }
    for (const edge of Object.values(view(id).edges)) {
      if (!edge.value) continue
      const value = rename(edge.value) as string
      if (value !== edge.value) {
        write(id).edges[edge.id] = { ...edge, value }
        touch(changedEdges, id, edge.id)
      }
    }
    // Calls of this page: a value set there moves to the new name; a caller that sets nothing
    // inherits the parameter, so it is renamed there too.
    for (const [callerId, callId] of callers.get(id) ?? []) {
      const call = view(callerId).nodes[callId]!
      if (call.args && f in call.args) {
        const args: Record<string, ParamValue> = {}
        for (const [k, v] of Object.entries(call.args)) args[k === f ? t : k] = v
        write(callerId).nodes[call.id] = { ...call, args }
        touch(changedNodes, callerId, call.id)
      } else {
        work.push([callerId, f, t])
      }
    }
    for (const iv of project.interventions) {
      if (!iv.activities.some((r) => r.ref === id)) continue
      const current = interventions.get(iv.id) ?? iv
      if (!current.args || !(f in current.args)) continue
      const args: Record<string, ParamValue> = {}
      for (const [k, v] of Object.entries(current.args)) args[k === f ? t : k] = v
      interventions.set(iv.id, { ...current, args })
    }
  }

  const activities: ParamRenamePlan['activities'] = []
  for (const [id, a] of pages) {
    const nodes = [...(changedNodes.get(id) ?? [])].map((n) => a.nodes[n]!)
    const edges = [...(changedEdges.get(id) ?? [])].map((e) => a.edges[e]!)
    if (nodes.length === 0 && edges.length === 0 && !changedParams.has(id)) continue
    activities.push({ id, ...(changedParams.has(id) ? { params: a.params } : {}), nodes, edges })
  }
  return { activities, interventions: [...interventions.values()] }
}

/** Every `{{from}}` (and `{{from|raw}}`) in a value, in any string inside it, renamed. */
export function renamePlaceholder(value: unknown, from: string, to: string): unknown {
  return placeholderRenamer(from, to)(value)
}

/**
 * `renamePlaceholder` with its pattern built once. A value with nothing to rename comes back as
 * the same object (or string), so a caller compares with `!==` instead of serialising.
 */
function placeholderRenamer(from: string, to: string): (value: unknown) => unknown {
  const pattern = new RegExp(`\\{\\{(\\s*)${from}(\\s*(?:\\|\\s*raw\\s*)?)\\}\\}`, 'g')
  const rename = (value: unknown): unknown => {
    if (typeof value === 'string') {
      if (!value.includes(from)) return value
      const next = value.replace(pattern, (_m, a: string, b: string) => `{{${a}${to}${b}}}`)
      return next === value ? value : next
    }
    if (Array.isArray(value)) {
      const next = value.map(rename)
      return next.some((v, i) => v !== value[i]) ? next : value
    }
    if (value && typeof value === 'object') {
      let changed = false
      const entries = Object.entries(value).map(([k, v]) => {
        const next = k === 'id' || k === 'type' || k === 'ui' ? v : rename(v)
        if (next !== v) changed = true
        return [k, next] as const
      })
      return changed ? Object.fromEntries(entries) : value
    }
    return value
  }
  return rename
}

/**
 * A value kept across a type change when nothing is lost (a number becomes text), else
 * undefined: the value is cleared and the call site asks again. A `{{name}}` binding is kept.
 */
export function coerceArg(value: ParamValue, to: ParamType): ParamValue | undefined {
  if (argRef(value)) return value
  switch (to) {
    case 'string':
    case 'name':
    case 'expression':
      return typeof value === 'object' ? undefined : String(value)
    case 'choice':
      return typeof value === 'string' || typeof value === 'number' ? String(value) : undefined
    case 'number':
      if (typeof value === 'number') return value
      return typeof value === 'string' && value.trim() !== '' && !Number.isNaN(Number(value))
        ? Number(value)
        : undefined
    case 'boolean':
      if (typeof value === 'boolean') return value
      return value === 'true' ? true : value === 'false' ? false : undefined
    case 'concept':
      return typeof value === 'object' ? value : undefined
  }
}
