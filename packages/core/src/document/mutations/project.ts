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

export function setProjectLabels(doc: Y.Doc, labels: readonly string[] | undefined): void {
  const clean = normalizeLabels(labels ?? [])
  setPlain(doc.getMap<unknown>('meta'), 'labels', clean.length ? clean : undefined)
}

export function setProjectOwner(doc: Y.Doc, owner: ProjectOwner | undefined): void {
  setPlain(doc.getMap<unknown>('meta'), 'owner', owner)
}
