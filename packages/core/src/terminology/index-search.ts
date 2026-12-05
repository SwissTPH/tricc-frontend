import type { CodeSystem, Concept, Project } from '../model/types.js'

/**
 * Concept search index.
 *
 * The hot path: this backs the CQL editor's `"` picker on every keystroke, so it runs
 * against a prebuilt index rather than scanning the dictionary. Target is under 20 ms at
 * 50 000 concepts, which imported SNOMED subsets reach
 * (feature/20260825-terminology.md §3).
 */

export interface ConceptMatch {
  concept: Concept
  /** Higher is better. Exact code beats exact display beats prefix beats substring. */
  score: number
  matchedOn: 'code' | 'display' | 'alias' | 'designation' | 'definition'
}

export interface SearchOptions {
  codeSystem?: string
  dataType?: string
  conceptType?: string
  limit?: number
}

interface Entry {
  concept: Concept
  code: string
  display: string
  designations: string[]
  definition: string
  /** Alias codes (feature/20261205-concept-aliases.md): a concept is found by them too. */
  aliases: string[]
}

const SCORE = {
  exactCode: 1000,
  exactDisplay: 900,
  prefixCode: 800,
  prefixDisplay: 700,
  substringDisplay: 500,
  exactAlias: 450,
  substringAlias: 400,
  designation: 300,
  definition: 100,
} as const

export class ConceptIndex {
  /** Keyed `system|code`, in code system then concept order (a new key goes last). */
  private entries = new Map<string, Entry>()

  constructor(codeSystems: Record<string, CodeSystem> = {}) {
    this.rebuild(codeSystems)
  }

  static fromProject(project: Project): ConceptIndex {
    return new ConceptIndex(project.codeSystems)
  }

  rebuild(codeSystems: Record<string, CodeSystem>): void {
    this.entries.clear()
    for (const cs of Object.values(codeSystems)) {
      for (const code of cs.conceptOrder) {
        const c = cs.concepts[code]
        if (c) this.upsert(c)
      }
    }
  }

  /** Incremental update — cheaper than a rebuild when one concept changes. */
  upsert(concept: Concept): void {
    this.entries.set(`${concept.system}|${concept.code}`, toEntry(concept))
  }

  remove(system: string, code: string): void {
    this.entries.delete(`${system}|${code}`)
  }

  get size(): number {
    return this.entries.size
  }

  lookup(system: string, code: string): Concept | undefined {
    return this.entries.get(`${system}|${code}`)?.concept
  }

  search(query: string, opts: SearchOptions = {}): ConceptMatch[] {
    const q = query.trim().toLowerCase()
    const limit = opts.limit ?? 25
    if (q === '') {
      return [...this.entries.values()]
        .filter((e) => passes(e, opts))
        .slice(0, limit)
        .map((e) => ({ concept: e.concept, score: 0, matchedOn: 'display' as const }))
    }

    const out: ConceptMatch[] = []
    for (const e of this.entries.values()) {
      if (!passes(e, opts)) continue
      const m = scoreEntry(e, q)
      if (m) out.push({ concept: e.concept, ...m })
    }
    // Stable, deterministic ordering: score, then code, so results never reshuffle
    // between identical queries.
    out.sort((a, b) => b.score - a.score || a.concept.code.localeCompare(b.concept.code))
    return out.slice(0, limit)
  }
}

const indexes = new WeakMap<Record<string, CodeSystem>, ConceptIndex>()

/**
 * The project's concept index, built once per `codeSystems` record. Every project mutation that
 * touches a code system gives a new record (the document snapshot and `structuredClone` both do),
 * so a search keystroke reuses the index and a concept edit rebuilds it. Callers that change
 * `codeSystems` in place must not use this (they keep their own `ConceptIndex`).
 */
export function conceptIndexFor(project: Project): ConceptIndex {
  let index = indexes.get(project.codeSystems)
  if (!index) {
    index = new ConceptIndex(project.codeSystems)
    indexes.set(project.codeSystems, index)
  }
  return index
}

function toEntry(concept: Concept): Entry {
  return {
    concept,
    code: concept.code.toLowerCase(),
    display: (concept.display ?? '').toLowerCase(),
    designations: concept.designations.map((d) => d.value.toLowerCase()),
    definition: (concept.definition ?? '').toLowerCase(),
    aliases: (concept.aliases ?? []).map((a) => a.code.toLowerCase()),
  }
}

function passes(e: Entry, opts: SearchOptions): boolean {
  if (opts.codeSystem && e.concept.system !== opts.codeSystem) return false
  if (opts.dataType && e.concept.dataType !== opts.dataType) return false
  if (opts.conceptType && e.concept.conceptType !== opts.conceptType) return false
  return true
}

function scoreEntry(
  e: Entry,
  q: string,
): { score: number; matchedOn: ConceptMatch['matchedOn'] } | undefined {
  if (e.code === q) return { score: SCORE.exactCode, matchedOn: 'code' }
  if (e.display === q) return { score: SCORE.exactDisplay, matchedOn: 'display' }
  if (e.code.startsWith(q)) return { score: SCORE.prefixCode, matchedOn: 'code' }
  if (e.display.startsWith(q)) return { score: SCORE.prefixDisplay, matchedOn: 'display' }
  if (e.display.includes(q)) return { score: SCORE.substringDisplay, matchedOn: 'display' }
  if (e.code.includes(q)) return { score: SCORE.substringDisplay - 1, matchedOn: 'code' }
  if (e.aliases.includes(q)) return { score: SCORE.exactAlias, matchedOn: 'alias' }
  if (e.aliases.some((a) => a.includes(q)))
    return { score: SCORE.substringAlias, matchedOn: 'alias' }
  if (e.designations.some((d) => d.includes(q)))
    return { score: SCORE.designation, matchedOn: 'designation' }
  if (e.definition.includes(q)) return { score: SCORE.definition, matchedOn: 'definition' }
  return undefined
}
