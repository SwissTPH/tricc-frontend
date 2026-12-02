import type { CodeSystem, Project } from '../model/types.js'
import { calculateCodeSystem } from './dictionaries.js'
import { defaultCodeSystem, findCodeSystem } from './usage.js'

/**
 * A concept named in a logic library tag (`@param.<name>: fallback=…`, `@retrieval.reads`):
 * `code` or `system|code` (feature/20261201-calculate-functions.md §1, §4). The system is a
 * dictionary url, id or name; the code is everything after the last `|`.
 *
 * The engine reads a bare code as the first dictionary that holds it
 * (`lookup_codesystems_code`), so the editor writes a bare code only when that cannot be another
 * concept: the code is in the default or the calculate dictionary and in no other one.
 */
export interface TagConceptRef {
  /** As written; undefined for a bare code. */
  system?: string
  code: string
}

/** `code` or `system|code` → its parts. */
export function parseConceptRef(text: string): TagConceptRef {
  const t = text.trim()
  const bar = t.lastIndexOf('|')
  if (bar > 0) return { system: t.slice(0, bar), code: t.slice(bar + 1) }
  return { code: bar === 0 ? t.slice(1) : t }
}

/** The dictionary a reference names: its system, else the first one holding the code. */
export function conceptRefSystem(project: Project, ref: TagConceptRef): CodeSystem | undefined {
  if (ref.system) return findCodeSystem(project, ref.system)
  return Object.values(project.codeSystems).find((cs) => cs.concepts[ref.code])
}

/** Whether the reference names a concept of the project. */
export function conceptRefExists(project: Project, ref: TagConceptRef): boolean {
  return !!conceptRefSystem(project, ref)?.concepts[ref.code]
}

/** Whether `code` alone would name this dictionary's concept, for the editor and the engine. */
export function bareCodeIsEnough(project: Project, system: string, code: string): boolean {
  const cs = findCodeSystem(project, system)
  if (!cs) return false
  if (cs !== defaultCodeSystem(project) && cs !== calculateCodeSystem(project)) return false
  return Object.values(project.codeSystems).every((other) => other === cs || !other.concepts[code])
}

/** How a concept is written in a tag: `code` when that is enough, else `system|code` (url). */
export function conceptRefText(project: Project, key: { system: string; code: string }): string {
  if (bareCodeIsEnough(project, key.system, key.code)) return key.code
  const url = findCodeSystem(project, key.system)?.url ?? key.system
  return url ? `${url}|${key.code}` : key.code
}
