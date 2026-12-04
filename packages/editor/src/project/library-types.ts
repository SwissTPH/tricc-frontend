import { type ParsedActivity } from '@tricc/core'

import { type SegmentDraft } from './NewSegmentFields.js'

export type LibraryTab = 'process' | 'activity' | 'block'

export type LibraryDraft =
  | { kind: 'activity'; name: string }
  | { kind: 'block'; name: string }
  | { kind: 'process'; segment: SegmentDraft }

export type ImportRow = ParsedActivity & { filename: string; kind: LibraryTab }

export interface ImportPreview {
  /** The tab the import was started from. Every page is imported as what its start says. */
  kind: LibraryTab
  rows: ImportRow[]
  errors: { filename: string; message: string }[]
}
