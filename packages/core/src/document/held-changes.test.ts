import { describe, expect, it, vi } from 'vitest'
import {
  ChangeHeldError,
  isChangeHeld,
  ProjectDocument,
  REVIEW_CAPABILITIES,
  branchCapabilities,
  capabilitiesFor,
  type CapabilitySet,
} from '../index.js'
import { ALL_CAPABILITIES } from './doc.js'
import { sampleProject } from '../format/__fixtures__.js'

/**
 * Held changes and edit modes (feature/20261223-offline-building-blocks.md §1 B, C): the host
 * holds a change back until the author says how to work, and the three modes shape what the
 * guideline and a proposal's branch allow.
 */

const rename = (doc: ProjectDocument) =>
  doc.transact((tx) => tx.setActivityName('triage-danger-signs', 'held_name'))

describe('hold', () => {
  it('applies nothing, tells the listeners and throws ChangeHeldError', () => {
    let held = true
    const doc = ProjectDocument.fromProject(sampleProject(), { hold: () => held })
    const before = doc.encodeState()
    const version = doc.getVersion()
    const listener = vi.fn()
    const off = doc.onHeld(listener)

    let caught: unknown
    try {
      rename(doc)
    } catch (e) {
      caught = e
    }
    expect(caught).toBeInstanceOf(ChangeHeldError)
    expect(isChangeHeld(caught)).toBe(true)
    expect(listener).toHaveBeenCalledTimes(1)
    expect(doc.encodeState()).toEqual(before)
    expect(doc.getVersion()).toBe(version)
    expect(doc.snapshot().activities['triage-danger-signs']?.name).not.toBe('held_name')

    held = false
    rename(doc)
    expect(doc.snapshot().activities['triage-danger-signs']?.name).toBe('held_name')
    expect(listener).toHaveBeenCalledTimes(1)
    off()
  })

  it('never runs the change function while held', () => {
    const doc = ProjectDocument.fromProject(sampleProject(), { hold: () => true })
    const fn = vi.fn()
    expect(() => doc.transact(fn)).toThrow(ChangeHeldError)
    expect(fn).not.toHaveBeenCalled()
  })

  it('is checked after the capability: a refused change is still a CapabilityError', () => {
    const doc = ProjectDocument.fromProject(sampleProject(), {
      capabilities: () => REVIEW_CAPABILITIES,
      hold: () => true,
    })
    const listener = vi.fn()
    doc.onHeld(listener)
    expect(() => rename(doc)).toThrow(/project\.write/)
    expect(listener).not.toHaveBeenCalled()
  })

  it('holds undo and redo too', () => {
    let held = false
    const doc = ProjectDocument.fromProject(sampleProject(), { hold: () => held })
    rename(doc)
    held = true
    expect(() => doc.undo.undo()).toThrow(ChangeHeldError)
    expect(doc.snapshot().activities['triage-danger-signs']?.name).toBe('held_name')
    held = false
    doc.undo.undo()
    expect(doc.snapshot().activities['triage-danger-signs']?.name).not.toBe('held_name')
  })

  it('leaves can() alone, so controls stay enabled', () => {
    const doc = ProjectDocument.fromProject(sampleProject(), { hold: () => true })
    expect(doc.can('project.write')).toBe(true)
  })

  it('unsubscribes', () => {
    const doc = ProjectDocument.fromProject(sampleProject(), { hold: () => true })
    const listener = vi.fn()
    doc.onHeld(listener)()
    expect(() => rename(doc)).toThrow(ChangeHeldError)
    expect(listener).not.toHaveBeenCalled()
  })
})

describe('capabilitiesFor', () => {
  const editor = ALL_CAPABILITIES
  const contributor = new Set([...REVIEW_CAPABILITIES, 'proposal.write']) as CapabilitySet

  it('live: as given', () => {
    expect(capabilitiesFor('live', editor)).toBe(editor)
  })

  it('proposal: no direct write on the guideline, proposal.write kept', () => {
    const caps = capabilitiesFor('proposal', editor)
    expect(caps.has('project.write')).toBe(false)
    expect(caps.has('terminology.write')).toBe(false)
    expect(caps.has('settings.write')).toBe(false)
    expect(caps.has('proposal.write')).toBe(true)
    expect(caps.has('project.read')).toBe(true)
    expect(caps.has('comment.write')).toBe(true)
  })

  it('read: what a reviewer has, never more than given', () => {
    expect([...capabilitiesFor('read', editor)].sort()).toEqual([...REVIEW_CAPABILITIES].sort())
    const viewer = new Set(['project.read', 'terminology.read']) as CapabilitySet
    expect([...capabilitiesFor('read', viewer)].sort()).toEqual([
      'project.read',
      'terminology.read',
    ])
  })

  it('in proposal mode a branch is editable and the guideline is not', () => {
    for (const given of [editor, contributor]) {
      const caps = capabilitiesFor('proposal', given)
      const guideline = ProjectDocument.fromProject(sampleProject(), { capabilities: () => caps })
      const branch = ProjectDocument.fromProject(sampleProject(), {
        capabilities: () => branchCapabilities(caps),
      })
      expect(() => rename(guideline)).toThrow(/project\.write/)
      rename(branch)
      expect(branch.snapshot().activities['triage-danger-signs']?.name).toBe('held_name')
    }
  })

  it('without proposal.write, proposal mode leaves nothing to write', () => {
    const viewer = new Set(['project.read', 'project.write']) as CapabilitySet
    const caps = capabilitiesFor('proposal', viewer)
    expect(caps.has('project.write')).toBe(false)
    expect(branchCapabilities(caps).has('project.write')).toBe(false)
  })
})
