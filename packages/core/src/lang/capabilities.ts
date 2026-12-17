/**
 * The project checked against its active capability statements while drawing
 * (feature/20261125-output-capabilities.md §1.5): the same rules as tricc_oo's load-time check,
 * on the shared parser's reading of each expression. Only the outputs ticked under Export to
 * (`Project.outputStrategies`) are checked (feature/20261217-output-strategies.md §1.5).
 */
import type { Project, TriccNode } from '../model/types.js'
import type { ExpressionSite } from '../terminology/retrieval.js'
import { issue, type Issue } from '../validate/types.js'
import { projectStatements } from '../capabilities/project.js'
import {
  statementLabel,
  statementWrites,
  type ResolvedStatement,
} from '../capabilities/statement.js'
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

const nodeName = (node: TriccNode, activityId: string) =>
  `'${node.name ?? node.id}' (${activityId})`

/** The site as an author reads it: a node, the condition of a link, an applicability. */
function siteName(project: Project, site: ExpressionSite): string {
  const { activityId, nodeId, edgeId, interventionId } = site
  if (activityId !== undefined && nodeId !== undefined) {
    const node = project.activities[activityId]?.nodes[nodeId]
    return node ? nodeName(node, activityId) : `'${nodeId}' (${activityId})`
  }
  if (activityId !== undefined && edgeId !== undefined)
    return `The condition of a link in '${activityId}'`
  if (activityId !== undefined) return `The applicability of '${activityId}'`
  return `The applicability of intervention '${interventionId}'`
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

/** `output.unsupported`, `output.limit`, `output.no-statement` and the statements' own issues. */
export function checkCapabilities(project: Project): Issue[] {
  const { active: loadedActive, issues } = projectStatements(project, LANG_VERSION)
  // the active statements of the outputs ticked; an active one whose output is not ticked is not built
  const ticked = project.outputStrategies ?? []
  const active = loadedActive.filter((s) => ticked.includes(s.strategy))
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
    const report = (key: string, message: string, location: Issue['location']) => {
      if (seen.has(key)) return
      seen.add(key)
      issues.push(issue('output.unsupported', 'error', message, location))
    }
    for (const { site, use } of all) {
      const at = siteLocation(site)
      const who = siteName(project, site)
      const key = siteKey(site)
      const context = contextOf(statement, site.field)
      for (const op of use.operators) {
        if (op === 'NATIVE' || statementWrites(statement, op, context)) continue
        const where = context && statement.contexts.size > 1 ? ` ${context}` : ''
        report(
          `${key}:${op}`,
          `${who} uses ${operatorLabel(op)}, which the ${statement.strategy} output cannot write${where} (${label}).`,
          at,
        )
      }
      for (const fn of use.functions) {
        if (!CATALOGUE.has(fn) || statement.functions.has(fn)) continue
        report(
          `${key}:${fn}`,
          `${who} uses ${fn}(), which the ${statement.strategy} output cannot write (${label}).`,
          at,
        )
      }
      if (use.tableCalls > 0 && !statement.features.has('decision_table_calls')) {
        const limit = statement.limits.inline_decision_table_rows
        if (limit !== undefined)
          issues.push(
            issue(
              'output.limit',
              'warning',
              `${who} calls a decision table: the ${statement.strategy} output writes it inline, ${limit} rows at most without a warning (${label}).`,
              at,
            ),
          )
      }
      for (const code of use.retrievals) {
        const ctx = retrievals.get(code)?.context
        if (!ctx || statement.retrieval_contexts.has(ctx)) continue
        report(
          `${key}:${code}`,
          `${who} reads ${code}, a retrieval from the ${ctx} context, which the ${statement.strategy} output cannot write (${label}).`,
          at,
        )
      }
    }
    for (const activityId of Object.keys(project.activities).sort()) {
      for (const node of Object.values(project.activities[activityId]?.nodes ?? {})) {
        if (node.type !== 'populate') continue
        const ctx = node.context ?? 'patient'
        if (statement.populate_contexts.has(ctx)) continue
        report(
          `node:${activityId}/${node.id}:populate`,
          `${nodeName(node, activityId)} is a prefilled value from the ${ctx} context, which the ${statement.strategy} output cannot write (${label}).`,
          { activityId, nodeId: node.id, field: 'context' },
        )
      }
    }
  }
  return issues
}
