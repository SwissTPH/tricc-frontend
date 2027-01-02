import * as Y from 'yjs'
import type { ActivityParam, CodeSystem, Concept, Project, TriccNode } from '../../model/types.js'
import { codeSystemFromY, conceptFromY, paramProjectFromDoc } from '../codec.js'
import { syncedParamConcepts, syncedParams, paramConceptCode } from '../../params/sync.js'
import { coerceArg, planParamRename, renamePlaceholder } from '../../params/rename.js'
import { TEMPLATE_KIND } from '../../terminology/abstract.js'
import { forgetParams } from '../../params/effective.js'
import { calculateCodeSystem } from '../../terminology/dictionaries.js'
import { setPlain } from '../ytypes.js'
import { activityY, isCall } from './context.js'
import { updateNodeOnly, updateEdge } from './context.js'
import { updateIntervention } from './interventions.js'
import { addCodeSystem, upsertConcept, removeConcept, renameConcept } from './concepts.js'
import { setMeta } from './project.js'

/** Activity parameters and their concepts. */

/**
 * The project before the change about to be made. `Mutations` passes its starting snapshot while
 * nothing has been written yet in the transaction (fix/20261204-project-rescans.md R2); without
 * one it is a read of the parameter view.
 */
export type BeforeView = () => Project

/**
 * The project as the parameter sync needs it, read in the middle of the transaction: every
 * page, and the concepts of the calculate dictionary only (fix/20261204-project-rescans.md
 * R2). A full read spends most of its time on the other dictionaries' concepts.
 */
export function paramView(doc: Y.Doc): Project {
  const project = paramProjectFromDoc(doc)
  const calc = calculateCodeSystem(project)
  const key = calc && Object.keys(project.codeSystems).find((k) => project.codeSystems[k] === calc)
  const ym = key ? doc.getMap<Y.Map<unknown>>('codeSystems').get(key) : undefined
  if (key && ym) project.codeSystems[key] = codeSystemFromY(ym)
  return project
}

/** A copy of a code system whose concept record can be changed without touching the original. */
export function ownConcepts(cs: CodeSystem | undefined): CodeSystem | undefined {
  return cs && { ...cs, concepts: { ...cs.concepts } }
}

export function setActivityParams(
  doc: Y.Doc,
  activityId: string,
  params: ActivityParam[] | undefined,
): void {
  setPlain(activityY(doc, activityId), 'params', params?.length ? params : undefined)
  syncParams(doc)
}

export function updateParam(
  doc: Y.Doc,
  activityId: string,
  name: string,
  next: ActivityParam,
  beforeView: BeforeView = () => paramView(doc),
): void {
  let project = beforeView()
  const before = project
  const activity = project.activities[activityId]
  const current = activity?.params?.find((p) => p.name === name)
  if (!activity || !current) throw new Error(`no such parameter: ${activityId}.${name}`)
  if (next.name !== name) {
    moveParamConcept(
      doc,
      paramConceptCode(activity, name),
      paramConceptCode(activity, next.name),
      ownConcepts(calculateCodeSystem(project)),
    )
    const plan = planParamRename(project, activityId, name, next.name)
    for (const page of plan.activities) {
      if (page.params) setPlain(activityY(doc, page.id), 'params', page.params)
      for (const node of page.nodes) updateNodeOnly(doc, page.id, node)
      for (const edge of page.edges) updateEdge(doc, page.id, edge)
    }
    for (const iv of plan.interventions) updateIntervention(doc, iv)
    renameAbstractConcepts(
      doc,
      new Set([activityId, ...plan.activities.map((a) => a.id)]),
      name,
      next.name,
    )
    project = paramView(doc)
  }
  const rows = (project.activities[activityId]!.params ?? []).map((p) =>
    p.name === next.name ? next : p,
  )
  setPlain(activityY(doc, activityId), 'params', rows)
  if (next.type !== current.type) {
    for (const caller of Object.values(project.activities)) {
      for (const node of Object.values(caller.nodes)) {
        if (!isCall(node) || node.link !== activityId || node.args?.[next.name] === undefined)
          continue
        const args = { ...node.args }
        const value = coerceArg(args[next.name]!, next.type)
        if (value === undefined) delete args[next.name]
        else args[next.name] = value
        updateNodeOnly(doc, caller.id, {
          ...node,
          args: Object.keys(args).length ? args : undefined,
        } as TriccNode)
      }
    }
  }
  syncParams(doc, before)
}

export function removeParam(
  doc: Y.Doc,
  activityId: string,
  name: string,
  beforeView: BeforeView = () => paramView(doc),
): void {
  const before = beforeView()
  const activity = before.activities[activityId]
  if (!activity) throw new Error(`no such activity: ${activityId}`)
  const rows = (activity.params ?? []).filter((p) => p.name !== name)
  setPlain(activityY(doc, activityId), 'params', rows.length ? rows : undefined)
  syncParams(doc, before)
}

export function syncParams(doc: Y.Doc, before?: Project): void {
  // A read of its own: the rows are set on it below, as they are in the document.
  const project = paramView(doc)
  const rows = syncedParams(project, before)
  for (const [id, params] of rows) {
    setPlain(activityY(doc, id), 'params', params)
    const activity = project.activities[id]!
    if (params) activity.params = params
    else delete activity.params
  }
  if (rows.size > 0) forgetParams(project)
  const concepts = syncedParamConcepts(project)
  if (concepts.createDefault) {
    addCodeSystem(doc, concepts.createDefault)
    setMeta(doc, 'defaultCodeSystem', concepts.createDefault.url)
  }
  if (concepts.create) addCodeSystem(doc, concepts.create)
  for (const concept of concepts.upserts) upsertConcept(doc, concepts.system, concept)
  for (const code of concepts.removes) removeConcept(doc, concepts.system, code)
  // Texts from a drawing are on the concepts now: the rows keep codes only.
  for (const activity of Object.values(project.activities)) {
    if (!activity.params?.some((p) => p.label || p.description)) continue
    setPlain(
      activityY(doc, activity.id),
      'params',
      activity.params.map(({ label: _l, description: _d, ...rest }) => rest),
    )
  }
}

/**
 * Give a parameter concept a new code, keeping its texts. `cs` is the calculate dictionary as
 * read before the first move; it is kept up to date here, so several moves need one read.
 */
export function moveParamConcept(
  doc: Y.Doc,
  from: string,
  to: string,
  cs: CodeSystem | undefined,
): void {
  if (from === to) return
  const concept = cs?.concepts[from]
  if (!cs || !concept || cs.concepts[to]) return
  removeConcept(doc, cs.url, from)
  upsertConcept(doc, cs.url, { ...concept, code: to })
  delete cs.concepts[from]
  cs.concepts[to] = { ...concept, code: to }
}

/**
 * A renamed setting in the abstract concepts of the pages it was renamed on: `fever_{{site}}`
 * becomes `fever_{{place}}`, and so do its texts
 * (feature/20261106-block-outputs-and-abstract-concepts.md §1.3). A code already taken is left.
 */
function renameAbstractConcepts(doc: Y.Doc, owners: Set<string>, from: string, to: string): void {
  for (const [url, cs] of doc.getMap<Y.Map<unknown>>('codeSystems')) {
    const concepts = cs.get('concepts') as Y.Map<Y.Map<unknown>> | undefined
    if (!concepts) continue
    for (const [code, m] of [...concepts.entries()]) {
      if (m.get('kind') !== TEMPLATE_KIND || !owners.has(m.get('owner') as string)) continue
      const concept = conceptFromY(m)
      const next = renamePlaceholder(concept, from, to) as Concept
      if (next === concept) continue
      if (next.code === code) upsertConcept(doc, url, next)
      else if (!concepts.has(next.code)) renameConcept(doc, url, code, next)
    }
  }
}
