import * as Y from 'yjs'
import type {
  Activity,
  CodeSystem,
  Concept,
  Intervention,
  Project,
  SelectOption,
  TriccEdge,
  TriccNode,
  Designation,
  ProjectImage,
  ProjectOwner,
  CapabilityEntry,
  DecisionTable,
} from '../model/types.js'
import type { LocalizedText } from '../format/schema/localized.js'
import { fieldsOf, type CustomField } from '../format/node-fields.js'
import type { Expression } from '../format/schema/expression.js'
import {
  expressionFromY,
  expressionToY,
  localizedFromY,
  localizedToY,
  newText,
  setPlain,
  setScalar,
  syncOrder,
  updateExpression,
  updateLocalized,
} from './ytypes.js'

/**
 * Project ⇄ Y.Doc.
 *
 * Free-text fields are Y.Text (labels, hints, help, expressions, intents, CQL libraries,
 * concept definitions). Identity-keyed collections are Y.Map. Order is a Y.Array of ids.
 * `ui` values are plain scalars — last-write-wins on a position is acceptable and visible;
 * nothing semantic is a bare scalar two people plausibly edit at once (§3).
 */

/** Narrow, local escape hatch for writing a known-good key onto a typed object. */
function assign<T extends object>(target: T, key: string, value: unknown): void {
  ;(target as unknown as Record<string, unknown>)[key] = value
}

// Field lists come from NODE_FIELDS (format/node-fields.ts), the table the YAML codec walks too.
const LOCALIZED_NODE_KEYS = fieldsOf('localized')
const EXPRESSION_NODE_KEYS = fieldsOf('expression')
const PLAIN_NODE_KEYS = fieldsOf('scalar')
const JSON_NODE_KEYS = fieldsOf('json')

/** The document side of the fields NODE_FIELDS marks `custom`. Typed by it, so none is forgotten. */
const DOC_CUSTOM: {
  [F in CustomField]: {
    toY(m: Y.Map<unknown>, n: TriccNode): void
    fromY(m: Y.Map<unknown>, n: TriccNode): void
    update(m: Y.Map<unknown>, n: TriccNode, detached: boolean): void
  }
} = {
  options: {
    toY(m, n) {
      if (!n.options) return
      const arr = new Y.Array<Y.Map<unknown>>()
      arr.insert(0, n.options.map(optionToY))
      m.set('options', arr)
    },
    fromY(m, n) {
      const opts = m.get('options') as Y.Array<Y.Map<unknown>> | undefined
      if (opts) n.options = opts.toArray().map(optionFromY)
    },
    update(m, n, detached) {
      if (n.options) DOC_CUSTOM.options.toY(m, n)
      else if (!detached && m.has('options')) m.delete('options')
    },
  },
  notAvailable: {
    toY(m, n) {
      if (!n.notAvailable) return
      const na = new Y.Map<unknown>()
      setScalar(na, 'name', n.notAvailable.name)
      if (n.notAvailable.label) na.set('label', localizedToY(n.notAvailable.label))
      setPlain(na, 'concept', n.notAvailable.concept)
      m.set('notAvailable', na)
    },
    fromY(m, n) {
      const naM = m.get('notAvailable') as Y.Map<unknown> | undefined
      if (!naM) return
      const na: NonNullable<TriccNode['notAvailable']> = {}
      const nn = naM.get('name') as string | undefined
      if (nn !== undefined) na.name = nn
      const nl = localizedFromY(naM.get('label') as Y.Map<Y.Text> | undefined)
      if (nl) na.label = nl
      const nc = naM.get('concept') as TriccNode['concept']
      if (nc) na.concept = structuredClone(nc)
      n.notAvailable = na
    },
    update(m, n, detached) {
      if (!n.notAvailable) {
        if (!detached && m.has('notAvailable')) m.delete('notAvailable')
        return
      }
      let na = detached ? undefined : (m.get('notAvailable') as Y.Map<unknown> | undefined)
      if (!na) {
        na = new Y.Map<unknown>()
        m.set('notAvailable', na)
      }
      setScalar(na, 'name', n.notAvailable.name)
      const existing = na.doc === null ? undefined : (na.get('label') as Y.Map<Y.Text> | undefined)
      if (n.notAvailable.label) {
        if (existing) updateLocalized(existing, n.notAvailable.label)
        else na.set('label', localizedToY(n.notAvailable.label))
      } else if (existing) na.delete('label')
      setPlain(na, 'concept', n.notAvailable.concept)
    },
  },
  ui: {
    toY: (m, n) => setPlain(m, 'ui', n.ui),
    fromY(m, n) {
      const ui = m.get('ui') as TriccNode['ui']
      if (ui) n.ui = structuredClone(ui)
    },
    update: (m, n) => setPlain(m, 'ui', n.ui),
  },
  // Legacy: moved to the intervention name when a project is read, so never in the document.
  form_id: { toY: () => undefined, fromY: () => undefined, update: () => undefined },
}

export function nodeToY(n: TriccNode): Y.Map<unknown> {
  const m = new Y.Map<unknown>()
  m.set('id', n.id)
  m.set('type', n.type)
  for (const k of PLAIN_NODE_KEYS) setScalar(m, k, n[k])
  for (const k of LOCALIZED_NODE_KEYS) if (n[k]) m.set(k, localizedToY(n[k] as LocalizedText))
  for (const k of EXPRESSION_NODE_KEYS) if (n[k]) m.set(k, expressionToY(n[k] as Expression))
  for (const k of JSON_NODE_KEYS) setPlain(m, k, n[k])
  for (const custom of Object.values(DOC_CUSTOM)) custom.toY(m, n)
  return m
}

function optionToY(o: SelectOption): Y.Map<unknown> {
  const m = new Y.Map<unknown>()
  m.set('id', o.id)
  setScalar(m, 'name', o.name)
  if (o.label) m.set('label', localizedToY(o.label))
  setPlain(m, 'concept', o.concept)
  if (o.relevance) m.set('relevance', expressionToY(o.relevance))
  if (o.is_none) m.set('is_none', true)
  return m
}

function optionFromY(m: Y.Map<unknown>): SelectOption {
  const o: SelectOption = { id: m.get('id') as string }
  const name = m.get('name') as string | undefined
  if (name !== undefined) o.name = name
  const label = localizedFromY(m.get('label') as Y.Map<Y.Text> | undefined)
  if (label) o.label = label
  const concept = m.get('concept') as SelectOption['concept']
  if (concept) o.concept = structuredClone(concept)
  const rel = expressionFromY(m.get('relevance') as Y.Map<unknown> | undefined)
  if (rel) o.relevance = rel
  if (m.get('is_none') === true) o.is_none = true
  return o
}

export function nodeFromY(m: Y.Map<unknown>): TriccNode {
  const n: TriccNode = { id: m.get('id') as string, type: m.get('type') as TriccNode['type'] }
  for (const k of PLAIN_NODE_KEYS) {
    const v = m.get(k)
    if (v !== undefined) assign(n, k, v)
  }
  for (const k of LOCALIZED_NODE_KEYS) {
    const v = localizedFromY(m.get(k) as Y.Map<Y.Text> | undefined)
    if (v) assign(n, k, v)
  }
  for (const k of EXPRESSION_NODE_KEYS) {
    const v = expressionFromY(m.get(k) as Y.Map<unknown> | undefined)
    if (v) assign(n, k, v)
  }
  for (const k of JSON_NODE_KEYS) {
    const v = m.get(k)
    if (v) assign(n, k, structuredClone(v))
  }
  for (const custom of Object.values(DOC_CUSTOM)) custom.fromY(m, n)
  return n
}

export function updateNodeY(m: Y.Map<unknown>, n: TriccNode): void {
  setScalar(m, 'type', n.type)
  for (const k of PLAIN_NODE_KEYS) setScalar(m, k, n[k])
  const detached = m.doc === null
  for (const k of LOCALIZED_NODE_KEYS) {
    const value = n[k] as LocalizedText | undefined
    const existing = detached ? undefined : (m.get(k) as Y.Map<Y.Text> | undefined)
    if (value) {
      if (existing) updateLocalized(existing, value)
      else m.set(k, localizedToY(value))
    } else if (existing) m.delete(k)
  }
  for (const k of EXPRESSION_NODE_KEYS) {
    const value = n[k] as Expression | undefined
    const existing = detached ? undefined : (m.get(k) as Y.Map<unknown> | undefined)
    if (value) {
      if (existing) updateExpression(existing, value)
      else m.set(k, expressionToY(value))
    } else if (existing) m.delete(k)
  }
  for (const k of JSON_NODE_KEYS) setPlain(m, k, n[k])
  for (const custom of Object.values(DOC_CUSTOM)) custom.update(m, n, detached)
}

export function edgeToY(e: TriccEdge): Y.Map<unknown> {
  const m = new Y.Map<unknown>()
  m.set('id', e.id)
  m.set('source', e.source)
  m.set('target', e.target)
  setScalar(m, 'value', e.value)
  setPlain(m, 'ui', e.ui)
  return m
}

export function edgeFromY(m: Y.Map<unknown>): TriccEdge {
  const e: TriccEdge = {
    id: m.get('id') as string,
    source: m.get('source') as string,
    target: m.get('target') as string,
  }
  const value = m.get('value') as string | undefined
  if (value !== undefined) e.value = value
  const ui = m.get('ui') as TriccEdge['ui']
  if (ui) e.ui = structuredClone(ui)
  return e
}

export function activityToY(a: Activity): Y.Map<unknown> {
  const m = new Y.Map<unknown>()
  m.set('id', a.id)
  setScalar(m, 'name', a.name)
  setScalar(m, 'process', a.process)
  setPlain(m, 'labels', a.labels?.length ? a.labels : undefined)
  if (a.title) m.set('title', localizedToY(a.title))
  if (a.applicability) m.set('applicability', expressionToY(a.applicability))
  setPlain(m, 'params', a.params?.length ? a.params : undefined)
  setPlain(m, 'outputs', a.outputs)
  setPlain(m, 'ui', a.ui)
  setPlain(m, 'groups', a.groups)
  const nodes = new Y.Map<Y.Map<unknown>>()
  for (const id of a.nodeOrder) {
    const n = a.nodes[id]
    if (n) nodes.set(id, nodeToY(n))
  }
  m.set('nodes', nodes)
  const edges = new Y.Map<Y.Map<unknown>>()
  for (const id of a.edgeOrder) {
    const e = a.edges[id]
    if (e) edges.set(id, edgeToY(e))
  }
  m.set('edges', edges)
  const nodeOrder = new Y.Array<string>()
  nodeOrder.insert(0, [...a.nodeOrder])
  m.set('nodeOrder', nodeOrder)
  const edgeOrder = new Y.Array<string>()
  edgeOrder.insert(0, [...a.edgeOrder])
  m.set('edgeOrder', edgeOrder)
  return m
}

export function activityFromY(m: Y.Map<unknown>): Activity {
  const nodesY = m.get('nodes') as Y.Map<Y.Map<unknown>>
  const edgesY = m.get('edges') as Y.Map<Y.Map<unknown>>
  const nodes: Record<string, TriccNode> = {}
  for (const [id, ym] of nodesY.entries()) nodes[id] = nodeFromY(ym)
  const edges: Record<string, TriccEdge> = {}
  for (const [id, ym] of edgesY.entries()) edges[id] = edgeFromY(ym)

  // Order arrays are the authority, but must never hide an entry: anything present in the
  // map and missing from the order (a concurrent insert whose order entry was lost) is
  // appended in sorted id order so it stays deterministic and visible.
  const nodeOrder = reconcileOrder((m.get('nodeOrder') as Y.Array<string>).toArray(), nodes)
  const edgeOrder = reconcileOrder((m.get('edgeOrder') as Y.Array<string>).toArray(), edges)

  const a: Activity = { id: m.get('id') as string, nodes, edges, nodeOrder, edgeOrder }
  const title = localizedFromY(m.get('title') as Y.Map<Y.Text> | undefined)
  if (title) a.title = title
  const name = m.get('name') as string | undefined
  if (name !== undefined) a.name = name
  const labels = m.get('labels') as Activity['labels']
  if (labels?.length) a.labels = [...labels]
  // The process of a page rooted by `start`, as written (contract C3).
  const process = m.get('process') as string | undefined
  if (process !== undefined) a.process = process
  const app = expressionFromY(m.get('applicability') as Y.Map<unknown> | undefined)
  if (app) a.applicability = app
  const params = m.get('params') as Activity['params']
  if (params?.length) a.params = structuredClone(params)
  const outputs = m.get('outputs') as Activity['outputs']
  if (Array.isArray(outputs)) a.outputs = [...outputs]
  const ui = m.get('ui') as Activity['ui']
  if (ui) a.ui = structuredClone(ui)
  const groups = m.get('groups') as Activity['groups']
  if (groups?.length) a.groups = structuredClone(groups)
  return a
}

function reconcileOrder(order: string[], present: Record<string, unknown>): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const id of order) {
    if (id in present && !seen.has(id)) {
      out.push(id)
      seen.add(id)
    }
  }
  for (const id of Object.keys(present).sort()) if (!seen.has(id)) out.push(id)
  return out
}

export function interventionToY(i: Intervention): Y.Map<unknown> {
  const m = new Y.Map<unknown>()
  m.set('id', i.id)
  setScalar(m, 'name', i.name)
  if (i.title) m.set('title', localizedToY(i.title))
  if (i.description) m.set('description', localizedToY(i.description))
  if (i.applicability) m.set('applicability', expressionToY(i.applicability))
  setPlain(m, 'trigger', i.trigger)
  if (i.onDemand === false) m.set('onDemand', false)
  setPlain(m, 'eventStarts', i.eventStarts?.length ? i.eventStarts : undefined)
  setPlain(m, 'args', i.args && Object.keys(i.args).length ? i.args : undefined)
  setPlain(m, 'requires', i.requires?.length ? i.requires : undefined)
  setPlain(m, 'labels', i.labels?.length ? i.labels : undefined)
  setPlain(m, 'segments', i.segments)
  const activities = new Y.Array<Y.Map<unknown>>()
  activities.insert(
    0,
    i.activities.map((r) => {
      const am = new Y.Map<unknown>()
      am.set('ref', r.ref)
      return am
    }),
  )
  m.set('activities', activities)
  return m
}

export function interventionFromY(m: Y.Map<unknown>): Intervention {
  const stored = m.get('activities') as Y.Array<Y.Map<unknown>> | undefined
  const i: Intervention = {
    id: m.get('id') as string,
    activities: stored ? stored.toArray().map((am) => ({ ref: am.get('ref') as string })) : [],
  }
  // `code` is the key before it was renamed to `name` (2026-10-08), still read for recovered drafts.
  const name = (m.get('name') ?? m.get('code')) as string | undefined
  if (name !== undefined) i.name = name
  const title = localizedFromY(m.get('title') as Y.Map<Y.Text> | undefined)
  if (title) i.title = title
  const desc = localizedFromY(m.get('description') as Y.Map<Y.Text> | undefined)
  if (desc) i.description = desc
  const app = expressionFromY(m.get('applicability') as Y.Map<unknown> | undefined)
  if (app) i.applicability = app
  const trigger = m.get('trigger') as Intervention['trigger']
  if (trigger) i.trigger = structuredClone(trigger)
  if (m.get('onDemand') === false) i.onDemand = false
  const eventStarts = m.get('eventStarts') as Intervention['eventStarts']
  if (eventStarts?.length) i.eventStarts = structuredClone(eventStarts)
  const args = m.get('args') as Intervention['args']
  if (args && Object.keys(args).length) i.args = structuredClone(args)
  const requires = m.get('requires') as Intervention['requires']
  if (requires?.length) i.requires = [...requires]
  const labels = m.get('labels') as Intervention['labels']
  if (labels?.length) i.labels = [...labels]
  const segments = m.get('segments') as Intervention['segments']
  if (segments) i.segments = structuredClone(segments)
  return i
}

export function codeSystemToY(cs: CodeSystem): Y.Map<unknown> {
  const m = new Y.Map<unknown>()
  for (const k of [
    'id',
    'url',
    'version',
    'name',
    'title',
    'description',
    'status',
    'content',
    'caseSensitive',
    'path',
  ] as const) {
    setScalar(m, k, cs[k])
  }
  setPlain(m, 'meta', cs.meta)
  const concepts = new Y.Map<Y.Map<unknown>>()
  for (const code of cs.conceptOrder) {
    const c = cs.concepts[code]
    if (c) concepts.set(code, conceptToY(c))
  }
  m.set('concepts', concepts)
  const order = new Y.Array<string>()
  order.insert(0, [...cs.conceptOrder])
  m.set('conceptOrder', order)
  return m
}

const CONCEPT_PLAIN = [
  'dataType',
  'conceptType',
  'unit',
  'source',
  'sourceVersion',
  'targetResource',
  'targetPath',
  'kind',
  'owner',
  'paramDefault',
] as const

/** Designations are a plain list. An older document stored a map of text by language. */
function designationsFromY(value: unknown): Designation[] {
  if (Array.isArray(value)) return structuredClone(value) as Designation[]
  const byLang = localizedFromY(value as Y.Map<Y.Text> | undefined) ?? {}
  return Object.entries(byLang).map(([language, text]) => ({ language, value: text }))
}

export function conceptToY(c: Concept): Y.Map<unknown> {
  const m = new Y.Map<unknown>()
  m.set('system', c.system)
  m.set('code', c.code)
  setScalar(m, 'display', c.display)
  if (c.definition !== undefined) m.set('definition', newText(c.definition))
  setPlain(m, 'designations', c.designations)
  setPlain(m, 'extra', c.extra)
  setPlain(m, 'stringProperties', c.stringProperties)
  setPlain(m, 'paramOptions', c.paramOptions)
  setPlain(m, 'retrieval', c.retrieval)
  setPlain(m, 'aliases', c.aliases?.length ? c.aliases : undefined)
  if (c.fuzzy) m.set('fuzzy', true)
  if (c.notSelectable) m.set('notSelectable', true)
  for (const k of CONCEPT_PLAIN) setScalar(m, k, c[k])
  return m
}

export function conceptFromY(m: Y.Map<unknown>): Concept {
  const c: Concept = {
    system: m.get('system') as string,
    code: m.get('code') as string,
    designations: designationsFromY(m.get('designations')),
  }
  const extra = m.get('extra') as Concept['extra']
  if (extra) c.extra = structuredClone(extra)
  const retrieval = m.get('retrieval') as Concept['retrieval']
  if (retrieval) c.retrieval = structuredClone(retrieval)
  const paramOptions = m.get('paramOptions') as Concept['paramOptions']
  if (paramOptions?.length) c.paramOptions = [...paramOptions]
  const stringProperties = m.get('stringProperties') as Concept['stringProperties']
  if (stringProperties) c.stringProperties = [...stringProperties]
  if (m.get('fuzzy') === true) c.fuzzy = true
  if (m.get('notSelectable') === true) c.notSelectable = true
  const aliases = m.get('aliases') as Concept['aliases']
  if (aliases?.length) c.aliases = structuredClone(aliases)
  const display = m.get('display') as string | undefined
  if (display !== undefined) c.display = display
  const def = m.get('definition') as Y.Text | undefined
  if (def) {
    const s = def.toString()
    if (s !== '') c.definition = s
  }
  for (const k of CONCEPT_PLAIN) {
    const v = m.get(k) as string | undefined
    if (v !== undefined) assign(c, k, v)
  }
  return c
}

/** A code system; with `withConcepts` false, its fields and tags without any concept. */
export function codeSystemFromY(m: Y.Map<unknown>, withConcepts = true): CodeSystem {
  const conceptsY = m.get('concepts') as Y.Map<Y.Map<unknown>>
  const concepts: Record<string, Concept> = {}
  if (withConcepts) for (const [code, ym] of conceptsY.entries()) concepts[code] = conceptFromY(ym)
  const cs: CodeSystem = {
    id: m.get('id') as string,
    url: m.get('url') as string,
    status: (m.get('status') as CodeSystem['status']) ?? 'draft',
    content: (m.get('content') as CodeSystem['content']) ?? 'complete',
    concepts,
    conceptOrder: reconcileOrder((m.get('conceptOrder') as Y.Array<string>).toArray(), concepts),
  }
  for (const k of ['version', 'name', 'title', 'description', 'caseSensitive', 'path'] as const) {
    const v = m.get(k)
    if (v !== undefined) assign(cs, k, v)
  }
  const meta = m.get('meta')
  if (meta !== undefined) cs.meta = structuredClone(meta) as NonNullable<CodeSystem['meta']>
  return cs
}

// ---------------------------------------------------------------- images

/** An image is a plain value: Yjs keeps `data` as one binary item. */
export function imageToY(image: ProjectImage): Y.Map<unknown> {
  const m = new Y.Map<unknown>()
  m.set('id', image.id)
  m.set('contentType', image.contentType)
  m.set('data', image.data)
  return m
}

export function imageFromY(m: Y.Map<unknown>): ProjectImage {
  return {
    id: m.get('id') as string,
    contentType: m.get('contentType') as ProjectImage['contentType'],
    data: m.get('data') as Uint8Array,
  }
}

// ---------------------------------------------------------------- decision tables

/**
 * A table: scalars, columns as plain values, rules as `Y.Array` of `Y.Array<string>` so two
 * authors editing different rows, or reordering while another edits a cell, both keep their
 * change.
 */
export function tableToY(table: DecisionTable): Y.Map<unknown> {
  const m = new Y.Map<unknown>()
  m.set('id', table.id)
  if (table.title) m.set('title', table.title)
  m.set('hitPolicy', table.hitPolicy)
  m.set('inputs', structuredClone(table.inputs))
  m.set('outputs', structuredClone(table.outputs))
  if (table.path) m.set('path', table.path)
  if (table.runtimeAbstract !== undefined) m.set('runtimeAbstract', table.runtimeAbstract)
  if (table.onNoMatch !== undefined) m.set('onNoMatch', table.onNoMatch)
  const rules = new Y.Array<Y.Array<string>>()
  rules.insert(0, table.rules.map(ruleToY))
  m.set('rules', rules)
  return m
}

export function ruleToY(rule: string[]): Y.Array<string> {
  const row = new Y.Array<string>()
  row.insert(0, [...rule])
  return row
}

export function tableFromY(m: Y.Map<unknown>): DecisionTable {
  const table: DecisionTable = {
    id: m.get('id') as string,
    hitPolicy: (m.get('hitPolicy') as DecisionTable['hitPolicy']) ?? 'first',
    inputs: structuredClone((m.get('inputs') as DecisionTable['inputs']) ?? []),
    outputs: structuredClone((m.get('outputs') as DecisionTable['outputs']) ?? []),
    rules: ((m.get('rules') as Y.Array<Y.Array<string>> | undefined)?.toArray() ?? []).map((r) =>
      r.toArray(),
    ),
  }
  const title = m.get('title')
  if (typeof title === 'string' && title) table.title = title
  const path = m.get('path')
  if (typeof path === 'string') table.path = path
  if (m.has('runtimeAbstract')) {
    const ra = m.get('runtimeAbstract')
    table.runtimeAbstract = typeof ra === 'string' ? ra : null
  }
  const noMatch = m.get('onNoMatch')
  if (noMatch === 'error' || noMatch === 'skip') table.onNoMatch = noMatch
  return table
}

// ---------------------------------------------------------------- whole project

export function projectToDoc(project: Project, doc: Y.Doc): void {
  doc.transact(() => {
    const meta = doc.getMap<unknown>('meta')
    for (const k of [
      'formatVersion',
      'id',
      'system',
      'code',
      'version',
      'mediaPath',
      'defaultCodeSystem',
      'calculateCodeSystem',
      'retrieveCodeSystem',
    ] as const) {
      setScalar(meta, k, project[k])
    }
    setPlain(meta, 'repository', project.repository)
    setPlain(meta, 'labels', project.labels?.length ? project.labels : undefined)
    setPlain(meta, 'owner', project.owner)
    setPlain(meta, 'capabilities', project.capabilities?.length ? project.capabilities : undefined)
    setPlain(meta, 'capabilityFiles', project.capabilityFiles)
    setPlain(meta, 'outputStrategies', project.outputStrategies)
    setPlain(meta, 'outputs', project.outputs)
    setPlain(meta, 'processes', project.processes?.length ? project.processes : undefined)
    setPlain(meta, 'libraryPaths', project.libraryPaths)
    setPlain(meta, 'aliases', project.aliases)
    setScalar(meta, 'audit', project.audit)
    const languages = doc.getMap<unknown>('languages')
    languages.set('default', project.languages.default)
    const avail = new Y.Array<string>()
    avail.insert(0, [...project.languages.available])
    languages.set('available', avail)

    if (project.title) updateLocalized(doc.getMap<Y.Text>('title'), project.title)
    if (project.description) updateLocalized(doc.getMap<Y.Text>('description'), project.description)

    const interventions = doc.getMap<Y.Map<unknown>>('interventions')
    for (const i of project.interventions) interventions.set(i.id, interventionToY(i))
    const iOrder = doc.getArray<string>('interventionOrder')
    syncOrder(
      iOrder,
      project.interventions.map((i) => i.id),
    )

    const activities = doc.getMap<Y.Map<unknown>>('activities')
    for (const id of Object.keys(project.activities).sort()) {
      const a = project.activities[id]
      if (a) activities.set(id, activityToY(a))
    }

    const codeSystems = doc.getMap<Y.Map<unknown>>('codeSystems')
    for (const url of Object.keys(project.codeSystems).sort()) {
      const cs = project.codeSystems[url]
      if (cs) codeSystems.set(url, codeSystemToY(cs))
    }

    const libraries = doc.getMap<Y.Text>('libraries')
    for (const name of Object.keys(project.libraries).sort()) {
      libraries.set(name, newText(project.libraries[name] as string))
    }

    const tables = doc.getMap<Y.Map<unknown>>('decisionTables')
    for (const id of Object.keys(project.decisionTables ?? {}).sort()) {
      const table = project.decisionTables?.[id]
      if (table) tables.set(id, tableToY(table))
    }

    const images = doc.getMap<Y.Map<unknown>>('images')
    for (const id of Object.keys(project.images ?? {}).sort()) {
      const image = project.images?.[id]
      if (image) images.set(id, imageToY(image))
    }

    const contexts = doc.getArray<unknown>('contexts')
    syncOrder(contexts as unknown as Y.Array<string>, [] as string[])
    if (project.contexts.length > 0)
      contexts.insert(
        0,
        project.contexts.map((c) => structuredClone(c)),
      )
  }, LOCAL_ORIGIN)
}

export const LOCAL_ORIGIN = Symbol.for('tricc.local')

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- Yjs types its events per type
type AnyType = Y.AbstractType<any>

/** The root maps whose entries (an activity, a code system, …) a snapshot reads one by one. */
const KEYED_ROOTS = new Set([
  'activities',
  'codeSystems',
  'interventions',
  'libraries',
  'decisionTables',
  'images',
])

/**
 * What changed in a document since the last snapshot: the root types touched (`roots`, by
 * name) and, for the keyed roots, the top-level entries touched (`entries`). `all` when a
 * change could not be placed, so the next snapshot reads everything.
 */
export interface DocChanges {
  all: boolean
  roots: Set<string>
  entries: Map<string, Set<string>>
}

export function noChanges(): DocChanges {
  return { all: false, roots: new Set(), entries: new Map() }
}

/**
 * Adds a transaction's changes to `into` (fix/20261204-project-rescans.md R1). Each changed
 * type is walked up to the root: a change anywhere inside `activities.triage` marks the entry
 * `activities/triage`; a key set or deleted on a root map marks that key.
 */
export function collectChanges(doc: Y.Doc, tx: Y.Transaction, into: DocChanges): void {
  if (into.all || tx.changed.size === 0) return
  const rootName = new Map<AnyType, string>()
  for (const [name, type] of doc.share) rootName.set(type, name)
  const mark = (root: string, key: string | null | undefined) => {
    into.roots.add(root)
    if (!KEYED_ROOTS.has(root)) return
    if (typeof key !== 'string') {
      into.all = true
      return
    }
    let keys = into.entries.get(root)
    if (!keys) into.entries.set(root, (keys = new Set()))
    keys.add(key)
  }
  for (const [type, keys] of tx.changed) {
    if (!type._item) {
      const name = rootName.get(type)
      if (name === undefined) {
        into.all = true
        return
      }
      if (KEYED_ROOTS.has(name)) for (const key of keys) mark(name, key)
      else into.roots.add(name)
      continue
    }
    let child: AnyType = type
    let parent = type._item.parent as AnyType | null
    while (parent?._item) {
      child = parent
      parent = parent._item.parent as AnyType | null
    }
    const name = parent ? rootName.get(parent) : undefined
    if (name === undefined) {
      into.all = true
      return
    }
    mark(name, child._item?.parentSub)
  }
}

/**
 * The entries of a keyed root map. With `prev` (the last snapshot's record) and `touched` (the
 * entries changed since), an untouched entry is the previous object and an untouched root is
 * the previous record (R1).
 */
function readEntries<T, V>(
  map: Y.Map<T>,
  read: (value: T) => V,
  reuse: { prev: Record<string, V> | undefined; touched: Set<string> | undefined } | undefined,
  sorted = false,
): Record<string, V> {
  if (reuse?.prev && !reuse.touched) return reuse.prev
  const out: Record<string, V> = {}
  const prev = reuse?.prev
  for (const key of sorted ? [...map.keys()].sort() : map.keys()) {
    out[key] =
      prev && !reuse.touched?.has(key) && Object.hasOwn(prev, key)
        ? prev[key]!
        : read(map.get(key) as T)
  }
  return out
}

/**
 * The plain project held by a document. With `reuse`, the previous snapshot of the same
 * document and the changes since it, only the touched entries are read again; the others are
 * the same objects as in `reuse.prev` (fix/20261204-project-rescans.md R1). Without it,
 * everything is read.
 */
export function projectFromDoc(
  doc: Y.Doc,
  reuse?: { prev: Project; changes: DocChanges },
): Project {
  return readDoc(doc, reuse, false)
}

/**
 * What the parameter sync reads in the middle of a transaction (R2): every page in full (the
 * call graph, the `params` rows and the `{{name}}` placeholders in any field), interventions,
 * meta and languages, and the code systems without their concepts (`codeSystemFromY(m, false)`).
 * No libraries, tables or images. Not a snapshot: the caller reads the concepts of the one code
 * system it needs (the calculate dictionary).
 */
export function paramProjectFromDoc(doc: Y.Doc): Project {
  return readDoc(doc, undefined, true)
}

function readDoc(
  doc: Y.Doc,
  reuse: { prev: Project; changes: DocChanges } | undefined,
  paramsOnly: boolean,
): Project {
  const prev = reuse && !reuse.changes.all ? reuse.prev : undefined
  const changes = reuse?.changes
  const using = <V>(root: string, record: Record<string, V> | undefined) =>
    prev
      ? { prev: record ?? ({} as Record<string, V>), touched: changes!.entries.get(root) }
      : undefined
  const touchedRoot = (root: string) => !prev || changes!.roots.has(root)

  const meta = doc.getMap<unknown>('meta')
  const languages = doc.getMap<unknown>('languages')
  const interventionsY = doc.getMap<Y.Map<unknown>>('interventions')
  let interventions: Intervention[]
  if (!touchedRoot('interventions') && !touchedRoot('interventionOrder')) {
    interventions = prev!.interventions
  } else {
    const before = prev ? Object.fromEntries(prev.interventions.map((i) => [i.id, i])) : undefined
    const byId = readEntries(interventionsY, interventionFromY, using('interventions', before))
    const iOrder = doc.getArray<string>('interventionOrder').toArray()
    interventions = reconcileOrder(iOrder, byId).map((id) => byId[id] as Intervention)
  }

  const activities = readEntries(
    doc.getMap<Y.Map<unknown>>('activities'),
    activityFromY,
    using('activities', prev?.activities),
  )
  const codeSystems = readEntries(
    doc.getMap<Y.Map<unknown>>('codeSystems'),
    (m) => codeSystemFromY(m, !paramsOnly),
    using('codeSystems', prev?.codeSystems),
  )
  const libraries = paramsOnly
    ? {}
    : readEntries(
        doc.getMap<Y.Text>('libraries'),
        (t) => t.toString(),
        using('libraries', prev?.libraries),
      )

  const project: Project = {
    formatVersion: meta.get('formatVersion') as string,
    id: meta.get('id') as string,
    languages: {
      default: (languages.get('default') as string) ?? 'en',
      available: (
        (languages.get('available') as Y.Array<string> | undefined)?.toArray() ?? []
      ).slice(),
    },
    interventions,
    contexts: doc
      .getArray<unknown>('contexts')
      .toArray()
      .map((c) => structuredClone(c)) as Project['contexts'],
    codeSystems,
    libraries,
    activities,
  }
  for (const k of [
    'system',
    'code',
    'version',
    'mediaPath',
    'defaultCodeSystem',
    'calculateCodeSystem',
    'retrieveCodeSystem',
  ] as const) {
    const v = meta.get(k)
    if (v !== undefined) assign(project, k, v)
  }
  const repository = meta.get('repository')
  if (repository && typeof repository === 'object') {
    project.repository = structuredClone(repository) as Project['repository']
  }
  const labels = meta.get('labels') as Project['labels']
  if (Array.isArray(labels) && labels.length) project.labels = [...labels]
  const owner = meta.get('owner')
  if (owner && typeof owner === 'object') project.owner = structuredClone(owner) as ProjectOwner
  const capabilities = meta.get('capabilities')
  if (Array.isArray(capabilities) && capabilities.length)
    project.capabilities = structuredClone(capabilities) as CapabilityEntry[]
  const outputStrategies = meta.get('outputStrategies')
  if (Array.isArray(outputStrategies))
    project.outputStrategies = [...(outputStrategies as string[])]
  const outputs = meta.get('outputs')
  if (outputs && typeof outputs === 'object')
    project.outputs = structuredClone(outputs) as Project['outputs']
  const processes = meta.get('processes')
  if (Array.isArray(processes) && processes.length)
    project.processes = structuredClone(processes) as Project['processes']
  const libraryPaths = meta.get('libraryPaths')
  if (libraryPaths && typeof libraryPaths === 'object' && Object.keys(libraryPaths).length)
    project.libraryPaths = structuredClone(libraryPaths) as Record<string, string>
  const capabilityFiles = meta.get('capabilityFiles')
  if (capabilityFiles && typeof capabilityFiles === 'object')
    project.capabilityFiles = structuredClone(capabilityFiles) as Record<string, string>
  const aliases = meta.get('aliases')
  if (aliases && typeof aliases === 'object')
    project.aliases = structuredClone(aliases) as NonNullable<Project['aliases']>
  const audit = meta.get('audit')
  if (typeof audit === 'boolean') project.audit = audit
  if (paramsOnly) return project
  const tablesY = doc.getMap<Y.Map<unknown>>('decisionTables')
  if (tablesY.size > 0) {
    project.decisionTables = readEntries(
      tablesY,
      tableFromY,
      using('decisionTables', prev?.decisionTables),
      true,
    )
  }
  const imagesY = doc.getMap<Y.Map<unknown>>('images')
  if (imagesY.size > 0)
    project.images = readEntries(imagesY, imageFromY, using('images', prev?.images), true)
  const title = localizedFromY(doc.getMap<Y.Text>('title'))
  if (title) project.title = title
  const description = localizedFromY(doc.getMap<Y.Text>('description'))
  if (description) project.description = description
  return project
}
