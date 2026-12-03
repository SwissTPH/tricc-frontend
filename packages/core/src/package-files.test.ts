import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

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
})

describe('the type check (#100)', () => {
  it('covers tests and fixtures as well as source', () => {
    const files = srcFiles('tsconfig.test.json').map((f) => path.relative(pkg, f))
    expect(files).toContain(path.join('src', 'format', '__fixtures__.ts'))
    expect(files).toContain(path.join('src', 'package-files.test.ts'))
  }, 60_000)
})
