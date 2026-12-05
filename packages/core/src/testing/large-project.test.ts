import { describe, expect, it } from 'vitest'
import { readProject } from '../format/serialize/index.js'
import { validateProject } from '../validate/project.js'
import { largeProjectFiles } from './large-project.js'

describe('largeProjectFiles', () => {
  it('reads as a project of the size asked for', () => {
    const { project } = readProject(
      largeProjectFiles({ activities: 6, concepts: 100, functions: 5, retrievals: 5, tables: 3 }),
    )
    const ids = Object.keys(project.activities)
    expect(ids.filter((id) => id.startsWith('page-'))).toHaveLength(6)
    expect(ids.filter((id) => id.startsWith('blk-'))).toHaveLength(8)
    // The 100 asked for, and the page texts moved into concepts on read.
    const synth = project.codeSystems['http://example.org/fhir/CodeSystem/synth']
    expect(synth?.conceptOrder.slice(0, 100)).toEqual(
      Array.from({ length: 100 }, (_, i) => `c_${i}`),
    )
    expect(Object.keys(project.decisionTables ?? {})).toHaveLength(3)
    // Every block of the chain inherits `dose` from the first one.
    expect(project.activities['blk-0']?.params?.map((p) => p.name)).toEqual(['dose'])
    expect(() => validateProject(project)).not.toThrow()
  })
})
