import {
  BrowserAuditRecovery,
  BrowserProposals,
  BrowserStoragePersistence,
  FileSystemPersistence,
  IndexedDbCollaboration,
  LocalIdentity,
  LocalPersistence,
  LocalProjectCatalog,
  LocalPreferences,
  localReadState,
} from '@tricc/adapters-local'
import {
  createNpmRegistry,
  createTriccRuntime,
  DerivedNotifications,
  FileAuditStore,
  ProposalFiles,
  GITHUB_REGISTRY,
  NPM_REGISTRY,
  type CapabilityRegistryFactory,
  type ProjectRef,
  type TriccRuntime,
} from '@tricc/core'

/**
 * Adapter composition — the only thing this app contributes beyond routing and chrome.
 * A hosted shell replaces these lines and nothing else about the tree differs.
 */

export type StorageMode = 'folder' | 'browser'

export interface LocalRuntime {
  runtime: TriccRuntime
  identity: LocalIdentity
  /** Per-viewer editor preferences, kept in this browser and never in the project. */
  preferences: LocalPreferences
  catalog: LocalProjectCatalog
  persistence: LocalPersistence
  /** The local editing log, kept per project in IndexedDB. */
  collaboration: IndexedDbCollaboration
  /** Audit entries, written as project files wherever the project is stored. */
  audit: FileAuditStore
  /** The audit recorder's pending state, so a crash loses no entry. */
  auditRecovery: BrowserAuditRecovery
  /** Proposals and their branch documents, in this browser. */
  proposals: BrowserProposals
  /** Proposal files (`proposals/`), written with the project's own files. */
  proposalFiles: ProposalFiles
  /** Whether this browser can bind a project to a folder at all. */
  canUseFolders: boolean
  storeFor(ref: ProjectRef): StorageMode
}

/**
 * Capability statements from npm or GitHub Packages, with the browser's `fetch`
 * (feature/20261125-output-capabilities.md §1.3). Only the Outputs tab calls it, on demand.
 */
export const capabilityRegistry: CapabilityRegistryFactory = (source, token) =>
  createNpmRegistry({
    fetch: (url, init) => globalThis.fetch(url, init),
    url: source === 'github' ? GITHUB_REGISTRY : NPM_REGISTRY,
    source,
    ...(token ? { token } : {}),
  })

export function supportsDirectoryAccess(): boolean {
  return typeof (globalThis as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function'
}

export function createLocalRuntime(): LocalRuntime {
  // Storage is per project, not per app: a project bound to a folder is written there,
  // everything else lives in browser storage. Assuming one mode for the whole app is how
  // an author ends up with two diverging copies of the same guideline.
  const persistence = new LocalPersistence(
    new FileSystemPersistence(),
    new BrowserStoragePersistence(),
  )
  const identity = new LocalIdentity()
  const preferences = new LocalPreferences()
  const catalog = new LocalProjectCatalog()

  const collaboration = new IndexedDbCollaboration()
  // No notification service locally: the bell is worked out from the project files.
  const notifications = new DerivedNotifications(catalog, identity, localReadState())
  const runtime = createTriccRuntime({
    persistence,
    catalog,
    identity,
    collaboration,
    notifications,
    capabilityRegistry,
  })

  return {
    runtime,
    identity,
    preferences,
    catalog,
    persistence,
    collaboration,
    audit: new FileAuditStore(persistence),
    auditRecovery: new BrowserAuditRecovery(),
    proposals: new BrowserProposals(),
    proposalFiles: new ProposalFiles(persistence),
    canUseFolders: supportsDirectoryAccess(),
    storeFor: (ref) => (persistence.storeFor(ref) === 'folder' ? 'folder' : 'browser'),
  }
}
