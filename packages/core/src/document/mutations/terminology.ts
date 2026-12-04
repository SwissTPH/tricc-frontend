import * as Y from 'yjs'
import { projectFromDoc } from '../codec.js'
import { planMoveToRetrieval } from '../../terminology/retrieval-migration.js'
import { saveRetrieval } from './libraries.js'
import { removeNode, addEdge } from './graph.js'
import { updateNodeOnly, updateEdge } from './context.js'
import { setActivityApplicability } from './activity.js'
import { updateIntervention } from './interventions.js'

/** A node moved to a retrieval. The concept writes are in `concepts.ts`, re-exported here. */

export function moveToRetrieval(doc: Y.Doc, activityId: string, nodeId: string): string {
  const move = planMoveToRetrieval(projectFromDoc(doc), activityId, nodeId)
  if (move.save) saveRetrieval(doc, move.save)
  for (const { activityId: a, node } of move.nodes) updateNodeOnly(doc, a, node)
  for (const { activityId: a, edge } of move.edges) updateEdge(doc, a, edge)
  for (const { activityId: a, expression } of move.applicability)
    setActivityApplicability(doc, a, expression)
  for (const iv of move.interventions) updateIntervention(doc, iv)
  removeNode(doc, activityId, nodeId)
  for (const bridge of move.bridges) addEdge(doc, activityId, bridge)
  return move.code
}

export { addCodeSystem, upsertConcept, removeConcept } from './concepts.js'
