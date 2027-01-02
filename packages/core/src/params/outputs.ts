import type { Activity, Concept, ParamValue, Project, TriccNode } from '../model/types.js'
import { callsOf, isBlock } from '../model/activity-kind.js'
import { isCalculated } from '../format/schema/node-types.js'
import { defaultConceptType } from '../terminology/texts-to-concepts.js'
import { isAbstractConcept } from '../terminology/abstract.js'
import { conceptText } from '../terminology/designation.js'
import { resolve } from '../format/schema/localized.js'
import { argRef, effectiveParams } from './effective.js'
import { paramEnvironments } from './resolve.js'

/**
 * Block outputs (feature/20261106-block-outputs-and-abstract-concepts.md §1.2, tricc_oo
 * block-params §18.2, §18.8 point 3). A block's inner inputs and calculations are its outputs:
 * every one of them with no `outputs` key, only the listed ones with it (`outputs: []`: none).
 * Names in the list are template names (`fever_{{site}}`). At each use an output is read by its
 * rendered name (`fever_axillary`); a field that is not an output is private to its block.
 */

/** The node types that are a block's fields, its default outputs (tricc_oo `FIELD_TYPES`). */
export const BLOCK_FIELD_TYPES: ReadonlySet<string> = new Set([
  'integer',
  'decimal',
  'quantity',
  'text',
  'date',
  'select_one',
  'select_multiple',
  'select_yesno',
  'calculate',
  'add',
  'count',
  'diagnosis',
  'proposed_diagnosis',
])

export interface BlockField {
  nodeId: string
  /** The node's name as written, a template name when it holds a setting. */
  name: string
  type: TriccNode['type']
  kind: 'input' | 'calculation'
}

/** The inputs and calculations of a page, named, in canvas order. */
export function blockFields(activity: Activity): BlockField[] {
  const out: BlockField[] = []
  const seen = new Set<string>()
  for (const id of activity.nodeOrder) {
    const node = activity.nodes[id]
    if (!node?.name || !BLOCK_FIELD_TYPES.has(node.type) || seen.has(node.name)) continue
    seen.add(node.name)
    out.push({
      nodeId: id,
      name: node.name,
      type: node.type,
      kind: isCalculated(node.type) ? 'calculation' : 'input',
    })
  }
  return out
}

/** Whether the field named `name` is an output of `block` (every field without `outputs`). */
export function isBlockOutput(block: Activity, name: string): boolean {
  return block.outputs === undefined || block.outputs.includes(name)
}

/** The outputs of a block: its fields, less those `outputs` leaves out. */
export function outputFields(block: Activity): BlockField[] {
  return blockFields(block).filter((f) => isBlockOutput(block, f.name))
}

/** The fields of a block that are not outputs (none without `outputs`). */
export function privateFields(block: Activity): BlockField[] {
  return blockFields(block).filter((f) => !isBlockOutput(block, f.name))
}

const PLACEHOLDER = /\{\{\s*([a-z][a-z0-9_]*)\s*(?:\|\s*raw\s*)?\}\}/g

/** A value as it reads in a name (tricc_oo `render_value`, text context). */
function valueText(value: ParamValue): string {
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'object') return value.code
  return String(value)
}

/**
 * `template` with each `{{setting}}` filled from `values`; undefined when a setting it uses has
 * no single value there.
 */
export function renderTemplate(
  template: string,
  values: Record<string, ParamValue | undefined>,
): string | undefined {
  let missing = false
  const out = template.replace(PLACEHOLDER, (_m, name: string) => {
    const value = values[name]
    if (value === undefined || (typeof value === 'string' && argRef(value))) {
      missing = true
      return ''
    }
    return valueText(value)
  })
  return missing ? undefined : out
}

/**
 * The values the block called by `call` (on page `callerId`) gets there: set at the call, else
 * the caller's own value of that name (or of the setting the call binds it to) when every
 * intervention reaching the caller agrees, else the default. Undefined: no single value.
 */
export function valuesAtCall(
  project: Project,
  callerId: string,
  call: TriccNode,
): Record<string, ParamValue | undefined> {
  const values: Record<string, ParamValue | undefined> = {}
  if (!call.link || !project.activities[call.link]) return values
  const envs = paramEnvironments(project).get(callerId) ?? []
  for (const p of effectiveParams(project, call.link)) {
    const set = call.args?.[p.name]
    const ref = set === undefined ? undefined : argRef(set)
    if (set !== undefined && !ref) {
      values[p.name] = set
      continue
    }
    const from = ref ?? p.name
    const seen = new Map<string, ParamValue | undefined>()
    for (const env of envs) {
      const v = env.values[from] ?? p.param.default
      seen.set(JSON.stringify(v ?? null), v)
    }
    if (envs.length === 0) values[p.name] = p.param.default
    else values[p.name] = seen.size === 1 ? [...seen.values()][0] : undefined
  }
  return values
}

export interface BlockOutput {
  /** The output's template name, as the block writes it. */
  template: string
  nodeId: string
  type: TriccNode['type']
  kind: BlockField['kind']
  /** The name it is read by after this use; undefined when a setting has no single value. */
  name?: string
  /**
   * Its concept: a concrete one the project dictionary has under the rendered name (it wins),
   * else the block's abstract concept (code = template name).
   */
  concept?: Concept
  /** The concept's display with this use's values filled in. */
  label?: string
}

/** The concept with this code in any dictionary of the project. */
function findConcept(project: Project, code: string): Concept | undefined {
  for (const cs of Object.values(project.codeSystems)) {
    const concept = cs.concepts[code]
    if (concept) return concept
  }
  return undefined
}

/** The outputs of the block used by `call` on page `callerId`, read by their names at that use. */
export function blockOutputs(project: Project, callerId: string, call: TriccNode): BlockOutput[] {
  const block = call.link ? project.activities[call.link] : undefined
  if (!block || call.type !== 'block') return []
  const values = valuesAtCall(project, callerId, call)
  const lang = project.languages.default
  return outputFields(block).map((field) => {
    const name = renderTemplate(field.name, values)
    const concrete = name ? findConcept(project, name) : undefined
    const abstract = findConcept(project, field.name)
    const concept = concrete ?? (abstract && isAbstractConcept(abstract) ? abstract : undefined)
    const out: BlockOutput = {
      template: field.name,
      nodeId: field.nodeId,
      type: field.type,
      kind: field.kind,
    }
    if (name !== undefined) out.name = name
    if (concept) {
      out.concept = concept
      const text = conceptText(concept, 'display', lang, lang)
      const label = text && (concept === concrete ? text : renderTemplate(text, values))
      if (label) out.label = label
    }
    if (out.label === undefined) {
      // No concept: the node's own label, with this use's values.
      const text = resolve(block.nodes[field.nodeId]?.label, lang, lang)
      const label = text === undefined ? undefined : renderTemplate(text, values)
      if (label) out.label = label
    }
    return out
  })
}

/** Every use of a block in the project: the calling page, the node, and its outputs. */
export function blockUses(
  project: Project,
): { callerId: string; call: TriccNode; outputs: BlockOutput[] }[] {
  const out: { callerId: string; call: TriccNode; outputs: BlockOutput[] }[] = []
  for (const callerId of Object.keys(project.activities).sort()) {
    for (const call of callsOf(project.activities[callerId]!)) {
      if (call.type !== 'block') continue
      const block = call.link ? project.activities[call.link] : undefined
      if (!block || !isBlock(block)) continue
      out.push({ callerId, call, outputs: blockOutputs(project, callerId, call) })
    }
  }
  return out
}

/** The concept type an output stands for, to compare two uses rendering the same name. */
export function outputConceptType(output: BlockOutput): string | undefined {
  return output.concept?.conceptType ?? defaultConceptType(output.type)
}

/** `outputs` after the field `from` was renamed to `to` (unchanged when it lists neither). */
export function renameOutput(outputs: string[] | undefined, from: string, to: string | undefined) {
  if (!outputs?.includes(from)) return outputs
  return to ? outputs.map((o) => (o === from ? to : o)) : outputs.filter((o) => o !== from)
}
