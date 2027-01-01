import {
  calculateCodeSystem,
  conceptText,
  isCalculated,
  lookupConcept,
  nodeConceptKey,
  projectRetrievals,
  resolve,
  retrieveCodeSystem,
  type Project,
  type TriccNode,
  isRetrievalCode,
  offeredOn,
  blockUses,
  isBlock,
} from '@tricc/core'
import { presentCql } from './present.js'

/**
 * A quoted CQL name resolved to something an author can read.
 *
 * The file keeps the code. The chip shows `label` when it differs from `code`.
 */
/** What a name holds, for the completion scope picker. */
export type NameKind = 'input' | 'calculated' | 'prefilled'

export interface ExpressionName {
  code: string
  label: string
  source: 'concept' | 'question' | 'retrieval'
  /** Collected (a question or an input concept), computed, or read before the consultation. */
  kind?: NameKind
  system?: string
  definition?: string
  activityId?: string
  activityTitle?: string
  nodeId?: string
}

/** Names a fragment can refer to, preferring the activity that is open. */
export function expressionNames(
  project: Project,
  lang: string,
  preferActivityId?: string,
): Map<string, ExpressionName> {
  const map = new Map<string, ExpressionName>()
  const activities = Object.values(project.activities)
  const ordered = [
    ...activities.filter((activity) => activity.id !== preferActivityId),
    ...activities.filter((activity) => activity.id === preferActivityId),
  ]

  for (const activity of ordered) {
    // A block's fields are read outside it by their names at each use (below), never by their
    // template names (feature/20261106-block-outputs-and-abstract-concepts.md §1.2).
    if (isBlock(activity) && activity.id !== preferActivityId) continue
    const activityTitle = resolve(activity.title, lang, lang) ?? activity.id
    for (const nodeId of activity.nodeOrder) {
      const node = activity.nodes[nodeId]
      if (!node) continue
      const info = nameForNode(node, project, lang, activity.id, activityTitle)
      if (!info) continue
      for (const code of nameKeys(node)) put(map, code, { ...info, code })
    }
  }

  // What each Use block gives back, by its name at that use, labelled from its concept.
  for (const use of blockUses(project)) {
    const caller = project.activities[use.callerId]!
    for (const output of use.outputs) {
      if (output.name === undefined || map.has(output.name)) continue
      put(map, output.name, {
        code: output.name,
        label: output.label ?? '',
        source: output.concept ? 'concept' : 'question',
        kind: output.kind === 'calculation' ? 'calculated' : 'input',
        ...(output.concept?.definition !== undefined && {
          definition: output.concept.definition,
        }),
        activityId: use.callerId,
        activityTitle: resolve(caller.title, lang, lang) ?? caller.id,
        nodeId: use.call.id,
      })
    }
  }

  const calc = calculateCodeSystem(project)
  const ret = retrieveCodeSystem(project)
  for (const system of Object.values(project.codeSystems)) {
    for (const concept of Object.values(system.concepts)) {
      // An abstract concept is only a name inside its block (it has one concept per use).
      if (!offeredOn(concept, preferActivityId)) continue
      // A concept without a display is still found by its code.
      const existing = map.get(concept.code)
      const label =
        conceptText(concept, 'display', lang, project.languages.default) ||
        existing?.label ||
        concept.code
      map.set(concept.code, {
        code: concept.code,
        label,
        source: concept.retrieval || isRetrievalCode(concept.code) ? 'retrieval' : 'concept',
        kind:
          // A library retrieval's label is a calculate concept with its `#code`.
          concept.retrieval || system === ret || isRetrievalCode(concept.code)
            ? 'prefilled'
            : system === calc
              ? 'calculated'
              : (existing?.kind ?? 'input'),
        system: system.title || system.name || concept.system,
        definition: concept.definition,
        activityId: existing?.activityId,
        activityTitle: existing?.activityTitle,
        nodeId: existing?.nodeId,
      })
    }
  }

  // Retrievals of the logic library without a label concept are still names.
  for (const r of projectRetrievals(project)) {
    if (map.has(r.code)) continue
    map.set(r.code, {
      code: r.code,
      label: r.label ?? r.code,
      source: 'retrieval',
      kind: 'prefilled',
    })
  }

  return map
}

/** The fragment with quoted names shown as labels. The source string is not changed. */
export function renderCqlLabels(source: string, names: Map<string, ExpressionName>): string {
  const { tokens } = presentCql(source)
  return tokens
    .map((token) => {
      if (token.kind !== 'name' || !token.label) return token.text
      const info = names.get(token.label)
      if (!info || info.label === info.code) return token.label
      return truncateLabel(info.label)
    })
    .join('')
}

export function truncateLabel(label: string, max = 50): string {
  if (label.length <= max) return label
  return `${label.slice(0, max - 1)}…`
}

function nameForNode(
  node: TriccNode,
  project: Project,
  lang: string,
  activityId: string,
  activityTitle: string,
): Omit<ExpressionName, 'code'> | undefined {
  if (nameKeys(node).length === 0) return undefined
  const conceptKey = nodeConceptKey(project, node)
  const concept = lookupConcept(project, conceptKey)
  const fromConcept = conceptText(concept, 'display', lang, project.languages.default)
  const fromNode = resolve(node.label, lang, lang)
  return {
    label: fromConcept || fromNode || '',
    source: fromConcept ? 'concept' : 'question',
    kind: isCalculated(node.type) ? 'calculated' : 'input',
    system: conceptKey?.system ?? node.concept?.system,
    definition: concept?.definition,
    activityId,
    activityTitle,
    nodeId: node.id,
  }
}

function nameKeys(node: TriccNode): string[] {
  const keys = [node.name, node.concept?.code].filter((key): key is string => !!key)
  return [...new Set(keys)]
}

function put(map: Map<string, ExpressionName>, code: string, next: ExpressionName): void {
  const label = next.label || code
  const stored = { ...next, label }
  const previous = map.get(code)
  if (!previous) {
    map.set(code, stored)
    return
  }
  const nextNamed = label !== code
  const previousNamed = previous.label !== code
  if (nextNamed || !previousNamed) map.set(code, stored)
}
