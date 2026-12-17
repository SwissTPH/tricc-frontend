import * as Y from 'yjs'
import type {
  Capability,
  CapabilitySet,
  CollaborationPort,
  CollaborationSession,
  Identity,
  IdentityPort,
  Participant,
  Presence,
  PersistenceCapabilities,
  PersistencePort,
  ProjectCatalogPort,
  ProjectDescription,
  ProjectFiles,
  ProjectRef,
  ProjectSummary,
  WriteRequest,
} from '@tricc/core'
import { ALL_CAPABILITIES, mergePresence } from '@tricc/core'

/**
 * In-memory adapters.
 *
 * Test-only, and by construction a second instantiation of the runtime — which is the
 * proof that the ports are actually sufficient before a hosted shell exists
 * (feature/20260825-library-architecture.md §8.2).
 */

export class MemoryPersistence implements PersistencePort {
  readonly id = 'memory'
  private readonly stores = new Map<string, ProjectFiles>()
  private readonly watchers = new Map<string, Set<(paths: string[]) => void>>()

  constructor(
    private readonly caps: PersistenceCapabilities = {
      canWatch: true,
      canWriteIncrementally: true,
    },
  ) {}

  capabilities(): PersistenceCapabilities {
    return this.caps
  }

  async read(ref: ProjectRef): Promise<ProjectFiles> {
    return { ...(this.stores.get(ref.id) ?? {}) }
  }

  async write(ref: ProjectRef, req: WriteRequest): Promise<void> {
    const store = this.stores.get(ref.id) ?? {}
    if (this.caps.canWriteIncrementally) {
      for (const path of req.changed) store[path] = req.files[path] as string
      for (const path of req.removed) delete store[path]
    } else {
      for (const key of Object.keys(store)) delete store[key]
      Object.assign(store, req.files)
    }
    this.stores.set(ref.id, store)
  }

  watch(ref: ProjectRef, onExternalChange: (paths: string[]) => void) {
    const set = this.watchers.get(ref.id) ?? new Set()
    set.add(onExternalChange)
    this.watchers.set(ref.id, set)
    return { dispose: () => set.delete(onExternalChange) }
  }

  /** Simulate a change made outside the tool — a git pull, an editor save. */
  externalWrite(ref: ProjectRef, path: string, content: string): void {
    const store = this.stores.get(ref.id) ?? {}
    store[path] = content
    this.stores.set(ref.id, store)
    for (const cb of this.watchers.get(ref.id) ?? []) cb([path])
  }
}

export class MemoryCatalog implements ProjectCatalogPort {
  private readonly projects = new Map<string, ProjectSummary>()
  private counter = 0
  /** What `open()` resolves to; undefined models the user cancelling the picker. */
  nextOpen: ProjectRef | undefined

  async list(): Promise<ProjectSummary[]> {
    return [...this.projects.values()].sort((a, b) => a.name.localeCompare(b.name))
  }

  async create(name: string): Promise<ProjectRef> {
    const id = `mem-${++this.counter}`
    const summary: ProjectSummary = { id, name }
    this.projects.set(id, summary)
    return { id, name }
  }

  async open(): Promise<ProjectRef | undefined> {
    return this.nextOpen
  }

  async remove(ref: ProjectRef): Promise<void> {
    this.projects.delete(ref.id)
  }

  async rename(ref: ProjectRef, name: string): Promise<void> {
    const existing = this.projects.get(ref.id)
    if (existing) existing.name = name
  }

  async touch(ref: ProjectRef): Promise<void> {
    const existing = this.projects.get(ref.id)
    if (existing) existing.lastOpened = this.counter
  }

  async describe(ref: ProjectRef, description: ProjectDescription): Promise<void> {
    const existing = this.projects.get(ref.id)
    if (!existing) return
    const { id, name, handle, lastOpened } = existing
    const next: ProjectSummary = { id, name, ...structuredClone(description) }
    if (handle !== undefined) next.handle = handle
    if (lastOpened !== undefined) next.lastOpened = lastOpened
    this.projects.set(ref.id, next)
  }
}

export class MemoryIdentity implements IdentityPort {
  private listeners = new Set<() => void>()
  private caps: CapabilitySet

  constructor(
    private identity: Identity = { id: 'local', displayName: 'Local author' },
    capabilities: CapabilitySet = ALL_CAPABILITIES,
  ) {
    this.caps = capabilities
  }

  current(): Identity {
    return this.identity
  }

  capabilities(): CapabilitySet {
    return this.caps
  }

  onChange(cb: () => void): () => void {
    this.listeners.add(cb)
    return () => this.listeners.delete(cb)
  }

  /** Drop or restore capabilities at runtime — how the read-only toggle is exercised. */
  setCapabilities(caps: Iterable<Capability>): void {
    this.caps = new Set(caps) as CapabilitySet
    for (const l of this.listeners) l()
  }

  setIdentity(identity: Identity): void {
    this.identity = identity
    for (const l of this.listeners) l()
  }
}

/** One person connected to a project through {@link MemoryCollaboration}. */
interface MemoryClient {
  clientId: number
  participant: Omit<Participant, 'presence'>
  presence: Presence | undefined
}

/**
 * In-process presence, shared by every {@link MemoryCollaboration} given the same hub: one map
 * of clients per project. Two runtimes on one hub see each other, which is how the editor's
 * presence is tested without a server (feature/20261217-live-presence.md §1).
 */
export class MemoryPresenceHub {
  private readonly projects = new Map<string, Map<number, MemoryClient>>()
  private readonly listeners = new Map<string, Set<() => void>>()
  private nextClient = 0

  join(projectId: string, participant: Omit<Participant, 'presence'>): MemoryClient {
    const client: MemoryClient = { clientId: ++this.nextClient, participant, presence: undefined }
    const clients = this.projects.get(projectId) ?? new Map<number, MemoryClient>()
    clients.set(client.clientId, client)
    this.projects.set(projectId, clients)
    this.notify(projectId)
    return client
  }

  leave(projectId: string, clientId: number): void {
    if (this.projects.get(projectId)?.delete(clientId)) this.notify(projectId)
  }

  update(projectId: string, client: MemoryClient, patch: Partial<Presence>): void {
    if (!this.projects.get(projectId)?.has(client.clientId)) return
    client.presence = mergePresence(client.presence, patch)
    this.notify(projectId)
  }

  /** Everyone on the project but `clientId`, each with a copy of their presence. */
  others(projectId: string, clientId: number): Participant[] {
    return [...(this.projects.get(projectId)?.values() ?? [])]
      .filter((c) => c.clientId !== clientId)
      .map((c) => ({
        ...c.participant,
        ...(c.presence ? { presence: structuredClone(c.presence) } : {}),
      }))
  }

  subscribe(projectId: string, cb: () => void): () => void {
    const set = this.listeners.get(projectId) ?? new Set()
    set.add(cb)
    this.listeners.set(projectId, set)
    return () => {
      set.delete(cb)
    }
  }

  private notify(projectId: string): void {
    for (const cb of [...(this.listeners.get(projectId) ?? [])]) cb()
  }
}

export class MemoryCollaboration implements CollaborationPort {
  readonly id = 'memory'
  private readonly hub: MemoryPresenceHub
  private readonly who: () => Omit<Participant, 'presence'>

  /**
   * `hub`: share one between two instances to see each other's presence (a private hub by
   * default). `participant`: who this client is to the others.
   */
  constructor(
    options: {
      hub?: MemoryPresenceHub
      participant?: Omit<Participant, 'presence'> | (() => Omit<Participant, 'presence'>)
    } = {},
  ) {
    this.hub = options.hub ?? new MemoryPresenceHub()
    const participant = options.participant ?? { id: 'local', displayName: 'Local author' }
    this.who = typeof participant === 'function' ? participant : () => participant
  }

  async connect(_doc: Y.Doc, ref: ProjectRef): Promise<CollaborationSession> {
    const hub = this.hub
    const client = hub.join(ref.id, this.who())
    let connected = true
    const unsubscribes = new Set<() => void>()
    return {
      get connected() {
        return connected
      },
      participants: () => (connected ? hub.others(ref.id, client.clientId) : []),
      onParticipantsChange: (cb) => {
        const off = hub.subscribe(ref.id, cb)
        unsubscribes.add(off)
        return () => {
          off()
          unsubscribes.delete(off)
        }
      },
      whenSynced: async () => undefined,
      disconnect: async () => {
        if (!connected) return
        connected = false
        hub.leave(ref.id, client.clientId)
        for (const off of unsubscribes) off()
        unsubscribes.clear()
      },
      setPresence: (patch) => hub.update(ref.id, client, patch),
    }
  }
}

/** A complete adapter set, ready to hand to `createTriccRuntime`. */
export function memoryAdapters(
  overrides: Partial<{
    persistence: MemoryPersistence
    catalog: MemoryCatalog
    identity: MemoryIdentity
    collaboration: MemoryCollaboration
  }> = {},
) {
  const identity = overrides.identity ?? new MemoryIdentity()
  return {
    persistence: overrides.persistence ?? new MemoryPersistence(),
    catalog: overrides.catalog ?? new MemoryCatalog(),
    identity,
    collaboration:
      overrides.collaboration ??
      new MemoryCollaboration({
        participant: () => {
          const { id, displayName, colour } = identity.current()
          return { id, displayName, ...(colour ? { colour } : {}) }
        },
      }),
  }
}
