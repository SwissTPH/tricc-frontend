import type { Activity, Project } from '../model/types.js'
import { readLibrary } from '../terminology/logic-library/text.js'
import { sha256Hex } from '../capabilities/sha256.js'
import { elementKey, type ElementKey } from './keys.js'

/** The plain JSON of one element, without its children. */
export type ElementValue = unknown

/**
 * Every element of a project, by key (feature/20261213-audit-log.md §1). Each value is plain
 * JSON without the element's children: an activity without its nodes, a code system without its
 * concepts. Positions, sizes and colours are split into a `…#layout` key, so moving a box is a
 * layout change and nothing else. Discussions are not elements: they live in their own document.
 *
 * Kept per project object: snapshots are immutable and share unchanged entries
 * (fix/20261204-project-rescans.md R1), so the elements of an unchanged activity, code system or
 * table are not rebuilt either.
 */
export function elementsOf(project: Project): Map<ElementKey, ElementValue> {
  const known = cache.get(project)
  if (known) return known
  const out = new Map<ElementKey, ElementValue>()
  const put = (key: ElementKey, value: unknown) => {
    if (value !== undefined) out.set(key, value)
  }

  put(elementKey.project('id'), project.id)
  put(elementKey.project('formatVersion'), project.formatVersion)
  for (const field of [
    'title',
    'description',
    'system',
    'code',
    'version',
    'labels',
    'owner',
    'mediaPath',
    'defaultCodeSystem',
    'calculateCodeSystem',
    'retrieveCodeSystem',
    'repository',
    'audit',
  ] as const) {
    put(elementKey.project(field), clone(project[field]))
  }
  put(elementKey.project('languages'), clone(project.languages))
  if (project.contexts.length > 0) put(elementKey.project('contexts'), clone(project.contexts))
  put(
    elementKey.project('interventionOrder'),
    project.interventions.map((iv) => iv.id),
  )
  for (const iv of project.interventions) put(elementKey.intervention(iv.id), clone(iv))

  for (const id of Object.keys(project.activities)) {
    const activity = project.activities[id]
    if (activity) for (const [k, v] of activityElements(activity)) out.set(k, v)
  }

  for (const url of Object.keys(project.codeSystems)) {
    const cs = project.codeSystems[url]
    if (!cs) continue
    for (const [k, v] of memo(cs, () => {
      const items = new Map<ElementKey, ElementValue>()
      const { concepts, conceptOrder: _order, ...header } = cs
      items.set(elementKey.codeSystem(url), clone(header))
      for (const code of Object.keys(concepts)) {
        items.set(elementKey.concept(url, code), clone(concepts[code]))
      }
      return items
    }))
      out.set(k, v)
  }

  for (const id of Object.keys(project.decisionTables ?? {})) {
    put(elementKey.table(id), clone(project.decisionTables?.[id]))
  }

  for (const name of Object.keys(project.libraries)) {
    for (const [k, v] of libraryElements(name, project.libraries[name] ?? '')) out.set(k, v)
    const path = project.libraryPaths?.[name]
    if (path !== undefined) {
      const header = out.get(elementKey.library(name)) as { path?: string; text: string }
      out.set(elementKey.library(name), { ...header, path })
    }
  }

  for (const id of Object.keys(project.images ?? {})) {
    const image = project.images?.[id]
    if (!image) continue
    // The bytes are not copied into a change: their hash and size say whether they changed.
    put(elementKey.image(id), {
      contentType: image.contentType,
      size: image.data.length,
      sha256: memo(image.data, () => sha256Hex(image.data)),
    })
  }

  if (
    project.capabilities?.length ||
    project.capabilityFiles ||
    project.outputStrategies ||
    project.outputs
  ) {
    // the outputs ticked and their settings change with the statements they activate
    // (feature/20261217-output-strategies.md §1.3): one element
    put(elementKey.capabilities(), {
      entries: clone(project.capabilities ?? []),
      files: Object.fromEntries(
        Object.entries(project.capabilityFiles ?? {}).map(([p, text]) => [p, sha256Hex(text)]),
      ),
      ...(project.outputStrategies ? { outputStrategies: [...project.outputStrategies] } : {}),
      ...(project.outputs ? { outputs: clone(project.outputs) } : {}),
    })
  }
  if (project.aliases && Object.keys(project.aliases).length > 0) {
    put(elementKey.aliases(), clone(project.aliases))
  }

  cache.set(project, out)
  return out
}

const cache = new WeakMap<Project, Map<ElementKey, ElementValue>>()
const entryCache = new WeakMap<object, unknown>()

function memo<T>(entry: object, build: () => T): T {
  if (entryCache.has(entry)) return entryCache.get(entry) as T
  const value = build()
  entryCache.set(entry, value)
  return value
}

function activityElements(activity: Activity): Map<ElementKey, ElementValue> {
  return memo(activity, () => {
    const items = new Map<ElementKey, ElementValue>()
    const a = activity.id
    const {
      nodes,
      edges,
      nodeOrder: _nodeOrder,
      edgeOrder: _edgeOrder,
      groups,
      ui,
      ...header
    } = activity
    items.set(elementKey.activity(a), clone(header))
    if (ui?.viewport) items.set(elementKey.layout(elementKey.activity(a)), clone(ui.viewport))

    for (const id of Object.keys(nodes)) {
      const { ui: nodeUi, labelDoc: _transient, ...node } = nodes[id]!
      const key = elementKey.node(a, id)
      items.set(key, clone(node))
      if (nodeUi) items.set(elementKey.layout(key), clone(nodeUi))
    }
    for (const id of Object.keys(edges)) {
      const { ui: edgeUi, ...edge } = edges[id]!
      const key = elementKey.edge(a, id)
      items.set(key, clone(edge))
      if (edgeUi) items.set(elementKey.layout(key), clone(edgeUi))
    }
    groups?.forEach((group, order) => {
      const { color, x, y, width, height, ...rest } = group
      const key = elementKey.group(a, group.id)
      // The order of groups is the order of the form's sections.
      items.set(key, { ...clone(rest), order })
      items.set(elementKey.layout(key), { color, x, y, width, height })
    })
    for (const comment of ui?.comments ?? []) {
      const { color, x, y, width, height, ...rest } = comment
      const key = elementKey.comment(a, comment.id)
      items.set(key, clone(rest))
      items.set(elementKey.layout(key), clean({ color, x, y, width, height }))
    }
    return items
  })
}

/**
 * A library: one element per `define` (`library:<name>#<code>`, its text with its doc comment),
 * and the library itself with the text outside every entry (`library <name>`, `using`,
 * `include`…). A code used twice in one library gets `@2`, `@3` in file order.
 */
function libraryElements(name: string, text: string): Map<ElementKey, ElementValue> {
  const items = new Map<ElementKey, ElementValue>()
  const parsed = readLibrary(name, text)
  const seen = new Map<string, number>()
  let rest = ''
  let at = 0
  for (const entry of parsed.entries) {
    rest += text.slice(at, entry.range[0])
    at = entry.range[1]
    const n = (seen.get(entry.code) ?? 0) + 1
    seen.set(entry.code, n)
    const code = n === 1 ? entry.code : `${entry.code}@${n}`
    items.set(elementKey.libraryEntry(name, code), entry.text.trim())
  }
  rest += text.slice(at)
  items.set(elementKey.library(name), { text: rest.replace(/\n{3,}/g, '\n\n').trim() })
  return items
}

function clone<T>(value: T): T {
  return value === undefined ? value : (structuredClone(value) as T)
}

function clean<T extends Record<string, unknown>>(value: T): T {
  for (const k of Object.keys(value)) if (value[k] === undefined) delete value[k]
  return value
}
