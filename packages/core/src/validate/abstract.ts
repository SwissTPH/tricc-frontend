import type { Project } from '../model/types.js'
import { isAbstractConcept } from '../terminology/abstract.js'
import { lookupConcept, nodeConceptKey, optionConceptKey } from '../terminology/usage.js'
import { issue, type Issue } from './types.js'

/**
 * `concept.abstract-selected` (E_ABSTRACT_SELECTED,
 * feature/20261106-block-outputs-and-abstract-concepts.md §2): a node or an answer outside its
 * block that stands for an abstract concept. An abstract concept has one concrete concept per use
 * of its block (built by tricc_oo), so it means nothing elsewhere; an answer never takes one.
 */
export function validateAbstractConcepts(project: Project): Issue[] {
  const issues: Issue[] = []
  const message = 'Abstract concepts are only used inside their block.'
  for (const id of Object.keys(project.activities).sort()) {
    const activity = project.activities[id]!
    for (const nodeId of activity.nodeOrder) {
      const node = activity.nodes[nodeId]
      if (!node) continue
      const concept = lookupConcept(project, nodeConceptKey(project, node))
      if (isAbstractConcept(concept) && concept!.owner !== id) {
        issues.push(
          issue('concept.abstract-selected', 'error', message, {
            activityId: id,
            nodeId,
            field: 'concept',
          }),
        )
      }
      for (const option of node.options ?? []) {
        const answer = lookupConcept(project, optionConceptKey(project, option))
        if (isAbstractConcept(answer)) {
          issues.push(
            issue(
              'concept.abstract-selected',
              'error',
              'An abstract concept is never an answer. Pick another concept.',
              {
                activityId: id,
                nodeId,
                field: `options.${option.id}`,
              },
            ),
          )
        }
      }
    }
  }
  return issues
}
