import { useEffect, useState } from 'react'
import {
  AUTHORING_ROLES,
  AUTHORING_ROLE_LABELS,
  cqlViewFor,
  type AuthoringRole,
  type CqlView,
  type PreferencesPort,
} from '@tricc/core'

/**
 * The profile and the CQL view, for a Preferences page (the local app's, the platform's).
 * The profile only suggests defaults: picking it sets the CQL view, and a view the person then
 * picks wins (tricc_platform feature/20261216-organisations-sharing.md §6).
 */
export function ProfileFields({ preferences }: { preferences: PreferencesPort }) {
  const [roles, setRoles] = useState(preferences.current().authoringRoles)
  const [cqlView, setCqlView] = useState(preferences.current().cqlView)
  useEffect(
    () =>
      preferences.onChange(() => {
        setRoles(preferences.current().authoringRoles)
        setCqlView(preferences.current().cqlView)
      }),
    [preferences],
  )
  const toggle = (role: AuthoringRole, on: boolean) => {
    const next = AUTHORING_ROLES.filter((r) => (r === role ? on : roles.includes(r)))
    preferences.update({ authoringRoles: next, cqlView: cqlViewFor(next) })
  }
  const views: [CqlView, string][] = [
    ['readable', 'The readable version, with the code folded'],
    ['both', 'The code and the readable version side by side'],
  ]
  return (
    <div className="tricc-profile-fields" data-testid="pref-profile">
      <fieldset>
        <legend>What you do</legend>
        <p>Sets defaults only; it never changes what you may do in a project.</p>
        {AUTHORING_ROLES.map((role) => (
          <label key={role}>
            <input
              type="checkbox"
              data-testid={`pref-role-${role}`}
              checked={roles.includes(role)}
              onChange={(e) => toggle(role, e.target.checked)}
            />{' '}
            {AUTHORING_ROLE_LABELS[role]}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>A CQL expression opens with</legend>
        {views.map(([value, text]) => (
          <label key={value}>
            <input
              type="radio"
              name="pref-cql-view"
              data-testid={`pref-cql-view-${value}`}
              checked={cqlView === value}
              onChange={() => preferences.update({ cqlView: value })}
            />{' '}
            {text}
          </label>
        ))}
      </fieldset>
    </div>
  )
}
