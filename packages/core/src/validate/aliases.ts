import type { Project } from '../model/types.js'
import { findCodeSystem } from '../terminology/dictionaries.js'
import { issue, type Issue } from './types.js'

/**
 * The alias checks (feature/20261205-concept-aliases.md §3). A same-dictionary synonym is another code for the concept (an old
 * code kept after a rename), so it is expected not to be a concept: only `alias-clash` and
 * `alias-ambiguous` apply to it, never `alias-target`.
 */
export function validateAliases(project: Project): Issue[] {
  const issues: Issue[] = []
  for (const cs of Object.values(project.codeSystems)) {
    const synonymOwners = new Map<string, string[]>()
    for (const code of cs.conceptOrder) {
      const concept = cs.concepts[code]
      if (!concept?.aliases?.length) continue
      const at = { conceptCode: code, codeSystem: cs.id, field: 'aliases' }
      for (const alias of concept.aliases) {
        const target = findCodeSystem(project, alias.system)
        const same = target === cs
        if (same && alias.code === code) {
          issues.push(
            issue(
              'concept.alias-self',
              'warning',
              `"${code}" has itself as an alias. Remove that alias.`,
              at,
            ),
          )
          continue
        }
        if (same && alias.relation === 'synonym') {
          synonymOwners.set(alias.code, [...(synonymOwners.get(alias.code) ?? []), code])
          if (cs.concepts[alias.code]) {
            issues.push(
              issue(
                'concept.alias-clash',
                'error',
                `"${code}" has "${alias.code}" as another code, but "${alias.code}" is also a concept of this dictionary. Remove the alias, or link the two concepts as broader or narrower.`,
                at,
              ),
            )
          }
          continue
        }
        if (target && !target.concepts[alias.code]) {
          issues.push(
            issue(
              'concept.alias-target',
              'warning',
              `"${code}" has an alias "${alias.code}" that dictionary ${target.id} does not have. Pick an existing concept, or remove the alias.`,
              at,
            ),
          )
        }
      }
    }
    for (const [alias, owners] of synonymOwners) {
      const distinct = [...new Set(owners)]
      if (distinct.length < 2) continue
      for (const code of distinct) {
        issues.push(
          issue(
            'concept.alias-ambiguous',
            'error',
            `"${alias}" is another code for ${distinct.map((c) => `"${c}"`).join(' and ')}. Keep it on one concept.`,
            { conceptCode: code, codeSystem: cs.id, field: 'aliases' },
          ),
        )
      }
    }
  }
  return issues
}
