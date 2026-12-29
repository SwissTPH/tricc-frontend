import { describe, expect, it } from 'vitest'
import * as Y from 'yjs'
import { decodeNode, encodeNode } from './codec.js'
import { nodeFromY, nodeToY } from '../document/codec.js'
import type { TriccNode } from '../model/types.js'

/** feature/20261229-answers-dialog.md §1.1: an answer shows a flavour of its concept. */
const select: TriccNode = {
  id: 's',
  type: 'select_one',
  name: 'test',
  options: [
    { id: 'o1', name: 'malaria', flavour: 'short' },
    { id: 'o2', name: 'urine' },
  ],
}

describe("an answer's flavour", () => {
  it('is written as flavour on the answer and read back', () => {
    const yaml = encodeNode(select, 'en')
    const options = yaml['options'] as Record<string, unknown>[]
    expect(options[0]).toMatchObject({ id: 'o1', flavour: 'short' })
    expect(options[1]).not.toHaveProperty('flavour')
    expect(decodeNode(yaml as never, 'en').options).toEqual(select.options)
  })

  it('survives the shared document', () => {
    const doc = new Y.Doc()
    const m = nodeToY(select)
    doc.getMap('x').set('n', m)
    expect(nodeFromY(m).options).toEqual(select.options)
  })
})
