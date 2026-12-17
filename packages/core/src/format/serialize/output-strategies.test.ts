import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { sampleProject } from '../__fixtures__.js'
import { projectFromDoc, projectToDoc } from '../../document/codec.js'
import { ProjectDocument } from '../../document/doc.js'
import type { Project } from '../../model/types.js'
import { readProject, writeProject } from './index.js'

/** `tricc.yaml` `output_strategies` / `outputs` (feature/20261217-output-strategies.md §1.1). */
const OUTPUTS: Project['outputs'] = {
  opensrp: { app_id: ['bkm', 'cdss'], custom: { nested: true } },
  cht: { interventions: ['community'] },
  acme: {},
}

const triccYaml = (project: Project) => String(writeProject(project)['tricc.yaml'])

describe('tricc.yaml output_strategies and outputs', () => {
  it.each<[string, string[] | undefined]>([
    ['absent', undefined],
    ['empty', []],
    ['several', ['OpenSRPStrategy', 'XLSFormCHTStrategy']],
    ['an unknown name', ['XLSFormCHTStrategy', 'AcmeStrategy']],
  ])('output_strategies %s survives a load and save byte for byte', (_name, names) => {
    const project: Project = { ...sampleProject(), outputs: OUTPUTS }
    if (names) project.outputStrategies = names
    else delete project.outputStrategies
    const text = triccYaml(project)
    if (names === undefined) expect(text).not.toContain('output_strategies')
    if (names?.length === 0) expect(text).toContain('output_strategies: []\n')
    const read = readProject(writeProject(project)).project
    expect(read.outputStrategies).toEqual(names)
    expect(read.outputs).toEqual(OUTPUTS)
    expect(triccYaml(read)).toBe(text)
    const doc = new Y.Doc()
    projectToDoc(read, doc)
    const back = projectFromDoc(doc)
    expect(back.outputStrategies).toEqual(names)
    expect(triccYaml(back)).toBe(text)
  })

  it('outputs is written only when the project has it; an empty block reads as {}', () => {
    expect(triccYaml(sampleProject())).not.toContain('outputs')
    const files = writeProject(sampleProject())
    files['tricc.yaml'] = `${String(files['tricc.yaml'])}outputs:\n  opensrp:\n`
    expect(readProject(files).project.outputs).toEqual({ opensrp: {} })
  })

  it('is set and cleared through the document', () => {
    const pd = ProjectDocument.fromProject(sampleProject())
    pd.transact((tx) => {
      tx.setOutputStrategies([])
      tx.setOutputs({ fhir: { interventions: ['a'] } })
    })
    expect(pd.snapshot().outputStrategies).toEqual([])
    expect(pd.snapshot().outputs).toEqual({ fhir: { interventions: ['a'] } })
    pd.transact((tx) => {
      tx.setOutputStrategies(undefined)
      tx.setOutputs(undefined)
    })
    expect(pd.snapshot().outputStrategies).toBeUndefined()
    expect(pd.snapshot().outputs).toBeUndefined()
  })
})
