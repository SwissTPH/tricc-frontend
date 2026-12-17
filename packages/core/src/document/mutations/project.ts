import * as Y from 'yjs'
import type { ProjectOwner, CapabilityEntry, ProjectRepository } from '../../model/types.js'
import { normalizeLabels } from '../../model/labels.js'
import { setPlain, setScalar, updateLocalized } from '../ytypes.js'
import type { LocalizedText } from '../../format/schema/localized.js'

/** Project metadata. */

export function setProjectTitle(doc: Y.Doc, title: LocalizedText): void {
  updateLocalized(doc.getMap<Y.Text>('title'), title)
}

export function setMeta(
  doc: Y.Doc,
  key:
    | 'system'
    | 'code'
    | 'version'
    | 'mediaPath'
    | 'defaultCodeSystem'
    | 'calculateCodeSystem'
    | 'retrieveCodeSystem',
  value: string | undefined,
): void {
  setScalar(doc.getMap<unknown>('meta'), key, value)
}

/** Switch the audit log on or off (`tricc.yaml` `audit`). */
export function setAudit(doc: Y.Doc, enabled: boolean): void {
  setScalar(doc.getMap<unknown>('meta'), 'audit', enabled)
}

export function setRepository(doc: Y.Doc, repository: ProjectRepository | undefined): void {
  setPlain(doc.getMap<unknown>('meta'), 'repository', repository)
}

export function setCapabilities(
  doc: Y.Doc,
  entries: CapabilityEntry[],
  files: Record<string, string>,
): void {
  const meta = doc.getMap<unknown>('meta')
  setPlain(meta, 'capabilities', entries.length ? entries : undefined)
  setPlain(meta, 'capabilityFiles', Object.keys(files).length ? files : undefined)
}

/**
 * The outputs ticked (`tricc.yaml` `output_strategies`; feature/20261217-output-strategies.md).
 * `undefined` removes the key; `[]` keeps it, empty.
 */
export function setOutputStrategies(doc: Y.Doc, names: readonly string[] | undefined): void {
  setPlain(doc.getMap<unknown>('meta'), 'outputStrategies', names ? [...names] : undefined)
}

/** `tricc.yaml` `outputs`, the settings per output; `undefined` removes the key. */
export function setOutputs(
  doc: Y.Doc,
  outputs: Record<string, Record<string, unknown>> | undefined,
): void {
  setPlain(doc.getMap<unknown>('meta'), 'outputs', outputs)
}

export function setProjectLabels(doc: Y.Doc, labels: readonly string[] | undefined): void {
  const clean = normalizeLabels(labels ?? [])
  setPlain(doc.getMap<unknown>('meta'), 'labels', clean.length ? clean : undefined)
}

export function setProjectOwner(doc: Y.Doc, owner: ProjectOwner | undefined): void {
  setPlain(doc.getMap<unknown>('meta'), 'owner', owner)
}

/**
 * The project languages (feature/20261207-concept-language-tabs.md): the default language
 * first, then the others in the given order, without duplicates or empties.
 */
export function setProjectLanguages(doc: Y.Doc, available: readonly string[]): void {
  const languages = doc.getMap<unknown>('languages')
  const def = (languages.get('default') as string | undefined) ?? 'en'
  const next = [def, ...available.map((l) => l.trim()).filter((l) => l && l !== def)].filter(
    (l, i, all) => all.indexOf(l) === i,
  )
  const current = languages.get('available') as Y.Array<string> | undefined
  if (current && current.toArray().join('\n') === next.join('\n')) return
  const arr = new Y.Array<string>()
  arr.insert(0, next)
  languages.set('available', arr)
}
