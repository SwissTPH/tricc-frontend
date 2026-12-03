import { describe, expect, it } from 'vitest'
import type { Anchor } from '../model/types.js'
import { anchorFromParam, anchorToParam } from './anchor.js'

const anchors: Anchor[] = [
  { kind: 'project' },
  { kind: 'intervention', interventionId: 'iv' },
  { kind: 'activity', activityId: 'triage' },
  { kind: 'node', activityId: 'triage', nodeId: 'n-weight' },
  { kind: 'edge', activityId: 'triage', edgeId: 'e1' },
  { kind: 'group', activityId: 'triage', groupId: 'g1' },
  { kind: 'comment', activityId: 'triage', commentId: 'note' },
  { kind: 'image', imageId: 'logo' },
  { kind: 'concept', system: 'local', code: 'weight' },
  // Every FHIR CodeSystem url has slashes (#87).
  { kind: 'concept', system: 'http://example.org/fhir/CodeSystem/tricc', code: 'weight' },
  // FHIR codes may hold a slash or a space too.
  { kind: 'concept', system: 'http://x/cs', code: 'a/b c' },
]

describe('anchorToParam / anchorFromParam (#87)', () => {
  it.each(anchors.map((a) => [anchorToParam(a), a] as const))('round-trips %s', (_, anchor) => {
    expect(anchorFromParam(anchorToParam(anchor))).toEqual(anchor)
  })
})

describe('anchorFromParam with a malformed part (#87)', () => {
  it('returns undefined instead of throwing', () => {
    expect(anchorFromParam('concept:%E0/a')).toBeUndefined()
  })

  it('reads the slash-free form as before', () => {
    expect(anchorFromParam('node:weight_check/n-weight')).toEqual({
      kind: 'node',
      activityId: 'weight_check',
      nodeId: 'n-weight',
    })
  })
})
