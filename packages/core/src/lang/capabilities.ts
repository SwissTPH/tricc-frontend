/**
 * The project checked against its active capability statements while drawing
 * (feature/20261125-output-capabilities.md §1.5): the same rules as tricc_oo's load-time check,
 * on the shared parser's reading of each expression. Only the outputs ticked under Export to
 * (`Project.outputStrategies`) are checked (feature/20261217-output-strategies.md §1.5).
 */
import type { Project } from '../model/types.js'
import type { ExpressionSite } from '../terminology/retrieval.js'
import { issue, type Issue } from '../validate/types.js'
import {
  statementLabel,
  statementWrites,
  type ResolvedStatement,
} from '../capabilities/statement.js'
import {
  nodeLabel,
  outputLimits,
  expressionSiteLabel,
  tickedStatements,
} from '../capabilities/limits.js'
import { outputMessage } from '../capabilities/pending-messages.js'
import { projectRetrievals } from '../terminology/retrieval-library.js'
import { FUNCTIONS, cqlUses, type CqlUse } from './cql.js'
import { cqlSites, siteLocation } from './validate.js'
import { LANG_VERSION } from './version.js'

const CATALOGUE = new Set(FUNCTIONS.map((f) => f.name))

/** `MAX` → `Max`, as an author reads it. */
const operatorLabel = (op: string) =>
  op
    .toLowerCase()
    .split('_')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join('')

/**
 * Fields always written in the `inline` context by outputs that have one (FHIR: FHIRPath): the
 * conditions — relevance, constraint, a decision-link condition (`value`), an applicability and an
 * option's relevance (`options.<id>`), as tricc_oo's `INLINE_ATTRIBUTES`.
 */
const INLINE_FIELDS = new Set(['relevance', 'constraint', 'value', 'applicability'])
const isInline = (field: string) => INLINE_FIELDS.has(field) || field.startsWith('options.')

/**
 * The context a field is written in: the output's only one (`form`), FHIR's `inline` for a
 * condition, and undefined for a calculation (the writer picks FHIRPath or CQL: either will do).
 */
const contextOf = (s: ResolvedStatement, field: string): string | undefined =>
  s.contexts.size === 1 ? [...s.contexts][0]! : isInline(field) ? 'inline' : undefined

interface Use {
  site: ExpressionSite
  use: CqlUse
}

/** Every CQL site of the project (the shared `projectExpressions` list) and what it uses. */
function uses(project: Project): Use[] {
  return cqlSites(project).map((site) => ({ site, use: cqlUses(site.text) }))
}

/** The id a repeated finding is counted once for: the node, link, activity or intervention. */
const siteKey = (site: ExpressionSite) =>
  site.nodeId
    ? `node:${site.activityId}/${site.nodeId}`
    : site.edgeId
      ? `edge:${site.activityId}/${site.edgeId}`
      : site.activityId !== undefined
        ? `activity:${site.activityId}`
        : `intervention:${site.interventionId}`

/**
 * `output.unsupported` (`E_OUTPUT_UNSUPPORTED`), `output.limit` (`W_OUTPUT_LIMIT`, capabilities/limits.ts),
 * `output.no-statement` and the statements' own issues, with tricc's messages
 * (capabilities/pending-messages.ts; feature/20261227-output-messages.md).
 */
export function checkCapabilities(project: Project): Issue[] {
  const { active, issues } = tickedStatements(project, LANG_VERSION)
  const ticked = project.outputStrategies ?? []
  const covered = new Set(active.map((s) => s.strategy))
  for (const output of ticked)
    if (!covered.has(output))
      issues.push(
        issue(
          'output.no-statement',
          'warning',
          `${output} is ticked but has no active capability statement: it is built unchecked.`,
          { field: 'capabilities' },
        ),
      )
  if (active.length === 0) return issues
  const all = uses(project)
  const retrievals = new Map(projectRetrievals(project).map((r) => [r.code, r.retrieval]))
  for (const statement of active) {
    const label = statementLabel(statement)
    const seen = new Set<string>()
    const report = (key: string, node: string, construct: string, location: Issue['location']) => {
      if (seen.has(key)) return
      seen.add(key)
      issues.push(
        issue(
          'output.unsupported',
          'error',
          outputMessage('E_OUTPUT_UNSUPPORTED', {
            node,
            construct,
            strategy: statement.strategy,
            statement: label,
          }),
          location,
        ),
      )
    }
    for (const { site, use } of all) {
      const at = siteLocation(site)
      const who = expressionSiteLabel(project, site)
      const key = siteKey(site)
      const context = contextOf(statement, site.field)
      for (const op of use.operators) {
        if (op === 'NATIVE' || statementWrites(statement, op, context)) continue
        const where = context && statement.contexts.size > 1 ? ` in ${context} expressions` : ''
        report(`${key}:${op}`, who, `${operatorLabel(op)}${where}`, at)
      }
      for (const fn of use.functions) {
        if (!CATALOGUE.has(fn) || statement.functions.has(fn)) continue
        report(`${key}:${fn}`, who, `${fn}()`, at)
      }
      for (const code of use.retrievals) {
        const ctx = retrievals.get(code)?.context
        if (!ctx || statement.retrieval_contexts.has(ctx)) continue
        report(`${key}:${code}`, who, `${code}, a retrieval from the ${ctx} context`, at)
      }
    }
    for (const activityId of Object.keys(project.activities).sort()) {
      for (const node of Object.values(project.activities[activityId]?.nodes ?? {})) {
        if (node.type !== 'populate') continue
        const ctx = node.context ?? 'patient'
        if (statement.populate_contexts.has(ctx)) continue
        report(
          `node:${activityId}/${node.id}:populate`,
          nodeLabel(node, activityId),
          `a prefilled value from the ${ctx} context`,
          { activityId, nodeId: node.id, field: 'context' },
        )
      }
    }
  }
  issues.push(...outputLimits(project, active).map((l) => l.issue))
  return issues
}
