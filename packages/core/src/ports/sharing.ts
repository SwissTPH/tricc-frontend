/**
 * Sharing: who has access to a project, and the people a discussion can name.
 *
 * Hosted only. The platform implements it over its API
 * (tricc_platform feature/20261216-organisations-sharing.md §5, §6); the local app has none,
 * and every screen that uses it is hidden without it.
 */

export const SHARING_ROLES = ['viewer', 'reviewer', 'contributor', 'editor', 'owner'] as const
export type SharingRole = (typeof SHARING_ROLES)[number]

/** The roles an organisation can give all its members on a project: never owner. */
export const ORG_ACCESS_ROLES = ['viewer', 'reviewer', 'contributor', 'editor'] as const

export const SHARING_ROLE_LABELS: Record<SharingRole, string> = {
  viewer: 'Viewer',
  reviewer: 'Reviewer',
  contributor: 'Contributor',
  editor: 'Editor',
  owner: 'Owner',
}

/** The id prefix of a pending external person: `pending:<uuid>`. */
export const PENDING_PREFIX = 'pending:'

export function isPendingId(id: string): boolean {
  return id.startsWith(PENDING_PREFIX)
}

export interface SharedPerson {
  /** A user id, or `pending:<uuid>` for a pending external person. */
  id: string
  name: string
  /** Only when the caller may share the project. */
  email?: string
  role?: SharingRole
  /** `directory`: a member of the project's organisation who has no access yet. */
  source: 'member' | 'organisation' | 'pending' | 'directory'
}

export interface ProjectSharing {
  organisation?: { id: string; name: string }
  /** The role every member of the organisation has; null when it is not shared with them. */
  orgAccess: SharingRole | null
  members: SharedPerson[]
  pending: SharedPerson[]
  /** `project.share`: may change roles, remove people and validate project-scope pending people. */
  canShare: boolean
  /** An organisation admin: may validate organisation-scope pending people. */
  canValidateOrg: boolean
}

export interface PendingPersonInput {
  name: string
  email: string
  role: SharingRole
  scope: 'project' | 'organisation'
}

export interface SharingPort {
  get(projectId: string): Promise<ProjectSharing>
  /** The picker: the project's people first, then the organisation's other members. */
  people(projectId: string, q: string): Promise<SharedPerson[]>
  /** Name someone who is not on the project. No email is sent until it is validated. */
  addPending(projectId: string, person: PendingPersonInput): Promise<SharedPerson>
  /** Returns the invitation link to send. */
  validate(pendingId: string): Promise<{ url: string }>
  refuse(pendingId: string): Promise<void>
  setOrgAccess(projectId: string, role: SharingRole | null): Promise<void>
  setRole(projectId: string, userId: string, role: SharingRole): Promise<void>
  remove(projectId: string, userId: string): Promise<void>
  /**
   * The organisations the caller can give the project to: their own. Optional: a host without
   * organisations leaves it out, and the Organisation owner picker is not shown.
   */
  organisations?(projectId: string): Promise<{ id: string; name: string }[]>
  /** Give the project to an organisation, or to none (`null`: personal). The server checks who may. */
  setOrganisation?(projectId: string, organisationId: string | null): Promise<void>
}
