import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import type { Plugin, ResolvedConfig } from 'vite'
import { APP_SHELL_META, SERVICE_WORKER_FILE } from './names.js'
import { installServiceWorker, type AppShellConfig } from './worker.js'

export { SERVICE_WORKER_FILE }

export interface AppShellOptions {
  /**
   * Path prefixes, from the origin's root, the service worker never answers: the platform passes
   * `/api/`, `/collab`, `/mcp` and `/.well-known/`; the local app nothing.
   */
  exclude?: string[]
}

/** Never kept: source maps, and the worker itself. */
const SKIPPED = /\.map$/

/** Every file under `dir`, relative to it with `/` separators, sorted. */
export function buildFiles(dir: string): string[] {
  const out: string[] = []
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name)
      if (entry.isDirectory()) walk(path)
      else out.push(relative(dir, path).split(sep).join('/'))
    }
  }
  walk(dir)
  return out.filter((f) => f !== SERVICE_WORKER_FILE && !SKIPPED.test(f)).sort()
}

/** The text of `sw.js` for a build: the configuration and the worker's own source. */
export function serviceWorkerSource(config: AppShellConfig): string {
  return [
    "// Written by @tricc/app-shell at build time. Keeps the app's own files, never data.",
    `const config = ${JSON.stringify(config, null, 2)};`,
    `(${installServiceWorker.toString()})(self, config);`,
    '',
  ].join('\n')
}

/**
 * Writes `sw.js` into the build with the list of the build's files (`index.html`, hashed
 * `assets/*`, icons), and marks `index.html` so `registerAppShell` knows there is one. Build
 * only: `vite dev` gets neither, so nothing is kept while developing.
 */
export function triccAppShell(options: AppShellOptions = {}): Plugin {
  let config: ResolvedConfig | undefined
  return {
    name: 'tricc-app-shell',
    apply: 'build',
    enforce: 'post',
    configResolved(resolved) {
      config = resolved
    },
    transformIndexHtml() {
      return [
        {
          tag: 'meta',
          attrs: { name: APP_SHELL_META, content: SERVICE_WORKER_FILE },
          injectTo: 'head',
        },
      ]
    },
    // After every file is written, the public folder's included.
    closeBundle() {
      if (!config || config.build.ssr) return
      const outDir = resolve(config.root, config.build.outDir)
      const files = buildFiles(outDir)
      const hash = createHash('sha256')
      for (const file of files) {
        hash.update(file)
        hash.update(readFileSync(join(outDir, file)))
      }
      const base = config.base.endsWith('/') ? config.base : `${config.base}/`
      const source = serviceWorkerSource({
        version: hash.digest('hex').slice(0, 16),
        base: base.startsWith('/') ? base : `/${base}`,
        files,
        exclude: options.exclude ?? [],
      })
      writeFileSync(join(outDir, SERVICE_WORKER_FILE), source)
    },
  }
}
