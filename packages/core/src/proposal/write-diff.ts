import type { Mutations } from '../document/mutations/index.js'
import type { Activity, Project } from '../model/types.js'
import { elementsOf } from '../changes/elements.js'
import { canonicalJson, elementChanges, type ElementChange } from '../changes/element-changes.js'
import { elementOf, isLayoutKey, kindOf, type ElementKey } from '../changes/keys.js'
import { UnsupportedElementChange } from './apply-elements.js'

/**
 * Bring a document from `from` to `to` through `Mutations`, element by element
 * (feature/20261213-proposed-changes.md §3): the only door into the document, so the structural
 * rules, the capability check and undo apply as for any edit. Run inside one `transact`.
 *
 * Containers come first (code systems, libraries, activities), then what they hold; removals run
 * the other way. A new activity, code system or library is written whole, with its contents.
 *
 * @throws UnsupportedElementChange for a change no mutation can make (the project description,
 * a dictionary's header, contexts, the project id).
 */
export function writeDiff(
  tx: Mutations,
  from: Project,
  to: Project,
  keys?: Iterable<ElementKey>,
): void {
  const changes = elementChanges(elementsOf(from), elementsOf(to), keys)
  const whole = new Set<string>()
  // Containers added or removed whole: their contents need no writes of their own.
  for (const c of changes) {
    const kind = kindOf(c.key)
    if (isLayoutKey(c.key) || c.status === 'changed') continue
    if (
      kind === 'activity' ||
      kind === 'codesystem' ||
      (kind === 'library' && !c.key.includes('#'))
    )
      whole.add(c.key)
  }
  const inWhole = (key: ElementKey) => {
    const k = elementOf(key)
    for (const w of whole)
      if (k !== w && (k.startsWith(`${w}/`) || k.startsWith(`${w}#`))) return true
    const concept = /^concept:(.*)#[^#]*$/.exec(k)
    return concept ? whole.has(`codesystem:${concept[1]}`) : false
  }
  const ordered = changes.filter((c) => !inWhole(c.key)).sort((a, b) => order(a) - order(b))
  const libraries = new Set<string>()
  // A node, link, group or note is written whole: its content and layout keys need one write.
  const written = new Set<string>()
  for (const c of ordered) {
    const k = elementOf(c.key)
    if (/\/(node|edge|group|comment):/.test(k)) {
      if (written.has(k)) continue
      written.add(k)
    }
    writeChange(tx, c, from, to, libraries)
  }
  // Library entries and headers: the whole text once per library, as a minimal text diff.
  for (const name of libraries) {
    const text = to.libraries[name]
    if (text === undefined) tx.removeLibrary(name)
    else tx.setLibrary(name, text)
  }
}

const ADD_ORDER = [
  'project',
  'codesystem',
  'concept',
  'table',
  'library',
  'image',
  'capabilities',
  'aliases',
  'activity',
  'group',
  'node',
  'edge',
  'comment',
  'intervention',
]

function order(c: ElementChange): number {
  const i = ADD_ORDER.indexOf(kindOf(c.key))
  // Removals after every addition, innermost first.
  return c.status === 'removed' ? 100 + (ADD_ORDER.length - i) : i
}

function writeChange(
  tx: Mutations,
  c: ElementChange,
  from: Project,
  to: Project,
  libraries: Set<string>,
): void {
  const key = elementOf(c.key)
  const layout = isLayoutKey(c.key)
  let m: RegExpExecArray | null

  if ((m = /^activity:([^/]+)\/node:(.+)$/.exec(key))) {
    const node = to.activities[m[1]!]?.nodes[m[2]!]
    if (!node) tx.removeNode(m[1]!, m[2]!)
    else if (from.activities[m[1]!]?.nodes[m[2]!]) tx.updateNode(m[1]!, node)
    else tx.addNode(m[1]!, node)
    return
  }
  if ((m = /^activity:([^/]+)\/edge:(.+)$/.exec(key))) {
    const edge = to.activities[m[1]!]?.edges[m[2]!]
    if (!edge) tx.removeEdge(m[1]!, m[2]!)
    else if (from.activities[m[1]!]?.edges[m[2]!]) tx.updateEdge(m[1]!, edge)
    else tx.addEdge(m[1]!, edge)
    return
  }
  if ((m = /^activity:([^/]+)\/group:(.+)$/.exec(key))) {
    const group = to.activities[m[1]!]?.groups?.find((g) => g.id === m![2])
    if (group) tx.setGroup(m[1]!, group)
    else tx.removeGroup(m[1]!, m[2]!)
    return
  }
  if ((m = /^activity:([^/]+)\/comment:(.+)$/.exec(key))) {
    const comment = to.activities[m[1]!]?.ui?.comments?.find((n) => n.id === m![2])
    if (comment) tx.setComment(m[1]!, comment)
    else tx.removeComment(m[1]!, m[2]!)
    return
  }
  if ((m = /^activity:([^/]+)$/.exec(key))) {
    const id = m[1]!
    const after = to.activities[id]
    if (!after) return tx.removeActivity(id)
    const before = from.activities[id]
    if (!before) return tx.addActivity(after)
    if (layout) {
      if (after.ui?.viewport) tx.setActivityViewport(id, after.ui.viewport)
      return
    }
    writeActivityHeader(tx, c.key, before, after)
    return
  }
  if ((m = /^concept:(.*)#([^#]*)$/.exec(key))) {
    const concept = to.codeSystems[m[1]!]?.concepts[m[2]!]
    if (concept) tx.upsertConcept(m[1]!, concept)
    else tx.removeConcept(m[1]!, m[2]!)
    // A code change: the concept under its old code goes.
    const old = c.renamedFrom ? /^concept:(.*)#([^#]*)$/.exec(c.renamedFrom) : null
    if (old && !to.codeSystems[old[1]!]?.concepts[old[2]!]) tx.removeConcept(old[1]!, old[2]!)
    return
  }
  if ((m = /^codesystem:(.+)$/.exec(key))) {
    const cs = to.codeSystems[m[1]!]
    if (cs && !from.codeSystems[m[1]!]) return tx.addCodeSystem(cs)
    throw new UnsupportedElementChange(
      c.key,
      cs
        ? 'A change to a dictionary’s own details (title, version…) cannot be merged yet.'
        : 'Removing a whole dictionary cannot be merged yet.',
    )
  }
  if ((m = /^table:(.+)$/.exec(key))) {
    const table = to.decisionTables?.[m[1]!]
    if (!table) tx.removeDecisionTable(m[1]!)
    else if (from.decisionTables?.[m[1]!]) tx.setDecisionTable(table)
    else tx.addDecisionTable(table)
    return
  }
  if ((m = /^library:([^#]+)/.exec(key))) {
    libraries.add(m[1]!)
    return
  }
  if ((m = /^image:(.+)$/.exec(key))) {
    const image = to.images?.[m[1]!]
    if (!image) tx.removeImage(m[1]!)
    else if (from.images?.[m[1]!]) tx.replaceImage(image)
    else tx.addImage(image)
    return
  }
  if ((m = /^intervention:(.+)$/.exec(key))) {
    const iv = to.interventions.find((i) => i.id === m![1])
    if (!iv) tx.removeIntervention(m[1]!)
    else if (from.interventions.some((i) => i.id === m![1])) tx.updateIntervention(iv)
    else tx.addIntervention(iv)
    return
  }
  if (key === 'capabilities') {
    tx.setCapabilities(to.capabilities ?? [], to.capabilityFiles ?? {})
    tx.setOutputStrategies(to.outputStrategies)
    return tx.setOutputs(to.outputs)
  }
  if (key === 'aliases') return tx.setAliases(to.aliases)
  if ((m = /^project:(.+)$/.exec(key))) return writeProjectField(tx, c.key, m[1]!, from, to)
  throw new UnsupportedElementChange(c.key, `Unknown element ${c.key}.`)
}

function writeActivityHeader(
  tx: Mutations,
  key: ElementKey,
  before: Activity,
  after: Activity,
): void {
  const id = after.id
  const same = (field: keyof Activity) =>
    canonicalJson(before[field]) === canonicalJson(after[field])
  if (!same('title')) tx.setActivityTitle(id, after.title ?? {})
  if (!same('process')) tx.setActivityProcess(id, after.process)
  if (!same('labels')) tx.setActivityLabels(id, after.labels)
  if (!same('name')) tx.setActivityName(id, after.name)
  if (!same('applicability')) tx.setActivityApplicability(id, after.applicability)
  if (!same('params')) tx.setActivityParams(id, after.params)
  if (!same('outputs')) tx.setBlockOutputs(id, after.outputs)
  const handled = new Set([
    'id',
    'title',
    'process',
    'labels',
    'name',
    'applicability',
    'params',
    'outputs',
    'nodes',
    'edges',
    'nodeOrder',
    'edgeOrder',
    'groups',
    'ui',
  ])
  for (const field of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (!handled.has(field) && !same(field as keyof Activity))
      throw new UnsupportedElementChange(key, `The activity setting ${field} cannot be merged yet.`)
  }
}

function writeProjectField(
  tx: Mutations,
  key: ElementKey,
  field: string,
  from: Project,
  to: Project,
): void {
  switch (field) {
    case 'title':
      return tx.setProjectTitle(to.title ?? {})
    case 'system':
    case 'code':
    case 'version':
    case 'mediaPath':
    case 'defaultCodeSystem':
    case 'calculateCodeSystem':
    case 'retrieveCodeSystem':
      return tx.setMeta(field, to[field])
    case 'labels':
      return tx.setProjectLabels(to.labels)
    case 'owner':
      return tx.setProjectOwner(to.owner)
    case 'repository':
      return tx.setRepository(to.repository)
    case 'audit':
      if (to.audit !== undefined) tx.setAudit(to.audit)
      return
    case 'languages':
      if (to.languages.default !== from.languages.default)
        throw new UnsupportedElementChange(
          key,
          'Changing the default language cannot be merged yet.',
        )
      return tx.setProjectLanguages(to.languages.available)
    case 'interventionOrder':
      // Follows from interventions added and removed; a reorder alone is not merged yet.
      return
    default:
      throw new UnsupportedElementChange(key, `The project setting ${field} cannot be merged yet.`)
  }
}
