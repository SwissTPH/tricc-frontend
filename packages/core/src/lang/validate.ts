/**
 * Project validation with the shared parser (feature/20261125-expression-languages.md §1.6).
 * Passed to `validateProject(project, { lang })` once `@tricc/core/lang` is loaded.
 */
import type { Project } from '../model/types.js'
import { issue, type Issue } from '../validate/types.js'
import {
  nodeExpressions,
  projectExpressions,
  type ExpressionSite,
} from '../terminology/retrieval.js'
import { isExpressionArg, parseCql } from './cql.js'

/** The CQL text of every expression field of a node (the shared list in `terminology/`). */
export { nodeExpressions }

/** A quoted reference (`"weight"`): plain literal text never holds one. */
const QUOTED = /"[^"]+"/

/**
 * Every CQL site of the project: `projectExpressions`, less the `default` and `args.*` values
 * that are literals (`fever`, `hello world`), not CQL. A default that does not parse still counts
 * when it holds a quoted reference, so a broken expression there is reported.
 */
export function cqlSites(project: Project): ExpressionSite[] {
  return projectExpressions(project).filter((site) => {
    if (site.field.startsWith('args.')) return isExpressionArg(site.text)
    if (site.field === 'default') return isExpressionArg(site.text) || QUOTED.test(site.text)
    return site.text.trim() !== ''
  })
}

/** Where a site is, as an issue location. */
export function siteLocation(site: ExpressionSite): Issue['location'] {
  const { activityId, nodeId, edgeId, interventionId, field } = site
  return {
    ...(activityId !== undefined && { activityId }),
    ...(nodeId !== undefined && { nodeId }),
    ...(edgeId !== undefined && { edgeId }),
    ...(interventionId !== undefined && { interventionId }),
    field,
  }
}

/** `expression.cql`: every CQL site must parse with the TRICC profile. */
export function validateExpressions(project: Project): Issue[] {
  const issues: Issue[] = []
  for (const site of cqlSites(project)) {
    const { errors } = parseCql(site.text)
    const first = errors[0]
    if (!first) continue
    const where = site.text.includes('\n')
      ? `line ${first.line}, column ${first.column + 1}`
      : `column ${first.column + 1}`
    issues.push(issue('expression.cql', 'error', `${first.message} (${where})`, siteLocation(site)))
  }
  return issues
}
