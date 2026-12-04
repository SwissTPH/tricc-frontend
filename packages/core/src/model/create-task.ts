import type { Project } from './types.js'

/** Where a Create task node sits. */
export interface CreateTaskSite {
  activityId: string
  nodeId: string
}

/**
 * The Create task nodes that create a task for an intervention: its dynamic triggers, beside
 * its own start (feature/20261204-flow-nodes-contract.md §1). Activities in id order.
 */
export function createTaskSources(project: Project, interventionId: string): CreateTaskSite[] {
  const sites: CreateTaskSite[] = []
  for (const activityId of Object.keys(project.activities).sort()) {
    const activity = project.activities[activityId]!
    for (const nodeId of activity.nodeOrder) {
      const n = activity.nodes[nodeId]
      if (n?.type === 'create_task' && n.intervention === interventionId)
        sites.push({ activityId, nodeId })
    }
  }
  return sites
}
