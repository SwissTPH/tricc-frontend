import type {
  Activity,
  Concept,
  DecisionTable,
  Intervention,
  Project,
  TriccEdge,
  TriccNode,
} from '../model/types.js'
import type { Expression } from '../format/schema/expression.js'
import { projectDictionaries, findCodeSystem } from './dictionaries.js'
import { nodeConceptKey, optionConceptKey, populateSourceKey, type ConceptKey } from './usage.js'
import {
  projectExpressions,
  RETRIEVAL_CODE,
  isRetrievalCode,
  type ExpressionSite,
} from './retrieval.js'
import { projectRetrievalCodes, projectRetrievals } from './retrieval-library.js'
import { conceptFlavours, designationFlavour } from './designation.js'

/**
 * Every place that uses a concept, and changing its code: rename everywhere, or split some
 * places off to a copy with the new code (feature/20261209-concept-code-change-and-aliases.md).
 */

/** A concept code: letters, digits, `.`, `_` and `-`, starting with a letter or a digit. */
export const CONCEPT_CODE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

/** The expression a CQL reference is in: an `ExpressionSite` without its text. */
export type CqlFieldRef = Omit<ExpressionSite, 'text'>

/**
 * One reference to a concept (§1). Named `ConceptReference`: the model already has a
 * `ConceptRef` (a `{ system, code }` binding).
 */
export type ConceptReference =
  | { kind: 'node'; activityId: string; nodeId: string; via: 'concept' | 'name' }
  | {
      kind: 'option'
      activityId: string
      nodeId: string
      optionId: string
      via: 'concept' | 'name'
    }
  /** A prefilled value's explicit `source`. */
  | { kind: 'source'; activityId: string; nodeId: string }
  /** A quoted `"code"` in a CQL field, `from..to` covering the quotes. */
  | { kind: 'cql'; where: CqlFieldRef; from: number; to: number }
  /** A decision table column's `concept`. */
  | { kind: 'table'; tableId: string; column: string }
  /** A retrieval reading the concept. */
  | { kind: 'retrieval'; code: string }
  /**
   * A concept bound as a value: a node's not-available concept (`notAvailable`), or a call
   * argument set to the concept (`args.<name>`) on a node or an intervention.
   */
  | {
      kind: 'value'
      activityId?: string
      nodeId?: string
      interventionId?: string
      field: string
    }

/** A quoted name in CQL text, with its place (quotes included). */
export interface CqlName {
  name: string
  from: number
  to: number
}

/**
 * The quoted names of a CQL text, read with the rules of the editor's readable view
 * (`presentCql`): `'…'` strings (with `''`) are skipped, so a name inside a string never
 * matches; an unclosed quote ends the scan.
 */
export function cqlNames(text: string): CqlName[] {
  const out: CqlName[] = []
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (c === '"') {
      const end = text.indexOf('"', i + 1)
      if (end < 0) break
      out.push({ name: text.slice(i + 1, end), from: i, to: end + 1 })
      i = end + 1
      continue
    }
    if (c === "'") {
      let j = i + 1
      while (j < text.length) {
        if (text[j] === "'" && text[j + 1] === "'") {
          j += 2
          continue
        }
        if (text[j] === "'") break
        j += 1
      }
      if (j >= text.length) break
      i = j + 1
      continue
    }
    i += 1
  }
  return out
}

const sameKey = (a: ConceptKey | undefined, b: ConceptKey) =>
  !!a && a.system === b.system && a.code === b.code

/**
 * Whether a bare code (a CQL name, a table column) can mean this concept: the concept is in the
 * default, calculate or retrieval dictionary, the ones a name reads.
 */
function readByName(project: Project, key: ConceptKey): boolean {
  const kind = projectDictionaries(project).find((d) => d.url === key.system)?.kind
  return kind !== undefined && kind !== 'other'
}

function isConceptValue(value: unknown): value is { system: string; code: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { system?: unknown }).system === 'string' &&
    typeof (value as { code?: unknown }).code === 'string'
  )
}

function valueMatches(project: Project, value: unknown, key: ConceptKey): boolean {
  if (!isConceptValue(value)) return false
  const cs = findCodeSystem(project, value.system)
  return (cs?.url ?? value.system) === key.system && value.code === key.code
}

/** Every reference to the concept, in activity and node order, then tables and retrievals (§1). */
export function conceptReferences(project: Project, key: ConceptKey): ConceptReference[] {
  const out: ConceptReference[] = []
  const byName = readByName(project, key)
  const cql = new Map<string, ConceptReference[]>()
  if (byName) {
    for (const site of projectExpressions(project)) {
      const { text, ...where } = site
      const refs = cqlNames(text)
        .filter((n) => n.name === key.code)
        .map((n): ConceptReference => ({ kind: 'cql', where, from: n.from, to: n.to }))
      if (refs.length === 0) continue
      const k = site.activityId ?? `intervention:${site.interventionId}`
      cql.set(k, [...(cql.get(k) ?? []), ...refs])
    }
  }
  for (const activityId of Object.keys(project.activities).sort()) {
    const activity = project.activities[activityId]!
    for (const nodeId of activity.nodeOrder) {
      const node = activity.nodes[nodeId]
      if (!node) continue
      if (sameKey(nodeConceptKey(project, node), key))
        out.push({ kind: 'node', activityId, nodeId, via: node.concept ? 'concept' : 'name' })
      for (const option of node.options ?? []) {
        if (sameKey(optionConceptKey(project, option), key))
          out.push({
            kind: 'option',
            activityId,
            nodeId,
            optionId: option.id,
            via: option.concept ? 'concept' : 'name',
          })
      }
      if (node.source !== undefined && sameKey(populateSourceKey(project, node), key))
        out.push({ kind: 'source', activityId, nodeId })
      if (valueMatches(project, node.notAvailable?.concept, key))
        out.push({ kind: 'value', activityId, nodeId, field: 'notAvailable' })
      for (const [name, value] of Object.entries(node.args ?? {})) {
        if (valueMatches(project, value, key))
          out.push({ kind: 'value', activityId, nodeId, field: `args.${name}` })
      }
    }
    out.push(...(cql.get(activityId) ?? []))
  }
  for (const iv of project.interventions) {
    for (const [name, value] of Object.entries(iv.args ?? {})) {
      if (valueMatches(project, value, key))
        out.push({ kind: 'value', interventionId: iv.id, field: `args.${name}` })
    }
    out.push(...(cql.get(`intervention:${iv.id}`) ?? []))
  }
  if (byName) {
    for (const id of Object.keys(project.decisionTables ?? {}).sort()) {
      const table = project.decisionTables![id]!
      for (const col of [...table.inputs, ...table.outputs]) {
        if (col.concept === key.code) out.push({ kind: 'table', tableId: id, column: col.name })
      }
    }
  }
  for (const r of projectRetrievals(project)) {
    if (r.retrieval.reads && sameKey(r.retrieval.reads, key))
      out.push({ kind: 'retrieval', code: r.code })
  }
  return out
}

/** A stable string for one reference, to compare picks. */
export function referenceId(ref: ConceptReference): string {
  switch (ref.kind) {
    case 'node':
      return `node:${ref.activityId}/${ref.nodeId}`
    case 'option':
      return `option:${ref.activityId}/${ref.nodeId}/${ref.optionId}`
    case 'source':
      return `source:${ref.activityId}/${ref.nodeId}`
    case 'cql': {
      const w = ref.where
      return `cql:${w.activityId ?? ''}/${w.nodeId ?? ''}/${w.edgeId ?? ''}/${w.interventionId ?? ''}/${w.field}@${ref.from}`
    }
    case 'table':
      return `table:${ref.tableId}/${ref.column}`
    case 'retrieval':
      return `retrieval:${ref.code}`
    case 'value':
      return `value:${ref.activityId ?? ''}/${ref.nodeId ?? ''}/${ref.interventionId ?? ''}/${ref.field}`
  }
}

/**
 * The concept already under `to` in the same dictionary, which a code change can merge into
 * (§2, merge). Undefined when the code is free, or for a retrieval code (`#…`): those never merge.
 */
export function conceptCodeTaken(
  project: Project,
  key: ConceptKey,
  to: string,
): Concept | undefined {
  const code = to.trim()
  if (!code || code === key.code || isRetrievalCode(key.code)) return undefined
  return findCodeSystem(project, key.system)?.concepts[code]
}

/**
 * Why `to` cannot be the concept's new code, or undefined when it can (§2). With `merge`, a code
 * the dictionary already has is allowed: the change merges into that concept.
 */
export function conceptCodeProblem(
  project: Project,
  key: ConceptKey,
  to: string,
  merge = false,
): string | undefined {
  const code = to.trim()
  if (!code) return 'Give the new code.'
  if (code === key.code) return 'The new code is the same as the current one.'
  if (isRetrievalCode(key.code)) {
    if (!RETRIEVAL_CODE.test(code))
      return 'A retrieval code is # followed by lowercase letters, digits and _, like #age_months.'
    if (projectRetrievalCodes(project).has(code)) return 'The project already has this retrieval.'
  } else if (!CONCEPT_CODE.test(code)) return 'A code uses letters, digits, ".", "_" and "-".'
  if (findCodeSystem(project, key.system)?.concepts[code] && !merge)
    return 'The dictionary already has this code.'
  return undefined
}

/**
 * How a code change into an existing concept treats it: `migrate` keeps its details (the
 * flavours it lacks are copied over), `replace` gives it the details of the concept changed.
 */
export type ConceptMerge = 'migrate' | 'replace'

/** The flavours `from` has and `into` lacks, copied into `into` so the moved questions keep them. */
function withMissingFlavours(into: Concept, from: Concept): Concept {
  const have = new Set(conceptFlavours(into))
  const extra = from.designations.filter((d) => {
    const f = designationFlavour(d)
    return f !== undefined && !have.has(f)
  })
  return extra.length === 0
    ? into
    : { ...into, designations: [...into.designations, ...structuredClone(extra)] }
}

// --- the plan ----------------------------------------------------------------------------

/** What changing a concept code writes, planned here and applied by `Mutations.changeConceptCode`. */
export interface ConceptCodeChange {
  /** Every reference picked: the concept is re-keyed. Otherwise a copy takes the picked ones. */
  mode: 'rename' | 'split'
  /**
   * `to` is an existing concept: it is written over (`concept`), and a rename removes the old
   * concept instead of re-keying it.
   */
  merge?: ConceptMerge
  system: string
  from: string
  to: string
  /** The concept under its new code. */
  concept: Concept
  nodes: { activityId: string; node: TriccNode }[]
  edges: { activityId: string; edge: TriccEdge }[]
  applicability: { activityId: string; expression: Expression }[]
  interventions: Intervention[]
  tables: DecisionTable[]
  /** Retrievals that now read the new code. */
  retrievals: string[]
  /** A retrieval code (`#…`) defined in a logic library: that entry moves (rename) or is copied. */
  libraryRetrieval?: string
}

/** One CQL field of a node, set to new text. */
function setNodeField(node: TriccNode, field: string, text: string): void {
  if (
    field === 'relevance' ||
    field === 'calculate' ||
    field === 'expression' ||
    field === 'constraint'
  ) {
    node[field] = { ...node[field], expression: text }
  } else if (field === 'default') node.default = text
  else if (field === 'condition') node.condition = text
  else if (field === 'reference') {
    node.reference = typeof node.reference === 'string' ? text : { expression: text }
  } else if (field.startsWith('args.')) {
    node.args = { ...node.args, [field.slice(5)]: text }
  } else if (field.startsWith('options.')) {
    const id = field.slice(8)
    node.options = (node.options ?? []).map((o) =>
      o.id === id ? { ...o, relevance: { ...o.relevance, expression: text } } : o,
    )
  }
}

/** The text of one CQL field of the project, as `projectExpressions` lists it. */
export function cqlFieldText(project: Project, where: CqlFieldRef): string | undefined {
  return projectExpressions(project).find(
    (s) =>
      s.activityId === where.activityId &&
      s.nodeId === where.nodeId &&
      s.edgeId === where.edgeId &&
      s.interventionId === where.interventionId &&
      s.field === where.field,
  )?.text
}

/** What `changeConceptCode` is asked to do. */
export interface ConceptCodeChangeInput {
  key: ConceptKey
  to: string
  /** The references picked, from `conceptReferences`. */
  refs: readonly ConceptReference[]
  /**
   * A rename keeps the old code as a same-dictionary `synonym` alias
   * (feature/20261205-concept-aliases.md §2). Ignored by a split: the old code stays a concept.
   */
  keepSynonym?: boolean
  /** `to` is already a code of the dictionary: merge into that concept (required then). */
  merge?: ConceptMerge
}

/**
 * Plan a code change. `refs` are the references picked from `conceptReferences`: all of them
 * renames the concept, some of them splits it (§2). Throws on an invalid code or an unknown
 * reference.
 */
export function planConceptCodeChange(
  project: Project,
  change: ConceptCodeChangeInput,
): ConceptCodeChange {
  const { key } = change
  const to = change.to.trim()
  const cs = findCodeSystem(project, key.system)
  const original = cs?.concepts[key.code]
  if (!cs || !original) throw new Error(`no such concept: ${key.system}|${key.code}`)
  const target = change.merge ? conceptCodeTaken(project, key, to) : undefined
  const problem = conceptCodeProblem(project, key, to, target !== undefined)
  if (problem) throw new Error(problem)
  const merge = target ? change.merge : undefined

  const all = new Map(conceptReferences(project, key).map((r) => [referenceId(r), r]))
  const picked = new Map<string, ConceptReference>()
  for (const ref of change.refs) {
    const id = referenceId(ref)
    const known = all.get(id)
    if (!known) throw new Error(`not a reference of ${key.code}: ${id}`)
    picked.set(id, known)
  }
  const mode = picked.size === all.size ? 'rename' : 'split'

  const concept: Concept =
    target && merge === 'migrate'
      ? withMissingFlavours(structuredClone(target), original)
      : { ...structuredClone(original), system: cs.url, code: to }
  if (mode === 'rename' && change.keepSynonym) {
    const kept = { relation: 'synonym' as const, system: cs.url, code: key.code }
    const aliases = (concept.aliases ?? []).filter(
      (a) => !(a.relation === 'synonym' && a.system === cs.url && a.code === to),
    )
    if (
      !aliases.some((a) => a.relation === 'synonym' && a.system === cs.url && a.code === key.code)
    )
      aliases.push(kept)
    concept.aliases = aliases
  }
  const plan: ConceptCodeChange = {
    mode,
    ...(merge ? { merge } : {}),
    system: cs.url,
    from: key.code,
    to,
    concept,
    nodes: [],
    edges: [],
    applicability: [],
    interventions: [],
    tables: [],
    retrievals: [],
  }
  if (
    isRetrievalCode(key.code) &&
    projectRetrievals(project).some((r) => r.code === key.code && r.source === 'library')
  )
    plan.libraryRetrieval = key.code

  // Copies of what changes, written once each.
  const nodes = new Map<string, { activityId: string; node: TriccNode }>()
  const nodeOf = (activityId: string, nodeId: string): TriccNode => {
    const k = `${activityId}/${nodeId}`
    let entry = nodes.get(k)
    if (!entry) {
      const node = project.activities[activityId]?.nodes[nodeId]
      if (!node) throw new Error(`no such node: ${k}`)
      entry = { activityId, node: structuredClone(node) }
      nodes.set(k, entry)
    }
    return entry.node
  }
  const edges = new Map<string, { activityId: string; edge: TriccEdge }>()
  const applicability = new Map<string, Expression>()
  const interventions = new Map<string, Intervention>()
  const ivOf = (id: string) => {
    let iv = interventions.get(id)
    if (!iv) {
      const found = project.interventions.find((i) => i.id === id)
      if (!found) throw new Error(`no such intervention: ${id}`)
      iv = structuredClone(found)
      interventions.set(id, iv)
    }
    return iv
  }
  const tables = new Map<string, DecisionTable>()
  const cqlBySite = new Map<string, { where: CqlFieldRef; spans: { from: number; to: number }[] }>()
  const newValue = (value: unknown) => (isConceptValue(value) ? { ...value, code: to } : value)

  for (const ref of picked.values()) {
    switch (ref.kind) {
      case 'node': {
        const node = nodeOf(ref.activityId, ref.nodeId)
        if (ref.via === 'name') node.name = to
        else node.concept = { ...node.concept!, code: to }
        break
      }
      case 'option': {
        const node = nodeOf(ref.activityId, ref.nodeId)
        node.options = (node.options ?? []).map((o) =>
          o.id !== ref.optionId
            ? o
            : ref.via === 'name'
              ? { ...o, name: to }
              : { ...o, concept: { ...o.concept!, code: to } },
        )
        break
      }
      case 'source': {
        const node = nodeOf(ref.activityId, ref.nodeId)
        node.source = typeof node.source === 'string' ? to : { ...node.source!, code: to }
        break
      }
      case 'value': {
        if (ref.interventionId !== undefined) {
          const iv = ivOf(ref.interventionId)
          const name = ref.field.slice(5)
          iv.args = { ...iv.args, [name]: newValue(iv.args?.[name]) as never }
        } else {
          const node = nodeOf(ref.activityId!, ref.nodeId!)
          if (ref.field === 'notAvailable')
            node.notAvailable = {
              ...node.notAvailable,
              concept: newValue(node.notAvailable?.concept) as never,
            }
          else {
            const name = ref.field.slice(5)
            node.args = { ...node.args, [name]: newValue(node.args?.[name]) as never }
          }
        }
        break
      }
      case 'cql': {
        const k = JSON.stringify([
          ref.where.activityId,
          ref.where.nodeId,
          ref.where.edgeId,
          ref.where.interventionId,
          ref.where.field,
        ])
        const entry = cqlBySite.get(k) ?? { where: ref.where, spans: [] }
        entry.spans.push({ from: ref.from, to: ref.to })
        cqlBySite.set(k, entry)
        break
      }
      case 'table': {
        let table = tables.get(ref.tableId)
        if (!table) {
          table = structuredClone(project.decisionTables![ref.tableId]!)
          tables.set(ref.tableId, table)
        }
        for (const col of [...table.inputs, ...table.outputs])
          if (col.name === ref.column && col.concept === key.code) col.concept = to
        break
      }
      case 'retrieval':
        plan.retrievals.push(ref.code)
        break
    }
  }

  // CQL: each field rewritten from its end, so earlier offsets stay right.
  for (const { where, spans } of cqlBySite.values()) {
    let text = cqlFieldText(project, where)
    if (text === undefined) continue
    for (const span of [...spans].sort((a, b) => b.from - a.from)) {
      if (text.slice(span.from, span.to) !== `"${key.code}"`) continue
      text = `${text.slice(0, span.from)}"${to}"${text.slice(span.to)}`
    }
    if (where.interventionId !== undefined) {
      const iv = ivOf(where.interventionId)
      iv.applicability = { ...iv.applicability, expression: text }
    } else if (where.edgeId !== undefined) {
      const k = `${where.activityId}/${where.edgeId}`
      const edge = edges.get(k)?.edge ?? {
        ...project.activities[where.activityId!]!.edges[where.edgeId]!,
      }
      edge.value = text
      edges.set(k, { activityId: where.activityId!, edge })
    } else if (where.nodeId !== undefined) {
      setNodeField(nodeOf(where.activityId!, where.nodeId), where.field, text)
    } else if (where.activityId !== undefined) {
      const activity: Activity = project.activities[where.activityId]!
      applicability.set(where.activityId, { ...activity.applicability, expression: text })
    }
  }

  plan.nodes = [...nodes.values()]
  plan.edges = [...edges.values()]
  plan.applicability = [...applicability].map(([activityId, expression]) => ({
    activityId,
    expression,
  }))
  plan.interventions = [...interventions.values()]
  plan.tables = [...tables.values()]
  return plan
}
