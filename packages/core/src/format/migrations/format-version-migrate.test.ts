import { describe, expect, it, vi } from 'vitest'
import { sampleProject } from '../__fixtures__.js'
import { fromYaml, readProject, toYaml, writeProject } from '../serialize/index.js'
import { MIGRATIONS } from './index.js'

// This build reads 1.1.0, so a 1.0.0 file is an older minor of the same major.
vi.mock('../schema/project.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../schema/project.js')>()),
  FORMAT_VERSION: '1.1.0',
}))

describe('formatVersion migration on read (#86)', () => {
  it('migrates an older minor and marks the project migrated', () => {
    const files = writeProject(sampleProject())
    for (const [path, content] of Object.entries(files)) {
      if (!/^activities\/.+\.ya?ml$/.test(path)) continue
      const raw = fromYaml(content as string) as Record<string, unknown>
      raw['formatVersion'] = '1.0.0'
      files[path] = toYaml(raw)
    }
    const up = vi.fn((raw: unknown) => raw)
    MIGRATIONS.push({ to: '1.1.0', up })
    try {
      const read = readProject(files)
      expect(up).toHaveBeenCalled()
      expect(read.migratedFrom).toBe('format-version')
    } finally {
      MIGRATIONS.pop()
    }
  })
})
