import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { build } from 'vite'
import { buildFiles, triccAppShell } from './vite.js'
import type { AppShellConfig } from './worker.js'

/** The configuration written into `sw.js`. */
function configOf(source: string): AppShellConfig {
  const match = /const config = ([\s\S]*?);\n/.exec(source)
  if (!match?.[1]) throw new Error('no config in sw.js')
  return JSON.parse(match[1]) as AppShellConfig
}

describe('triccAppShell', () => {
  let root: string
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'app-shell-'))
    mkdirSync(join(root, 'public'))
    writeFileSync(
      join(root, 'index.html'),
      '<!doctype html><html><head></head><body><script type="module" src="/main.js"></script></body></html>',
    )
    writeFileSync(join(root, 'main.js'), 'import("./lazy.js").then((m) => m.run())\n')
    writeFileSync(join(root, 'lazy.js'), 'export function run() { document.title = "x" }\n')
    writeFileSync(join(root, 'public', 'icon.png'), 'png')
    await build({
      root,
      base: '/sub/',
      logLevel: 'silent',
      configFile: false,
      build: { sourcemap: true },
      plugins: [triccAppShell({ exclude: ['/api/'] })],
    })
  }, 60_000)
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  it('lists the build files, without source maps or itself', () => {
    const dist = join(root, 'dist')
    const config = configOf(readFileSync(join(dist, 'sw.js'), 'utf8'))
    expect(config.files).toEqual(buildFiles(dist))
    expect(config.files).toContain('index.html')
    expect(config.files).toContain('icon.png')
    expect(config.files.filter((f) => f.startsWith('assets/') && f.endsWith('.js'))).toHaveLength(2)
    expect(config.files.some((f) => f.endsWith('.map'))).toBe(false)
    expect(config.files).not.toContain('sw.js')
    expect(config.base).toBe('/sub/')
    expect(config.exclude).toEqual(['/api/'])
    expect(config.version).toMatch(/^[0-9a-f]{16}$/)
  })

  it('marks index.html so the app registers the worker', () => {
    const html = readFileSync(join(root, 'dist', 'index.html'), 'utf8')
    expect(html).toContain('<meta name="tricc-app-shell" content="sw.js">')
  })

  it('writes a worker that runs on its own', () => {
    const source = readFileSync(join(root, 'dist', 'sw.js'), 'utf8')
    const types: string[] = []
    const self = { addEventListener: (type: string) => types.push(type) }
    new Function('self', source)(self)
    expect(types.sort()).toEqual(['activate', 'fetch', 'install'])
  })
})
