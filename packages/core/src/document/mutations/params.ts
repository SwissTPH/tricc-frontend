import * as Y from 'yjs'
import type { ActivityParam, Project, TriccNode } from '../../model/types.js'
import { projectFromDoc } from '../codec.js'
import { syncedParamConcepts, syncedParams, paramConceptCode } from '../../params/sync.js'
import { coerceArg, planParamRename } from '../../params/rename.js'
import { calculateCodeSystem } from '../../terminology/dictionaries.js'
import { setPlain } from '../ytypes.js'
import { activityY, isCall } from './context.js'
import { updateNodeOnly, updateEdge } from './context.js'
import { updateIntervention } from './interventions.js'
import { addCodeSystem, upsertConcept, removeConcept } from './concepts.js'
import { setMeta } from './project.js'

/** Activity parameters and their concepts. */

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
): void {
  let project = projectFromDoc(doc)
  const before = project
  const activity = project.activities[activityId]
  const current = activity?.params?.find((p) => p.name === name)
  if (!activity || !current) throw new Error(`no such parameter: ${activityId}.${name}`)
  if (next.name !== name) {
    moveParamConcept(doc, paramConceptCode(activity, name), paramConceptCode(activity, next.name))
    const plan = planParamRename(project, activityId, name, next.name)
    for (const page of plan.activities) {
      if (page.params) setPlain(activityY(doc, page.id), 'params', page.params)
      for (const node of page.nodes) updateNodeOnly(doc, page.id, node)
      for (const edge of page.edges) updateEdge(doc, page.id, edge)
    }
    for (const iv of plan.interventions) updateIntervention(doc, iv)
    project = projectFromDoc(doc)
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

export function removeParam(doc: Y.Doc, activityId: string, name: string): void {
  const before = projectFromDoc(doc)
  const activity = before.activities[activityId]
  if (!activity) throw new Error(`no such activity: ${activityId}`)
  const rows = (activity.params ?? []).filter((p) => p.name !== name)
  setPlain(activityY(doc, activityId), 'params', rows.length ? rows : undefined)
  syncParams(doc, before)
}

export function syncParams(doc: Y.Doc, before?: Project): void {
  let project = projectFromDoc(doc)
  const rows = syncedParams(project, before)
  for (const [id, params] of rows) setPlain(activityY(doc, id), 'params', params)
  if (rows.size > 0) project = projectFromDoc(doc)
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

export function moveParamConcept(doc: Y.Doc, from: string, to: string): void {
  if (from === to) return
  const cs = calculateCodeSystem(projectFromDoc(doc))
  const concept = cs?.concepts[from]
  if (!cs || !concept || cs.concepts[to]) return
  removeConcept(doc, cs.url, from)
  upsertConcept(doc, cs.url, { ...concept, code: to })
}
