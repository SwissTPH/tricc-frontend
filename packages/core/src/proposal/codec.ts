import { z } from 'zod'
import { IMAGE_TYPES, PATHS, type ImageContentType, type ProjectImage } from '../model/types.js'
import { kindOf } from '../changes/keys.js'
import type { ElementChanges } from '../changes/element-changes.js'
import { fromBase64, toBase64 } from './branch.js'
import type { Proposal, ProposalSource } from './types.js'

export const PROPOSAL_FORMAT = 'tricc-proposal'
export const PROPOSAL_FORMAT_VERSION = 1

/** A tag names the proposal's file: letters, digits, `-` and `_`. */
export const PROPOSAL_TAG = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

/** A proposal file that cannot be read, with the reason shown to the author. */
export class ProposalFormatError extends Error {
  constructor(reason: string) {
    super(reason)
    this.name = 'ProposalFormatError'
  }
}

export function proposalPath(proposal: Pick<Proposal, 'tag'>): string {
  return `${PATHS.proposals}/${proposal.tag}.proposal.json`
}

export function isProposalPath(path: string): boolean {
  return path.startsWith(`${PATHS.proposals}/`) && path.endsWith('.proposal.json')
}

/**
 * The proposal file (feature/20261213-proposed-changes.md §4): its metadata and the elements it
 * changes, each with the base value and the proposed one. That is all a merge needs, so the
 * file works without the branch's Yjs state. Picture bytes are base64.
 */
export function encodeProposalFile(proposal: Proposal, source: ProposalSource): string {
  const images: Record<string, { contentType: string; data: string }> = {}
  for (const c of source.changes) {
    const id = /^image:(.+)$/.exec(c.key)?.[1]
    const image = id ? source.blobs.images?.[id] : undefined
    if (id && image && c.after !== undefined)
      images[id] = { contentType: image.contentType, data: toBase64(image.data) }
  }
  const needsCapabilities = source.changes.some((c) => c.key === 'capabilities' && c.after)
  return `${JSON.stringify(
    {
      format: PROPOSAL_FORMAT,
      version: PROPOSAL_FORMAT_VERSION,
      proposal,
      changes: source.changes,
      ...(Object.keys(images).length ? { images } : {}),
      ...(needsCapabilities && source.blobs.capabilityFiles
        ? { capabilityFiles: source.blobs.capabilityFiles }
        : {}),
    },
    null,
    2,
  )}\n`
}

const author = z.object({
  kind: z.enum(['person', 'assistant']),
  id: z.string(),
  name: z.string(),
  model: z.string().optional(),
})

const KINDS = new Set([
  'project',
  'intervention',
  'activity',
  'node',
  'edge',
  'group',
  'comment',
  'codesystem',
  'concept',
  'table',
  'library',
  'image',
  'capabilities',
  'aliases',
])

const fileSchema = z.object({
  format: z.literal(PROPOSAL_FORMAT),
  version: z.number().int(),
  proposal: z.object({
    id: z.string().min(1),
    tag: z.string().regex(PROPOSAL_TAG),
    title: z.string().min(1),
    summary: z.string().optional(),
    authors: z.array(author).min(1),
    createdAt: z.string(),
    updatedAt: z.string(),
    base: z.string(),
    status: z.enum(['open', 'merged', 'discarded']),
    merged: z.object({ at: z.string(), by: author, auditEntry: z.string().optional() }).optional(),
    reviews: z
      .array(
        z.object({
          by: author,
          at: z.string(),
          verdict: z.enum(['approve', 'changes']),
          note: z.string().optional(),
        }),
      )
      .optional(),
  }),
  changes: z.array(
    z.object({
      key: z.string().min(1),
      status: z.enum(['added', 'changed', 'removed']),
      layout: z.literal(true).optional(),
      before: z.unknown().optional(),
      after: z.unknown().optional(),
      renamedFrom: z.string().optional(),
    }),
  ),
  images: z.record(z.string(), z.object({ contentType: z.string(), data: z.string() })).optional(),
  capabilityFiles: z.record(z.string(), z.string()).optional(),
})

/**
 * Read a proposal file, checking every field and every element key.
 *
 * @throws ProposalFormatError with the reason, when the file is not a proposal this version can
 * read; nothing is stored then.
 */
export function decodeProposalFile(text: string): { proposal: Proposal; source: ProposalSource } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new ProposalFormatError('The file is not JSON.')
  }
  if (!raw || typeof raw !== 'object' || (raw as { format?: unknown }).format !== PROPOSAL_FORMAT)
    throw new ProposalFormatError('The file is not a TRICC proposal.')
  if ((raw as { version?: unknown }).version !== PROPOSAL_FORMAT_VERSION)
    throw new ProposalFormatError(
      `The proposal is format version ${String((raw as { version?: unknown }).version)}; this editor reads version ${PROPOSAL_FORMAT_VERSION}.`,
    )
  const parsed = fileSchema.safeParse(raw)
  if (!parsed.success) {
    const issue = parsed.error.issues[0]
    throw new ProposalFormatError(
      `The proposal file is not valid: ${issue?.path.join('.') || 'file'}: ${issue?.message ?? 'invalid'}.`,
    )
  }
  const file = parsed.data
  for (const c of file.changes) {
    if (!KINDS.has(kindOf(c.key))) throw new ProposalFormatError(`Unknown element ${c.key}.`)
  }
  const images: Record<string, ProjectImage> = {}
  for (const [id, image] of Object.entries(file.images ?? {})) {
    if (!(image.contentType in IMAGE_TYPES))
      throw new ProposalFormatError(`The picture ${id} has an unknown type ${image.contentType}.`)
    images[id] = {
      id,
      contentType: image.contentType as ImageContentType,
      data: fromBase64(image.data),
    }
  }
  return {
    proposal: file.proposal as Proposal,
    source: {
      changes: file.changes as ElementChanges,
      blobs: {
        ...(Object.keys(images).length ? { images } : {}),
        ...(file.capabilityFiles ? { capabilityFiles: file.capabilityFiles } : {}),
      },
    },
  }
}
