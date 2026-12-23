/**
 * The service worker of a TRICC app (feature/20261223-offline-building-blocks.md §1 A).
 *
 * `installServiceWorker` is written into `sw.js` as source text by the Vite plugin, so it must
 * stay self-contained: no import, no reference to anything else in this module. The types below
 * describe the small part of the service worker globals it uses, so this module compiles with
 * the DOM library and can be tested with fakes.
 */

/** What the plugin writes into `sw.js`. */
export interface AppShellConfig {
  /** Changes whenever a file of the build changes; names the cache. */
  version: string
  /** The app's base path, ending in `/` (`/`, or `/tricc-frontend/` on GitHub Pages). */
  base: string
  /** The build's files, relative to `base`: `index.html`, `assets/…`, icons. */
  files: string[]
  /** Path prefixes the worker never answers (`/api/`, `/collab`), from the origin's root. */
  exclude: string[]
}

export interface ShellCache {
  match(
    request: Request | string,
    options?: { ignoreVary?: boolean },
  ): Promise<Response | undefined>
  put(request: Request | string, response: Response): Promise<void>
  addAll(requests: string[]): Promise<void>
}

export interface ShellCaches {
  open(name: string): Promise<ShellCache>
  keys(): Promise<string[]>
  delete(name: string): Promise<boolean>
}

export interface ShellEvent {
  waitUntil(promise: Promise<unknown>): void
}

export interface ShellFetchEvent extends ShellEvent {
  readonly request: Request
  respondWith(response: Promise<Response>): void
}

/** The part of `ServiceWorkerGlobalScope` the worker uses. */
export interface ShellScope {
  readonly location: { readonly origin: string }
  readonly caches: ShellCaches
  readonly clients: { claim(): Promise<void> }
  fetch(request: Request | string): Promise<Response>
  skipWaiting(): Promise<void>
  addEventListener(type: 'install' | 'activate', listener: (event: ShellEvent) => void): void
  addEventListener(type: 'fetch', listener: (event: ShellFetchEvent) => void): void
}

/**
 * Page loads go to the network first (a new deploy shows at once) and fall back to the kept
 * `index.html`; hashed `assets/` come from the cache first (they never change under one name);
 * the other kept files (icons) go to the network first. Anything else, an excluded path, another
 * origin or a non-GET request is left to the browser. Only the app's own files are kept, and only
 * answers that are 200 and from this origin. If the worker itself fails, the request goes to the
 * network.
 */
export function installServiceWorker(scope: ShellScope, config: AppShellConfig): void {
  const prefix = 'tricc-app-shell:'
  const cacheName = prefix + config.version
  const urls = config.files.map((file) => config.base + file)
  const kept = new Set(urls)
  const index = config.base + 'index.html'
  const assets = config.base + 'assets/'

  const excluded = (path: string) => config.exclude.some((p) => path.startsWith(p))
  const cache = () => scope.caches.open(cacheName)
  const keepable = (response: Response) =>
    response.status === 200 && (response.type === 'basic' || response.type === 'default')
  // A kept file answers whatever the request's headers (a module script sends `Origin`, and a
  // server may answer `Vary: Origin`).
  const fromCache = async (key: Request | string) =>
    (await cache()).match(key, { ignoreVary: true })

  const networkFirst = async (request: Request, fallback: string) => {
    try {
      return await scope.fetch(request)
    } catch (offline) {
      const hit = await fromCache(fallback).catch(() => undefined)
      if (hit) return hit
      throw offline
    }
  }

  const cacheFirst = async (request: Request) => {
    const hit = await fromCache(request).catch(() => undefined)
    if (hit) return hit
    const response = await scope.fetch(request)
    if (keepable(response)) {
      const copy = response.clone()
      await cache()
        .then((c) => c.put(request, copy))
        .catch(() => undefined)
    }
    return response
  }

  scope.addEventListener('install', (event) => {
    event.waitUntil(
      cache()
        .then((c) => c.addAll(urls))
        .then(() => scope.skipWaiting()),
    )
  })

  scope.addEventListener('activate', (event) => {
    event.waitUntil(
      scope.caches
        .keys()
        .then((names) =>
          Promise.all(
            names
              .filter((name) => name.startsWith(prefix) && name !== cacheName)
              .map((name) => scope.caches.delete(name)),
          ),
        )
        .then(() => scope.clients.claim()),
    )
  })

  scope.addEventListener('fetch', (event) => {
    const request = event.request
    if (request.method !== 'GET') return
    let url: URL
    try {
      url = new URL(request.url)
    } catch {
      return
    }
    if (url.origin !== scope.location.origin || excluded(url.pathname)) return
    let answer: Promise<Response>
    if (request.mode === 'navigate') answer = networkFirst(request, index)
    else if (kept.has(url.pathname) && url.pathname.startsWith(assets)) answer = cacheFirst(request)
    else if (kept.has(url.pathname)) answer = networkFirst(request, url.pathname)
    else return
    // A failure of the worker itself (a broken cache) must not break the app online.
    event.respondWith(answer.catch(() => scope.fetch(request)))
  })
}
