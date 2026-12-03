import { describe, expect, it } from 'vitest'
import { CapabilityError } from '../index.js'
import { ProjectDocument } from './doc.js'
import { sampleProject } from '../format/__fixtures__.js'
import type { Person } from '../model/types.js'

const alice: Person = { id: 'alice', name: 'Alice Martin' }
const bob: Person = { id: 'bob', name: 'Bob' }
const at = '2026-10-27T14:00:00Z'

describe('CapabilityError (#84)', () => {
  it('a moderation refusal is an instance of the exported CapabilityError', () => {
    const doc = ProjectDocument.fromProject(sampleProject())
    const id = doc.discuss({ by: alice, at, canModerate: false }, (tx) =>
      tx.start(
        { kind: 'node', activityId: 'triage-danger-signs', nodeId: 'n-weight' },
        'weight',
        'Check',
      ),
    )
    const commentId = doc.snapshot().discussions![id]!.comments[0]!.id
    let caught: unknown
    try {
      doc.discuss({ by: bob, at, canModerate: false }, (tx) => tx.edit(id, commentId, 'changed'))
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(Error)
    expect((caught as Error).name).toBe('CapabilityError')
    expect(caught).toBeInstanceOf(CapabilityError)
    expect((caught as CapabilityError).required).toBe('comment.moderate')
  })
})
