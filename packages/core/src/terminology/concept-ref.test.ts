import { describe, expect, it } from 'vitest'
import { sampleProject } from '../format/__fixtures__.js'
import { emptyCodeSystem, projectDictionaries } from './dictionaries.js'
import {
  bareCodeIsEnough,
  conceptRefExists,
  conceptRefSystem,
  conceptRefText,
  parseConceptRef,
} from './concept-ref.js'
import { defaultCodeSystem } from './dictionaries.js'

describe('concept references in library tags', () => {
  it('parses code and system|code (the code after the last bar)', () => {
    expect(parseConceptRef(' weight ')).toEqual({ code: 'weight' })
    expect(parseConceptRef('http://x.org/cs|weight')).toEqual({
      system: 'http://x.org/cs',
      code: 'weight',
    })
    expect(parseConceptRef('a|b|c')).toEqual({ system: 'a|b', code: 'c' })
  })

  it('writes a bare code only when no other dictionary has it', () => {
    const project = sampleProject()
    const def = defaultCodeSystem(project)!
    const code = def.conceptOrder[0]!
    expect(bareCodeIsEnough(project, def.url, code)).toBe(true)
    expect(conceptRefText(project, { system: def.url, code })).toBe(code)

    // A calculate dictionary holding the same code: either could be meant.
    const calc = emptyCodeSystem(projectDictionaries(project).find((d) => d.kind === 'calculate')!)
    calc.concepts[code] = { system: calc.url, code, designations: [] }
    calc.conceptOrder.push(code)
    project.codeSystems[calc.url] = calc
    expect(conceptRefText(project, { system: def.url, code })).toBe(`${def.url}|${code}`)
    expect(conceptRefText(project, { system: calc.id, code })).toBe(`${calc.url}|${code}`)
    // Only in the calculate dictionary: the code alone is enough.
    calc.concepts['bmi'] = { system: calc.url, code: 'bmi', designations: [] }
    expect(conceptRefText(project, { system: calc.url, code: 'bmi' })).toBe('bmi')
  })

  it('resolves a bare code as the engine does: the first dictionary holding it', () => {
    const project = sampleProject()
    const def = defaultCodeSystem(project)!
    const code = def.conceptOrder[0]!
    expect(conceptRefSystem(project, { code })).toBe(def)
    expect(conceptRefExists(project, { system: def.name, code })).toBe(true)
    expect(conceptRefExists(project, { system: 'http://nowhere', code })).toBe(false)
    expect(conceptRefExists(project, { code: 'no_such_code' })).toBe(false)
  })
})
