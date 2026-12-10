import type { Project, TriccNode } from './types.js'
import { paramEnvironments } from '../params/resolve.js'

/** Where a Create task node sits. */
export interface CreateTaskSite {
  activityId: string
  nodeId: string
}

/**
 * The Create task nodes that create a task for an intervention: its dynamic triggers, beside
 * its own start (feature/20261204-flow-nodes-contract.md §1). A target written as a block
 * parameter (`{{after_test}}`) counts when a call path gives it this intervention. Activities
 * in id order.
 */
export function createTaskSources(project: Project, interventionId: string): CreateTaskSite[] {
  const sites: CreateTaskSite[] = []
  for (const activityId of Object.keys(project.activities).sort()) {
    const activity = project.activities[activityId]!
    for (const nodeId of activity.nodeOrder) {
      const n = activity.nodes[nodeId]
      if (n?.type !== 'create_task' || !n.intervention) continue
      if (
        n.intervention === interventionId ||
        (PARAM.test(n.intervention) &&
          createTaskPairs(project, activityId, n).some((p) => p.target === interventionId))
      )
        sites.push({ activityId, nodeId })
    }
  }
  return sites
}

/** One task a Create task node creates: run in `source`, for `target`. */
export interface CreateTaskPair {
  /** The intervention whose flow reaches the node. */
  source: string
  /** The intervention the task is for, block parameters filled in. */
  target: string
}

const PARAM = /\{\{\s*[\w.-]+\s*\}\}/

/**
 * The (source → target) pairs of a Create task node: per intervention that reaches its
 * activity (listed on it, or through gotos and block calls), the intervention the task is for.
 * In a building block, `{{param}}` in the target and in the node's relevance take each call
 * path's values; a path whose relevance compares two literals to false
 * (`'{{after_test}}' = 'yi_after_test'` where `after_test` is `child_after_test`) does not
 * reach the node. A target still holding a parameter is left out. In first-reached order.
 */
export function createTaskPairs(
  project: Project,
  activityId: string,
  node: TriccNode,
): CreateTaskPair[] {
  if (node.type !== 'create_task' || !node.intervention) return []
  const out: CreateTaskPair[] = []
  const seen = new Set<string>()
  for (const env of paramEnvironments(project).get(activityId) ?? []) {
    const fill = (text: string) =>
      text.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (whole, name: string) => {
        const value = env.values[name]
        return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
          ? String(value)
          : whole
      })
    if (node.relevance?.expression && literallyFalse(fill(node.relevance.expression))) continue
    const target = fill(node.intervention).trim()
    if (!target || PARAM.test(target)) continue
    const key = `${env.interventionId}\u0000${target}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ source: env.interventionId, target })
  }
  return out
}

/** `'a' = 'b'` (or `!=` / `<>`) between two literals that settles to false. */
function literallyFalse(expression: string): boolean {
  const m = /^\s*'([^']*)'\s*(=|!=|<>)\s*'([^']*)'\s*$/.exec(expression)
  if (!m) return false
  return m[2] === '=' ? m[1] !== m[3] : m[1] === m[3]
}
