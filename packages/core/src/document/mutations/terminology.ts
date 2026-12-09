import * as Y from 'yjs'
import { projectFromDoc } from '../codec.js'
import { planMoveToRetrieval } from '../../terminology/retrieval-migration.js'
import { saveRetrieval } from './libraries.js'
import { removeNode, addEdge } from './graph.js'
import { updateNodeOnly, updateEdge } from './context.js'
import { setActivityApplicability } from './activity.js'
import { updateIntervention } from './interventions.js'
import { setDecisionTable } from './tables.js'
import { setLibraryEntry } from './libraries.js'
import { insertConceptAfter, removeConcept, renameConcept, upsertConcept } from './concepts.js'
import {
  planConceptCodeChange,
  type ConceptCodeChange,
  type ConceptCodeChangeInput,
} from '../../terminology/references.js'
import { projectRetrievals, retrievalEntryText } from '../../terminology/retrieval-library.js'
import { retrieveCodeSystem } from '../../terminology/dictionaries.js'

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

/**
 * Change a concept's code (feature/20261209-concept-code-change-and-aliases.md §2): every
 * reference picked renames the concept, some of them split it off to a copy with the new code.
 * The picked references are rewritten; nothing else is. Called in one transaction, so one undo
 * step reverts it all.
 */
export function changeConceptCode(doc: Y.Doc, change: ConceptCodeChangeInput): ConceptCodeChange {
  const before = projectFromDoc(doc)
  const plan = planConceptCodeChange(before, change)
  const retrievals = new Map(projectRetrievals(before).map((r) => [r.code, r]))

  if (plan.merge) {
    // Into an existing concept: it keeps its place; a rename leaves nothing on the old code.
    upsertConcept(doc, plan.system, plan.concept)
    if (plan.mode === 'rename') removeConcept(doc, plan.system, plan.from)
  } else if (plan.mode === 'rename') renameConcept(doc, plan.system, plan.from, plan.concept)
  else insertConceptAfter(doc, plan.system, plan.from, plan.concept)

  for (const { activityId, node } of plan.nodes) updateNodeOnly(doc, activityId, node)
  for (const { activityId, edge } of plan.edges) updateEdge(doc, activityId, edge)
  for (const { activityId, expression } of plan.applicability)
    setActivityApplicability(doc, activityId, expression)
  for (const iv of plan.interventions) updateIntervention(doc, iv)
  for (const table of plan.tables) setDecisionTable(doc, table)

  // Logic library texts are written last: how a concept is named there depends on the codes.
  const after = projectFromDoc(doc)
  if (plan.libraryRetrieval) {
    const r = retrievals.get(plan.libraryRetrieval)!
    const text = retrievalEntryText(after, plan.to, r.retrieval)
    // A rename replaces the entry where it is; a split adds the copy.
    setLibraryEntry(doc, r.library!, plan.mode === 'rename' ? plan.from : plan.to, text, 'define')
  }
  for (const code of plan.retrievals) {
    const r = retrievals.get(code)
    if (!r) continue
    const retrieval = { ...r.retrieval, reads: { system: plan.system, code: plan.to } }
    if (r.source === 'library') {
      setLibraryEntry(doc, r.library!, code, retrievalEntryText(after, code, retrieval), 'define')
    } else {
      const cs = retrieveCodeSystem(after)
      const concept = cs?.concepts[code]
      if (cs && concept) upsertConcept(doc, cs.url, { ...concept, retrieval })
    }
  }
  return plan
}

export { addCodeSystem, removeConcept } from './concepts.js'
export { upsertConcept }
