import type { Activity, Project, TriccNode } from '../model/types.js'
import {
  INJECTED_ONLY_TYPES,
  canBranchFrom,
  hasInternalName,
  isExtensionTarget,
  isSelect,
  isTextNode,
  needsName,
} from '../format/schema/node-types.js'
import { NODE_TYPE_SPECS } from '../format/schema/node-spec.js'
import { lookupConcept, nodeConceptKey, populateSourceKey } from '../terminology/usage.js'
import { isIsoPeriod } from '../terminology/retrieval.js'
import { conceptFlavours } from '../terminology/designation.js'
import { isOpenHandoff } from '../format/schema/expression.js'
import { activityKind, processOf } from '../model/activity-kind.js'
import { entryTargets, processLabels, usesSegments } from '../segments/segments.js'
import { langMessage } from '../lang/messages.js'
import { danglingCalculates } from '../model/dangling.js'
import { issue, type Issue } from './types.js'

/**
 * Activity-scoped authoring rules.
 *
 * Messages state what is wrong, why it matters clinically, and the next action —
 * never only the first (guided-authoring §8).
 */
/** Machine names of activities and interventions. */
export const MACHINE_NAME = /^[A-Za-z][A-Za-z0-9_.-]*$/

/**
 * Whether a page rooted by `start` must name its own process: unless a segment row runs it (the
 * row gives the process), and always when an intervention without `segments:` lists it (it is
 * chained by its own process there). Without a project: it must.
 */
function needsOwnProcess(id: string, project: Project | undefined): boolean {
  if (!project) return true
  let runByRow = false
  for (const iv of project.interventions) {
    if (!usesSegments(iv)) {
      if (iv.activities.some((r) => r.ref === id)) return true
    } else if (iv.segments!.some((entry) => entryTargets(entry, project).includes(id)))
      runByRow = true
  }
  return !runByRow
}

export function validateActivity(activity: Activity, project?: Project): Issue[] {
  const nodes = Object.values(activity.nodes)
  return [
    ...settingsIssues(activity),
    ...structureIssues(activity, nodes, project),
    ...reachabilityIssues(activity, nodes, project),
    ...nodeIssues(activity, nodes, project),
    ...validateEdges(activity),
  ]
}

/** The activity's own settings: name pattern and an unwritten applicability. */
function settingsIssues(activity: Activity): Issue[] {
  const issues: Issue[] = []

  if (activity.name !== undefined && !MACHINE_NAME.test(activity.name)) {
    issues.push(
      issue(
        'activity.name-pattern',
        'error',
        'An activity name starts with a letter and uses only letters, digits, ".", "_" and "-".',
        { activityId: activity.id, field: 'name' },
      ),
    )
  }
  if (isOpenHandoff(activity.applicability)) {
    issues.push(
      issue(
        'expression.open-handoff',
        'error',
        'The intent for this activity applicability is written but the logic is not. It cannot be exported until someone expresses it in CQL.',
        { activityId: activity.id, field: 'applicability' },
      ),
    )
  }
  return issues
}

/** Entry points, the process a process activity starts, extension links and the end node. */
function structureIssues(activity: Activity, nodes: TriccNode[], project?: Project): Issue[] {
  const issues: Issue[] = []

  const starts = nodes.filter(
    (n) => n.type === 'start' || n.type === 'activity_start' || n.type === 'block_start',
  )
  if (starts.length === 0) {
    issues.push(
      issue(
        'activity.no-start',
        'error',
        'This activity has no entry point, so nothing can reach it. Add a start node.',
        { activityId: activity.id },
      ),
    )
  } else if (starts.length > 1) {
    issues.push(
      issue(
        'activity.multiple-starts',
        'error',
        `This activity has ${starts.length} entry points. An activity is entered in exactly one place - remove the extra start nodes.`,
        { activityId: activity.id },
      ),
    )
  }

  // A drawn segment page (rooted by `start`) with no `process` takes its one process label; with
  // several, tricc_oo cannot tell which process it starts (tricc#207 §2.1, `_read_labels`). With
  // neither, a segment row that runs it gives its process; listed by an intervention without
  // `segments:`, or run by no row, it must say which process it starts (as before segments).
  if (activityKind(activity) === 'process' && !processOf(activity, project?.processes)) {
    const labels = processLabels(activity, project?.processes)
    if (labels.length === 0 && needsOwnProcess(activity.id, project))
      issues.push(
        issue(
          'process-activity.no-process',
          'error',
          'This segment does not say which CPG process it starts. Choose the one it begins.',
          { activityId: activity.id, field: 'process' },
        ),
      )
    if (labels.length > 1)
      issues.push(
        issue(
          'E_SEGMENT_PROCESS',
          'error',
          langMessage('E_SEGMENT_PROCESS', {
            where: `activity '${activity.id}'`,
            reason: `it is rooted by start and has the process labels ${labels.join(', ')}; a segment page runs in one process`,
          }),
          { activityId: activity.id, field: 'labels' },
        ),
      )
  }

  // An edge into Not available attaches it to the question; it is never a branch.
  for (const e of Object.values(activity.edges)) {
    const target = activity.nodes[e.target]
    if (target && isExtensionTarget(target.type) && e.value) {
      issues.push(
        issue(
          'edge.extension-conditional',
          'warning',
          'This link attaches Not available to its question, so it takes no condition. The condition is ignored on export. Clear it.',
          { activityId: activity.id, edgeId: e.id, field: 'value' },
          { label: 'Clear the condition', kind: 'edge.clear-value' },
        ),
      )
    }
  }

  const ends = nodes.filter((n) => n.type === 'end' || n.type === 'activity_end')
  if (ends.length === 0) {
    issues.push(
      issue(
        'activity.no-end',
        'warning',
        'This activity never finishes. Add an end node so the flow has somewhere to arrive.',
        { activityId: activity.id },
      ),
    )
  }
  return issues
}

/** Nodes nothing leads to, found by a walk from the starts and from dangling calculations. */
function reachabilityIssues(
  activity: Activity,
  nodes: TriccNode[],
  project: Project | undefined,
): Issue[] {
  const issues: Issue[] = []
  const at = (n: TriccNode) => ({ activityId: activity.id, nodeId: n.id })

  const starts = nodes.filter(
    (n) => n.type === 'start' || n.type === 'activity_start' || n.type === 'block_start',
  )

  const outgoing = new Map<string, string[]>()
  for (const e of Object.values(activity.edges)) {
    const list = outgoing.get(e.source) ?? []
    list.push(e.target)
    outgoing.set(e.source, list)
  }
  const reachable = new Set<string>()
  // A calculation with no link into it starts a path of its own, followed when it is true.
  const queue = [...starts.map((s) => s.id), ...danglingCalculates(activity, project)]
  while (queue.length > 0) {
    const id = queue.shift() as string
    if (reachable.has(id)) continue
    reachable.add(id)
    for (const next of outgoing.get(id) ?? []) queue.push(next)
  }
  for (const n of nodes) {
    // A calculation with no link and no expression is reported as calculate.no-expression.
    if (reachable.has(n.id) || NODE_TYPE_SPECS[n.type]?.unreachableOk) continue
    issues.push(
      issue(
        'node.unreachable',
        'warning',
        'Nothing leads here, so this will never be asked. Connect it to the flow, or delete it.',
        at(n),
      ),
    )
  }
  return issues
}

/** Per-node rules, then duplicate names within a repeat slot. */
function nodeIssues(activity: Activity, nodes: TriccNode[], project: Project | undefined): Issue[] {
  const issues: Issue[] = []
  const targeted = new Set(Object.values(activity.edges).map((e) => e.target))
  const at = (n: TriccNode) => ({ activityId: activity.id, nodeId: n.id })

  const namesBySlot = new Map<string, TriccNode[]>()

  for (const n of nodes) {
    if ((INJECTED_ONLY_TYPES as readonly string[]).includes(n.type)) {
      issues.push(
        issue(
          'node.injected-type',
          'error',
          `"${n.type}" is created by TRICC during conversion and cannot be authored. This file looks like a processed graph rather than an authored one.`,
          at(n),
        ),
      )
    }

    if (isSelect(n.type) && n.type !== 'select_yesno' && (!n.options || n.options.length === 0)) {
      issues.push(
        issue(
          'select.no-options',
          'error',
          'This question offers nothing to choose. Add the possible answers.',
          at(n),
        ),
      )
    }

    // tricc_oo takes the first "none" answer it finds (get_none_option); a second one is ignored.
    if ((n.options ?? []).filter((o) => o.is_none).length > 1) {
      issues.push(
        issue(
          'select.several-none',
          'warning',
          'More than one answer is marked "none of these". Keep one.',
          { ...at(n), field: 'options' },
        ),
      )
    }

    // A calculation with no expression that a link leads to is sequence-driven: tricc_oo works it
    // out from the paths before it (get_prev_node_expression), true when one was followed.
    if (n.type === 'calculate' && !n.calculate?.expression && !targeted.has(n.id)) {
      issues.push(
        issue(
          'calculate.no-expression',
          'error',
          isOpenHandoff(n.calculate)
            ? 'The intent for this calculation is written but the logic is not. Someone needs to express it in CQL before this can be exported.'
            : 'This calculation has no expression, so it will always be empty. Write what it should compute.',
          { ...at(n), field: 'calculate' },
        ),
      )
    }

    if (n.type === 'rhombus' && !n.reference) {
      issues.push(
        issue(
          'rhombus.no-reference',
          'error',
          'This decision needs to know which earlier answer it checks. Pick the question whose answer decides this branch.',
          { ...at(n), field: 'reference' },
        ),
      )
    }

    if (n.type === 'wait' && !n.reference) {
      issues.push(
        issue(
          'wait.no-reference',
          'error',
          'This wait does not say what it is waiting for. Choose the node or activity that must complete first.',
          { ...at(n), field: 'reference' },
        ),
      )
    }

    if (n.type === 'goto' && !n.link) {
      issues.push(
        issue(
          'goto.no-link',
          'error',
          'This jump has no destination. Choose the activity it goes to.',
          { ...at(n), field: 'link' },
        ),
      )
    }

    if (needsName(n.type) && !n.name) {
      issues.push(
        issue(
          'node.missing-name',
          'error',
          'This node captures a value, so it needs a name - that is how other logic refers to its answer.',
          { ...at(n), field: 'name' },
        ),
      )
    }

    // A question's text lives on its concept. Without one the form has nothing to show.
    if (project && isTextNode(n.type) && (n.name || n.concept) && !nodeConceptKey(project, n)) {
      issues.push(
        issue(
          'node.missing-concept',
          'error',
          'This question has no concept in the data dictionary, so it has no text. Create one from its name, or pick an existing concept.',
          { ...at(n), field: 'concept' },
          { label: 'Create the concept', kind: 'concept.create' },
        ),
      )
    }

    // The flow is the logic: a relevance on a node skips it where the diagram does not show it
    // (feature/20261229-answers-dialog.md §1.2). It still converts until removed.
    if (n.relevance?.expression?.trim() || Object.keys(n.relevance?.intent ?? {}).length) {
      issues.push(
        issue(
          'node.relevance',
          'warning',
          'This node has a relevance, which the diagram does not show. Use the flow (a decision, an edge condition) instead, then remove it.',
          { ...at(n), field: 'relevance' },
          { label: 'Remove the relevance', kind: 'node.remove-relevance' },
        ),
      )
    }

    // A flavour is one of the concept's texts; one the concept lacks shows the default.
    if (project && n.flavour) {
      const concept = lookupConcept(project, nodeConceptKey(project, n))
      if (concept && !conceptFlavours(concept).includes(n.flavour)) {
        issues.push(
          issue(
            'node.unknown-flavour',
            'warning',
            `This question shows the flavour "${n.flavour}", which "${concept.code}" does not have, so it shows the default text. Pick another flavour.`,
            { ...at(n), field: 'flavour' },
          ),
        )
      }
    }

    if (n.type === 'populate') {
      const timed = n.context === 'encounter' || n.context === 'history'
      if (timed && n.period !== undefined && !isIsoPeriod(n.period)) {
        issues.push(
          issue(
            'populate.period',
            'warning',
            `The period "${n.period}" is not an ISO-8601 period, so the export cannot tell how far back to read. Write it like P30D (30 days) or P6M (6 months).`,
            { ...at(n), field: 'period' },
          ),
        )
      }
      if (
        project &&
        n.source !== undefined &&
        !lookupConcept(project, populateSourceKey(project, n))
      ) {
        issues.push(
          issue(
            'populate.source',
            'warning',
            'The source concept of this prefilled value is not in the data dictionary, so the export does not know what to read. Pick a concept from the dictionary.',
            { ...at(n), field: 'source' },
          ),
        )
      }
    }

    // A goto, a decision or a start/end carries its name as an internal id the author never
    // sees or edits, so no name rule may flag it.
    if (n.name && !hasInternalName(n.type)) {
      // Uniqueness is per (name, repeat slot): the same concept captured in two slots is
      // a deliberate pattern, not a collision (tricc_oo concept-repeat).
      const key = `${n.name} ${n.repeat ?? 1}`
      const list = namesBySlot.get(key) ?? []
      list.push(n)
      namesBySlot.set(key, list)
    }

    for (const [field, expr] of expressionFields(n)) {
      if (isOpenHandoff(expr)) {
        issues.push(
          issue(
            'expression.open-handoff',
            'error',
            `The intent for "${field}" is written but the logic is not. This cannot be exported until someone expresses it in CQL.`,
            { ...at(n), field },
          ),
        )
      }
    }

    if (n.save !== undefined) {
      issues.push(
        issue(
          'node.deprecated-save',
          'warning',
          'The "save" attribute is deprecated. Where an answer lands now follows from its concept - bind the right concept, or express the derivation in CQL.',
          { ...at(n), field: 'save' },
        ),
      )
    }

    if (n.concept && project) {
      const cs = project.codeSystems[n.concept.system]
      if (!cs) {
        issues.push(
          issue(
            'concept.unknown-system',
            'error',
            `No code system "${n.concept.system}" is part of this project, so this concept cannot be resolved.`,
            { ...at(n), field: 'concept' },
          ),
        )
      } else if (!cs.concepts[n.concept.code]) {
        issues.push(
          issue(
            'concept.unknown-code',
            'error',
            `"${n.concept.code}" is not in the project's terminology. Add the concept, or pick a different one.`,
            { ...at(n), field: 'concept' },
          ),
        )
      }
    }
  }

  for (const [key, list] of namesBySlot) {
    if (list.length < 2) continue
    const [name, slot] = key.split(' ')
    for (const n of list) {
      issues.push(
        issue(
          'node.duplicate-name',
          'error',
          `${list.length} nodes are named "${name}" in repeat slot ${slot}. Expressions referring to that name would be ambiguous - rename, or put them in different repeat slots.`,
          { ...at(n), field: 'name' },
        ),
      )
    }
  }
  return issues
}

function expressionFields(n: TriccNode): [string, NonNullable<TriccNode['relevance']>][] {
  const out: [string, NonNullable<TriccNode['relevance']>][] = []
  for (const f of ['relevance', 'calculate', 'expression', 'constraint'] as const) {
    const v = n[f]
    if (v) out.push([f, v])
  }
  // An answer's condition, "Enable when" (feature/20261229-answers-dialog.md §1.1).
  for (const o of n.options ?? []) if (o.relevance) out.push([`options.${o.id}`, o.relevance])
  return out
}

const AFFIRMATIVE = new Set(['yes', 'oui'])
const NEGATIVE = new Set(['no', 'non'])
const DEPRECATED_CONTINUE = new Set(['follow', 'suivre'])

function validateEdges(activity: Activity): Issue[] {
  const issues: Issue[] = []
  const branchesBySource = new Map<string, { yes: number; no: number }>()

  for (const e of Object.values(activity.edges)) {
    const loc = { activityId: activity.id, edgeId: e.id }

    if (!activity.nodes[e.source]) {
      issues.push(
        issue(
          'edge.dangling-source',
          'error',
          'This connection starts from a node that no longer exists.',
          loc,
        ),
      )
    }
    if (!activity.nodes[e.target]) {
      issues.push(
        issue(
          'edge.dangling-target',
          'error',
          'This connection points at a node that no longer exists.',
          loc,
        ),
      )
    }
    if (e.source === e.target) {
      issues.push(
        issue('edge.self-loop', 'error', 'A connection cannot lead back to its own node.', loc),
      )
    }

    const v = e.value?.trim().toLowerCase()
    if (v && DEPRECATED_CONTINUE.has(v)) {
      issues.push(
        issue(
          'edge.deprecated-continue',
          'warning',
          `"${e.value}" is a deprecated spelling of "continue". It still works; saving this activity will update it.`,
          loc,
          { label: 'Rewrite as "continue"', kind: 'edge.normalize-continue' },
        ),
      )
    }
    if (v && (AFFIRMATIVE.has(v) || NEGATIVE.has(v))) {
      const counts = branchesBySource.get(e.source) ?? { yes: 0, no: 0 }
      if (AFFIRMATIVE.has(v)) counts.yes++
      else counts.no++
      branchesBySource.set(e.source, counts)

      const src = activity.nodes[e.source]
      if (src && !canBranchFrom(src.type)) {
        // Warning rather than error: the editor prevents creating these at connect time,
        // so anything reaching here came from a hand-edited or imported file. Blocking
        // export on a pattern we have not verified against a real corpus would stop a
        // legitimate author; surfacing it does not.
        issues.push(
          issue(
            'edge.branch-from-non-branching',
            'warning',
            `A "${v}" branch only makes sense from a question or decision that has an answer. "${src.type}" does not, so this branch may never be taken.`,
            loc,
          ),
        )
      }
    }
  }

  for (const [source, counts] of branchesBySource) {
    if (counts.yes > 1 || counts.no > 1) {
      issues.push(
        issue(
          'edge.duplicate-branch',
          'error',
          'This node has more than one branch for the same answer, so which path is taken is undefined. Keep one of each.',
          { activityId: activity.id, nodeId: source },
        ),
      )
    }
  }

  return issues
}
