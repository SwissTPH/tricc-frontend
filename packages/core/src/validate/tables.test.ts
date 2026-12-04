import { describe, expect, it } from 'vitest'
import { sampleProject } from '../format/__fixtures__.js'
import type { DecisionTable, Project, TableColumn } from '../model/types.js'
import { conceptExists, validateTables } from './tables.js'

function table(id: string, ...inputs: TableColumn[]): DecisionTable {
  return {
    id,
    hitPolicy: 'first',
    inputs,
    outputs: [{ name: 'y', type: 'string' }],
    rules: [[...inputs.map(() => '-'), 'a']],
  }
}

function withTables(...tables: DecisionTable[]): Project {
  const project = sampleProject()
  project.decisionTables = Object.fromEntries(tables.map((t) => [t.id, t]))
  return project
}

const rules = (project: Project, id?: string) =>
  validateTables(project)
    .filter((i) => i.rule !== 'dmn.unused' && (id === undefined || i.location?.tableId === id))
    .map((i) => i.rule)

describe('column concepts', () => {
  it('accepts a dictionary concept and the name of a question, and reports anything else', () => {
    const project = withTables(
      table(
        't',
        { name: 'a', type: 'decimal', concept: 'weight' },
        { name: 'b', type: 'integer', concept: 'danger_score' },
        { name: 'c', type: 'integer', concept: 'no_such_thing' },
      ),
    )
    expect(conceptExists(project, 'weight')).toBe(true)
    expect(conceptExists(project, 'danger_score')).toBe(true)
    expect(conceptExists(project, 'no_such_thing')).toBe(false)
    const issues = validateTables(project).filter((i) => i.rule === 'E_DMN_CONCEPT')
    expect(issues.map((i) => i.location?.column)).toEqual([2])
  })

  it('judges every table on its own columns', () => {
    const project = withTables(
      table('one', { name: 'a', type: 'integer', concept: 'nope', retrievals: ['#nope'] }),
      table('two', { name: 'a', type: 'integer', concept: 'weight', retrievals: ['#nope'] }),
    )
    expect(rules(project, 'one').sort()).toEqual(['E_DMN_CONCEPT', 'E_PARAM_RETRIEVAL_UNKNOWN'])
    expect(rules(project, 'two')).toEqual(['E_PARAM_RETRIEVAL_UNKNOWN'])
  })

  it('reports a table nothing calls, and not one a call names', () => {
    const project = withTables(table('t', { name: 'a', type: 'integer' }))
    expect(validateTables(project).map((i) => i.rule)).toContain('dmn.unused')
    Object.values(Object.values(project.activities)[0]!.nodes)[0]!.relevance = {
      expression: `DMN('t', 1)`,
    }
    expect(validateTables(project).map((i) => i.rule)).not.toContain('dmn.unused')
  })
})
