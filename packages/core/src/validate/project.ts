import type { Project } from '../model/types.js'
import { activityKind, calledActivities } from '../model/activity-kind.js'
import { linkOutTarget } from '../model/links.js'
import { createTaskPairs } from '../model/create-task.js'
import { ucumSeconds } from '../model/event-start.js'
import { IMPLEMENTED_TRIGGER_MODES } from '../format/schema/project.js'
import { isOpenHandoff } from '../format/schema/expression.js'
import { validateActivity, MACHINE_NAME } from './activity.js'
import { validateParams } from './params.js'
import { validateRetrievals } from './retrievals.js'
import { validateTables } from './tables.js'
import type { CellParser } from '../decision-table/cell.js'
import { validateFunctions } from './functions.js'
import { validateAliases } from './aliases.js'
import { issue, type Issue } from './types.js'
import { UCUM_SYSTEM, validateUnit } from '../units/ucum.js'
import {
  FLAVOUR_CODE,
  conceptFlavours,
  conceptText,
  designationFlavour,
  designationInterventions,
  designationUse,
} from '../terminology/designation.js'
import { nodeConceptKey } from '../terminology/usage.js'
import { TEXT_NODE_TYPES } from '../format/schema/node-types.js'
import { designationDocError, sharedDesignationText } from '../text/designation.js'
import { imageRefs, references } from '../text/render.js'
import { isRetrievalCode } from '../terminology/retrieval.js'

/**
 * What `@tricc/core/lang` adds to validation once it is loaded (its `langValidation`, plus the
 * capability check): the shared parser (feature/20261125-expression-languages.md §1.6).
 */
export interface LangValidation {
  isExpressionArg(arg: unknown): boolean
  validateExpressions(project: Project): Issue[]
  checkCapabilities?(project: Project): Issue[]
  /** The FEEL parser for decision-table input cells; without it they are not checked. */
  parseTableCell?: CellParser
}

export interface ValidateOptions {
  /** The loaded `@tricc/core/lang` rules; without them CQL and table cells are not parsed. */
  lang?: LangValidation
}

/**
 * Project-scoped rules: everything that cannot be decided from one activity alone.
 * Runs on save and on export (feature/20260825-activity-editor.md §8).
 */
export function validateProject(project: Project, options: ValidateOptions = {}): Issue[] {
  const issues: Issue[] = []

  for (const id of Object.keys(project.activities).sort()) {
    const a = project.activities[id]
    if (a) issues.push(...validateActivity(a, project))
  }

  issues.push(...duplicateActivityNames(project))
  issues.push(...validateCrossActivity(project))
  issues.push(...validateInterventions(project))
  issues.push(...validateTerminology(project))
  issues.push(...validateFlavours(project))
  issues.push(...validateParams(project, options.lang))
  issues.push(...validateRetrievals(project))
  issues.push(...validateTables(project, options.lang?.parseTableCell))
  issues.push(...validateFunctions(project))
  issues.push(...validateUnits(project))
  issues.push(...validateAliases(project))
  if (options.lang) {
    issues.push(...options.lang.validateExpressions(project))
    if (options.lang.checkCapabilities) issues.push(...options.lang.checkCapabilities(project))
  }
  return issues
}

/**
 * Quantity units in UCUM (feature/20261127-decision-table-quantities.md §2): a quantity
 * concept's `unit`, and a quantity question's `unit_code` when its system is UCUM (or not
 * set). A warning with suggestions: an export still writes the unit as given.
 */
export function validateUnits(project: Project): Issue[] {
  const issues: Issue[] = []
  const hint = (code: string): string => {
    const check = validateUnit(code)
    return check.valid ? '' : check.message
  }
  for (const cs of Object.values(project.codeSystems)) {
    for (const code of cs.conceptOrder) {
      const c = cs.concepts[code]
      if (!c || c.dataType !== 'quantity' || !c.unit) continue
      const message = hint(c.unit)
      if (message) {
        issues.push(
          issue('concept.unit-ucum', 'warning', `"${code}": ${message}`, {
            conceptCode: code,
            codeSystem: cs.id,
            field: 'unit',
          }),
        )
      }
    }
  }
  for (const id of Object.keys(project.activities).sort()) {
    for (const node of Object.values(project.activities[id]!.nodes)) {
      if (node.type !== 'quantity' || !node.unit_code) continue
      if (node.unit_system && node.unit_system !== UCUM_SYSTEM) continue
      const message = hint(node.unit_code)
      if (message) {
        issues.push(
          issue('node.unit-ucum', 'warning', `"${node.name ?? node.id}": ${message}`, {
            activityId: id,
            nodeId: node.id,
            field: 'unit_code',
          }),
        )
      }
    }
  }
  return issues
}

function duplicateActivityNames(project: Project): Issue[] {
  const byName = new Map<string, string[]>()
  for (const id of Object.keys(project.activities).sort()) {
    const name = project.activities[id]?.name
    if (name) byName.set(name, [...(byName.get(name) ?? []), id])
  }
  const issues: Issue[] = []
  for (const [name, ids] of byName) {
    if (ids.length < 2) continue
    for (const id of ids) {
      issues.push(
        issue(
          'activity.duplicate-name',
          'error',
          `${ids.length} activities share the name "${name}". The name identifies an activity in the exported form and must be unique.`,
          { activityId: id, field: 'name' },
        ),
      )
    }
  }
  return issues
}

function validateCrossActivity(project: Project): Issue[] {
  const issues: Issue[] = []
  const activityIds = new Set(Object.keys(project.activities))

  for (const [activityId, activity] of Object.entries(project.activities)) {
    for (const node of Object.values(activity.nodes)) {
      if (node.type === 'goto' && node.link) {
        const target = project.activities[node.link]
        // A process activity is chained into the form by the process mechanism; jumping
        // into one gives it two entry paths. tricc_oo states the same rule in
        // feature/goto-snippet-injection.md but resolves any page, so nothing catches it.
        if (target && activityKind(target) === 'process') {
          issues.push(
            issue(
              'goto.links-to-process-activity',
              'error',
              `"${node.link}" is a segment, so it cannot also be jumped to. Point this at the activity that segment calls.`,
              { activityId, nodeId: node.id, field: 'link' },
            ),
          )
        }
        if (node.link === activityId) {
          issues.push(
            issue(
              'goto.self-reference',
              'error',
              'This jump points at the activity it is in, which would never terminate. Choose a different activity.',
              { activityId, nodeId: node.id, field: 'link' },
            ),
          )
        }
      }
      if (node.type === 'goto' && node.link && !activityIds.has(node.link)) {
        issues.push(
          issue(
            'goto.dangling-link',
            'error',
            `This jump points at "${node.link}", which is not an activity in this project. Choose an existing activity, or restore the deleted one.`,
            { activityId, nodeId: node.id, field: 'link' },
          ),
        )
      }
      if (node.type === 'create_task') {
        if (node.intervention && !project.interventions.some((iv) => iv.id === node.intervention)) {
          issues.push(
            issue(
              'create_task.missing-intervention',
              'error',
              `This task is for "${node.intervention}", which is not an intervention in this project. Choose one from the list.`,
              { activityId, nodeId: node.id, field: 'intervention' },
            ),
          )
        }
        if (node.delay && !ISO_PERIOD.test(node.delay)) {
          issues.push(
            issue(
              'create_task.delay',
              'warning',
              `The delay "${node.delay}" is not an ISO-8601 period such as P3D. An intervention start.due stays a UCUM duration and is a different field.`,
              { activityId, nodeId: node.id, field: 'delay' },
            ),
          )
        }
        // Static and dynamic trigger for the same pair: tricc_oo builds both
        // (feature/20261204-flow-nodes-contract.md §1).
        for (const { source, target } of createTaskPairs(project, activityId, node)) {
          const eventStart = project.interventions
            .find((iv) => iv.id === target)
            ?.eventStarts?.some((f) => f.intervention === source)
          if (!eventStart) continue
          issues.push(
            issue(
              'create_task.also-static',
              'warning',
              `"${target}" also has an event start on "${source}". Both are built, so a task for "${target}" is created by this node and by that start. Keep one unless both are meant.`,
              { activityId, nodeId: node.id, field: 'intervention' },
            ),
          )
        }
      }
      if (node.type === 'wait' && isActivityReference(node.reference)) {
        const target = (node.reference as { activity: string }).activity
        if (!activityIds.has(target)) {
          issues.push(
            issue(
              'wait.dangling-activity',
              'error',
              `This wait is waiting for "${target}", which is not an activity in this project.`,
              { activityId, nodeId: node.id, field: 'reference' },
            ),
          )
        }
      }
    }
  }

  issues.push(...validateLinks(project))
  return issues
}

/**
 * A link-out jumps to the link-in **of its own activity** named by its `reference`, as tricc_oo
 * reads it (`walkthrough_link_out_node`); its own name is free. Between activities, a goto is the
 * way (feature/20261204-flow-nodes-contract.md §1).
 */
function validateLinks(project: Project): Issue[] {
  const issues: Issue[] = []
  // Link-in names per activity, to tell "nowhere" from "in another activity".
  const linkInsOf = new Map<string, Set<string>>()
  const linkInActivities = new Map<string, string[]>()
  for (const [activityId, activity] of Object.entries(project.activities)) {
    const names = new Set<string>()
    for (const node of Object.values(activity.nodes)) {
      if (node.type !== 'link_in' || !node.name) continue
      names.add(node.name)
      linkInActivities.set(node.name, [...(linkInActivities.get(node.name) ?? []), activityId])
    }
    linkInsOf.set(activityId, names)
  }
  for (const [activityId, activity] of Object.entries(project.activities)) {
    const names = linkInsOf.get(activityId)!
    const reached = new Set<string>()
    for (const node of Object.values(activity.nodes)) {
      if (node.type !== 'link_out') continue
      const target = linkOutTarget(node)
      const at = { activityId, nodeId: node.id, field: 'reference' }
      if (target && names.has(target)) {
        reached.add(target)
        continue
      }
      const elsewhere = target ? linkInActivities.get(target) : undefined
      if (elsewhere) {
        issues.push(
          issue(
            'link.other-activity',
            'error',
            `The link-in "${target}" is in ${elsewhere.map((id) => `"${id}"`).join(', ')}, not in this activity. A link jumps within its activity; use a goto to go to another activity.`,
            at,
          ),
        )
      } else {
        issues.push(
          issue(
            'link.unmatched-out',
            'error',
            target
              ? `Nothing receives this link: this activity has no link-in named "${target}". Choose the link-in it jumps to, or remove this link-out.`
              : 'This link-out does not say where it jumps. Choose a link-in of this activity.',
            at,
          ),
        )
      }
    }
    for (const node of Object.values(activity.nodes)) {
      if (node.type !== 'link_in' || !node.name || reached.has(node.name)) continue
      issues.push(
        issue(
          'link.unmatched-in',
          'warning',
          `Nothing jumps to this link-in, so it will never be entered. Add a link-out in this activity that jumps to "${node.name}".`,
          { activityId, nodeId: node.id },
        ),
      )
    }
  }
  return issues
}

/** ISO-8601 duration with at least one component. Not the UCUM spelling `3 d`. */
const ISO_PERIOD = /^P(?!$)(\d+Y)?(\d+M)?(\d+W)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+S)?)?$/

/**
 * tricc_oo `TriccInterventionStart` rules for `on: event` (project_config.py, `on: follow_up` there),
 * fix/20261207-follow-up-start-lost.md §2.5.
 */
function validateEventStarts(project: Project, iv: Project['interventions'][number]): Issue[] {
  const issues: Issue[] = []
  const loc = { interventionId: iv.id, field: 'eventStarts' }
  const ids = new Set(project.interventions.map((other) => other.id))
  const duration = (value: string | undefined, label: string) => {
    if (value === undefined || ucumSeconds(value) !== undefined) return
    issues.push(
      issue(
        'intervention.event-start-duration',
        'error',
        `${label} "${value}" is not a UCUM time quantity such as "3 d" (units s, min, h, d, wk, mo).`,
        loc,
      ),
    )
  }
  for (const f of iv.eventStarts ?? []) {
    if (!f.intervention) {
      issues.push(
        issue(
          'intervention.event-start-parent',
          'error',
          'An event start names no parent intervention.',
          loc,
        ),
      )
    } else if (f.intervention === iv.id || !ids.has(f.intervention)) {
      issues.push(
        issue(
          'intervention.event-start-parent',
          'error',
          f.intervention === iv.id
            ? 'An intervention cannot start as a task after itself.'
            : `The event start names "${f.intervention}", which is not an intervention in this project.`,
          loc,
        ),
      )
    }
    if (f.due === undefined || f.due === '') {
      issues.push(
        issue(
          'intervention.event-start-due',
          'error',
          'An event start needs a due delay after its parent, such as "0 d".',
          loc,
        ),
      )
    } else duration(f.due, 'Due')
    duration(f.window?.before, 'Window before')
    duration(f.window?.after, 'Window after')
  }
  return issues
}

function isActivityReference(ref: unknown): boolean {
  return typeof ref === 'object' && ref !== null && 'activity' in ref
}

function validateInterventions(project: Project): Issue[] {
  const issues: Issue[] = []
  const activityIds = new Set(Object.keys(project.activities))
  const seenNames = new Map<string, string[]>()
  const usedActivities = new Set<string>()

  for (const iv of project.interventions) {
    const loc = { interventionId: iv.id }

    const name = iv.name ?? iv.id
    seenNames.set(name, [...(seenNames.get(name) ?? []), iv.id])
    if (iv.name !== undefined && !MACHINE_NAME.test(iv.name)) {
      issues.push(
        issue(
          'intervention.name-pattern',
          'error',
          'An intervention name starts with a letter and uses only letters, digits, ".", "_" and "-". It names the exported form.',
          { ...loc, field: 'name' },
        ),
      )
    }

    if (iv.activities.length === 0) {
      issues.push(
        issue(
          'intervention.empty',
          'warning',
          'This intervention lists no activities, so selecting it would do nothing.',
          loc,
        ),
      )
    }

    if (iv.trigger && !(IMPLEMENTED_TRIGGER_MODES as readonly string[]).includes(iv.trigger.mode)) {
      issues.push(
        issue(
          'intervention.reserved-trigger',
          'error',
          `Trigger mode "${iv.trigger.mode}" needs the planning layer, which is not available yet. Only "on-demand" can be exported today.`,
          { ...loc, field: 'trigger' },
        ),
      )
    }

    issues.push(...validateEventStarts(project, iv))

    // A task-only intervention has no demand condition: its intent describes when the task comes.
    if (iv.onDemand !== false && isOpenHandoff(iv.applicability)) {
      issues.push(
        issue(
          'expression.open-handoff',
          'error',
          'The intent for this intervention applicability is written but the logic is not. It cannot be exported until someone expresses it in CQL.',
          { ...loc, field: 'applicability' },
        ),
      )
    }

    const seenRefs = new Set<string>()
    for (const ref of iv.activities) {
      usedActivities.add(ref.ref)

      const referenced = project.activities[ref.ref]
      if (
        referenced &&
        activityKind(referenced) === 'process' &&
        calledActivities(referenced).length === 0
      ) {
        issues.push(
          issue(
            'process-activity.no-calls',
            'warning',
            `"${ref.ref}" is a segment but calls no activity, so opening it would do nothing.`,
            { ...loc, activityId: ref.ref },
          ),
        )
      }

      if (!activityIds.has(ref.ref)) {
        issues.push(
          issue(
            'intervention.dangling-activity',
            'error',
            `"${ref.ref}" is listed in this intervention but is not an activity in this project.`,
            { ...loc, activityId: ref.ref },
          ),
        )
      }
      if (seenRefs.has(ref.ref)) {
        issues.push(
          issue(
            'intervention.duplicate-activity',
            'warning',
            `"${ref.ref}" is listed twice on this intervention. Keep one reference to the same activity file.`,
            { ...loc, activityId: ref.ref },
          ),
        )
      }
      seenRefs.add(ref.ref)
    }
  }

  for (const [name, ids] of seenNames) {
    if (ids.length < 2) continue
    for (const id of ids) {
      issues.push(
        issue(
          'intervention.duplicate-name',
          'error',
          `${ids.length} interventions share the name "${name}". The name identifies an intervention's form and must be unique.`,
          { interventionId: id },
        ),
      )
    }
  }

  // Orphaned activities are a normal mid-authoring state, so this is information, not a
  // warning - but hiding it is how work gets lost. A normal activity called by a process
  // activity is not orphaned, even though no intervention names it directly.
  const called = new Set<string>()
  for (const activity of Object.values(project.activities)) {
    for (const id of calledActivities(activity)) called.add(id)
  }
  for (const id of Object.keys(project.activities).sort()) {
    // A building block is used, never listed: an unused one is reported as such.
    if (
      usedActivities.has(id) ||
      called.has(id) ||
      activityKind(project.activities[id]!) === 'block'
    )
      continue
    issues.push(
      issue(
        'activity.unassigned',
        'info',
        'This activity belongs to no intervention, so it will not be offered to a health worker.',
        { activityId: id },
      ),
    )
  }

  return issues
}

function validateTerminology(project: Project): Issue[] {
  const issues: Issue[] = []
  // Names a text may inject: every node name, and every CQL library define.
  const known = new Set<string>()
  for (const a of Object.values(project.activities)) {
    for (const n of Object.values(a.nodes)) if (n.name) known.add(n.name)
  }
  for (const source of Object.values(project.libraries)) {
    for (const m of source.matchAll(/define\s+"?([^":]+?)"?\s*:/g)) known.add((m[1] ?? '').trim())
  }
  for (const cs of Object.values(project.codeSystems)) {
    for (const code of cs.conceptOrder) {
      const c = cs.concepts[code]
      if (!c) continue
      // Both or neither: a path is meaningless without knowing what it is relative to
      // (tricc_oo/feature/20260826-concept-persistence-mapping.md §1).
      if (c.targetPath && !c.targetResource) {
        issues.push(
          issue(
            'concept.path-without-resource',
            'error',
            `"${code}" declares where it is stored but not on which resource. Set the target resource, or remove the path.`,
            { conceptCode: code, codeSystem: cs.id, field: 'targetPath' },
          ),
        )
      }
      // A stored document the schema refuses: the text shows its Markdown value instead.
      const broken = c.designations.map(designationDocError).find((e) => e !== undefined)
      if (broken) {
        issues.push(
          issue(
            'text.invalid-doc',
            'warning',
            `A formatted text of "${code}" cannot be read (${broken}), so its plain Markdown is shown instead. Open the text and save it again to repair it.`,
            { conceptCode: code, codeSystem: cs.id, field: 'designation' },
          ),
        )
      }
      for (const d of c.designations) {
        for (const id of imageRefs(sharedDesignationText(d))) {
          if (!project.images?.[id]) {
            issues.push(
              issue(
                'image.missing',
                'error',
                `A text of "${code}" shows the image "${id}", which is not in the image library. Add it on the Media tab, or remove the picture from the text.`,
                { conceptCode: code, codeSystem: cs.id, field: 'designation' },
              ),
            )
          }
        }
        for (const name of references(sharedDesignationText(d))) {
          if (!known.has(name)) {
            issues.push(
              issue(
                'text.unknown-reference',
                'error',
                `A text of "${code}" shows \${${name}}, but no question or calculation is called "${name}". Rename it to an existing name, or remove it.`,
                { conceptCode: code, codeSystem: cs.id, field: 'designation' },
              ),
            )
          }
        }
      }
      const interventionIds = new Set(project.interventions.map((iv) => iv.id))
      const seen = new Set<string>()
      for (const d of c.designations) {
        const scope = designationInterventions(d)
        for (const id of scope) {
          if (!interventionIds.has(id)) {
            issues.push(
              issue(
                'concept.unknown-intervention',
                'warning',
                `A text of "${code}" is meant for the intervention "${id}", which this project does not have. Pick an existing intervention, or make the text apply to all.`,
                { conceptCode: code, codeSystem: cs.id, field: 'designation' },
              ),
            )
          }
        }
        const flavour = designationFlavour(d)
        if (flavour !== undefined && !FLAVOUR_CODE.test(flavour)) {
          issues.push(
            issue(
              'concept.flavour-code',
              'error',
              `"${code}" has a flavour named "${flavour}". A flavour name uses lowercase letters, digits and _, like second or after_dose.`,
              { conceptCode: code, codeSystem: cs.id, field: 'designation' },
            ),
          )
        }
        const key = `${designationUse(d) ?? `${d.use?.system}|${d.use?.code}`}|${d.language}|${[...scope].sort().join(',')}|${flavour ?? ''}`
        if (seen.has(key)) {
          issues.push(
            issue(
              'concept.duplicate-designation',
              'error',
              `"${code}" has two ${designationUse(d) ?? 'other'} texts in "${d.language}" for the same interventions and flavour. Keep one.`,
              { conceptCode: code, codeSystem: cs.id, field: 'designation' },
            ),
          )
        }
        seen.add(key)
      }
      // A retrieval's value type comes from its function or the concept it reads; a `#code`
      // concept is the label of a logic-library retrieval.
      if (!c.dataType && !c.retrieval && !isRetrievalCode(code)) {
        issues.push(
          issue(
            'concept.no-datatype',
            'warning',
            `"${code}" has no data type, so nothing can check that the questions bound to it capture the right kind of answer.`,
            { conceptCode: code, codeSystem: cs.id, field: 'dataType' },
          ),
        )
      }
    }
  }

  const shown = new Set<string>()
  for (const cs of Object.values(project.codeSystems)) {
    for (const c of Object.values(cs.concepts)) {
      for (const d of c.designations)
        for (const id of imageRefs(sharedDesignationText(d))) shown.add(id)
    }
  }
  for (const id of Object.keys(project.images ?? {}).sort()) {
    if (!shown.has(id)) {
      issues.push(
        issue('image.unused', 'info', `The image "${id}" is not shown by any text.`, {
          imageId: id,
        }),
      )
    }
  }

  if (Object.keys(project.codeSystems).length === 0) {
    issues.push(
      issue(
        'project.no-terminology',
        'warning',
        'This project has no concept dictionary, so nothing that is captured can be coded.',
        {},
      ),
    )
  }

  return issues
}

export { validateActivity }

/**
 * Flavours (feature/20261125-concept-text-flavours.md): a concept collected again in another
 * repeat slot showing the same text as the first, and a flavour no node picks. Information only.
 */
function validateFlavours(project: Project): Issue[] {
  const issues: Issue[] = []
  const lang = project.languages.default
  type At = { activityId: string; nodeId: string; flavour?: string }
  // Concept → repeat slot → the first node in it; concept → the flavours its nodes pick.
  const slotsOf = new Map<string, Map<number, At>>()
  const picked = new Map<string, Set<string>>()
  for (const activityId of Object.keys(project.activities).sort()) {
    const activity = project.activities[activityId]!
    for (const nodeId of activity.nodeOrder) {
      const node = activity.nodes[nodeId]
      if (!node || !TEXT_NODE_TYPES.includes(node.type)) continue
      const key = nodeConceptKey(project, node)
      if (!key) continue
      const id = `${key.system}|${key.code}`
      const slots = slotsOf.get(id) ?? new Map<number, At>()
      const slot = node.repeat ?? 1
      if (!slots.has(slot)) slots.set(slot, { activityId, nodeId, flavour: node.flavour })
      slotsOf.set(id, slots)
      if (node.flavour) picked.set(id, (picked.get(id) ?? new Set()).add(node.flavour))
    }
  }
  for (const cs of Object.values(project.codeSystems)) {
    for (const code of cs.conceptOrder) {
      const c = cs.concepts[code]
      if (!c) continue
      const id = `${cs.url}|${code}`
      const slots = slotsOf.get(id) ?? new Map<number, At>()
      const numbered = [...slots.keys()].filter((s) => s >= 1).sort((a, b) => a - b)
      const first = numbered[0]
      if (first !== undefined) {
        const textOf = (at: At) => conceptText(c, 'q-display', lang, lang, { flavour: at.flavour })
        const firstText = textOf(slots.get(first)!)
        for (const slot of numbered.slice(1)) {
          const at = slots.get(slot)!
          if (textOf(at) !== firstText) continue
          issues.push(
            issue(
              'concept.repeat-text-same',
              'info',
              `Repeat ${slot} of "${code}" shows the same text as repeat ${first}. Pick or add a flavour for it, for example "Measure it again".`,
              {
                activityId: at.activityId,
                nodeId: at.nodeId,
                conceptCode: code,
                codeSystem: cs.id,
                field: 'flavour',
              },
            ),
          )
        }
      }
      const used = picked.get(id) ?? new Set<string>()
      for (const flavour of conceptFlavours(c)) {
        if (used.has(flavour)) continue
        issues.push(
          issue(
            'concept.flavour-unused',
            'info',
            `No question shows the flavour "${flavour}" of "${code}". Pick it on a question, or remove it.`,
            { conceptCode: code, codeSystem: cs.id, field: 'designation' },
          ),
        )
      }
    }
  }
  return issues
}
