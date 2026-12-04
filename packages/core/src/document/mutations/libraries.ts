import * as Y from 'yjs'
import type { FunctionAlias } from '../../model/types.js'
import {
  libraryNameFor,
  newLibraryText,
  removeEntry,
  replaceEntry,
  type FunctionSave,
  type LibraryEntry,
} from '../../terminology/logic-library/index.js'
import type { RetrievalSave } from '../../terminology/retrieval-library.js'
import { newText, setPlain } from '../ytypes.js'
import { applyTextDiff } from './context.js'
import { addCodeSystem, removeConcept, upsertConcept } from './concepts.js'

/** CQL libraries, functions, retrievals and aliases. */

export function setAliases(doc: Y.Doc, aliases: Record<string, FunctionAlias> | undefined): void {
  setPlain(
    doc.getMap<unknown>('meta'),
    'aliases',
    aliases && Object.keys(aliases).length > 0 ? aliases : undefined,
  )
}

export function setLibrary(doc: Y.Doc, name: string, source: string): void {
  const libs = doc.getMap<Y.Text>('libraries')
  const existing = libs.get(name)
  if (existing) {
    // Only the changed middle is replaced, so an edit as text merges with others.
    applyTextDiff(existing, existing.toString(), source)
  } else {
    libs.set(name, newText(source))
  }
}

export function setLibraryEntry(
  doc: Y.Doc,
  library: string,
  code: string,
  text: string,
  kind?: LibraryEntry['kind'],
): void {
  const libs = doc.getMap<Y.Text>('libraries')
  const existing = libs.get(library)
  const current = existing?.toString() ?? newLibraryText(libraryNameFor(library))
  const next = replaceEntry(library, current, code, text, kind)
  if (!existing) libs.set(library, newText(next))
  else applyTextDiff(existing, current, next)
}

export function saveFunction(doc: Y.Doc, plan: FunctionSave): void {
  if (plan.previous) removeLibraryEntry(doc, plan.library, plan.previous, 'function')
  setLibraryEntry(doc, plan.library, plan.code, plan.text, 'function')
  if (plan.createCodeSystem) addCodeSystem(doc, plan.createCodeSystem)
  if (plan.previousConcept) removeConcept(doc, plan.system, plan.previousConcept)
  upsertConcept(doc, plan.system, plan.concept)
}

export function saveRetrieval(doc: Y.Doc, plan: RetrievalSave): void {
  if (plan.previous) {
    removeLibraryEntry(doc, plan.library, plan.previous, 'define')
    if (hasConcept(doc, plan.system, plan.previous)) removeConcept(doc, plan.system, plan.previous)
  }
  setLibraryEntry(doc, plan.library, plan.code, plan.text, 'define')
  if (plan.createCodeSystem) addCodeSystem(doc, plan.createCodeSystem)
  if (plan.concept) upsertConcept(doc, plan.system, plan.concept)
  else if (hasConcept(doc, plan.system, plan.code)) removeConcept(doc, plan.system, plan.code)
}

export function removeRetrieval(
  doc: Y.Doc,
  library: string,
  code: string,
  labelSystem?: string,
): void {
  removeLibraryEntry(doc, library, code, 'define')
  if (labelSystem && hasConcept(doc, labelSystem, code)) removeConcept(doc, labelSystem, code)
}

export function hasConcept(doc: Y.Doc, systemUrl: string, code: string): boolean {
  const cs = doc.getMap<Y.Map<unknown>>('codeSystems').get(systemUrl)
  return !!(cs?.get('concepts') as Y.Map<unknown> | undefined)?.has(code)
}

export function removeLibraryEntry(
  doc: Y.Doc,
  library: string,
  code: string,
  kind?: LibraryEntry['kind'],
): void {
  const existing = doc.getMap<Y.Text>('libraries').get(library)
  if (!existing) return
  const current = existing.toString()
  applyTextDiff(existing, current, removeEntry(library, current, code, kind))
}

export function removeLibrary(doc: Y.Doc, name: string): void {
  doc.getMap<Y.Text>('libraries').delete(name)
}
