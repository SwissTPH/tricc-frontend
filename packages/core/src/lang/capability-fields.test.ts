import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createActivity, createProject } from '../format/serialize/index.js'
import { statementSet, withStatement, type Statement } from '../capabilities/index.js'
import type { Project, TriccNode } from '../model/types.js'
import { checkCapabilities, validateExpressions } from './index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const xlsform: Statement = JSON.parse(
  fs.readFileSync(path.join(here, '../capabilities/__fixtures__/xlsform.json'), 'utf8'),
)

/** Plain XLSForm cannot write a patient retrieval: each field below reads one (#88). */
const READ = '"#age_months" < 6'

function project(): Project {
  const p = createProject({ id: 'p', title: 'P' })
  const a = createActivity({ id: 'check', title: 'Check' })
  a.applicability = { expression: READ }
  const nodes: TriccNode[] = [
    { id: 'rel', type: 'note', name: 'rel', relevance: { expression: READ } },
    { id: 'def', type: 'integer', name: 'def', default: 'if "#age_months" < 6 then 1 else 0' },
    {
      id: 'sel',
      type: 'select_one',
      name: 'sel',
      options: [{ id: 'o1', name: 'o1', relevance: { expression: READ } }],
    } as TriccNode,
    { id: 'wait', type: 'wait', name: 'wait', reference: READ } as TriccNode,
    {
      id: 'next',
      type: 'continue_with',
      name: 'next',
      intervention: 'iv',
      condition: READ,
    } as TriccNode,
    { id: 'rh', type: 'rhombus', name: 'rh' } as TriccNode,
    { id: 'yes', type: 'note', name: 'yes' },
  ]
  for (const n of nodes) {
    a.nodes[n.id] = n
    a.nodeOrder.push(n.id)
  }
  a.edges['e1'] = { id: 'e1', source: 'rh', target: 'yes', value: READ }
  a.edgeOrder.push('e1')
  p.activities = { check: a }
  p.codeSystems['http://example.org/retrieve'] = {
    resourceType: 'CodeSystem',
    url: 'http://example.org/retrieve',
    id: 'demo-retrieve',
    status: 'draft',
    content: 'complete',
    meta: {
      tag: [{ system: 'http://tricc.org/fhir/CodeSystem/codesystem-role', code: 'retrieve' }],
    },
    concepts: {
      '#age_months': {
        code: '#age_months',
        designations: [],
        retrieval: { context: 'patient', function: 'AgeInMonths' },
      },
    },
    conceptOrder: ['#age_months'],
  } as unknown as Project['codeSystems'][string]
  const set = withStatement(statementSet(p), xlsform, { source: 'npm' }, true)
  p.capabilities = set.entries
  p.capabilityFiles = set.files
  return p
}

const sites = (issues: ReturnType<typeof checkCapabilities>, rule: string) =>
  issues
    .filter((i) => i.rule === rule)
    .map((i) => i.location?.edgeId ?? i.location?.nodeId ?? `activity:${i.location?.activityId}`)
    .sort()

describe('every CQL field is checked (#88)', () => {
  it('output.unsupported reaches default, option relevance, reference, condition, link conditions and applicability', () => {
    expect(sites(checkCapabilities(project()), 'output.unsupported')).toEqual(
      ['activity:check', 'def', 'e1', 'next', 'rel', 'sel', 'wait'].sort(),
    )
  })

  it('expression.cql parses the same fields', () => {
    const p = project()
    const broken = '"x" <'
    const a = p.activities['check']!
    a.nodes['def']!.default = broken
    a.edges['e1']!.value = broken
    expect(sites(validateExpressions(p), 'expression.cql')).toEqual(['def', 'e1'])
  })
})

describe('literal defaults are not CQL (#88)', () => {
  it('gives no expression.cql issue for a plain default', () => {
    const p = project()
    p.activities['check']!.nodes['def']!.default = 'hello world'
    expect(sites(validateExpressions(p), 'expression.cql')).toEqual([])
  })
})
