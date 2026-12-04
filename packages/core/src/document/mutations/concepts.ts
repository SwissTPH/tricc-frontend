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
