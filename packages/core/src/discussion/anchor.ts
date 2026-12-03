import { resolve } from '../format/schema/localized.js'
import type { Anchor, Project } from '../model/types.js'

/** Stable key for maps and filters. The same element always produces the same key. */
export function anchorKey(anchor: Anchor): string {
  switch (anchor.kind) {
    case 'project':
      return 'project'
    case 'intervention':
      return `intervention:${anchor.interventionId}`
    case 'activity':
      return `activity:${anchor.activityId}`
    case 'node':
      return `node:${anchor.activityId}/${anchor.nodeId}`
    case 'edge':
      return `edge:${anchor.activityId}/${anchor.edgeId}`
    case 'group':
      return `group:${anchor.activityId}/${anchor.groupId}`
    case 'comment':
      return `comment:${anchor.activityId}/${anchor.commentId}`
    case 'concept':
      return `concept:${anchor.system}/${anchor.code}`
    case 'image':
      return `image:${anchor.imageId}`
  }
}

export function anchorKindName(kind: Anchor['kind']): string {
  switch (kind) {
    case 'project':
      return 'Project'
    case 'intervention':
      return 'Intervention'
    case 'activity':
      return 'Activity'
    case 'node':
      return 'Node'
    case 'edge':
      return 'Connection'
    case 'group':
      return 'Group'
    case 'comment':
      return 'Sticky note'
    case 'concept':
      return 'Concept'
    case 'image':
      return 'Image'
  }
}

/**
 * The anchor as one URL-safe text, e.g. `node:weight_check/n-weight`. Each id part is
 * percent-encoded, so a `/` inside a system url or a code cannot be mistaken for the separator.
 */
export function anchorToParam(anchor: Anchor): string {
  const enc = encodeURIComponent
  switch (anchor.kind) {
    case 'project':
      return 'project'
    case 'intervention':
      return `intervention:${enc(anchor.interventionId)}`
    case 'activity':
      return `activity:${enc(anchor.activityId)}`
    case 'node':
      return `node:${enc(anchor.activityId)}/${enc(anchor.nodeId)}`
    case 'edge':
      return `edge:${enc(anchor.activityId)}/${enc(anchor.edgeId)}`
    case 'group':
      return `group:${enc(anchor.activityId)}/${enc(anchor.groupId)}`
    case 'comment':
      return `comment:${enc(anchor.activityId)}/${enc(anchor.commentId)}`
    case 'concept':
      return `concept:${enc(anchor.system)}/${enc(anchor.code)}`
    case 'image':
      return `image:${enc(anchor.imageId)}`
  }
}

function decodePart(part: string): string | undefined {
  try {
    return decodeURIComponent(part)
  } catch {
    return undefined
  }
}

/** Reads what `anchorToParam` writes. Undefined when the text is not an anchor. */
export function anchorFromParam(param: string): Anchor | undefined {
  if (param === 'project') return { kind: 'project' }
  const split = param.indexOf(':')
  if (split < 0) return undefined
  const kind = param.slice(0, split)
  const rest = param.slice(split + 1)
  if (kind === 'intervention' || kind === 'activity' || kind === 'image') {
    const id = decodePart(rest)
    if (id === undefined) return undefined
    if (kind === 'intervention') return { kind, interventionId: id }
    if (kind === 'activity') return { kind, activityId: id }
    return { kind, imageId: id }
  }
  const slash = rest.indexOf('/')
  if (slash < 0) return undefined
  const first = decodePart(rest.slice(0, slash))
  const second = decodePart(rest.slice(slash + 1))
  if (first === undefined || second === undefined) return undefined
  if (kind === 'concept') return { kind: 'concept', system: first, code: second }
  if (kind === 'node') return { kind: 'node', activityId: first, nodeId: second }
  if (kind === 'edge') return { kind: 'edge', activityId: first, edgeId: second }
  if (kind === 'group') return { kind: 'group', activityId: first, groupId: second }
  if (kind === 'comment') return { kind: 'comment', activityId: first, commentId: second }
  return undefined
}

/** The element, or undefined when it has been deleted. The project itself is always there. */
export function resolveAnchor(project: Project, anchor: Anchor): unknown {
  switch (anchor.kind) {
    case 'project':
      return project
    case 'intervention':
      return project.interventions.find((item) => item.id === anchor.interventionId)
    case 'activity':
      return project.activities[anchor.activityId]
    case 'node':
      return project.activities[anchor.activityId]?.nodes[anchor.nodeId]
    case 'edge':
      return project.activities[anchor.activityId]?.edges[anchor.edgeId]
    case 'group':
      return project.activities[anchor.activityId]?.groups?.find(
        (group) => group.id === anchor.groupId,
      )
    case 'comment':
      return project.activities[anchor.activityId]?.ui?.comments?.find(
        (comment) => comment.id === anchor.commentId,
      )
    case 'concept': {
      const system = Object.values(project.codeSystems).find((item) => item.url === anchor.system)
      return system?.concepts[anchor.code]
    }
    case 'image':
      return project.images?.[anchor.imageId]
  }
}

/** The name shown on a discussion, taken from the element as it is now. */
export function anchorLabel(project: Project, anchor: Anchor, language: string): string {
  switch (anchor.kind) {
    case 'project':
      return resolve(project.title, language, language) ?? project.id
    case 'intervention': {
      const title = project.interventions.find((item) => item.id === anchor.interventionId)?.title
      return resolve(title, language, language) ?? anchor.interventionId
    }
    case 'activity': {
      const title = project.activities[anchor.activityId]?.title
      return resolve(title, language, language) ?? anchor.activityId
    }
    case 'node': {
      const node = project.activities[anchor.activityId]?.nodes[anchor.nodeId]
      return (node && (resolve(node.label, language, language) ?? node.name)) || anchor.nodeId
    }
    case 'edge':
      return anchor.edgeId
    case 'group': {
      const group = project.activities[anchor.activityId]?.groups?.find(
        (item) => item.id === anchor.groupId,
      )
      return group?.name || (group && resolve(group.label, language, language)) || anchor.groupId
    }
    case 'comment': {
      const note = project.activities[anchor.activityId]?.ui?.comments?.find(
        (item) => item.id === anchor.commentId,
      )
      const text = note?.text?.trim()
      return text || 'Sticky note'
    }
    case 'concept':
      return anchor.code
    case 'image':
      return anchor.imageId
  }
}
