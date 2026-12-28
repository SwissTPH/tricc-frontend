import { describe, expect, it } from 'vitest'
import { FUNCTIONS } from './cql.js'
import { capabilityText, functionDoc, functionOutputDocs, langText } from './texts.js'
import { FEATURES, STATEMENT_CONTEXTS } from '../capabilities/statement.js'

describe('@tricc/lang texts/en.json', () => {
  it('has the doc of every catalogue function that names one', () => {
    const documented = FUNCTIONS.filter((f) => f.doc)
    expect(documented.map((f) => f.name)).toContain('OutputStrategy')
    for (const f of documented) expect(functionDoc(f.name), f.name).toMatch(/\S/)
    expect(functionDoc('Abs')).toBeUndefined()
  })
  it("gives the outputs' own notes on a function", () => {
    expect(functionOutputDocs('AgeInDays').map((d) => d.output)).toEqual(
      expect.arrayContaining(['cdss', 'cht', 'fhir']),
    )
    expect(functionOutputDocs('Abs')).toEqual([])
  })
  it('explains every feature and context of the statement schema', () => {
    for (const name of [...FEATURES, ...STATEMENT_CONTEXTS])
      expect(capabilityText(name), name).toMatch(/\S/)
    expect(langText('output.fhir.description')).toMatch(/FHIR/)
  })
})
