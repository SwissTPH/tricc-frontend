import { describe, expect, it, vi } from 'vitest'
import {
  installServiceWorker,
  type AppShellConfig,
  type ShellCache,
  type ShellEvent,
  type ShellFetchEvent,
  type ShellScope,
} from './worker.js'

const ORIGIN = 'https://tricc.example'

/** Caches keyed by URL. */
class FakeCaches {
  readonly stores = new Map<string, Map<string, Response>>()
  async open(name: string): Promise<ShellCache> {
    let store = this.stores.get(name)
    if (!store) this.stores.set(name, (store = new Map()))
    const s = store
    const key = (r: Request | string) => new URL(typeof r === 'string' ? r : r.url, ORIGIN).href
    return {
      match: async (r, options) => {
        // As a browser does: a kept answer with `Vary` matches only with `ignoreVary`.
        const hit = s.get(key(r))
        if (hit?.headers.has('vary') && !options?.ignoreVary) return undefined
        return hit?.clone()
      },
      put: async (r, response) => void s.set(key(r), response),
      addAll: async (urls) => {
        for (const url of urls)
          s.set(key(url), new Response(`kept ${url}`, { headers: { vary: 'Origin' } }))
      },
    }
  }
  async keys() {
    return [...this.stores.keys()]
  }
  async delete(name: string) {
    return this.stores.delete(name)
  }
}

type Listener = (event: ShellEvent & Partial<ShellFetchEvent>) => void

function worker(config: Partial<AppShellConfig> = {}) {
  const listeners = new Map<string, Listener>()
  const caches = new FakeCaches()
  let online = true
  const network = vi.fn(async (r: Request | string) => {
    if (!online) throw new TypeError('Failed to fetch')
    const url = typeof r === 'string' ? r : r.url
    return Object.assign(new Response(`network ${new URL(url, ORIGIN).pathname}`), {})
  })
  const scope: ShellScope = {
    location: { origin: ORIGIN },
    caches,
    clients: { claim: vi.fn(async () => undefined) },
    fetch: network,
    skipWaiting: vi.fn(async () => undefined),
    addEventListener: (type: string, listener: Listener) => void listeners.set(type, listener),
  } as ShellScope
  installServiceWorker(scope, {
    version: 'v1',
    base: '/',
    files: ['index.html', 'assets/app-1234.js', 'icon.png'],
    exclude: ['/api/', '/collab'],
    ...config,
  })

  const lifecycle = async (type: 'install' | 'activate') => {
    let wait: Promise<unknown> = Promise.resolve()
    listeners.get(type)!({ waitUntil: (p) => void (wait = p) })
    await wait
  }

  /** Dispatches a fetch; undefined when the worker leaves it to the browser. */
  const request = async (
    path: string,
    init: { method?: string; mode?: string } = {},
  ): Promise<string | undefined> => {
    const req = { url: new URL(path, ORIGIN).href, method: 'GET', mode: 'cors', ...init } as Request
    let answer: Promise<Response> | undefined
    listeners.get('fetch')!({
      request: req,
      waitUntil: () => undefined,
      respondWith: (p) => (answer = p),
    })
    return answer ? (await answer).text() : undefined
  }

  return {
    caches,
    network,
    lifecycle,
    request,
    offline: () => void (online = false),
  }
}

describe('installServiceWorker', () => {
  it('keeps the build files on install, and only them', async () => {
    const w = worker()
    await w.lifecycle('install')
    const kept = [...w.caches.stores.get('tricc-app-shell:v1')!.keys()]
    expect(kept).toEqual([
      `${ORIGIN}/index.html`,
      `${ORIGIN}/assets/app-1234.js`,
      `${ORIGIN}/icon.png`,
    ])
  })

  it('loads pages from the network first and from the kept index.html offline', async () => {
    const w = worker()
    await w.lifecycle('install')
    expect(await w.request('/project/p1', { mode: 'navigate' })).toBe('network /project/p1')
    w.offline()
    expect(await w.request('/project/p1', { mode: 'navigate' })).toBe('kept /index.html')
  })

  it('serves hashed assets from the cache first', async () => {
    const w = worker()
    await w.lifecycle('install')
    expect(await w.request('/assets/app-1234.js')).toBe('kept /assets/app-1234.js')
    expect(w.network).not.toHaveBeenCalled()
  })

  it('passes excluded paths, other origins, other files and non-GET requests through', async () => {
    const w = worker()
    await w.lifecycle('install')
    expect(await w.request('/api/me')).toBeUndefined()
    expect(await w.request('/api/projects', { mode: 'navigate' })).toBeUndefined()
    expect(await w.request('/collab/p1')).toBeUndefined()
    expect(await w.request('https://keycloak.example/realms/tricc')).toBeUndefined()
    expect(await w.request('/assets/other.js')).toBeUndefined()
    expect(await w.request('/assets/app-1234.js', { method: 'POST' })).toBeUndefined()
    expect(w.network).not.toHaveBeenCalled()
  })

  it('works under a base path', async () => {
    const w = worker({ base: '/tricc-frontend/' })
    await w.lifecycle('install')
    w.offline()
    expect(await w.request('/tricc-frontend/activity/a', { mode: 'navigate' })).toBe(
      'kept /tricc-frontend/index.html',
    )
    expect(await w.request('/tricc-frontend/assets/app-1234.js')).toBe(
      'kept /tricc-frontend/assets/app-1234.js',
    )
  })

  it('never keeps a non-200 answer', async () => {
    const w = worker()
    w.network.mockResolvedValueOnce(new Response('gone', { status: 404 }))
    expect(await w.request('/assets/app-1234.js')).toBe('gone')
    expect(w.caches.stores.get('tricc-app-shell:v1')?.size ?? 0).toBe(0)
  })

  it('falls back to the network when the cache itself fails', async () => {
    const w = worker()
    vi.spyOn(w.caches, 'open').mockRejectedValue(new Error('broken'))
    expect(await w.request('/assets/app-1234.js')).toBe('network /assets/app-1234.js')
  })

  it('deletes the caches of older versions on activate', async () => {
    const w = worker()
    await w.caches.open('tricc-app-shell:v0')
    await w.caches.open('someone-else')
    await w.lifecycle('install')
    await w.lifecycle('activate')
    expect(await w.caches.keys()).toEqual(['someone-else', 'tricc-app-shell:v1'])
  })
})
