import type { ProjectRef } from './ports/persistence.js'
import type { ProjectDocument } from './document/doc.js'
import type { ProjectFiles } from './format/serialize/files.js'

/** A project open in the runtime: its document and the files it was read from. */
export interface OpenProject {
  ref: ProjectRef
  document: ProjectDocument
  /** The file set as last written or read — the baseline for incremental saves. */
  baseline: ProjectFiles
  migratedFrom?: string
  /** What reading the files changed or could not take as written (`ReadResult.warnings`). */
  warnings?: string[]
}
