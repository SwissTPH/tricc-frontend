import { useEffect, useState, type ReactNode } from 'react'
import {
  ORG_ACCESS_ROLES,
  SHARING_ROLES,
  SHARING_ROLE_LABELS,
  type ProjectSharing,
  type SharingRole,
} from '@tricc/core'
import { useMainProject, useRuntime } from '../runtime/context.js'
import { Button } from '../components/ui/button.js'
import { errorMessage } from '../lib/error-message.js'

/**
 * Sharing, in Project settings: the organisation that owns the project, the organisation-wide
 * role, the people with access, and the
 * pending people waiting for validation (tricc_platform feature/20261216-organisations-sharing.md
 * §6). Rendered only when the runtime has a sharing port (the platform); read-only without
 * `project.share`. `action` is the host's invite command, shown beside "People with access".
 */
export function SharingSettings({ action }: { action?: ReactNode } = {}) {
  const runtime = useRuntime()
  const project = useMainProject()
  const sharing = runtime.sharing
  const projectId = project.ref.id
  const [state, setState] = useState<ProjectSharing | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [links, setLinks] = useState<Record<string, string>>({})
  const [orgs, setOrgs] = useState<{ id: string; name: string }[] | undefined>(undefined)

  const [version, setVersion] = useState(0)

  useEffect(() => {
    if (!sharing) return
    let live = true
    sharing.get(projectId).then(
      (value) => live && setState(value),
      (e: unknown) => live && setError(errorMessage(e)),
    )
    return () => {
      live = false
    }
  }, [sharing, projectId, version])

  // The Organisation owner picker offers the caller's organisations.
  useEffect(() => {
    if (!sharing?.organisations || !sharing.setOrganisation) return
    let live = true
    sharing.organisations(projectId).then(
      (value) => live && setOrgs(value),
      () => live && setOrgs([]),
    )
    return () => {
      live = false
    }
  }, [sharing, projectId])

  if (!sharing) return null
  const setOrganisation = sharing.setOrganisation?.bind(sharing)

  const run = async (fn: () => Promise<unknown>) => {
    setError(undefined)
    try {
      await fn()
      setVersion((v) => v + 1)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  // The server checks the scope: an owner validates project-scope people, an organisation
  // admin organisation-scope ones.
  const canValidate = Boolean(state?.canShare || state?.canValidateOrg)

  return (
    <section className="tricc-sharing" data-testid="sharing-settings" aria-label="Sharing">
      <h3>Sharing</h3>
      {!state && !error && <p>Loading…</p>}
      {error && <p role="alert">{error}</p>}
      {state && (
        <>
          {orgs && setOrganisation && (
            <>
              <label htmlFor="sharing-org-owner">Organisation owner</label>
              <select
                id="sharing-org-owner"
                data-testid="sharing-org-owner"
                value={state.organisation?.id ?? ''}
                disabled={!state.canShare}
                onChange={(e) => {
                  const id = e.target.value || null
                  const org = id
                    ? orgOptions(orgs, state.organisation).find((o) => o.id === id)
                    : undefined
                  void run(async () => {
                    await setOrganisation(projectId, id)
                    // tricc.yaml says the same as the platform, for exports and the local app.
                    if (project.document.can('project.write'))
                      project.document.transact((tx) =>
                        tx.setProjectOwner(org ? { id: org.id, name: org.name } : undefined),
                      )
                  })
                }}
              >
                <option value="">None (personal)</option>
                {orgOptions(orgs, state.organisation).map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </>
          )}
          {state.organisation && (
            <>
              <label htmlFor="sharing-org-access">All members of {state.organisation.name}</label>
              <select
                id="sharing-org-access"
                data-testid="sharing-org-access"
                value={state.orgAccess ?? ''}
                disabled={!state.canShare}
                onChange={(e) =>
                  void run(() =>
                    sharing.setOrgAccess(projectId, (e.target.value || null) as SharingRole | null),
                  )
                }
              >
                <option value="">Not shared</option>
                {ORG_ACCESS_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {SHARING_ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
            </>
          )}
          <div className="tricc-sharing__heading">
            <h4>People with access</h4>
            {action}
          </div>
          <ul className="tricc-sharing__people" data-testid="sharing-members">
            {state.members.map((person) => (
              <li key={person.id} data-testid="sharing-member">
                <span>
                  {person.name}
                  {person.email && <small> {person.email}</small>}
                  {person.source === 'organisation' && <small> (organisation)</small>}
                </span>
                {state.canShare && person.source === 'member' ? (
                  <>
                    <select
                      aria-label={`Role of ${person.name}`}
                      data-testid="sharing-member-role"
                      value={person.role ?? 'viewer'}
                      onChange={(e) =>
                        void run(() =>
                          sharing.setRole(projectId, person.id, e.target.value as SharingRole),
                        )
                      }
                    >
                      {SHARING_ROLES.map((r) => (
                        <option key={r} value={r}>
                          {SHARING_ROLE_LABELS[r]}
                        </option>
                      ))}
                    </select>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      data-testid="sharing-member-remove"
                      onClick={() => void run(() => sharing.remove(projectId, person.id))}
                    >
                      Remove
                    </Button>
                  </>
                ) : (
                  <small>{person.role ? SHARING_ROLE_LABELS[person.role] : ''}</small>
                )}
              </li>
            ))}
          </ul>
          {state.pending.length > 0 && (
            <>
              <h4>Waiting for validation</h4>
              <ul className="tricc-sharing__people" data-testid="sharing-pending">
                {state.pending.map((person) => (
                  <li key={person.id} data-testid="sharing-pending-person">
                    <span>
                      {person.name}
                      {person.email && <small> {person.email}</small>}
                      {person.role && <small> · {SHARING_ROLE_LABELS[person.role]}</small>}
                    </span>
                    {links[person.id] ? (
                      <span className="tricc-sharing__link" data-testid="sharing-invite-link">
                        <code>{links[person.id]}</code>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          onClick={() => void navigator.clipboard?.writeText(links[person.id]!)}
                        >
                          Copy
                        </Button>
                      </span>
                    ) : (
                      canValidate && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            data-testid="sharing-validate"
                            onClick={() =>
                              void run(async () => {
                                const { url } = await sharing.validate(person.id)
                                setLinks((l) => ({ ...l, [person.id]: url }))
                              })
                            }
                          >
                            Validate
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            data-testid="sharing-refuse"
                            onClick={() => void run(() => sharing.refuse(person.id))}
                          >
                            Refuse
                          </Button>
                        </>
                      )
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
          {!state.canShare && <p>Only an owner can change who has access.</p>}
        </>
      )}
    </section>
  )
}

/** The caller's organisations, with the current one kept even when the caller is not in it. */
function orgOptions(
  own: { id: string; name: string }[],
  current: { id: string; name: string } | undefined,
): { id: string; name: string }[] {
  return current && !own.some((o) => o.id === current.id) ? [current, ...own] : own
}
