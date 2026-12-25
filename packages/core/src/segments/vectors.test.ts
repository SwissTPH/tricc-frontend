/**
 * The shared resolution vectors (contract C8): `fixtures/dispatch_vectors.json` is tricc's
 * `tests/data/dispatch_vectors.json`, copied unchanged. Every case runs through the editor's real
 * table decoder (`decodeTableFile`) and `resolveEntry`; the numbering through `numberSegments`
 * and the `tricc.yaml` `processes` rules. The messages of `pending-lang.ts` are checked against
 * tricc's `message_cases` (C15).
 */
import { readFileSync } from 'node:fs'
import { stringify } from 'yaml'
import { describe, expect, it } from 'vitest'
import { decodeTableFile } from '../decision-table/file.js'
import { parseTableCell } from '../lang/table-cell.js'
import { expectedOf, resolveEntry, type OutputContext } from './dispatch.js'
import { customProcessNumbers, numberSegments } from './segments.js'
import { pendingMessage, PENDING_MESSAGES, type SegmentCode } from './pending-lang.js'

interface DispatchCase {
  name: string
  table: Record<string, unknown> & { id: string }
  entry_inputs: Record<string, string | null>
  output: string
  statement_features: string[]
  expected: Record<string, unknown>
}
interface NumberingCase {
  name: string
  processes: { id: string; after?: string }[]
  entries: { process: string; activity: string }[]
  expected_numbers?: number[]
  expected_error?: string
}

const read = (name: string) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8')) as unknown
const VECTORS = read('dispatch_vectors.json') as {
  cases: DispatchCase[]
  numbering: NumberingCase[]
}

function resolve(c: DispatchCase): Record<string, unknown> {
  let table
  try {
    table = decodeTableFile(stringify(c.table), `tables/${c.table.id}.yaml`)
  } catch (e) {
    return { kind: 'error', code: (e as { code?: string }).code ?? 'decode' }
  }
  const output: OutputContext = {
    key: c.output,
    strategy: c.output,
    capabilities: new Set(c.statement_features),
    options: {},
  }
  return expectedOf(resolveEntry(table, c.entry_inputs, output, parseTableCell, { where: c.name }))
}

describe('dispatch_vectors.json: resolution (C8)', () => {
  it.each(VECTORS.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    expect(resolve(c)).toEqual(c.expected)
  })
})

describe('dispatch_vectors.json: numbering (C2)', () => {
  it.each(VECTORS.numbering.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const { problems } = customProcessNumbers(c.processes)
    let got: Record<string, unknown>
    if (problems.length > 0) got = { expected_error: 'E_SEGMENT_PROCESS' }
    else {
      const numbered = numberSegments(c.entries, { activities: {}, processes: c.processes })
      const problem = numbered.find((s) => s.problem !== undefined)
      got = problem
        ? { expected_error: 'E_SEGMENT_PROCESS' }
        : numbered.some((s) => s.number === undefined)
          ? { expected_error: 'E_SEGMENT_PROCESS_FULL' }
          : { expected_numbers: numbered.map((s) => s.number) }
    }
    const expected = Object.fromEntries(Object.entries(c).filter(([k]) => k.startsWith('expected')))
    expect(got).toEqual(expected)
  })
})

describe('pending messages: tricc message_cases (C15)', () => {
  const { message_cases } = read('message_cases.json') as {
    message_cases: {
      code: string
      surface: 'editor' | 'export'
      values: Record<string, string | number>
      rendered: string
    }[]
  }
  it('has a message for every code the cases name', () => {
    expect(new Set(message_cases.map((c) => c.code))).toEqual(
      new Set(Object.keys(PENDING_MESSAGES)),
    )
  })
  it.each(message_cases.map((c, i) => [`${c.code} ${c.surface} ${i}`, c] as const))(
    '%s',
    (_n, c) => {
      expect(pendingMessage(c.code as SegmentCode, c.values, c.surface)).toBe(c.rendered)
    },
  )
})
