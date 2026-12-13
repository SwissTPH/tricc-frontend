import { sha256Hex } from '../capabilities/sha256.js'
import { isLayoutKey, type ElementKey } from './keys.js'
import type { ElementValue } from './elements.js'

/** One element added, changed or removed between two versions of a project. */
export interface ElementChange {
  key: ElementKey
  status: 'added' | 'changed' | 'removed'
  /** Only the element's position, size or colour on screen changed. */
  layout?: true
  before?: ElementValue
  after?: ElementValue
  /** A concept whose code changed: the key it had before. */
  renamedFrom?: ElementKey
}

/** Sorted by key. */
export type ElementChanges = ElementChange[]

/**
 * The elements that differ between two element maps (`elementsOf`), compared by canonical
 * JSON (feature/20261213-audit-log.md §1). `keys` limits the comparison to those elements.
 *
 * A concept removed and another added in the same code system with the same content apart from
 * its code is one change with `renamedFrom`, as `changeConceptCode` makes it.
 */
export function elementChanges(
  before: ReadonlyMap<ElementKey, ElementValue>,
  after: ReadonlyMap<ElementKey, ElementValue>,
  keys?: Iterable<ElementKey>,
): ElementChanges {
  const wanted = keys ? new Set(keys) : new Set([...before.keys(), ...after.keys()])
  const changes: ElementChange[] = []
  for (const key of wanted) {
    const b = before.get(key)
    const a = after.get(key)
    if (b === undefined && a === undefined) continue
    let change: ElementChange
    if (b === undefined) change = { key, status: 'added', after: a }
    else if (a === undefined) change = { key, status: 'removed', before: b }
    else if (canonicalJson(a) === canonicalJson(b)) continue
    else change = { key, status: 'changed', before: b, after: a }
    if (isLayoutKey(key)) change.layout = true
    changes.push(change)
  }
  return pairRenames(changes).sort((x, y) => (x.key < y.key ? -1 : x.key > y.key ? 1 : 0))
}

/** The changes without layout-only ones. */
export function withoutLayout(changes: ElementChanges): ElementChanges {
  return changes.filter((c) => !c.layout)
}

const CONCEPT = /^concept:(.*)#([^#]*)$/

function pairRenames(changes: ElementChange[]): ElementChange[] {
  const removed = changes.filter((c) => c.status === 'removed' && CONCEPT.test(c.key))
  if (removed.length === 0) return changes
  const dropped = new Set<ElementChange>()
  for (const added of changes) {
    if (added.status !== 'added') continue
    const m = CONCEPT.exec(added.key)
    if (!m) continue
    const match = removed.find(
      (r) =>
        !dropped.has(r) &&
        CONCEPT.exec(r.key)?.[1] === m[1] &&
        sameApartFromCode(r.before, added.after),
    )
    if (!match) continue
    dropped.add(match)
    added.status = 'changed'
    added.before = match.before
    added.renamedFrom = match.key
  }
  return changes.filter((c) => !dropped.has(c))
}

function sameApartFromCode(a: unknown, b: unknown): boolean {
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  const { code: _a, ...restA } = a as Record<string, unknown>
  const { code: _b, ...restB } = b as Record<string, unknown>
  return canonicalJson(restA) === canonicalJson(restB)
}

/**
 * JSON with object keys sorted and `undefined` members left out, so two equal values always
 * give the same text whatever order their keys were written in.
 */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortKeys(value))
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((v) => (v === undefined ? null : sortKeys(v)))
  if (value instanceof Uint8Array) return { $bytes: sha256Hex(value) }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const k of Object.keys(value).sort()) {
      const v = (value as Record<string, unknown>)[k]
      if (v !== undefined) out[k] = sortKeys(v)
    }
    return out
  }
  return value
}

/** SHA-256 (hex) of a value's canonical JSON. */
export function hashValue(value: unknown): string {
  return sha256Hex(canonicalJson(value))
}
