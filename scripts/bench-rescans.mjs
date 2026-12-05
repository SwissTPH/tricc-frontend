#!/usr/bin/env node
// Benchmark of the whole-project rescans of issue #96: what one edit, one validation, one search
// and one autosave cost on a large project. Read-only: it never writes into the project folder
// (the autosave case writes into a temporary copy).
//
//   pnpm --filter @tricc/core --filter @tricc/adapters-local build
//   node scripts/bench-rescans.mjs                    # synthetic project, default size
//   node scripts/bench-rescans.mjs --project <folder> # a real project folder (tricc.yaml)
//   node scripts/bench-rescans.mjs --activities 300 --concepts 10000 --functions 300 --json
//   node scripts/bench-rescans.mjs --write <folder>   # write the synthetic project, to open it
//
// The synthetic project is generated as files and read with `readProject`, so it goes through
// the same reader as a folder opened in the editor. Its sizes are flags (defaults below).
import { mkdtemp, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { performance } from 'node:perf_hooks'

const here = dirname(fileURLToPath(import.meta.url))
const dist = (pkg, file = 'index.js') => join(here, '..', 'packages', pkg, 'dist', file)
for (const f of [
  dist('core'),
  dist('core', 'lang/index.js'),
  dist('core', 'testing/index.js'),
  dist('adapters-local'),
]) {
  if (!existsSync(f)) {
    process.stderr.write(
      `Missing ${f}.\nRun: pnpm --filter @tricc/core --filter @tricc/adapters-local build\n`,
    )
    process.exit(2)
  }
}
const core = await import(pathToFileURL(dist('core')).href)
const lang = await import(pathToFileURL(dist('core', 'lang/index.js')).href)
const { largeProjectFiles } = await import(pathToFileURL(dist('core', 'testing/index.js')).href)
const { FileSystemPersistence } = await import(pathToFileURL(dist('adapters-local')).href)

// ------------------------------------------------------------------------------------ options

const argv = process.argv.slice(2)
const opt = (name, fallback) => {
  const at = argv.indexOf(`--${name}`)
  return at >= 0 ? argv[at + 1] : fallback
}
const SIZE = {
  activities: Number(opt('activities', 150)),
  questions: Number(opt('questions', 12)),
  concepts: Number(opt('concepts', 5000)),
  functions: Number(opt('functions', 150)),
  retrievals: Number(opt('retrievals', 100)),
  tables: Number(opt('tables', 40)),
  chain: Number(opt('chain', 8)),
}
const RUNS = Number(opt('runs', 15))
const projectDir = opt('project', undefined)
const asJson = argv.includes('--json')

// ------------------------------------------------------------------------- synthetic project
// The generator is `largeProjectFiles` in @tricc/core/testing, so tests can use the same project.

async function collect(dir, base = dir, files = {}) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) await collect(full, base, files)
    else {
      const path = relative(base, full).split(sep).join('/')
      files[path] = core.isBinaryPath(path)
        ? new Uint8Array(await readFile(full))
        : await readFile(full, 'utf8')
    }
  }
  return files
}

// ------------------------------------------------------------------------------ measurement

const rows = []
function median(xs) {
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}
/** Median wall time of `fn` (ms) over RUNS runs after one warm-up; `setup` runs untimed. */
function time(label, fn, { runs = RUNS, setup, note } = {}) {
  if (setup) setup()
  fn()
  const xs = []
  for (let i = 0; i < runs; i++) {
    if (setup) setup()
    const t = performance.now()
    fn()
    xs.push(performance.now() - t)
  }
  const row = { label, ms: median(xs), min: Math.min(...xs), runs }
  if (note) row.note = note
  rows.push(row)
  return row
}
/** Counts how often a library's text is read: each read is one parse by `readLibrary`. */
function countingLibraries(project) {
  let reads = 0
  const libraries = new Proxy(project.libraries, {
    get(target, key, receiver) {
      if (typeof key === 'string' && key in target) reads++
      return Reflect.get(target, key, receiver)
    },
  })
  return { project: { ...project, libraries }, reads: () => reads }
}

// --------------------------------------------------------------------------- a Node DirHandle

/** The File System Access slice of adapters-local/src/fs.ts, over a real folder. Counts stats. */
const fsCalls = { getFile: 0, dirHops: 0 }
class NodeDir {
  kind = 'directory'
  constructor(path) {
    this.path = path
    this.name = path.split(sep).pop()
  }
  async getDirectoryHandle(name, options) {
    fsCalls.dirHops++
    const p = join(this.path, name)
    if (!existsSync(p)) {
      if (!options?.create) throw new Error(`NotFoundError: ${name}`)
      await mkdir(p)
    }
    return new NodeDir(p)
  }
  async getFileHandle(name, options) {
    const p = join(this.path, name)
    if (!existsSync(p)) {
      if (!options?.create) throw new Error(`NotFoundError: ${name}`)
      await writeFile(p, '')
    }
    return {
      kind: 'file',
      name,
      async getFile() {
        fsCalls.getFile++
        const st = await stat(p)
        return {
          lastModified: st.mtimeMs,
          text: () => readFile(p, 'utf8'),
          arrayBuffer: async () => (await readFile(p)).buffer,
        }
      },
      async createWritable() {
        let data = ''
        return {
          async write(d) {
            data = d
          },
          async close() {
            await writeFile(p, data)
          },
        }
      },
    }
  }
  async removeEntry(name) {
    await rm(join(this.path, name), { recursive: true, force: true })
  }
  async *entries() {
    for (const e of await readdir(this.path, { withFileTypes: true })) {
      yield [
        e.name,
        e.isDirectory() ? new NodeDir(join(this.path, e.name)) : await this.getFileHandle(e.name),
      ]
    }
  }
}

// ----------------------------------------------------------------------------------- run it

const files = projectDir ? await collect(projectDir) : largeProjectFiles(SIZE)
const writeTo = opt('write', undefined)
if (writeTo) {
  // Write the project as a folder (to open it in the app, or to profile it) and stop.
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(writeTo, path)), { recursive: true })
    await writeFile(join(writeTo, path), content)
  }
  process.stdout.write(`${Object.keys(files).length} files written to ${writeTo}\n`)
  process.exit(0)
}
let t0 = performance.now()
const { project: loaded } = core.readProject(files)
const readMs = performance.now() - t0
const acts = Object.values(loaded.activities)
const shape = {
  source: projectDir ?? 'synthetic',
  files: Object.keys(files).length,
  activities: acts.length,
  nodes: acts.reduce((n, a) => n + Object.keys(a.nodes).length, 0),
  concepts: Object.values(loaded.codeSystems).reduce((n, c) => n + c.conceptOrder.length, 0),
  libraryChars: Object.values(loaded.libraries).reduce((n, t) => n + t.length, 0),
  tables: Object.keys(loaded.decisionTables ?? {}).length,
  calls: acts.reduce(
    (n, a) =>
      n + Object.values(a.nodes).filter((x) => x.type === 'goto' || x.type === 'block').length,
    0,
  ),
  params: acts.reduce((n, a) => n + (a.params?.length ?? 0), 0),
  readProjectMs: Math.round(readMs),
}

const doc = core.ProjectDocument.fromProject(loaded)
const snap0 = doc.snapshot()

// A plain node (label edit) and a call node, on a page in the middle of the project.
const pageIds = Object.keys(snap0.activities).sort()
const findNode = (pred) => {
  for (const id of pageIds.slice(Math.floor(pageIds.length / 2)).concat(pageIds)) {
    const n = Object.values(snap0.activities[id].nodes).find(pred)
    if (n) return [id, n]
  }
  return []
}
const [plainPage, plainNode] = findNode((n) => n.type === 'note' || n.type === 'integer')
const [callPage, callNode] = findNode((n) => n.type === 'goto' || n.type === 'block')
const paramOwner = pageIds.find((id) => snap0.activities[id].params?.length)

let k = 0
// 1. one keystroke in a label: the transaction, then the snapshot every subscriber reads.
time('mutation: label keystroke, transact only', () => {
  doc.transact((tx) => tx.updateNode(plainPage, { ...plainNode, label: { en: `Label ${k++}` } }))
})
time('mutation: label keystroke, transact + snapshot()', () => {
  doc.transact((tx) => tx.updateNode(plainPage, { ...plainNode, label: { en: `Label ${k++}` } }))
  doc.snapshot()
})
time('snapshot() alone (projectFromDoc, after any change)', () => doc.snapshot(), {
  setup: () => doc.transact((tx) => tx.moveNode(plainPage, plainNode.id, k++, 0)),
})
time('mutation: node drag (moveNode) + snapshot()', () => {
  doc.transact((tx) => tx.moveNode(plainPage, plainNode.id, k++, 1))
  doc.snapshot()
})
if (callNode) {
  time('mutation: call node edit (updateNode goto/block)', () => {
    doc.transact((tx) =>
      tx.updateNode(callPage, { ...callNode, ui: { ...(callNode.ui ?? { x: 0, y: 0 }), x: k++ } }),
    )
  })
}
if (paramOwner) {
  const owner = doc.snapshot().activities[paramOwner]
  const p = owner.params[0]
  let name = p.name
  time('mutation: rename a parameter (updateParam)', () => {
    const next = name === p.name ? `${p.name}_x` : p.name
    doc.transact((tx) => tx.updateParam(paramOwner, name, { ...p, name: next }))
    name = next
  })
  time('planParamRename alone', () => {
    const snap = doc.snapshot()
    core.planParamRename(snap, paramOwner, name, `${name}_y`)
  })
  let actName = owner.name ?? paramOwner
  time('mutation: rename a page with parameters (setActivityName)', () => {
    actName = actName.endsWith('_z') ? actName.slice(0, -2) : `${actName}_z`
    doc.transact((tx) => tx.setActivityName(paramOwner, actName))
  })
}

const snap = doc.snapshot()
// 2. validation: what the editor runs per change.
time('validateActivity (one page, ActivityEditor per change)', () =>
  core.validateActivity(snap.activities[plainPage], snap),
)
time('validateProject (core only)', () => core.validateProject(snap))
time('validateProject + lang (Overview per change)', () =>
  core.validateProject(snap, { lang: lang.langValidation }),
)
time('  projectLibraries (one parse of every library)', () => core.projectLibraries(snap))
time('  validateFunctions', () => core.validateFunctions(snap))
time('  validateTables', () => core.validateTables(snap))
time('  validateRetrievals', () => core.validateRetrievals(snap))
{
  const counted = countingLibraries(snap)
  core.validateProject(counted.project, { lang: lang.langValidation })
  const libs = Object.keys(snap.libraries).length
  shape.libraryParsesPerValidateProject = libs ? counted.reads() / libs : 0
}
{
  const counted = countingLibraries(snap)
  core.expressionFunctionIssues(counted.project, 'F1(1)')
  const libs = Object.keys(snap.libraries).length
  shape.libraryParsesPerExpressionFunctionIssues = libs ? counted.reads() / libs : 0
}

// 3. dictionary and search.
time('ConceptIndex.fromProject (DictionaryView per change)', () =>
  core.ConceptIndex.fromProject(snap),
)
const index = core.ConceptIndex.fromProject(snap)
time('ConceptIndex.search on a built index', () => index.search('number 42'))
time('searchProject one query (ProjectSearch per keystroke)', () =>
  core.searchProject(snap, 'number 42'),
)

// 4. autosave: serialise and diff, then write into a temporary copy of the folder.
let baseline = core.writeProject(snap)
let edited
// The runtime keeps one file cache per open document (TriccRuntime.save); older builds have
// none and serialise everything.
const fileCache = core.FileCache ? new core.FileCache() : undefined
if (fileCache) core.writeChanged(doc.snapshot(), baseline, { cache: fileCache })
time(
  'autosave: writeChanged (serialise all + diff)',
  () => core.writeChanged(edited, baseline, { cache: fileCache }),
  {
    setup: () => {
      doc.transact((tx) => tx.updateNode(plainPage, { ...plainNode, label: { en: `L${k++}` } }))
      edited = doc.snapshot()
    },
  },
)
const tmp = await mkdtemp(join(tmpdir(), 'tricc-bench-'))
try {
  for (const [path, content] of Object.entries(baseline)) {
    await mkdir(dirname(join(tmp, path)), { recursive: true })
    await writeFile(join(tmp, path), content)
  }
  const persistence = new FileSystemPersistence()
  const ref = { id: 'bench', name: 'bench' }
  persistence.register(ref, new NodeDir(tmp))
  await persistence.read(ref)
  let calls
  const xs = []
  for (let i = 0; i < 6; i++) {
    doc.transact((tx) => tx.updateNode(plainPage, { ...plainNode, label: { en: `W${k++}` } }))
    const req = core.writeChanged(doc.snapshot(), baseline, { cache: fileCache })
    fsCalls.getFile = 0
    fsCalls.dirHops = 0
    const t = performance.now()
    await persistence.write(ref, req)
    if (i > 0) xs.push(performance.now() - t)
    baseline = req.files
    calls = { ...fsCalls, changed: req.changed.length }
  }
  rows.push({
    label: 'autosave: persistence.write, one changed file (Node fs)',
    ms: median(xs),
    min: Math.min(...xs),
    runs: xs.length,
  })
  shape.autosaveChangedFiles = calls.changed
  shape.autosaveGetFileCalls = calls.getFile
  shape.autosaveDirHops = calls.dirHops
} finally {
  await rm(tmp, { recursive: true, force: true })
}

if (asJson) {
  process.stdout.write(JSON.stringify({ shape, rows }, null, 2) + '\n')
} else {
  process.stdout.write(`${JSON.stringify(shape)}\n\n`)
  const w = Math.max(...rows.map((r) => r.label.length))
  for (const r of rows) {
    process.stdout.write(
      `${r.label.padEnd(w)}  ${r.ms.toFixed(2).padStart(9)} ms  (min ${r.min.toFixed(2)}, n=${r.runs})\n`,
    )
  }
}
