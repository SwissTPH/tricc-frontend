import * as Y from 'yjs'
import type { Intervention } from '../../model/types.js'
import { interventionToY } from '../codec.js'
import { removeFromOrder } from './context.js'

/** Interventions. */

export function addIntervention(doc: Y.Doc, intervention: Intervention): void {
  const m = doc.getMap<Y.Map<unknown>>('interventions')
  if (m.has(intervention.id)) throw new Error(`intervention already exists: ${intervention.id}`)
  m.set(intervention.id, interventionToY(intervention))
  doc.getArray<string>('interventionOrder').push([intervention.id])
}

export function updateIntervention(doc: Y.Doc, intervention: Intervention): void {
  const m = doc.getMap<Y.Map<unknown>>('interventions')
  if (!m.has(intervention.id)) throw new Error(`no such intervention: ${intervention.id}`)
  m.set(intervention.id, interventionToY(intervention))
}

export function removeIntervention(doc: Y.Doc, id: string): void {
  doc.getMap<Y.Map<unknown>>('interventions').delete(id)
  removeFromOrder(doc.getArray<string>('interventionOrder'), id)
}
