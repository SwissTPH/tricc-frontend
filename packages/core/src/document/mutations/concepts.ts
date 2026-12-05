import * as Y from 'yjs'
import type { Concept, CodeSystem } from '../../model/types.js'
import { codeSystemToY, conceptToY } from '../codec.js'
import { removeFromOrder } from './context.js'

/** Code systems and concepts: the writes the other areas build on. */

export function addCodeSystem(doc: Y.Doc, cs: CodeSystem): void {
  const m = doc.getMap<Y.Map<unknown>>('codeSystems')
  if (m.has(cs.url)) throw new Error(`code system already exists: ${cs.url}`)
  m.set(cs.url, codeSystemToY(cs))
}

export function upsertConcept(doc: Y.Doc, systemUrl: string, concept: Concept): void {
  const cs = doc.getMap<Y.Map<unknown>>('codeSystems').get(systemUrl)
  if (!cs) throw new Error(`no such code system: ${systemUrl}`)
  const concepts = cs.get('concepts') as Y.Map<Y.Map<unknown>>
  const isNew = !concepts.has(concept.code)
  const m = conceptToY(concept)
  concepts.set(concept.code, m)
  if (isNew) (cs.get('conceptOrder') as Y.Array<string>).push([concept.code])
}

export function removeConcept(doc: Y.Doc, systemUrl: string, code: string): void {
  const cs = doc.getMap<Y.Map<unknown>>('codeSystems').get(systemUrl)
  if (!cs) throw new Error(`no such code system: ${systemUrl}`)
  ;(cs.get('concepts') as Y.Map<Y.Map<unknown>>).delete(code)
  removeFromOrder(cs.get('conceptOrder') as Y.Array<string>, code)
}

/** Give a concept a new code in place: its place in the dictionary's order stays. */
export function renameConcept(doc: Y.Doc, systemUrl: string, from: string, concept: Concept): void {
  const cs = doc.getMap<Y.Map<unknown>>('codeSystems').get(systemUrl)
  if (!cs) throw new Error(`no such code system: ${systemUrl}`)
  const concepts = cs.get('concepts') as Y.Map<Y.Map<unknown>>
  if (!concepts.has(from)) throw new Error(`no such concept: ${from}`)
  if (concepts.has(concept.code)) throw new Error(`concept already exists: ${concept.code}`)
  concepts.delete(from)
  concepts.set(concept.code, conceptToY(concept))
  const order = cs.get('conceptOrder') as Y.Array<string>
  const idx = order.toArray().indexOf(from)
  if (idx < 0) {
    order.push([concept.code])
    return
  }
  order.delete(idx, 1)
  order.insert(idx, [concept.code])
}

/** Add a new concept right after another one in the dictionary's order. */
export function insertConceptAfter(
  doc: Y.Doc,
  systemUrl: string,
  after: string,
  concept: Concept,
): void {
  const cs = doc.getMap<Y.Map<unknown>>('codeSystems').get(systemUrl)
  if (!cs) throw new Error(`no such code system: ${systemUrl}`)
  const concepts = cs.get('concepts') as Y.Map<Y.Map<unknown>>
  if (concepts.has(concept.code)) throw new Error(`concept already exists: ${concept.code}`)
  concepts.set(concept.code, conceptToY(concept))
  const order = cs.get('conceptOrder') as Y.Array<string>
  const idx = order.toArray().indexOf(after)
  if (idx < 0) order.push([concept.code])
  else order.insert(idx + 1, [concept.code])
}
