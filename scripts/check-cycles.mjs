#!/usr/bin/env node
/**
 * Fails when the import graph of the given source folders has a cycle
 * (fix/20261204-public-api-and-god-files.md, rule R2). Relative imports only; tests, fixtures,
 * declaration files and generated code are left out. Type-only edges count: a cycle of types
 * still ties the files together.
 *
 *   node scripts/check-cycles.mjs [folder ...]   (default: packages/core/src packages/editor/src)
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const roots =
  process.argv.length > 2
    ? process.argv.slice(2).map((r) => path.resolve(r))
    : ['packages/core/src', 'packages/editor/src'].map((r) => path.join(repo, r))
const SKIP_DIR = new Set(['node_modules', 'generated', 'dist', '__fixtures__', '__vectors__'])
const SKIP_FILE = /\.test\.tsx?$|\.d\.ts$|__fixtures__\.ts$/

const files = []
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) {
      if (!SKIP_DIR.has(e.name)) walk(p)
    } else if (/\.tsx?$/.test(e.name) && !SKIP_FILE.test(e.name)) files.push(p)
  }
}
roots.forEach(walk)
const known = new Set(files)

function resolve(from, spec) {
  if (!spec.startsWith('.')) return undefined
  const base = path.resolve(path.dirname(from), spec).replace(/\.js$/, '')
  return [`${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((c) =>
    known.has(c),
  )
}

const IMPORT = /^\s*(?:import|export)\s[^'"]*?\sfrom\s+['"]([^'"]+)['"]/gms
const graph = new Map()
for (const f of files) {
  const deps = new Set()
  for (const m of fs.readFileSync(f, 'utf8').matchAll(IMPORT)) {
    const r = resolve(f, m[1])
    if (r) deps.add(r)
  }
  graph.set(f, [...deps])
}

// Tarjan's strongly connected components: every component of more than one file is a cycle.
let index = 0
const stack = []
const onStack = new Set()
const idx = new Map()
const low = new Map()
const cycles = []
function connect(v) {
  idx.set(v, index)
  low.set(v, index++)
  stack.push(v)
  onStack.add(v)
  for (const w of graph.get(v)) {
    if (!idx.has(w)) {
      connect(w)
      low.set(v, Math.min(low.get(v), low.get(w)))
    } else if (onStack.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)))
  }
  if (low.get(v) === idx.get(v)) {
    const component = []
    let w
    do {
      w = stack.pop()
      onStack.delete(w)
      component.push(w)
    } while (w !== v)
    if (component.length > 1) cycles.push(component)
  }
}
for (const f of files) if (!idx.has(f)) connect(f)

const rel = (f) => path.relative(process.cwd(), f)
if (cycles.length === 0) {
  console.log(`No import cycles in ${files.length} files.`)
} else {
  for (const c of cycles) {
    const inside = new Set(c)
    console.error(`Import cycle between ${c.length} files:`)
    for (const f of c.sort())
      for (const w of graph.get(f)) if (inside.has(w)) console.error(`  ${rel(f)} -> ${rel(w)}`)
  }
  process.exitCode = 1
}
