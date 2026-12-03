import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const pkg = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

describe('the published build (#91)', () => {
  it('compiles no test fixture into dist/', () => {
    const tsc = path.join(pkg, 'node_modules', '.bin', 'tsc')
    const files = execFileSync(tsc, ['-p', 'tsconfig.json', '--listFilesOnly'], {
      cwd: pkg,
      encoding: 'utf8',
    })
      .split('\n')
      .filter((f) => f.startsWith(path.join(pkg, 'src')))
    expect(files.length).toBeGreaterThan(0)
    expect(files.filter((f) => /__fixtures__|\.test\.ts$/.test(f))).toEqual([])
  }, 60_000)
})
