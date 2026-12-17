import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repo = path.resolve(pkg, '../..')
const require = createRequire(import.meta.url)

/** The `src/` files a tsconfig of this package compiles. */
function srcFiles(project: string): string[] {
  const tsc = path.join(pkg, 'node_modules', '.bin', 'tsc')
  return execFileSync(tsc, ['-p', project, '--listFilesOnly'], { cwd: pkg, encoding: 'utf8' })
    .split('\n')
    .filter((f) => f.startsWith(path.join(pkg, 'src')))
}

describe('the published build (#91)', () => {
  it('compiles no test fixture into dist/', () => {
    const files = srcFiles('tsconfig.json')
    expect(files.length).toBeGreaterThan(0)
    expect(files.filter((f) => /__fixtures__|\.test\.ts$/.test(f))).toEqual([])
  }, 60_000)

  it('compiles no JSON into dist/: tricc data is imported from @tricc/lang (#95)', () => {
    expect(srcFiles('tsconfig.json').filter((f) => f.endsWith('.json'))).toEqual([])
  }, 60_000)
})

describe('the type check (#100)', () => {
  it('covers tests and fixtures as well as source', () => {
    const files = srcFiles('tsconfig.test.json').map((f) => path.relative(pkg, f))
    expect(files).toContain(path.join('src', 'format', '__fixtures__.ts'))
    expect(files).toContain(path.join('src', 'package-files.test.ts'))
  }, 60_000)
})

/** The tricc packages this repo reads its tricc data from, and how each is depended on. */
const TRICC_RUNTIME = [
  '@tricc/lang',
  // the bundled statements (feature/20261217-output-strategies.md §1.2)
  '@tricc/capabilities-xlsform',
  '@tricc/capabilities-xlsform-cdss',
  '@tricc/capabilities-xlsform-cht',
  '@tricc/capabilities-xlsform-cht-hf',
  '@tricc/capabilities-fhir',
  '@tricc/capabilities-opensrp',
  '@tricc/capabilities-html',
  '@tricc/capabilities-openmrs',
  '@tricc/capabilities-dhis2',
]
const TRICC_DEV = ['@tricc/test-data']

/** A file's content, JSON compared without `$schema` and formatting. */
function content(file: string): string {
  const text = fs.readFileSync(file, 'utf8')
  if (!file.endsWith('.json')) return text
  try {
    const { $schema: _schema, ...rest } = JSON.parse(text) as Record<string, unknown>
    return JSON.stringify(rest)
  } catch {
    return text
  }
}

function packageFiles(name: string): string[] {
  const dir = path.dirname(require.resolve(`${name}/package.json`))
  return (fs.readdirSync(dir, { recursive: true }) as string[])
    .map((f) => path.join(dir, f))
    .filter(
      (f) => fs.statSync(f).isFile() && !/(^|\/)(package\.json|CHANGELOG\.md|README\.md)$/.test(f),
    )
}

describe('tricc data comes from npm, never copied (#95)', () => {
  it('depends on the tricc packages at exact versions', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>
      devDependencies: Record<string, string>
    }
    for (const name of TRICC_RUNTIME) {
      expect(manifest.dependencies[name], name).toMatch(/^\d+\.\d+\.\d+$/)
      expect(manifest.devDependencies[name], name).toBeUndefined()
    }
    for (const name of TRICC_DEV) {
      expect(manifest.devDependencies[name], name).toMatch(/^\d+\.\d+\.\d+$/)
      expect(manifest.dependencies[name], name).toBeUndefined()
    }
  })

  it('keeps no tracked file with the content of a tricc package file', () => {
    const tricc = new Map<string, string>()
    for (const name of [...TRICC_RUNTIME, ...TRICC_DEV]) {
      for (const f of packageFiles(name)) tricc.set(content(f), `${name}/${path.basename(f)}`)
    }
    const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: repo, encoding: 'utf8' })
      .split('\0')
      .filter((f) => /\.(json|g4|ya?ml|cql|cjs)$/.test(f) && fs.existsSync(path.join(repo, f)))
    const copies = tracked.filter((f) => tricc.has(content(path.join(repo, f))))
    expect(copies).toEqual([])
  }, 60_000)

  it('keeps none of the former copies, the lock or the sync script', () => {
    const former = [
      'packages/core/src/lang/VERSION',
      'packages/core/src/lang/lang.lock.json',
      'packages/core/src/lang/functions.json',
      'packages/core/src/lang/cql',
      'packages/core/src/lang/feel',
      'packages/core/src/capabilities/statement.schema.json',
      'packages/core/src/terminology/__fixtures__/calculate_functions',
      'packages/core/src/terminology/__vectors__',
      'packages/core/src/text/fixtures',
      'packages/core/src/decision-table/__vectors__',
      'packages/core/src/decision-table/__fixtures__/drugs.cjs',
      'packages/core/src/capabilities/__fixtures__',
      'packages/editor/src/project/__fixtures__',
      'scripts/sync-lang.mjs',
    ]
    expect(former.filter((f) => fs.existsSync(path.join(repo, f)))).toEqual([])
  })
})
