import type { Concept } from '../model/types.js'
import { TEMPLATE_NAME_RE } from '../format/schema/activity.js'

/**
 * Abstract concepts (feature/20261106-block-outputs-and-abstract-concepts.md §1.3): the concept of
 * a node name holding a setting (`fever_{{site}}`). It holds the texts, which may use the settings
 * too, and stands for one concrete concept per use of its block (`fever_axillary`), which tricc_oo
 * builds. FHIR property `notSelectable = true`, `kind = template`, `owner` = the block.
 */

/** The `kind` of an abstract concept (tricc_oo `is_template_concept`). */
export const TEMPLATE_KIND = 'template'

/** Whether `code` is a template name: it holds `{{setting}}` and is otherwise a valid name. */
export function isTemplateCode(code: string): boolean {
  return code.includes('{{') && TEMPLATE_NAME_RE.test(code)
}

export function isAbstractConcept(concept: Pick<Concept, 'kind'> | undefined): boolean {
  return concept?.kind === TEMPLATE_KIND
}

/** `concept` made abstract, owned by the page `owner` (a block, or a page with settings). */
export function asAbstractConcept(concept: Concept, owner: string): Concept {
  return { ...concept, kind: TEMPLATE_KIND, notSelectable: true, owner }
}

/**
 * Whether `concept` may be offered on page `activityId` (in a picker, an answer list or the CQL
 * names): always, except an abstract concept outside its own page.
 */
export function offeredOn(concept: Concept, activityId: string | undefined): boolean {
  return !isAbstractConcept(concept) || (activityId !== undefined && concept.owner === activityId)
}
