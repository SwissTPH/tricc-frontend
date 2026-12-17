import type {
  Activity,
  CanvasComment,
  CanvasGroup,
  CodeSystem,
  Concept,
  DecisionTable,
  Intervention,
  Project,
  TriccEdge,
  TriccNode,
} from '../model/types.js'
import { elementOf, isLayoutKey, type ElementKey } from '../changes/keys.js'
import type { ElementValue } from '../changes/elements.js'
import { readLibrary, removeEntry, replaceEntry } from '../terminology/logic-library/text.js'
import type { ProposalBlobs } from './types.js'

/** One element set to a value, or removed (`value` undefined). */
export interface ElementWrite {
  key: ElementKey
  value: ElementValue | undefined
}

/** An element change that cannot be written (yet): the merge reports it and refuses. */
export class UnsupportedElementChange extends Error {
  constructor(
    readonly key: ElementKey,
    reason: string,
  ) {
    super(reason)
    this.name = 'UnsupportedElementChange'
  }
}

/**
 * A copy of `project` with the given element values written into it: the inverse of
 * `elementsOf`, one element at a time (feature/20261213-proposed-changes.md §3). Bytes that an
 * element value only names by hash come from `blobs`. Activities and code systems are written
 * before what they contain, so a node of a new activity lands in it.
 */
export function applyElementWrites(
  project: Project,
  writes: readonly ElementWrite[],
  blobs: ProposalBlobs = {},
): Project {
  const out = structuredClone(project)
  const ordered = [...writes].sort((a, b) => rank(a.key) - rank(b.key))
  for (const w of ordered) writeOne(out, w, blobs)
  return out
}

function rank(key: ElementKey): number {
  const k = elementOf(key)
  if (/^activity:[^/]+$/.test(k) || k.startsWith('codesystem:') || k.startsWith('library:'))
    return k.includes('#') ? 2 : 0
  if (/\/group:/.test(k)) return 1
  return 2
}

type Rec = Record<string, unknown>

function writeOne(p: Project, { key, value }: ElementWrite, blobs: ProposalBlobs): void {
  const layout = isLayoutKey(key)
  const k = elementOf(key)
  const v = value as Rec | undefined
  let m: RegExpExecArray | null

  // Removing something inside an activity or a dictionary that is gone already: nothing to do.
  if (value === undefined) {
    const container =
      /^activity:([^/]+)\//.exec(k)?.[1] !== undefined
        ? p.activities[/^activity:([^/]+)\//.exec(k)![1]!]
        : /^concept:(.*)#[^#]*$/.exec(k)
          ? p.codeSystems[/^concept:(.*)#[^#]*$/.exec(k)![1]!]
          : true
    if (!container) return
  }

  if ((m = /^activity:([^/]+)\/node:(.+)$/.exec(k))) {
    const a = needActivity(p, key, m[1]!)
    const id = m[2]!
    const node = a.nodes[id]
    if (layout) {
      if (!node) return
      if (v) node.ui = structuredClone(v) as unknown as TriccNode['ui']
      else delete node.ui
      return
    }
    if (!v) {
      delete a.nodes[id]
      a.nodeOrder = a.nodeOrder.filter((n) => n !== id)
      return
    }
    a.nodes[id] = {
      ...(structuredClone(v) as unknown as TriccNode),
      ...(node?.ui ? { ui: node.ui } : {}),
    }
    if (!a.nodeOrder.includes(id)) a.nodeOrder.push(id)
    return
  }
  if ((m = /^activity:([^/]+)\/edge:(.+)$/.exec(k))) {
    const a = needActivity(p, key, m[1]!)
    const id = m[2]!
    const edge = a.edges[id]
    if (layout) {
      if (!edge) return
      if (v) edge.ui = structuredClone(v) as TriccEdge['ui']
      else delete edge.ui
      return
    }
    if (!v) {
      delete a.edges[id]
      a.edgeOrder = a.edgeOrder.filter((e) => e !== id)
      return
    }
    a.edges[id] = {
      ...(structuredClone(v) as unknown as TriccEdge),
      ...(edge?.ui ? { ui: edge.ui } : {}),
    }
    if (!a.edgeOrder.includes(id)) a.edgeOrder.push(id)
    return
  }
  if ((m = /^activity:([^/]+)\/group:(.+)$/.exec(k))) {
    const a = needActivity(p, key, m[1]!)
    const id = m[2]!
    const groups = (a.groups ??= [])
    const at = groups.findIndex((g) => g.id === id)
    if (layout) {
      if (at >= 0 && v) Object.assign(groups[at]!, structuredClone(v))
      return
    }
    if (!v) {
      if (at >= 0) groups.splice(at, 1)
      if (groups.length === 0) delete a.groups
      return
    }
    const { order, ...rest } = structuredClone(v) as Rec & { order?: number }
    const geometry =
      at >= 0 ? pickGeometry(groups[at]!) : { color: 'grey', x: 0, y: 0, width: 320, height: 200 }
    const group = { ...rest, ...geometry } as unknown as CanvasGroup
    if (at >= 0) groups.splice(at, 1)
    groups.splice(Math.min(order ?? groups.length, groups.length), 0, group)
    return
  }
  if ((m = /^activity:([^/]+)\/comment:(.+)$/.exec(k))) {
    const a = needActivity(p, key, m[1]!)
    const id = m[2]!
    const comments = ((a.ui ??= {}).comments ??= [])
    const at = comments.findIndex((c) => c.id === id)
    if (layout) {
      if (at >= 0 && v) Object.assign(comments[at]!, structuredClone(v))
      return
    }
    if (!v) {
      if (at >= 0) comments.splice(at, 1)
      return
    }
    const geometry = at >= 0 ? pickGeometry(comments[at]!) : { color: 'yellow', x: 0, y: 0 }
    const comment = { ...structuredClone(v), ...geometry } as unknown as CanvasComment
    if (at >= 0) comments[at] = comment
    else comments.push(comment)
    return
  }
  if ((m = /^activity:([^/]+)$/.exec(k))) {
    const id = m[1]!
    const a = p.activities[id]
    if (layout) {
      if (!a) return
      if (v) (a.ui ??= {}).viewport = structuredClone(v) as { x: number; y: number; zoom: number }
      else if (a.ui) delete a.ui.viewport
      return
    }
    if (!v) {
      delete p.activities[id]
      return
    }
    const header = structuredClone(v) as unknown as Partial<Activity>
    const kept: Activity = a ?? { id, nodes: {}, edges: {}, nodeOrder: [], edgeOrder: [] }
    p.activities[id] = {
      ...header,
      id,
      nodes: kept.nodes,
      edges: kept.edges,
      nodeOrder: kept.nodeOrder,
      edgeOrder: kept.edgeOrder,
      ...(kept.groups ? { groups: kept.groups } : {}),
      ...(kept.ui ? { ui: kept.ui } : {}),
    } as Activity
    return
  }
  if ((m = /^concept:(.*)#([^#]*)$/.exec(k))) {
    const cs = p.codeSystems[m[1]!]
    if (!cs)
      throw new UnsupportedElementChange(key, `The dictionary ${m[1]} is not in the project.`)
    const code = m[2]!
    if (!v) {
      delete cs.concepts[code]
      cs.conceptOrder = cs.conceptOrder.filter((c) => c !== code)
      return
    }
    cs.concepts[code] = structuredClone(v) as unknown as Concept
    if (!cs.conceptOrder.includes(code)) cs.conceptOrder.push(code)
    return
  }
  if ((m = /^codesystem:(.+)$/.exec(k))) {
    const url = m[1]!
    const cs = p.codeSystems[url]
    if (!v) {
      delete p.codeSystems[url]
      return
    }
    p.codeSystems[url] = {
      ...(structuredClone(v) as unknown as CodeSystem),
      concepts: cs?.concepts ?? {},
      conceptOrder: cs?.conceptOrder ?? [],
    }
    return
  }
  if ((m = /^table:(.+)$/.exec(k))) {
    const tables = (p.decisionTables ??= {})
    if (v) tables[m[1]!] = structuredClone(v) as unknown as DecisionTable
    else delete tables[m[1]!]
    if (Object.keys(tables).length === 0) delete p.decisionTables
    return
  }
  if ((m = /^library:([^#]+)#(.+)$/.exec(k))) {
    const name = m[1]!
    const code = m[2]!
    if (/@\d+$/.test(code))
      throw new UnsupportedElementChange(
        key,
        `The library ${name} defines ${code.replace(/@\d+$/, '')} more than once.`,
      )
    const current = p.libraries[name]
    if (current === undefined)
      throw new UnsupportedElementChange(key, `The library ${name} is not in the project.`)
    p.libraries[name] =
      typeof value === 'string'
        ? replaceEntry(name, current, code, value)
        : removeEntry(name, current, code)
    return
  }
  if ((m = /^library:([^#]+)$/.exec(k))) {
    const name = m[1]!
    if (!v) {
      delete p.libraries[name]
      if (p.libraryPaths) delete p.libraryPaths[name]
      return
    }
    // The text around the entries, then the entries the library has now.
    const header = v as { text: string; path?: string }
    const entries = p.libraries[name] === undefined ? [] : entryTexts(name, p.libraries[name]!)
    p.libraries[name] = [header.text, ...entries].filter((t) => t.trim()).join('\n\n') + '\n'
    if (header.path !== undefined) (p.libraryPaths ??= {})[name] = header.path
    else if (p.libraryPaths) delete p.libraryPaths[name]
    return
  }
  if ((m = /^image:(.+)$/.exec(k))) {
    const images = (p.images ??= {})
    if (!v) {
      delete images[m[1]!]
    } else {
      const image = blobs.images?.[m[1]!]
      if (!image)
        throw new UnsupportedElementChange(key, `The picture ${m[1]} is not in the proposal.`)
      images[m[1]!] = structuredClone(image)
    }
    if (Object.keys(images).length === 0) delete p.images
    return
  }
  if ((m = /^intervention:(.+)$/.exec(k))) {
    const at = p.interventions.findIndex((iv) => iv.id === m![1])
    if (!v) {
      if (at >= 0) p.interventions.splice(at, 1)
      return
    }
    const iv = structuredClone(v) as unknown as Intervention
    if (at >= 0) p.interventions[at] = iv
    else p.interventions.push(iv)
    return
  }
  if (k === 'project:interventionOrder') {
    const order = (v as unknown as string[] | undefined) ?? []
    const pos = (id: string) => {
      const i = order.indexOf(id)
      return i < 0 ? order.length : i
    }
    p.interventions.sort((a, b) => pos(a.id) - pos(b.id))
    return
  }
  if (k === 'capabilities') {
    const c = v as
      | {
          entries: Project['capabilities']
          outputStrategies?: Project['outputStrategies']
          outputs?: Project['outputs']
        }
      | undefined
    delete p.outputStrategies
    delete p.outputs
    if (!c) {
      delete p.capabilities
      delete p.capabilityFiles
      return
    }
    p.capabilities = structuredClone(c.entries)
    p.capabilityFiles = structuredClone(blobs.capabilityFiles ?? {})
    if (c.outputStrategies) p.outputStrategies = [...c.outputStrategies]
    if (c.outputs) p.outputs = structuredClone(c.outputs)
    return
  }
  if (k === 'aliases') {
    if (v) p.aliases = structuredClone(v) as unknown as Project['aliases']
    else delete p.aliases
    return
  }
  if ((m = /^project:(.+)$/.exec(k))) {
    const field = m[1]!
    if (field === 'id' || field === 'formatVersion')
      throw new UnsupportedElementChange(
        key,
        `The project ${field} cannot be changed by a proposal.`,
      )
    const target = p as unknown as Rec
    if (value === undefined) delete target[field]
    else target[field] = structuredClone(value)
    return
  }
  throw new UnsupportedElementChange(key, `Unknown element ${key}.`)
}

function needActivity(p: Project, key: ElementKey, id: string): Activity {
  const a = p.activities[id]
  if (!a) throw new UnsupportedElementChange(key, `The activity ${id} is not in the project.`)
  return a
}

function pickGeometry(item: CanvasGroup | CanvasComment): Rec {
  const { color, x, y, width, height } = item as unknown as Rec
  const out: Rec = { color, x, y }
  if (width !== undefined) out['width'] = width
  if (height !== undefined) out['height'] = height
  return out
}

function entryTexts(name: string, text: string): string[] {
  // A library header write keeps the entries as they are: only the text around them changes.
  return readLibrary(name, text).entries.map((e) => e.text.trim())
}
