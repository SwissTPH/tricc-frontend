import type * as Y from 'yjs'
import type { ProjectRef } from './persistence.js'

/**
 * Where a person is working right now (feature/20261217-live-presence.md). Live only: it is
 * never written to the document, the history or the audit log.
 */
export interface Presence {
  /** The activity whose canvas is open. */
  activityId?: string
  /** Pointer in flow (diagram) coordinates; absent when the pointer is off the canvas. */
  pointer?: { x: number; y: number }
  /** Selected flow ids on that canvas: nodes (with comment / group ids) and edges. */
  selection?: { nodeIds: string[]; edgeIds: string[] }
  /** The CQL expression open in an editor (`field`, a stable key) and its selection, in characters. */
  text?: { field: string; anchor: number; head: number }
}

export interface Participant {
  id: string
  displayName: string
  colour?: string
  /** What this person shows of where they are; absent when they share nothing yet. */
  presence?: Presence
}

export interface CollaborationSession {
  readonly connected: boolean
  /** The other people in the project (never the local client), one entry per client. */
  participants(): Participant[]
  onParticipantsChange(cb: () => void): () => void
  /** Resolves once any locally-persisted state has been loaded into the document. */
  whenSynced(): Promise<void>
  disconnect(): Promise<void>
  /**
   * Merge into this person's presence; a key given as `undefined` clears that field. Optional:
   * a session without other people (the local app) has no presence.
   */
  setPresence?(patch: Partial<Presence>): void
}

export interface CollaborationPort {
  readonly id: string
  connect(doc: Y.Doc, ref: ProjectRef): Promise<CollaborationSession>
}

/** Longest id, field key or name kept from another client; longer ones are dropped. */
const MAX_TEXT = 500
/** Most selected ids kept from another client. */
const MAX_IDS = 500

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isShortString = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_TEXT
const ids = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter(isShortString).slice(0, MAX_IDS) : undefined

/**
 * Presence received from another client is untrusted: keep the fields that have the right
 * shape, drop the rest. Text offsets are whole numbers ≥ 0 (each editor clamps them to its own
 * text). Returns `undefined` when nothing usable is left.
 */
export function readPresence(value: unknown): Presence | undefined {
  if (!isRecord(value)) return undefined
  const out: Presence = {}
  if (isShortString(value.activityId) && value.activityId) out.activityId = value.activityId
  const pointer = value.pointer
  if (isRecord(pointer) && isFiniteNumber(pointer.x) && isFiniteNumber(pointer.y)) {
    out.pointer = { x: pointer.x, y: pointer.y }
  }
  const selection = value.selection
  if (isRecord(selection)) {
    const nodeIds = ids(selection.nodeIds)
    const edgeIds = ids(selection.edgeIds)
    if (nodeIds || edgeIds) out.selection = { nodeIds: nodeIds ?? [], edgeIds: edgeIds ?? [] }
  }
  const text = value.text
  if (
    isRecord(text) &&
    isShortString(text.field) &&
    text.field &&
    isFiniteNumber(text.anchor) &&
    isFiniteNumber(text.head)
  ) {
    const offset = (n: number) => Math.max(0, Math.floor(n))
    out.text = { field: text.field, anchor: offset(text.anchor), head: offset(text.head) }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/** `patch` merged into `presence`; a key present with `undefined` removes that field. */
export function mergePresence(presence: Presence | undefined, patch: Partial<Presence>): Presence {
  const next: Record<string, unknown> = { ...presence }
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete next[key]
    else next[key] = value
  }
  return next as Presence
}

/** Colours for people whose identity gives none: readable on light and dark backgrounds. */
const FALLBACK_COLOURS = [
  '#e6194b',
  '#3cb44b',
  '#4363d8',
  '#f58231',
  '#911eb4',
  '#0f9fa8',
  '#d6339c',
  '#7a8c00',
  '#9a6324',
  '#2f6f9f',
]

/** A CSS colour accepted from another client: `#rgb` / `#rrggbb` only. */
const SAFE_COLOUR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i

/** The person's colour: theirs when it is a plain hex colour, otherwise one picked from their id. */
export function participantColour(p: Pick<Participant, 'id' | 'colour'>): string {
  if (p.colour && SAFE_COLOUR.test(p.colour)) return p.colour
  let hash = 0
  for (let i = 0; i < p.id.length; i++) hash = (hash * 31 + p.id.charCodeAt(i)) | 0
  return FALLBACK_COLOURS[Math.abs(hash) % FALLBACK_COLOURS.length]!
}
