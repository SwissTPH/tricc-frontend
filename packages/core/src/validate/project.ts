import type { Project } from '../model/types.js'
import { activityKind, calledActivities } from '../model/activity-kind.js'
import { IMPLEMENTED_TRIGGER_MODES } from '../format/schema/project.js'
import { isOpenHandoff } from '../format/schema/expression.js'
import { validateActivity, MACHINE_NAME } from './activity.js'
import { validateParams } from './params.js'
import { validateRetrievals } from './retrievals.js'
import { issue, type Issue } from './types.js'
import { designationInterventions, designationUse } from '../terminology/designation.js'
import { designationText, imageRefs, references } from '../text/message.js'
import { continueWithStatus, ucumSeconds } from '../model/follow-up.js'

/**
 * Project-scoped rules: everything that cannot be decided from one activity alone.
 * Runs on save and on export (feature/20260825-activity-editor.md §8).
 */
export function validateProject(project: Project): Issue[] {
  const issues: Issue[] = []

  for (const id of Object.keys(project.activities).sort()) {
    const a = project.activities[id]
    if (a) issues.push(...validateActivity(a, project))
  }

  issues.push(...duplicateActivityNames(project))
  issues.push(...validateCrossActivity(project))
  issues.push(...validateInterventions(project))
  issues.push(...validateTerminology(project))
  issues.push(...validateParams(project))
  issues.push(...validateRetrievals(project))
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
      if (node.type === 'continue_with') {
        if (node.intervention && !project.interventions.some((iv) => iv.id === node.intervention)) {
          issues.push(
            issue(
              'continue_with.missing-intervention',
              'error',
              `This follow-up points at "${node.intervention}", which is not an intervention in this project. Choose one from the list.`,
              { activityId, nodeId: node.id, field: 'intervention' },
            ),
          )
        }
        if (node.delay && !ISO_PERIOD.test(node.delay)) {
          issues.push(
            issue(
              'continue_with.delay',
              'warning',
              `The delay "${node.delay}" is not an ISO-8601 period such as P3D. An intervention start.due stays a UCUM duration and is a different field.`,
              { activityId, nodeId: node.id, field: 'delay' },
            ),
          )
        }
        // tricc_oo exports the target's follow-up start, never this node.
        for (const status of continueWithStatus(project, activityId, node)) {
          if (status.state === 'matches') continue
          issues.push(
            issue(
              'continue_with.no-follow-up-start',
              'warning',
              status.state === 'missing'
                ? `"${status.target}" has no follow-up start on "${status.parent}", so no follow-up is built. Create it from this node or in the intervention settings.`
                : `The follow-up start of "${status.target}" on "${status.parent}" has another condition or due than this node. The start is what is exported; update it from this node or in the intervention settings.`,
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

  // link_out must have a matching link_in somewhere, and vice versa.
  const linkOuts = new Map<string, { activityId: string; nodeId: string }[]>()
  const linkIns = new Map<string, { activityId: string; nodeId: string }[]>()
  for (const [activityId, activity] of Object.entries(project.activities)) {
    for (const node of Object.values(activity.nodes)) {
      const key = node.name ?? node.link
      if (!key) continue
      const entry = { activityId, nodeId: node.id }
      if (node.type === 'link_out') linkOuts.set(key, [...(linkOuts.get(key) ?? []), entry])
      if (node.type === 'link_in') linkIns.set(key, [...(linkIns.get(key) ?? []), entry])
    }
  }
  for (const [key, entries] of linkOuts) {
    if (linkIns.has(key)) continue
    for (const e of entries) {
      issues.push(
        issue(
          'link.unmatched-out',
          'error',
          `Nothing receives this link. Add a matching link-in named "${key}", or remove this link-out.`,
          { activityId: e.activityId, nodeId: e.nodeId },
        ),
      )
    }
  }
  for (const [key, entries] of linkIns) {
    if (linkOuts.has(key)) continue
    for (const e of entries) {
      issues.push(
        issue(
          'link.unmatched-in',
          'warning',
          `Nothing sends to this link, so it will never be entered. Add a matching link-out named "${key}".`,
          { activityId: e.activityId, nodeId: e.nodeId },
        ),
      )
    }
  }

  return issues
}

/** ISO-8601 duration with at least one component. Not the UCUM spelling `3 d`. */
const ISO_PERIOD = /^P(?!$)(\d+Y)?(\d+M)?(\d+W)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+S)?)?$/

/** tricc_oo `TriccInterventionStart` rules for `on: follow_up` (project_config.py). */
function validateFollowUps(project: Project, iv: Project['interventions'][number]): Issue[] {
  const issues: Issue[] = []
  const loc = { interventionId: iv.id, field: 'followUps' }
  const ids = new Set(project.interventions.map((other) => other.id))
  const duration = (value: string | undefined, label: string) => {
    if (value === undefined || ucumSeconds(value) !== undefined) return
    issues.push(
      issue(
        'intervention.follow-up-duration',
        'error',
        `${label} "${value}" is not a UCUM time quantity such as "3 d" (units s, min, h, d, wk, mo).`,
        loc,
      ),
    )
  }
  for (const f of iv.followUps ?? []) {
    if (!f.intervention) {
      issues.push(
        issue(
          'intervention.follow-up-parent',
          'error',
          'A follow-up start names no parent intervention.',
          loc,
        ),
      )
    } else if (f.intervention === iv.id || !ids.has(f.intervention)) {
      issues.push(
        issue(
          'intervention.follow-up-parent',
          'error',
          f.intervention === iv.id
            ? 'An intervention cannot be a follow-up of itself.'
            : `The follow-up start names "${f.intervention}", which is not an intervention in this project.`,
          loc,
        ),
      )
    }
    if (f.due === undefined || f.due === '') {
      issues.push(
        issue(
          'intervention.follow-up-due',
          'error',
          'A follow-up start needs a due delay after its parent, such as "0 d".',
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

    issues.push(...validateFollowUps(project, iv))

    // A follow-up only intervention has no demand condition: its intent describes the follow-up.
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
      for (const d of c.designations) {
        for (const id of imageRefs(designationText(d))) {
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
        for (const name of references(designationText(d))) {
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
        const key = `${designationUse(d) ?? `${d.use?.system}|${d.use?.code}`}|${d.language}|${[...scope].sort().join(',')}`
        if (seen.has(key)) {
          issues.push(
            issue(
              'concept.duplicate-designation',
              'error',
              `"${code}" has two ${designationUse(d) ?? 'other'} texts in "${d.language}" for the same interventions. Keep one.`,
              { conceptCode: code, codeSystem: cs.id, field: 'designation' },
            ),
          )
        }
        seen.add(key)
      }
      // A retrieval's value type comes from its function or the concept it reads.
      if (!c.dataType && !c.retrieval) {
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
      for (const d of c.designations) for (const id of imageRefs(designationText(d))) shown.add(id)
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
