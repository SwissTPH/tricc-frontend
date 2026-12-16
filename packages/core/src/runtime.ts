import type { Project } from './model/types.js'
import type { OpenProject } from './open-project.js'
import type { CapabilityRegistry } from './ports/capability-registry.js'
import type {
  CollaborationPort,
  IdentityPort,
  PersistencePort,
  ProjectCatalogPort,
  ProjectDescription,
  NotificationsPort,
  ProjectRef,
  SharingPort,
  TelemetryPort,
} from './ports/index.js'
import { DerivedNotifications } from './notifications/derived.js'
import { noopTelemetry } from './ports/telemetry.js'
import { ProjectDocument } from './document/doc.js'
import { LocalDiscussions, type DiscussionPort } from './discussion/port.js'
import { attentionFor } from './discussion/attention.js'
import { resolve } from './format/schema/localized.js'
import {
  readProject,
  writeProject,
  writeChanged,
  FileCache,
  type ProjectFiles,
} from './format/serialize/index.js'

/**
 * Composition root.
 *
 * An instantiation supplies adapters; everything above this is shared. A hosted shell
 * replaces four of these and nothing else about it differs
 * (feature/20260825-library-architecture.md §5).
 */
export interface TriccRuntimeConfig {
  persistence: PersistencePort
  catalog: ProjectCatalogPort
  identity: IdentityPort
  collaboration?: CollaborationPort
  telemetry?: TelemetryPort
  /** The bell. Without one, notifications are worked out from the project files. */
  notifications?: NotificationsPort
  /**
   * Where the Outputs tab loads capability statements from (npm, or GitHub Packages with a
   * token). Without it only a file upload is offered (feature/20261125-output-capabilities.md).
   */
  capabilityRegistry?: CapabilityRegistryFactory
  /**
   * Who writes discussions. Without it the runtime edits the discussion document itself
   * (`LocalDiscussions`); a hosted app sends each change to its server (hosted-platform §7).
   */
  discussion?: (runtime: TriccRuntime) => DiscussionPort
  /** Who has access, and the people a discussion can name. Hosted only. */
  sharing?: SharingPort
}

/** A registry for a source; the GitHub Packages token is asked for in the tab, never saved. */
export type CapabilityRegistryFactory = (
  source: 'npm' | 'github',
  token?: string,
) => CapabilityRegistry

export type { OpenProject } from './open-project.js'

export class TriccRuntime {
  readonly persistence: PersistencePort
  readonly catalog: ProjectCatalogPort
  readonly identity: IdentityPort
  readonly collaboration: CollaborationPort | undefined
  readonly telemetry: TelemetryPort
  readonly discussion: DiscussionPort
  readonly notifications: NotificationsPort
  readonly capabilityRegistry: CapabilityRegistryFactory | undefined
  readonly sharing: SharingPort | undefined

  constructor(config: TriccRuntimeConfig) {
    this.persistence = config.persistence
    this.catalog = config.catalog
    this.identity = config.identity
    this.collaboration = config.collaboration
    this.telemetry = config.telemetry ?? noopTelemetry
    this.discussion = config.discussion ? config.discussion(this) : new LocalDiscussions(this)
    this.notifications =
      config.notifications ?? new DerivedNotifications(this.catalog, this.identity)
    this.capabilityRegistry = config.capabilityRegistry
    this.sharing = config.sharing
  }

  async open(ref: ProjectRef): Promise<OpenProject> {
    const files = await this.persistence.read(ref)
    const { project, migratedFrom, warnings } = readProject(files)
    const document = ProjectDocument.fromProject(project, {
      capabilities: () => this.identity.capabilities({ projectId: ref.id }),
    })
    await this.catalog.touch(ref)
    await this.catalog.describe(ref, this.describe(ref, project))
    // A migrated project is dirty on arrival: the baseline is what was on disk, so the
    // first save writes the migrated form rather than silently leaving the old one.
    const baseline = migratedFrom ? files : writeProject(project)
    const open: OpenProject = { ref, document, baseline }
    if (migratedFrom !== undefined) open.migratedFrom = migratedFrom
    if (warnings) open.warnings = warnings
    return open
  }

  async create(name: string, created: Project): Promise<OpenProject> {
    const ref = await this.catalog.create(name)
    // The author who starts a project owns it until someone says otherwise.
    const me = this.identity.current()
    const project: Project = created.owner
      ? created
      : { ...created, owner: { id: me.id, name: me.displayName } }
    const files = writeProject(project)
    await this.persistence.write(ref, { files, changed: Object.keys(files), removed: [] })
    const document = ProjectDocument.fromProject(project, {
      capabilities: () => this.identity.capabilities({ projectId: ref.id }),
    })
    await this.catalog.describe(ref, this.describe(ref, project))
    return { ref, document, baseline: files }
  }

  /** Writes only what changed, and returns the new baseline. */
  /**
   * One file cache per open document: its snapshots are never changed in place, so an
   * autosave serialises only the entries an edit replaced (fix/20261204-project-rescans.md R5).
   */
  private readonly fileCaches = new WeakMap<ProjectDocument, FileCache>()

  private changes(open: OpenProject) {
    let cache = this.fileCaches.get(open.document)
    if (!cache) this.fileCaches.set(open.document, (cache = new FileCache()))
    return writeChanged(open.document.snapshot(), open.baseline, { cache })
  }

  async save(open: OpenProject): Promise<{ baseline: ProjectFiles; changed: string[] }> {
    const { files, changed, removed } = this.changes(open)
    if (changed.length === 0 && removed.length === 0) {
      return { baseline: open.baseline, changed: [] }
    }
    await this.persistence.write(open.ref, { files, changed, removed })
    open.baseline = files
    await this.catalog.describe(open.ref, this.describe(open.ref, open.document.snapshot()))
    this.notifications.refresh?.()
    this.telemetry.event('project.saved', { files: changed.length })
    return { baseline: files, changed }
  }

  /** What the project list shows about a project, for the current author. */
  describe(ref: ProjectRef, project: Project): ProjectDescription {
    const lang = project.languages.default
    const d: ProjectDescription = {}
    if (project.code) d.code = project.code
    const title = resolve(project.title, lang, lang)
    if (title) d.title = title
    if (project.labels?.length) d.labels = [...project.labels]
    if (project.owner) d.owner = { ...project.owner }
    const me = this.identity.current()
    const attention = attentionFor(
      Object.values(project.discussions ?? {}),
      { id: me.id, name: me.displayName },
      ref.id,
    ).map((n) => ({ ...n, projectName: title ?? ref.name }))
    if (attention.length) d.attention = attention
    return d
  }

  hasUnsavedChanges(open: OpenProject): boolean {
    const { changed, removed } = this.changes(open)
    return changed.length > 0 || removed.length > 0
  }
}

export function createTriccRuntime(config: TriccRuntimeConfig): TriccRuntime {
  return new TriccRuntime(config)
}
