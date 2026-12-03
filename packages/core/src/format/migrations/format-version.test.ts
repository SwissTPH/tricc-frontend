import { describe, expect, it } from 'vitest'
import { sampleProject } from '../__fixtures__.js'
import { fromYaml, readProject, toYaml, writeProject } from '../serialize/index.js'
import { readActivityFile } from '../import-activity.js'
import { FormatVersionError } from './index.js'

/** The sample project's files with every activity file declaring `version` (or none). */
function filesDeclaring(version: string | undefined) {
  const files = writeProject(sampleProject())
  for (const [path, content] of Object.entries(files)) {
    if (!/^activities\/.+\.ya?ml$/.test(path)) continue
    const raw = fromYaml(content as string) as Record<string, unknown>
    if (version === undefined) delete raw['formatVersion']
    else raw['formatVersion'] = version
    files[path] = toYaml(raw)
  }
  return files
}

describe('formatVersion on read (#86)', () => {
  it('refuses an activity file written in a newer major format', () => {
    expect(() => readProject(filesDeclaring('2.0.0'))).toThrow(FormatVersionError)
  })

  it('refuses an unreadable formatVersion', () => {
    expect(() => readProject(filesDeclaring('banana'))).toThrow(FormatVersionError)
  })

  it('still reads the current version', () => {
    expect(() => readProject(filesDeclaring('1.0.0'))).not.toThrow()
  })

  it('names the file in the message and keeps the class', () => {
    let caught: unknown
    try {
      readProject(filesDeclaring('2.0.0'))
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(FormatVersionError)
    expect((caught as Error).message).toMatch(/^(activities|blocks)\/.+\.ya?ml: /)
    expect((caught as Error).message).toContain('needs a newer version of TRICC')
  })

  it('reads a file without formatVersion as the current version', () => {
    const read = readProject(filesDeclaring(undefined))
    expect(read.migratedFrom).toBeUndefined()
    expect(read.warnings).toBeUndefined()
  })

  it('accepts a newer minor of the same major with a warning', () => {
    const read = readProject(filesDeclaring('1.1.0'))
    expect(read.warnings?.length).toBeGreaterThan(0)
    expect(read.warnings?.[0]).toContain('1.1.0')
  })

  it('refuses a single imported activity in a newer major format', () => {
    const files = writeProject(sampleProject())
    const path = Object.keys(files).find((p) => /^activities\/.+\.ya?ml$/.test(p))!
    const raw = fromYaml(files[path] as string) as Record<string, unknown>
    raw['formatVersion'] = '2.0.0'
    expect(() => readActivityFile('x.activity.yaml', toYaml(raw), new Set())).toThrow(
      FormatVersionError,
    )
  })
})
