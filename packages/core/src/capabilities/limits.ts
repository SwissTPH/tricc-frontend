/**
 * `W_OUTPUT_LIMIT` while authoring (feature/20261227-output-messages.md): a call to a decision
 * table with more rows than an active output writes inline, as tricc_oo's capability check reads
 * it (`converters/capabilities.py` `_check_expression`): a ticked output with an active statement
 * that has no `decision_table_calls` feature and a `limits.inline_decision_table_rows`. Needs no
 * parser: the calls are found as the table validation finds them (`tableCalls`), so the decision
 * table editor shows the warning before `@tricc/core/lang` is loaded.
 */
import type { Project, TriccNode } from '../model/types.js'
import { issue, type Issue } from '../validate/types.js'
import { projectExpressions, type ExpressionSite } from '../terminology/retrieval.js'
import { tableCalls } from '../decision-table/calls.js'
import { projectStatements } from './project.js'
import { statementLabel, type ResolvedStatement } from './statement.js'
import { outputMessage } from './pending-messages.js'

/** The active statements of the outputs ticked under Export to (tricc_oo checks every active one; the editor, the ticked ones). */
export function tickedStatements(project: Project, langVersion?: string) {
  const { active, issues } = projectStatements(project, langVersion)
  const ticked = project.outputStrategies ?? []
  return { active: active.filter((s) => ticked.includes(s.strategy)), issues }
}

/** `'name' (activity)`, as tricc_oo's `node_label`. */
export const nodeLabel = (node: TriccNode, activityId: string) =>
  `'${node.name ?? node.id}' (${activityId})`

/** The site as an author reads it: a node, the condition of a link, an applicability. */
export function expressionSiteLabel(project: Project, site: ExpressionSite): string {
  const { activityId, nodeId, edgeId, interventionId } = site
  if (activityId !== undefined && nodeId !== undefined) {
    const node = project.activities[activityId]?.nodes[nodeId]
    return node ? nodeLabel(node, activityId) : `'${nodeId}' (${activityId})`
  }
  if (activityId !== undefined && edgeId !== undefined)
    return `The condition of a link in '${activityId}'`
  if (activityId !== undefined) return `The applicability of '${activityId}'`
  return `The applicability of intervention '${interventionId}'`
}

/** One `W_OUTPUT_LIMIT`: the issue, at the calling expression, and the table it is about. */
export interface OutputLimit {
  table: string
  issue: Issue
}

/**
 * Every call to a table over an active output's inline limit, once per site, table and statement.
 * `statements` defaults to the ticked outputs' active statements.
 */
export function outputLimits(
  project: Project,
  statements: readonly ResolvedStatement[] = tickedStatements(project).active,
): OutputLimit[] {
  const limited = statements.filter(
    (s) =>
      !s.features.has('decision_table_calls') && s.limits.inline_decision_table_rows !== undefined,
  )
  if (limited.length === 0) return []
  const tables = project.decisionTables ?? {}
  const out: OutputLimit[] = []
  const seen = new Set<string>()
  for (const site of projectExpressions(project)) {
    for (const call of tableCalls(site.text, project.aliases)) {
      const table = call.table !== undefined ? tables[call.table] : undefined
      if (!table) continue
      const rows = table.rules.length
      for (const statement of limited) {
        const limit = statement.limits.inline_decision_table_rows!
        const key = `${site.activityId}/${site.nodeId}/${site.edgeId}/${site.interventionId}/${table.id}/${statement.id}`
        if (rows <= limit || seen.has(key)) continue
        seen.add(key)
        const { activityId, nodeId, edgeId, interventionId, field } = site
        out.push({
          table: table.id,
          issue: issue(
            'output.limit',
            'warning',
            outputMessage('W_OUTPUT_LIMIT', {
              node: expressionSiteLabel(project, site),
              table: table.id,
              rows,
              strategy: statement.strategy,
              limit,
              statement: statementLabel(statement),
            }),
            {
              ...(activityId !== undefined && { activityId }),
              ...(nodeId !== undefined && { nodeId }),
              ...(edgeId !== undefined && { edgeId }),
              ...(interventionId !== undefined && { interventionId }),
              field,
            },
          ),
        })
      }
    }
  }
  return out
}
