import type {
  Activity,
  ActivityParam,
  CodeSystem,
  Concept,
  TriccEdge,
  TriccNode,
  Designation,
  CanvasGroup,
  Retrieval,
  AliasRelation,
  ConceptAlias,
} from '../model/types.js'
import {
  activitySchema,
  type ActivityInput,
  type NodeInput,
  type EdgeInput,
  type ParamInput,
} from './schema/activity.js'
import {
  ALIAS_PROPERTY_DEFS,
  ALIAS_RELATIONS,
  codeSystemSchema,
  readProperty,
  type CodeSystemInput,
  type CsConceptInput,
} from './schema/codesystem.js'
import { RETRIEVAL_CONTEXTS } from '../terminology/retrieval.js'
import { INTERVENTION_SCOPE_URL } from '../terminology/designation.js'
import { toLocalized, fromLocalized, sortKeys, type LocalizedText } from './schema/localized.js'
import { toExpression, fromExpression, type Expression } from './schema/expression.js'
import { liftRootAttributes, rootNode } from '../model/activity-kind.js'
import { normalizeLabels } from '../model/labels.js'
import { NODE_FIELDS, type CustomField, type FieldKind, type NodeField } from './node-fields.js'

/**
 * Serialized form ⇄ normalized model.
 *
 * This is the single place that knows about the format's shorthands (bare-string
 * localized text, bare-string expressions, bare-string activity refs). Everything
 * upstream sees the normalized shape only.
 */

// ---------------------------------------------------------------- decode

function loc(v: unknown, lang: string): LocalizedText | undefined {
  if (v === undefined) return undefined
  return toLocalized(v as never, lang)
}

function expr(v: unknown, lang: string) {
  if (v === undefined) return undefined
  return toExpression(v as never, lang)
}

/** The YAML side of the fields NODE_FIELDS marks `custom`. Typed by it, so none is forgotten. */
const YAML_CUSTOM: {
  [F in CustomField]: {
    decode(raw: NodeInput, n: TriccNode, lang: string): void
    encode(n: TriccNode, lang: string): unknown
  }
} = {
  options: {
    decode(raw, n, lang) {
      if (!raw.options) return
      n.options = raw.options.map((o) => {
        const out: NonNullable<TriccNode['options']>[number] = { id: o.id }
        if (o.name !== undefined) out.name = o.name
        const ol = loc(o.label, lang)
        if (ol) out.label = ol
        if (o.concept) out.concept = { ...o.concept }
        const orel = expr(o.relevance, lang)
        if (orel) out.relevance = orel
        if (o.is_none) out.is_none = true
        return out
      })
    },
    encode: (n, lang) =>
      n.options?.map((op) => {
        const oo: Record<string, unknown> = {}
        put(oo, 'id', op.id)
        put(oo, 'name', op.name)
        put(oo, 'label', op.label && fromLocalized(op.label, lang))
        put(oo, 'concept', op.concept && { system: op.concept.system, code: op.concept.code })
        put(oo, 'relevance', op.relevance && fromExpression(op.relevance, lang))
        put(oo, 'is_none', op.is_none || undefined)
        return oo
      }),
  },
  notAvailable: {
    decode(raw, n, lang) {
      if (!raw.notAvailable) return
      const na: NonNullable<TriccNode['notAvailable']> = {}
      if (raw.notAvailable.name !== undefined) na.name = raw.notAvailable.name
      const nl = loc(raw.notAvailable.label, lang)
      if (nl) na.label = nl
      if (raw.notAvailable.concept) na.concept = { ...raw.notAvailable.concept }
      n.notAvailable = na
    },
    encode(n, lang) {
      if (!n.notAvailable) return undefined
      const na: Record<string, unknown> = {}
      put(na, 'name', n.notAvailable.name)
      put(na, 'label', n.notAvailable.label && fromLocalized(n.notAvailable.label, lang))
      put(na, 'concept', n.notAvailable.concept && { ...n.notAvailable.concept })
      return na
    },
  },
  ui: {
    decode(raw, n) {
      if (raw.ui) n.ui = { ...raw.ui }
    },
    encode(n) {
      if (!n.ui) return undefined
      const u: Record<string, unknown> = {}
      put(u, 'x', n.ui.x)
      put(u, 'y', n.ui.y)
      put(u, 'width', n.ui.width)
      put(u, 'height', n.ui.height)
      put(u, 'color', n.ui.color)
      put(u, 'collapsed', n.ui.collapsed)
      return u
    },
  },
  form_id: {
    // Legacy, process start only; `formId` is the old spelling. Never written.
    decode(raw, n) {
      if (raw.type !== 'start') return
      const formId = raw.form_id ?? raw.formId
      if (formId !== undefined) n.form_id = formId
    },
    encode: () => undefined,
  },
}

export function decodeNode(raw: NodeInput, lang: string): TriccNode {
  const n: TriccNode = { id: raw.id, type: raw.type }
  const from = raw as unknown as Record<string, unknown>
  const to = n as unknown as Record<string, unknown>
  for (const [field, kind] of Object.entries(NODE_FIELDS) as [NodeField, FieldKind][]) {
    const value = from[field]
    switch (kind) {
      case 'scalar':
        if (value !== undefined) to[field] = value
        break
      case 'localized': {
        const text = loc(value, lang)
        if (text) to[field] = text
        break
      }
      case 'expression': {
        const e = expr(value, lang)
        if (e) to[field] = e
        break
      }
      case 'json':
        if (value) to[field] = structuredClone(value)
        break
      case 'custom':
        YAML_CUSTOM[field as CustomField].decode(raw, n, lang)
        break
    }
  }
  return n
}

export function decodeEdge(raw: EdgeInput): TriccEdge {
  const e: TriccEdge = { id: raw.id, source: raw.source, target: raw.target }
  if (raw.value !== undefined) e.value = raw.value
  if (raw.ui) e.ui = structuredClone(raw.ui)
  return e
}

export function decodeActivity(input: unknown, lang: string): Activity {
  const raw: ActivityInput = activitySchema.parse(input)
  const nodes: Record<string, TriccNode> = {}
  const nodeOrder: string[] = []
  for (const rn of raw.nodes) {
    nodes[rn.id] = decodeNode(rn, lang)
    nodeOrder.push(rn.id)
  }
  const edges: Record<string, TriccEdge> = {}
  const edgeOrder: string[] = []
  for (const re of raw.edges) {
    edges[re.id] = decodeEdge(re)
    edgeOrder.push(re.id)
  }
  const a: Activity = { id: raw.id, nodes, edges, nodeOrder, edgeOrder }
  if (raw.name !== undefined) a.name = raw.name
  const title = loc(raw.title, lang)
  if (title) a.title = title
  // `process` is kept as written (contract C3): it is no label.
  if (raw.process !== undefined) a.process = raw.process
  const labels = normalizeLabels(
    typeof raw.labels === 'string' ? raw.labels.split(',') : (raw.labels ?? []),
  )
  if (labels.length > 0) a.labels = labels
  const app = expr(raw.applicability, lang) ?? {}
  const intent = loc(raw.intent, lang)
  if (intent) app.intent = { ...app.intent, ...intent }
  if (app.intent || app.expression) a.applicability = app
  if (raw.params?.length) a.params = raw.params.map((p) => decodeParam(p, lang))
  if (raw.outputs !== undefined) a.outputs = [...raw.outputs]
  if (raw.form_id) {
    const start = nodeOrder.map((id) => nodes[id]).find((n) => n?.type === 'start')
    if (start && start.form_id === undefined) start.form_id = raw.form_id
  }
  liftRootAttributes(a)
  if (raw.ui) a.ui = structuredClone(raw.ui)
  if (raw.groups?.length) {
    a.groups = raw.groups.map((g) => {
      const group: CanvasGroup = {
        id: g.id,
        color: g.ui?.color ?? 'grey',
        x: g.ui?.x ?? 0,
        y: g.ui?.y ?? 0,
        width: g.ui?.width ?? 320,
        height: g.ui?.height ?? 220,
      }
      if (g.name !== undefined) group.name = g.name
      const label = loc(g.label, lang)
      if (label) group.label = label
      if (g.parent !== undefined) group.parent = g.parent
      if (g.page !== undefined) group.page = g.page
      if (g.asGroup !== undefined) group.asGroup = g.asGroup
      return group
    })
  }
  return a
}

export function decodeParam(raw: ParamInput, lang: string): ActivityParam {
  const p: ActivityParam = { name: raw.name, type: raw.type }
  if (raw.options?.length) p.options = [...raw.options]
  if (raw.default !== undefined) p.default = structuredClone(raw.default)
  if (raw.required) p.required = true
  const label = loc(raw.label, lang)
  if (label) p.label = label
  const description = loc(raw.description, lang)
  if (description) p.description = description
  return p
}

/** Codes only: a parameter's texts live on its concept, so `label` and `description` are not written. */
export function encodeParam(p: ActivityParam): Record<string, unknown> {
  const o: Record<string, unknown> = { name: p.name, type: p.type }
  put(o, 'options', p.options && [...p.options])
  put(o, 'default', p.default === undefined ? undefined : structuredClone(p.default))
  put(o, 'required', p.required || undefined)
  return o
}

const CONCEPT_KEYS = new Set(['code', 'display', 'definition', 'designation', 'property'])

/** The extension holding one expression of a custom retrieval (project-retrievals §1). */
export const RETRIEVE_EXPRESSION_URL =
  'http://tricc.org/fhir/StructureDefinition/retrieve-expression'

/** The retrieval of a concept: its `context` property and what goes with it. */
function decodeRetrieval(c: CsConceptInput): {
  retrieval?: Retrieval
  otherExtensions?: unknown[]
} {
  const extensions = Array.isArray(c['extension']) ? (c['extension'] as unknown[]) : []
  const isExpression = (
    e: unknown,
  ): e is { valueExpression?: { language?: unknown; expression?: unknown } } =>
    !!e && typeof e === 'object' && (e as { url?: unknown }).url === RETRIEVE_EXPRESSION_URL
  const others = extensions.filter((e) => !isExpression(e))
  const raw = readProperty(c, 'context')
  const context = RETRIEVAL_CONTEXTS.find((x) => x === raw)
  const out: { retrieval?: Retrieval; otherExtensions?: unknown[] } = {}
  if (others.length !== extensions.length || context !== undefined) {
    const r: Retrieval = { context: context ?? 'custom' }
    const f = readProperty(c, 'function')
    if (f !== undefined) r.function = String(f)
    const reads = c.property?.find((p) => p.code === 'reads')?.valueCoding
    if (reads?.code) r.reads = { system: reads.system ?? '', code: reads.code }
    const period = readProperty(c, 'period')
    if (period !== undefined) r.period = String(period)
    const expressions = extensions.filter(isExpression).flatMap((e) => {
      const v = e.valueExpression
      return v && typeof v.language === 'string' && typeof v.expression === 'string'
        ? [{ language: v.language, expression: v.expression }]
        : []
    })
    if (expressions.length > 0) r.expressions = expressions
    out.retrieval = r
  }
  if (others.length !== extensions.length) out.otherExtensions = others
  return out
}
/** A concept's aliases: `synonym` / `broader` / `narrower` properties with a coding, in order. */
function decodeAliases(c: CsConceptInput): ConceptAlias[] {
  const out: ConceptAlias[] = []
  for (const p of c.property ?? []) {
    if (!(ALIAS_RELATIONS as readonly string[]).includes(p.code)) continue
    const coding = p.valueCoding
    if (!coding?.code) continue
    const alias: ConceptAlias = {
      relation: p.code as AliasRelation,
      system: coding.system ?? '',
      code: coding.code,
    }
    if (coding.display) alias.display = coding.display
    out.push(alias)
  }
  return out
}

/** The declarations of the alias properties the CodeSystem's concepts use, in a fixed order. */
function aliasPropertyDefs(cs: CodeSystem): Record<string, unknown>[] {
  const used = new Set<string>()
  for (const code of cs.conceptOrder)
    for (const a of cs.concepts[code]?.aliases ?? []) used.add(a.relation)
  return ALIAS_PROPERTY_DEFS.filter((d) => used.has(d.code)).map((d) => ({ ...d }))
}

/** TRICC properties written as `valueCode` unless the file had `valueString`. */
const CODE_PROPERTIES = new Set(['dataType', 'conceptType', 'targetResource', 'kind', 'owner'])

function notForOneIntervention(d: { extension?: unknown[] }): boolean {
  return !(d.extension ?? []).some(
    (e) => (e as { url?: unknown } | null)?.url === INTERVENTION_SCOPE_URL,
  )
}

export function decodeCodeSystem(input: unknown): CodeSystem {
  const raw: CodeSystemInput = codeSystemSchema.parse(input)
  const concepts: Record<string, Concept> = {}
  const conceptOrder: string[] = []
  for (const c of raw.concept) {
    // Texts for one intervention were never used: dropped on load
    // (feature/20261207-concept-language-tabs.md), so the next save removes them from the file.
    const designations: Designation[] = (c.designation ?? [])
      .filter(notForOneIntervention)
      .map((d) => {
        const out: Designation = { language: d.language, value: d.value }
        if (d.use) out.use = { ...d.use }
        if (d.extension) out.extension = structuredClone(d.extension)
        return out
      })
    const concept: Concept = { system: raw.url, code: c.code, designations }
    const { retrieval, otherExtensions } = decodeRetrieval(c)
    const extra = Object.fromEntries(Object.entries(c).filter(([key]) => !CONCEPT_KEYS.has(key)))
    if (otherExtensions !== undefined) {
      if (otherExtensions.length > 0) extra['extension'] = otherExtensions
      else delete extra['extension']
    }
    if (retrieval) concept.retrieval = retrieval
    if (Object.keys(extra).length > 0) concept.extra = structuredClone(extra)
    const asString = (c.property ?? [])
      .filter((p) => p.valueString !== undefined && CODE_PROPERTIES.has(p.code))
      .map((p) => p.code)
    if (asString.length > 0) concept.stringProperties = asString
    if (c.display !== undefined) concept.display = c.display
    if (c.definition !== undefined) concept.definition = c.definition
    const dt = readProperty(c, 'dataType')
    if (dt !== undefined) concept.dataType = String(dt)
    const ct = readProperty(c, 'conceptType')
    if (ct !== undefined) concept.conceptType = String(ct)
    const unit = readProperty(c, 'unit')
    if (unit !== undefined) concept.unit = String(unit)
    const src = readProperty(c, 'source')
    if (src !== undefined) concept.source = String(src)
    const sv = readProperty(c, 'sourceVersion')
    if (sv !== undefined) concept.sourceVersion = String(sv)
    const tr = readProperty(c, 'targetResource')
    if (tr !== undefined) concept.targetResource = String(tr)
    const tp = readProperty(c, 'targetPath')
    if (tp !== undefined) concept.targetPath = String(tp)
    const kind = readProperty(c, 'kind')
    if (kind !== undefined) concept.kind = String(kind)
    const fuzzy = readProperty(c, 'fuzzy')
    if (fuzzy === true || fuzzy === 'true') concept.fuzzy = true
    const notSelectable = readProperty(c, 'notSelectable')
    if (notSelectable === true || notSelectable === 'true') concept.notSelectable = true
    const owner = readProperty(c, 'owner')
    if (owner !== undefined) concept.owner = String(owner)
    const options = (c.property ?? [])
      .filter((p) => p.code === 'option')
      .map((p) => p.valueCode ?? p.valueString)
      .filter((v): v is string => typeof v === 'string')
    if (options.length > 0) concept.paramOptions = options
    const def = readProperty(c, 'default')
    if (def !== undefined) concept.paramDefault = String(def)
    const aliases = decodeAliases(c)
    if (aliases.length > 0) concept.aliases = aliases
    concepts[c.code] = concept
    conceptOrder.push(c.code)
  }
  const cs: CodeSystem = {
    id: raw.id,
    url: raw.url,
    status: raw.status,
    content: raw.content,
    concepts,
    conceptOrder,
  }
  if (raw.meta !== undefined) cs.meta = structuredClone(raw.meta)
  if (raw.version !== undefined) cs.version = raw.version
  if (raw.name !== undefined) cs.name = raw.name
  if (raw.title !== undefined) cs.title = raw.title
  if (raw.description !== undefined) cs.description = raw.description
  if (raw.caseSensitive !== undefined) cs.caseSensitive = raw.caseSensitive
  return cs
}

// ---------------------------------------------------------------- encode

/**
 * Encoding drops `undefined` and empty collections, and emits keys in a fixed order.
 * Determinism is a hard requirement: converged CRDT peers must produce byte-identical
 * files (feature/20260825-document-model.md §7.5).
 */

function put(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value === undefined || value === null) return
  if (Array.isArray(value) && value.length === 0) return
  if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) return
  target[key] = value
}

export function encodeNode(n: TriccNode, lang: string): Record<string, unknown> {
  const o: Record<string, unknown> = {}
  const from = n as unknown as Record<string, unknown>
  for (const [field, kind] of Object.entries(NODE_FIELDS) as [NodeField, FieldKind][]) {
    const value = from[field]
    switch (kind) {
      case 'key':
      case 'scalar':
        put(o, field, value)
        break
      case 'localized':
        put(o, field, value ? fromLocalized(value as LocalizedText, lang) : undefined)
        break
      case 'expression':
        put(o, field, value ? fromExpression(value as Expression, lang) : undefined)
        break
      case 'json':
        put(o, field, value ? structuredClone(value) : undefined)
        break
      case 'custom':
        put(o, field, YAML_CUSTOM[field as CustomField].encode(n, lang))
        break
    }
  }
  return o
}

export function encodeEdge(e: TriccEdge): Record<string, unknown> {
  const o: Record<string, unknown> = {}
  put(o, 'id', e.id)
  put(o, 'source', e.source)
  put(o, 'target', e.target)
  put(o, 'value', e.value)
  if (e.ui) {
    const u: Record<string, unknown> = {}
    put(
      u,
      'waypoints',
      e.ui.waypoints?.map((w) => ({ x: w.x, y: w.y })),
    )
    put(u, 'labelOffset', e.ui.labelOffset && { ...e.ui.labelOffset })
    put(o, 'ui', u)
  }
  return o
}

const ROOT_KEYS = ['label', 'name', 'process', 'relevance'] as const

export function encodeActivity(
  a: Activity,
  lang: string,
  formatVersion: string,
): Record<string, unknown> {
  const o: Record<string, unknown> = {}
  put(o, 'formatVersion', formatVersion)
  put(o, 'id', a.id)
  put(o, 'name', a.name)
  put(o, 'title', a.title && fromLocalized(a.title, lang))
  put(o, 'process', a.process)
  put(o, 'labels', a.labels?.length ? [...a.labels] : undefined)
  // tricc_oo reads `applicability` as a CQL string, so the intent is its own key.
  if (a.applicability?.expression) put(o, 'applicability', a.applicability.expression)
  const intent = a.applicability?.intent
  if (intent && Object.keys(intent).length > 0) put(o, 'intent', fromLocalized(intent, lang))
  put(o, 'params', a.params?.map(encodeParam))
  // An empty list is written: `outputs: []` (none) differs from no key (every field).
  if (a.outputs !== undefined) o['outputs'] = [...a.outputs]
  if (a.ui) {
    const ui: Record<string, unknown> = {}
    if (a.ui.viewport) ui['viewport'] = { ...a.ui.viewport }
    if (a.ui.comments?.length) ui['comments'] = a.ui.comments.map((c) => ({ ...c }))
    if (Object.keys(ui).length) put(o, 'ui', ui)
  }
  if (a.groups?.length) {
    o['groups'] = a.groups.map((g) => {
      const go: Record<string, unknown> = { id: g.id }
      put(go, 'name', g.name)
      put(go, 'label', g.label && fromLocalized(g.label, lang))
      put(go, 'parent', g.parent)
      put(go, 'page', g.page)
      put(go, 'asGroup', g.asGroup)
      go['ui'] = { x: g.x, y: g.y, width: g.width, height: g.height, color: g.color }
      return go
    })
  }
  // The start node is the activity: what it would carry is written above, at activity level.
  const rootId = rootNode(a)?.id
  o['nodes'] = a.nodeOrder
    .filter((id) => a.nodes[id])
    .map((id) => {
      const encoded = encodeNode(a.nodes[id] as TriccNode, lang)
      if (id === rootId) for (const key of ROOT_KEYS) delete encoded[key]
      return encoded
    })
  const edges = a.edgeOrder
    .filter((id) => a.edges[id])
    .map((id) => encodeEdge(a.edges[id] as TriccEdge))
  if (edges.length > 0) o['edges'] = edges
  return o
}

export function encodeCodeSystem(cs: CodeSystem): Record<string, unknown> {
  const o: Record<string, unknown> = { resourceType: 'CodeSystem' }
  put(o, 'id', cs.id)
  if (cs.meta) o['meta'] = structuredClone(cs.meta)
  put(o, 'url', cs.url)
  put(o, 'version', cs.version)
  put(o, 'name', cs.name)
  put(o, 'title', cs.title)
  put(o, 'status', cs.status)
  put(o, 'description', cs.description)
  put(o, 'content', cs.content)
  put(o, 'caseSensitive', cs.caseSensitive)
  put(o, 'property', aliasPropertyDefs(cs))
  o['concept'] = cs.conceptOrder
    .filter((code) => cs.concepts[code])
    .map((code) => {
      const c = cs.concepts[code] as Concept
      // FHIR keys TRICC does not model come first, as tricc_oo writes `id` before `code`.
      const co: Record<string, unknown> = { ...structuredClone(c.extra ?? {}) }
      put(co, 'code', c.code)
      put(co, 'display', c.display)
      put(co, 'definition', c.definition)
      const desig = c.designations.map((d) => {
        const out: Record<string, unknown> = { language: d.language }
        if (d.use) out['use'] = { ...d.use }
        out['value'] = d.value
        if (d.extension) out['extension'] = structuredClone(d.extension)
        return out
      })
      put(co, 'designation', desig)
      const props: Record<string, unknown>[] = []
      const codeProp = (k: string, v: string | undefined) => {
        if (v === undefined) return
        props.push(
          c.stringProperties?.includes(k) ? { code: k, valueString: v } : { code: k, valueCode: v },
        )
      }
      const strProp = (k: string, v: string | undefined) => {
        if (v !== undefined) props.push({ code: k, valueString: v })
      }
      codeProp('dataType', c.dataType)
      codeProp('conceptType', c.conceptType)
      strProp('unit', c.unit)
      strProp('source', c.source)
      strProp('sourceVersion', c.sourceVersion)
      codeProp('targetResource', c.targetResource)
      strProp('targetPath', c.targetPath)
      codeProp('kind', c.kind)
      if (c.notSelectable) props.push({ code: 'notSelectable', valueBoolean: true })
      codeProp('owner', c.owner)
      if (c.fuzzy) props.push({ code: 'fuzzy', valueBoolean: true })
      for (const option of c.paramOptions ?? []) props.push({ code: 'option', valueCode: option })
      strProp('default', c.paramDefault)
      const r = c.retrieval
      if (r) {
        props.push({ code: 'context', valueCode: r.context })
        if (r.function !== undefined) props.push({ code: 'function', valueCode: r.function })
        if (r.reads)
          props.push({ code: 'reads', valueCoding: { system: r.reads.system, code: r.reads.code } })
        strProp('period', r.period)
        if (r.expressions?.length) {
          const kept = Array.isArray(co['extension']) ? (co['extension'] as unknown[]) : []
          co['extension'] = [
            ...kept,
            ...r.expressions.map((e) => ({
              url: RETRIEVE_EXPRESSION_URL,
              valueExpression: { language: e.language, expression: e.expression },
            })),
          ]
        }
      }
      for (const a of c.aliases ?? []) {
        const coding: Record<string, unknown> = { system: a.system, code: a.code }
        if (a.display) coding['display'] = a.display
        props.push({ code: a.relation, valueCoding: coding })
      }
      put(co, 'property', props)
      return co
    })
  return o
}

export { sortKeys }
