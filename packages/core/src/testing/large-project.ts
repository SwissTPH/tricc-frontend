import type { ProjectFiles } from '../format/serialize/index.js'

/** How large `largeProjectFiles` makes each part of the project. */
export interface LargeProjectSize {
  /** Pages under `activities/`, chained by `goto`. */
  activities: number
  /** Integer questions per page. */
  questions: number
  /** Concepts in the one code system. */
  concepts: number
  /** CQL functions in the library. */
  functions: number
  /** CQL retrieval definitions in the library. */
  retrievals: number
  /** Decision tables. */
  tables: number
  /** Parameterised blocks, each calling the one before. */
  chain: number
}

/** The default size: about the largest real project (feature/20260825-terminology.md §3). */
export const LARGE_PROJECT_SIZE: LargeProjectSize = {
  activities: 150,
  questions: 12,
  concepts: 5000,
  functions: 150,
  retrievals: 100,
  tables: 40,
  chain: 8,
}

/**
 * The files of a project with the shape of a large guideline: many pages, a big dictionary, a
 * logic library with functions and retrievals, decision tables and a chain of parameterised
 * blocks (each calls the one before and inherits its `dose`, so a rename bubbles through all).
 * `scripts/bench-rescans.mjs` measures on it (fix/20261204-project-rescans.md); tests can read
 * it with `readProject` for a large project of their own.
 */
export function largeProjectFiles(size: Partial<LargeProjectSize> = {}): ProjectFiles {
  const s: LargeProjectSize = { ...LARGE_PROJECT_SIZE, ...size }
  const files: ProjectFiles = {}
  const ids = Array.from({ length: s.activities }, (_, i) => `page-${i}`)
  const blocks = Array.from({ length: s.chain }, (_, i) => `blk-${i}`)
  const concepts: object[] = []
  for (let i = 0; i < s.concepts; i++) {
    concepts.push({
      code: `c_${i}`,
      display: `Clinical concept number ${i}`,
      designation: [{ language: 'fr', value: `Concept clinique ${i}` }],
      definition: `Definition of concept ${i}, used by the benchmark.`,
      property: [{ code: 'dataType', valueCode: 'integer' }],
    })
  }
  files['terminology/synth.codesystem.json'] = JSON.stringify(
    {
      resourceType: 'CodeSystem',
      id: 'synth',
      name: 'synth',
      url: 'http://example.org/fhir/CodeSystem/synth',
      status: 'draft',
      content: 'complete',
      concept: concepts,
    },
    null,
    2,
  )
  const cql = [`library Synth version '1.0'`, '']
  for (let i = 0; i < s.functions; i++) {
    cql.push(
      '/*',
      `@description: Function ${i} of the benchmark`,
      '@retrieve: false',
      '*/',
      `define function F${i}(x Integer) returns Integer:`,
      `  x + ${i}`,
      '',
    )
  }
  for (let i = 0; i < s.retrievals; i++) {
    cql.push(
      '/*',
      '@retrieval.context: history',
      '@retrieval.function: Latest',
      `@retrieval.reads: c_${i}`,
      '@retrieval.period: P30D',
      '*/',
      `define "#r_${i}":`,
      `  ValueAsInteger(First(("HistoryObservations") O where ObservationHasCode(O, 'c_${i}') sort by (effective as FHIR.dateTime).value desc)).value)`,
      '',
    )
  }
  files['libraries/synth.cql'] = cql.join('\n')
  for (let t = 0; t < s.tables; t++) {
    files[`tables/t_${t}.yaml`] = [
      `id: t_${t}`,
      `title: Table ${t}`,
      'hit_policy: first',
      'inputs:',
      `  - {name: v, concept: c_${t}, type: integer}`,
      'outputs:',
      '  - {name: band, type: string}',
      'rules:',
      '  - [">= 60", "high"]',
      '  - ["< 60", "low"]',
      '',
    ].join('\n')
  }
  // A chain of parameterised blocks: blk-0 declares `dose`; every other block calls the one
  // before without setting it, so it inherits the parameter (a rename bubbles through all).
  blocks.forEach((id, b) => {
    const lines = [`id: ${id}`, `name: ${id.replace('-', '_')}`, `title: Block ${b}`]
    if (b === 0) lines.push('params:', '  - {name: dose, type: number, default: 1}')
    lines.push(
      'nodes:',
      `  - {id: ${id}-s, type: block_start}`,
      `  - {id: ${id}-n, type: note, name: ${id.replace('-', '_')}_note, label: "Dose {{dose}}"}`,
    )
    if (b > 0) lines.push(`  - {id: ${id}-call, type: block, link: blk-${b - 1}}`)
    lines.push(`  - {id: ${id}-e, type: activity_end}`, 'edges:')
    lines.push(`  - {id: ${id}-e1, source: ${id}-s, target: ${id}-n}`)
    if (b > 0) {
      lines.push(`  - {id: ${id}-e2, source: ${id}-n, target: ${id}-call}`)
      lines.push(`  - {id: ${id}-e3, source: ${id}-call, target: ${id}-e}`)
    } else lines.push(`  - {id: ${id}-e2, source: ${id}-n, target: ${id}-e}`)
    files[`blocks/${id}.block.yaml`] = lines.join('\n') + '\n'
  })
  ids.forEach((id, a) => {
    const nodes = [
      `  - {id: ${id}-s, type: activity_start, name: ${id.replace('-', '_')}, label: Page ${a}}`,
    ]
    const chain = [`${id}-s`]
    for (let q = 0; q < s.questions; q++) {
      const c = (a * s.questions + q) % s.concepts
      nodes.push(
        `  - {id: ${id}-q${q}, type: integer, name: c_${c}, label: "Question ${q} of page ${a}"}`,
      )
      chain.push(`${id}-q${q}`)
    }
    const f = a % Math.max(1, s.functions)
    const r = a % Math.max(1, s.retrievals)
    nodes.push(
      `  - {id: ${id}-calc, type: calculate, name: calc_${a}, label: Calc ${a}, calculate: 'F${f}("c_${(a * s.questions) % s.concepts}") + "#r_${r}"'}`,
      `  - {id: ${id}-note, type: note, name: note_${a}, label: "Result \${calc_${a}}"}`,
      `  - {id: ${id}-blk, type: block, link: blk-${s.chain - 1}}`,
    )
    chain.push(`${id}-calc`, `${id}-note`, `${id}-blk`)
    if (a + 1 < s.activities) {
      nodes.push(`  - {id: ${id}-go, type: goto, link: page-${a + 1}}`)
      chain.push(`${id}-go`)
    }
    nodes.push(`  - {id: ${id}-e, type: activity_end, name: ${id.replace('-', '_')}_end}`)
    chain.push(`${id}-e`)
    const edges = chain
      .slice(1)
      .map((t, i) => `  - {id: ${id}-x${i}, source: ${chain[i]}, target: ${t}}`)
    files[`activities/${id}.activity.yaml`] = [
      `id: ${id}`,
      `title: Page ${a}`,
      'process: main',
      'nodes:',
      ...nodes,
      'edges:',
      ...edges,
      '',
    ].join('\n')
  })
  files['tricc.yaml'] = [
    'title: Synthetic large project (bench-rescans)',
    'input_strategy: YamlStrategy',
    'output_strategies:',
    '  - XLSFormStrategy',
    'terminology:',
    '  - terminology/*.codesystem.json',
    'libraries:',
    '  - libraries/*.cql',
    'decision_tables:',
    '  - tables/*.yaml',
    'blocks:',
    ...blocks.map((id) => `  - {id: ${id}, path: blocks/${id}.block.yaml}`),
    'interventions:',
    '  - id: main',
    '    name: main',
    '    title: Main',
    '    activity:',
    ...ids.map((id) => `      - activities/${id}.activity.yaml`),
    '',
  ].join('\n')
  return files
}
