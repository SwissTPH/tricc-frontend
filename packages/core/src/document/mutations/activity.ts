import * as Y from 'yjs'
import type { Activity, ActivityUi, SegmentEntry } from '../../model/types.js'
import { activityToY } from '../codec.js'
import { paramConceptCode } from '../../params/sync.js'
import { calculateCodeSystem } from '../../terminology/dictionaries.js'
import { expressionToY, localizedToY, setPlain, setScalar, updateLocalized } from '../ytypes.js'
import type { Expression } from '../../format/schema/expression.js'
import type { LocalizedText } from '../../format/schema/localized.js'
import { normalizeLabels } from '../../model/labels.js'
import { activitiesY, isCall, activityY } from './context.js'
import { syncParams, moveParamConcept, ownConcepts, paramView, type BeforeView } from './params.js'

/** Activities: add, remove, title, name, process, applicability, viewport. */

/**
 * A block's outputs (template names); undefined removes the key, so every input and calculation
 * is an output; `[]` makes none (feature/20261106-block-outputs-and-abstract-concepts.md §1.2).
 */
export function setBlockOutputs(
  doc: Y.Doc,
  activityId: string,
  outputs: string[] | undefined,
): void {
  setPlain(activityY(doc, activityId), 'outputs', outputs ? [...outputs] : undefined)
}

export function addActivity(doc: Y.Doc, activity: Activity): void {
  if (activitiesY(doc).has(activity.id)) throw new Error(`activity already exists: ${activity.id}`)
  activitiesY(doc).set(activity.id, activityToY(activity))
  if (activity.params?.length || Object.values(activity.nodes).some(isCall)) syncParams(doc)
}

export function removeActivity(doc: Y.Doc, activityId: string): void {
  activitiesY(doc).delete(activityId)
}

export function deleteActivity(
  doc: Y.Doc,
  activityId: string,
  beforeView: BeforeView = () => paramView(doc),
): void {
  const before = beforeView()
  for (const iv of doc.getMap<Y.Map<unknown>>('interventions').values()) {
    // A segment row naming the activity goes with it (a dispatch row keeps its table).
    const segments = iv.get('segments') as SegmentEntry[] | undefined
    if (segments?.some((s) => s.activity === activityId))
      setPlain(
        iv,
        'segments',
        segments.filter((s) => s.activity !== activityId),
      )
    const refs = iv.get('activities') as Y.Array<Y.Map<unknown>> | undefined
    if (!refs) continue
    for (let i = refs.length - 1; i >= 0; i--) {
      if (refs.get(i).get('ref') === activityId) refs.delete(i, 1)
    }
  }
  removeActivity(doc, activityId)
  syncParams(doc, before)
}

export function setActivityTitle(doc: Y.Doc, activityId: string, title: LocalizedText): void {
  const a = activityY(doc, activityId)
  const existing = a.get('title') as Y.Map<Y.Text> | undefined
  if (existing) updateLocalized(existing, title)
  else a.set('title', localizedToY(title))
}

export function setActivityLabels(
  doc: Y.Doc,
  activityId: string,
  labels: string[] | undefined,
): void {
  const a = activityY(doc, activityId)
  const clean = normalizeLabels(labels ?? [])
  setPlain(a, 'labels', clean.length ? clean : undefined)
}

/** The `process` of a page rooted by `start` (contract C3); undefined removes it. */
export function setActivityProcess(
  doc: Y.Doc,
  activityId: string,
  process: string | undefined,
): void {
  setScalar(activityY(doc, activityId), 'process', process)
}

export function setActivityName(
  doc: Y.Doc,
  activityId: string,
  name: string | undefined,
  beforeView: BeforeView = () => paramView(doc),
): void {
  const view = beforeView()
  const before = view.activities[activityId]
  setScalar(activityY(doc, activityId), 'name', name)
  if (!before?.params?.length) return
  const cs = ownConcepts(calculateCodeSystem(view))
  for (const p of before.params) {
    moveParamConcept(
      doc,
      paramConceptCode(before, p.name),
      paramConceptCode({ id: activityId, name }, p.name),
      cs,
    )
  }
  syncParams(doc)
}

export function setActivityApplicability(
  doc: Y.Doc,
  activityId: string,
  applicability: Expression | undefined,
): void {
  const a = activityY(doc, activityId)
  if (applicability) a.set('applicability', expressionToY(applicability))
  else a.delete('applicability')
}

export function setActivityViewport(
  doc: Y.Doc,
  activityId: string,
  viewport: { x: number; y: number; zoom: number },
): void {
  const a = activityY(doc, activityId)
  setPlain(a, 'ui', { ...((a.get('ui') as ActivityUi | undefined) ?? {}), viewport })
}
