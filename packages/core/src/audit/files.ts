import { z } from 'zod'
import { PATHS } from '../model/types.js'
import { canonicalJson } from '../changes/element-changes.js'
import { sha256Hex } from '../capabilities/sha256.js'
import { fromYaml, toYaml } from '../format/serialize/yaml.js'
import { fileText, type ProjectFiles } from '../format/serialize/files.js'
import { issue, type Issue } from '../validate/types.js'
import type { AuditAuthor, AuditEntry } from './types.js'

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'

/** `a-` and 10 base-36 characters, so two authors rarely pick the same id. */
export function randomAuditId(): string {
  const bytes = new Uint8Array(10)
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(bytes)
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  let body = ''
  for (const byte of bytes) body += ALPHABET[byte % ALPHABET.length]
  return `a-${body}`
}

/** The hash an entry must carry: SHA-256 of its canonical JSON without `hash`. */
export function auditEntryHash(entry: Omit<AuditEntry, 'hash'> & { hash?: string }): string {
  const { hash: _hash, ...rest } = entry
  return sha256Hex(canonicalJson(rest))
}

/** A complete entry from its parts: id and time filled in when absent, hash computed. */
export function makeAuditEntry(
  parts: Omit<AuditEntry, 'id' | 'at' | 'hash'> & { id?: string; at?: string },
): AuditEntry {
  const entry: Omit<AuditEntry, 'hash'> = {
    ...parts,
    id: parts.id ?? randomAuditId(),
    at: parts.at ?? new Date().toISOString(),
  }
  if (entry.note === undefined) delete entry.note
  if (entry.proposal === undefined) delete entry.proposal
  if (entry.approvals === undefined) delete entry.approvals
  return { ...entry, hash: auditEntryHash(entry) }
}

/** `audit/<YYYY>/<MM>/<YYYYMMDDTHHMMSSZ>-<id>.audit.yaml`. */
export function auditPath(entry: Pick<AuditEntry, 'id' | 'at'>): string {
  const d = new Date(entry.at)
  const iso = Number.isNaN(d.getTime()) ? entry.at : d.toISOString()
  const compact = iso.replace(/\.\d+Z$/, 'Z').replace(/[-:]/g, '')
  return `${PATHS.audit}/${compact.slice(0, 4)}/${compact.slice(4, 6)}/${compact}-${entry.id}.audit.yaml`
}

export function isAuditPath(path: string): boolean {
  return path.startsWith(`${PATHS.audit}/`) && path.endsWith('.audit.yaml')
}

export function encodeAuditEntry(entry: AuditEntry): string {
  return toYaml(entry)
}

const author: z.ZodType<AuditAuthor> = z.object({
  kind: z.enum(['person', 'assistant']),
  id: z.string(),
  name: z.string(),
  model: z.string().optional(),
})

const entrySchema = z.object({
  id: z.string().min(1),
  at: z.string().min(1),
  author,
  note: z.string().optional(),
  parents: z.array(z.string()),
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
  proposal: z.object({ id: z.string(), title: z.string(), authors: z.array(author) }).optional(),
  approvals: z
    .array(z.object({ by: author, at: z.string(), note: z.string().optional() }))
    .optional(),
  hash: z.string().min(1),
})

/** An entry from its file text, or undefined when it cannot be read. */
export function decodeAuditEntry(text: string): AuditEntry | undefined {
  let raw: unknown
  try {
    raw = fromYaml(text)
  } catch {
    return undefined
  }
  const parsed = entrySchema.safeParse(raw)
  return parsed.success ? (parsed.data as AuditEntry) : undefined
}

/** Every readable entry under `audit/`, oldest first. */
export function readAuditEntries(files: ProjectFiles): AuditEntry[] {
  const entries: AuditEntry[] = []
  for (const path of Object.keys(files)) {
    if (!isAuditPath(path)) continue
    const entry = decodeAuditEntry(fileText(files[path]) ?? '')
    if (entry) entries.push(entry)
  }
  return sortEntries(entries)
}

export function sortEntries(entries: AuditEntry[]): AuditEntry[] {
  return entries.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1))
}

/** The audit rules (feature/20261213-audit-log.md §6), over the files of a project. */
export function checkAuditFiles(files: ProjectFiles): Issue[] {
  const issues: Issue[] = []
  const entries: AuditEntry[] = []
  for (const path of Object.keys(files).sort()) {
    if (!isAuditPath(path)) continue
    const entry = decodeAuditEntry(fileText(files[path]) ?? '')
    if (!entry) {
      issues.push(
        issue(
          'audit.unreadable-entry',
          'warning',
          `The audit entry ${path} cannot be read. It is kept as it is and never rewritten.`,
          {},
        ),
      )
      continue
    }
    entries.push(entry)
    if (auditEntryHash(entry) !== entry.hash) {
      issues.push(
        issue(
          'audit.hash-mismatch',
          'error',
          `The audit entry ${path} was changed after it was written: its content no longer matches its hash.`,
          { auditEntry: entry.id },
        ),
      )
    }
  }
  const ids = new Set(entries.map((e) => e.id))
  for (const entry of entries) {
    for (const parent of entry.parents) {
      if (!ids.has(parent)) {
        issues.push(
          issue(
            'audit.unknown-parent',
            'warning',
            `The audit entry ${entry.id} follows ${parent}, which is not in the audit folder.`,
            { auditEntry: entry.id },
          ),
        )
      }
    }
  }
  return issues
}

/** The entries no other entry follows: what a new entry names as its parents. */
export function auditHeads(entries: readonly AuditEntry[]): string[] {
  const followed = new Set(entries.flatMap((e) => e.parents))
  return entries.filter((e) => !followed.has(e.id)).map((e) => e.id)
}
