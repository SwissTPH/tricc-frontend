/**
 * The app kept in the browser (feature/20261223-offline-building-blocks.md §1 A): the browser
 * side. The Vite plugin is `@tricc/app-shell/vite`.
 */

import { APP_SHELL_META } from './names.js'

export type { AppShellConfig } from './worker.js'

interface Env {
  navigator?: { serviceWorker?: Pick<ServiceWorkerContainer, 'register'> }
  document?: Pick<Document, 'querySelector'>
}

/**
 * Registers the build's `sw.js` at the app's base path (`import.meta.env.BASE_URL`), so the app
 * starts without a connection once it has been opened. Does nothing without service workers, in
 * `vite dev` and in tests: the plugin marks a build's `index.html`, and without that mark there
 * is no `sw.js` to register. Never throws; resolves to the registration, or undefined.
 */
export async function registerAppShell(
  base = '/',
  env: Env = globalThis as Env,
): Promise<ServiceWorkerRegistration | undefined> {
  const container = env.navigator?.serviceWorker
  if (!container) return undefined
  const meta = env.document?.querySelector(`meta[name="${APP_SHELL_META}"]`)
  const file = meta?.getAttribute('content')
  if (!file) return undefined
  const scope = base.endsWith('/') ? base : `${base}/`
  try {
    return await container.register(`${scope}${file}`, { scope })
  } catch {
    // A refused registration (private mode, an insecure origin) leaves the app online-only.
    return undefined
  }
}
