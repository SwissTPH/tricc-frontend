import { beforeEach, describe, expect, it } from 'vitest'
import {
  PENDING_PREFIX,
  type PendingPersonInput,
  type ProjectSharing,
  type SharedPerson,
  type SharingPort,
  type SharingRole,
} from '../ports/sharing.js'

function withoutScope(p: SharedPerson & { scope?: unknown }): SharedPerson {
  const { scope: _scope, ...person } = p
  return person
}

/**
 * An in-memory `SharingPort` for tests and demos: one project, its members, its organisation's
 * other members, and pending people. The caller may share and validate.
 */
export class MemorySharing implements SharingPort {
  orgAccess: SharingRole | null = null
  readonly members = new Map<string, SharedPerson>()
  readonly directory = new Map<string, SharedPerson>()
  readonly pendingPeople = new Map<string, SharedPerson & { scope: 'project' | 'organisation' }>()
  private next = 1

  constructor(
    readonly projectId: string,
    seed: {
      organisation?: { id: string; name: string }
      members?: { id: string; name: string; role: SharingRole; email?: string }[]
      directory?: { id: string; name: string; email?: string }[]
      /** The caller's organisations (the Organisation owner picker). */
      organisations?: { id: string; name: string }[]
    } = {},
  ) {
    this.organisation = seed.organisation
    this.ownOrganisations = seed.organisations ?? (seed.organisation ? [seed.organisation] : [])
    for (const m of seed.members ?? []) this.members.set(m.id, { ...m, source: 'member' })
    for (const d of seed.directory ?? []) this.directory.set(d.id, { ...d, source: 'directory' })
  }

  organisation: { id: string; name: string } | undefined
  readonly ownOrganisations: { id: string; name: string }[]

  private check(projectId: string) {
    if (projectId !== this.projectId) throw new Error('That project is not available.')
  }

  async get(projectId: string): Promise<ProjectSharing> {
    this.check(projectId)
    return {
      ...(this.organisation ? { organisation: this.organisation } : {}),
      orgAccess: this.orgAccess,
      members: [...this.members.values()],
      pending: [...this.pendingPeople.values()].map(withoutScope),
      canShare: true,
      canValidateOrg: this.organisation !== undefined,
    }
  }

  async people(projectId: string, q: string): Promise<SharedPerson[]> {
    this.check(projectId)
    const query = q.trim().toLowerCase()
    const match = (p: SharedPerson) =>
      !query ||
      p.name.toLowerCase().includes(query) ||
      (p.email ?? '').toLowerCase().startsWith(query)
    const own = [
      ...this.members.values(),
      ...[...this.pendingPeople.values()].map(withoutScope),
    ].filter(match)
    const others = query.length >= 2 ? [...this.directory.values()].filter(match).slice(0, 20) : []
    return [...own, ...others]
  }

  async addPending(projectId: string, person: PendingPersonInput): Promise<SharedPerson> {
    this.check(projectId)
    if (person.scope === 'organisation' && !this.organisation)
      throw new Error('This project has no organisation.')
    const id = `${PENDING_PREFIX}${this.next++}`
    const added = {
      id,
      name: person.name.trim(),
      email: person.email.trim().toLowerCase(),
      role: person.role,
      source: 'pending' as const,
      scope: person.scope,
    }
    this.pendingPeople.set(id, added)
    return withoutScope(added)
  }

  async validate(pendingId: string): Promise<{ url: string }> {
    if (!this.pendingPeople.has(pendingId)) throw new Error('No such pending person.')
    return { url: `https://example.org/invite/${encodeURIComponent(pendingId)}` }
  }

  async refuse(pendingId: string): Promise<void> {
    if (!this.pendingPeople.delete(pendingId)) throw new Error('No such pending person.')
  }

  async setOrgAccess(projectId: string, role: SharingRole | null): Promise<void> {
    this.check(projectId)
    if (!this.organisation) throw new Error('This project has no organisation.')
    if (role === 'owner') throw new Error('An organisation cannot be owner.')
    this.orgAccess = role
  }

  async setRole(projectId: string, userId: string, role: SharingRole): Promise<void> {
    this.check(projectId)
    const member = this.members.get(userId)
    if (!member) throw new Error('That person is not on the project.')
    this.members.set(userId, { ...member, role })
  }

  async remove(projectId: string, userId: string): Promise<void> {
    this.check(projectId)
    const owners = [...this.members.values()].filter((m) => m.role === 'owner')
    if (owners.length === 1 && owners[0]!.id === userId)
      throw new Error('The last owner cannot be removed.')
    this.members.delete(userId)
  }

  async organisations(projectId: string): Promise<{ id: string; name: string }[]> {
    this.check(projectId)
    return [...this.ownOrganisations]
  }

  async setOrganisation(projectId: string, organisationId: string | null): Promise<void> {
    this.check(projectId)
    if (organisationId === null) {
      this.organisation = undefined
      this.orgAccess = null
      return
    }
    const org = this.ownOrganisations.find((o) => o.id === organisationId)
    if (!org) throw new Error('You are not a member of that organisation.')
    if (this.organisation?.id !== org.id) this.orgAccess = null
    this.organisation = org
  }
}

export interface SharingHarness {
  name: string
  /**
   * A fresh port and an organisation project the caller owns, with at least one other member
   * (`memberId`) and one organisation member without access whose name starts with `directoryQuery`.
   */
  create(): Promise<{
    port: SharingPort
    projectId: string
    memberId: string
    directoryQuery: string
    dispose?: () => Promise<void>
  }>
}

export function testSharingPort(harness: SharingHarness): void {
  describe(`SharingPort conformance: ${harness.name}`, () => {
    let port: SharingPort
    let projectId: string
    let memberId: string
    let directoryQuery: string
    let dispose: (() => Promise<void>) | undefined

    beforeEach(async () => {
      if (dispose) await dispose()
      const made = await harness.create()
      ;({ port, projectId, memberId, directoryQuery } = made)
      dispose = made.dispose
    })

    it('lists the people with access, with their roles', async () => {
      const sharing = await port.get(projectId)
      expect(sharing.canShare).toBe(true)
      const member = sharing.members.find((m) => m.id === memberId)
      expect(member?.role).toBeDefined()
    })

    it('offers the project people first, then the organisation directory', async () => {
      const all = await port.people(projectId, '')
      expect(all.some((p) => p.id === memberId)).toBe(true)
      expect(all.every((p) => p.source !== 'directory')).toBe(true)
      const found = await port.people(projectId, directoryQuery)
      expect(found.some((p) => p.source === 'directory')).toBe(true)
    })

    it('adds a pending person who can be named at once', async () => {
      const person = await port.addPending(projectId, {
        name: 'Ext Person',
        email: 'ext@example.org',
        role: 'reviewer',
        scope: 'project',
      })
      expect(person.id.startsWith(PENDING_PREFIX)).toBe(true)
      expect(person.source).toBe('pending')
      expect((await port.get(projectId)).pending.map((p) => p.id)).toContain(person.id)
      expect((await port.people(projectId, 'Ext')).map((p) => p.id)).toContain(person.id)
    })

    it('validates a pending person into an invitation link, or refuses them', async () => {
      const a = await port.addPending(projectId, {
        name: 'A',
        email: 'a@example.org',
        role: 'viewer',
        scope: 'project',
      })
      expect((await port.validate(a.id)).url).toMatch(/^https?:\/\//)
      const b = await port.addPending(projectId, {
        name: 'B',
        email: 'b@example.org',
        role: 'viewer',
        scope: 'project',
      })
      await port.refuse(b.id)
      expect((await port.get(projectId)).pending.map((p) => p.id)).not.toContain(b.id)
    })

    it('changes a role, the organisation access, and removes someone', async () => {
      await port.setRole(projectId, memberId, 'contributor')
      expect((await port.get(projectId)).members.find((m) => m.id === memberId)?.role).toBe(
        'contributor',
      )
      await port.setOrgAccess(projectId, 'reviewer')
      expect((await port.get(projectId)).orgAccess).toBe('reviewer')
      await port.setOrgAccess(projectId, null)
      expect((await port.get(projectId)).orgAccess).toBeNull()
      await port.remove(projectId, memberId)
      expect((await port.get(projectId)).members.some((m) => m.id === memberId)).toBe(false)
    })
  })
}
