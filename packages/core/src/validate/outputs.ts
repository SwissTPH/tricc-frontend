import type { Activity, Project } from '../model/types.js'
import { isBlock } from '../model/activity-kind.js'
import { resolve } from '../format/schema/localized.js'
import {
  blockFields,
  blockUses,
  outputConceptType,
  privateFields,
  renderTemplate,
  valuesAtCall,
} from '../params/outputs.js'
import { projectExpressions } from '../terminology/retrieval.js'
import { issue, type Issue } from './types.js'

/**
 * Block outputs (feature/20261106-block-outputs-and-abstract-concepts.md §2):
 *
 * - `block.output-unknown` (E_OUTPUT_UNKNOWN): `outputs` lists a name no inner input or
 *   calculation has, or a page that is not a block has `outputs`;
 * - `block.output-unresolved` (E_OUTPUT_UNRESOLVED, warning): at a use, an output's name uses a
 *   setting with no single value there; it is offered under its template name;
 * - `block.output-clash` (E_OUTPUT_CLASH): two uses give back the same name for different kinds
 *   of value;
 * - `block.private` (E_BLOCK_PRIVATE): outside its block, a reference to a field the block's
 *   `outputs` leaves out (only when `outputs` is written, as tricc_oo §18.8 point 3).
 */
export function validateOutputs(project: Project): Issue[] {
  const lang = project.languages.default
  const title = (a: Activity) => resolve(a.title, lang, lang) ?? a.id
  const issues: Issue[] = []

  for (const id of Object.keys(project.activities).sort()) {
    const page = project.activities[id]!
    if (page.outputs === undefined) continue
    const at = { activityId: id, field: 'outputs' }
    if (!isBlock(page)) {
      issues.push(
        issue(
          'block.output-unknown',
          'error',
          `${title(page)} lists outputs, but only a block has outputs. Remove the list.`,
          at,
        ),
      )
      continue
    }
    const names = new Set(blockFields(page).map((f) => f.name))
    for (const name of page.outputs) {
      if (names.has(name)) continue
      issues.push(
        issue(
          'block.output-unknown',
          'error',
          `${title(page)} lists an output “${name}” that it does not have. Uncheck it in the block settings.`,
          at,
        ),
      )
    }
  }

  const uses = blockUses(project)
  // Kinds of value per rendered name, and the uses giving it back.
  const byName = new Map<string, { types: Set<string>; uses: [string, string, string][] }>()
  for (const use of uses) {
    const block = project.activities[use.call.link!]!
    for (const output of use.outputs) {
      if (output.name === undefined) {
        issues.push(
          issue(
            'block.output-unresolved',
            'warning',
            `${title(block)} gives back “${output.template}”, but a setting it is named with has no single value here, so later fields read it as “${output.template}”. Set the value at this use.`,
            { activityId: use.callerId, nodeId: use.call.id, field: 'outputs' },
          ),
        )
        continue
      }
      const entry = byName.get(output.name) ?? { types: new Set<string>(), uses: [] }
      entry.types.add(outputConceptType(output) ?? '')
      entry.uses.push([use.callerId, use.call.id, title(block)])
      byName.set(output.name, entry)
    }
  }
  for (const [name, entry] of byName) {
    if (entry.types.size < 2) continue
    for (const [activityId, nodeId, blockTitle] of entry.uses) {
      issues.push(
        issue(
          'block.output-clash',
          'error',
          `${blockTitle} gives back “${name}” here, and another use gives back a different kind of value under the same name. Name the fields apart.`,
          { activityId, nodeId, field: 'outputs' },
        ),
      )
    }
  }

  // Private fields at each use, by the name they would be read with, and their block.
  const privates = new Map<string, Activity>()
  for (const use of uses) {
    const block = project.activities[use.call.link!]!
    if (block.outputs === undefined) continue
    const values = valuesAtCall(project, use.callerId, use.call)
    for (const field of privateFields(block)) {
      privates.set(renderTemplate(field.name, values) ?? field.name, block)
    }
  }
  if (privates.size === 0) return issues
  // A name a page outside the blocks defines, or an output gives back, is not private.
  for (const page of Object.values(project.activities)) {
    if (isBlock(page)) continue
    for (const node of Object.values(page.nodes)) if (node.name) privates.delete(node.name)
  }
  for (const use of uses) for (const o of use.outputs) if (o.name) privates.delete(o.name)
  for (const site of projectExpressions(project)) {
    for (const m of site.text.matchAll(/"([^"\\]+)"/g)) {
      const block = privates.get(m[1]!)
      if (!block || site.activityId === block.id) continue
      issues.push(
        issue(
          'block.private',
          'error',
          `“${m[1]}” is internal to ${title(block)}. Add it to the block's outputs to use it.`,
          {
            ...(site.activityId !== undefined && { activityId: site.activityId }),
            ...(site.nodeId !== undefined && { nodeId: site.nodeId }),
            ...(site.edgeId !== undefined && { edgeId: site.edgeId }),
            ...(site.interventionId !== undefined && { interventionId: site.interventionId }),
            field: site.field,
          },
        ),
      )
    }
  }
  return issues
}
