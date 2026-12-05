import type { DirHandle, FileHandle } from './fs.js'

/**
 * An in-memory File System Access implementation, for testing persistence without a
 * browser. Models the parts that matter: nested directories, permission prompts, and
 * modification times — which is what external-change detection depends on.
 */

interface FakeFile {
  content: string | Uint8Array
  lastModified: number
}

/** Shared across the whole tree so a nested write is visible from the root. */
interface Clock {
  value: number
  getFileCalls?: number
}

export class FakeDir implements DirHandle {
  readonly kind = 'directory' as const
  private readonly dirs = new Map<string, FakeDir>()
  private readonly files = new Map<string, FakeFile>()
  /** Set to 'prompt' or 'denied' to exercise the permission path. */
  permission: PermissionState = 'granted'
  /** Whether a prompt would be granted. */
  grantOnRequest = true
  private readonly sharedClock: Clock

  constructor(
    readonly name = 'project',
    clock?: Clock,
  ) {
    this.sharedClock = clock ?? { value: 1 }
  }

  /** Advanced by writes rather than by wall time, so mtime assertions are deterministic. */
  get clock(): number {
    return this.sharedClock.value
  }

  /** `getFile()` calls on any file of this tree: each is an IPC round trip in Chromium. */
  get getFileCalls(): number {
    return this.sharedClock.getFileCalls ?? 0
  }

  async getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirHandle> {
    const existing = this.dirs.get(name)
    if (existing) return existing
    if (!options?.create) throw new Error(`NotFoundError: ${name}`)
    const dir = new FakeDir(name, this.sharedClock)
    dir.permission = this.permission
    dir.grantOnRequest = this.grantOnRequest
    this.dirs.set(name, dir)
    return dir
  }

  async getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle> {
    if (!this.files.has(name)) {
      if (!options?.create) throw new Error(`NotFoundError: ${name}`)
      this.files.set(name, { content: '', lastModified: this.tick() })
    }
    const store = this.files
    const tick = () => this.tick()
    const clock = this.sharedClock
    return {
      kind: 'file',
      name,
      async getFile() {
        clock.getFileCalls = (clock.getFileCalls ?? 0) + 1
        const f = store.get(name) as FakeFile
        const bytes = () =>
          typeof f.content === 'string' ? new TextEncoder().encode(f.content) : f.content
        return {
          text: async () =>
            typeof f.content === 'string' ? f.content : new TextDecoder().decode(f.content),
          arrayBuffer: async () => bytes().slice().buffer as ArrayBuffer,
          lastModified: f.lastModified,
        }
      },
      async createWritable() {
        let buffer: string | Uint8Array = ''
        return {
          async write(data: string | Uint8Array) {
            buffer = typeof data === 'string' && typeof buffer === 'string' ? buffer + data : data
          },
          async close() {
            store.set(name, { content: buffer, lastModified: tick() })
          },
        }
      },
    }
  }

  async removeEntry(name: string, options?: { recursive?: boolean }): Promise<void> {
    if (this.files.delete(name)) return
    if (this.dirs.has(name)) {
      if (!options?.recursive && this.dirs.get(name)?.isNonEmpty()) {
        throw new Error('InvalidModificationError: directory not empty')
      }
      this.dirs.delete(name)
      return
    }
    throw new Error(`NotFoundError: ${name}`)
  }

  async *entries(): AsyncIterableIterator<[string, DirHandle | FileHandle]> {
    for (const [name, dir] of this.dirs) yield [name, dir]
    for (const name of this.files.keys()) yield [name, await this.getFileHandle(name)]
  }

  async queryPermission(): Promise<PermissionState> {
    return this.permission
  }

  async requestPermission(): Promise<PermissionState> {
    this.permission = this.grantOnRequest ? 'granted' : 'denied'
    return this.permission
  }

  /** Simulate an edit made outside the tool - a git pull, another editor. */
  externalWrite(path: string, content: string): void {
    const parts = path.split('/')
    const fileName = parts.pop() as string
    const dir = parts.reduce<FakeDir>((parent, part) => {
      const next = parent.dirs.get(part) ?? new FakeDir(part, this.sharedClock)
      parent.dirs.set(part, next)
      return next
    }, this)
    dir.files.set(fileName, { content, lastModified: this.tick() })
  }

  private isNonEmpty(): boolean {
    return this.dirs.size > 0 || this.files.size > 0
  }

  private tick(): number {
    return ++this.sharedClock.value
  }
}
