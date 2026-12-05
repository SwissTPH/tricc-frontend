import type { AliasRelation, CodeSystem, ConceptAlias, Project } from '../model/types.js'
import { findCodeSystem } from './dictionaries.js'
import type { ConceptKey } from './usage.js'

/**
 * Concept aliases (feature/20261205-concept-aliases.md): other codes for a concept, the same,
 * broader or narrower, in a project dictionary or an external terminology. Kept next to the
 * concept as CodeSystem properties; flows keep using the main code.
 */

/** The relations as the author reads them. */
export const ALIAS_LABELS: Record<AliasRelation, string> = {
  synonym: 'Same as',
  broader: 'Broader',
  narrower: 'Narrower',
}

/** The direction of a relation in full, for a tooltip: "<other> is broader than <this>". */
export function aliasDirection(relation: AliasRelation, other: string, self: string): string {
  if (relation === 'synonym') return `${other} means the same as ${self}`
  return `${other} is ${relation} than ${self}`
}

/** External terminologies offered when typing a system. No server is queried. */
export const ALIAS_SYSTEMS: readonly { url: string; label: string }[] = [
  { url: 'http://snomed.info/sct', label: 'SNOMED CT' },
  { url: 'http://loinc.org', label: 'LOINC' },
  { url: 'http://id.who.int/icd/release/11/mms', label: 'ICD-11' },
  { url: 'http://unitsofmeasure.org', label: 'UCUM' },
]

/** An alias system as the author reads it: a dictionary id, a known terminology, or the URI. */
export function aliasSystemLabel(project: Project, system: string): string {
  return (
    findCodeSystem(project, system)?.id ??
    ALIAS_SYSTEMS.find((s) => s.url === system)?.label ??
    system
  )
}

/**
 * An alias in one line, for a card or a search hit: `Same as temp_high`, `Broader SNOMED CT
 * 386661006 (Fever)`. The system is left out when it is the concept's own dictionary.
 */
export function aliasText(project: Project, alias: ConceptAlias, ownSystem: string): string {
  const own = findCodeSystem(project, alias.system)?.url === ownSystem
  const system = own ? '' : `${aliasSystemLabel(project, alias.system)} `
  const display = alias.display ? ` (${alias.display})` : ''
  return `${ALIAS_LABELS[alias.relation]} ${system}${alias.code}${display}`
}

/** One alias, with the project concept it names when its system is a project dictionary. */
export interface ResolvedAlias {
  alias: ConceptAlias
  /** The project dictionary of the alias's system, if it is one. */
  dictionary?: CodeSystem
  /** The concept the alias names in that dictionary, if it exists. */
  target?: ConceptKey
}

/** The concept's aliases, in order, each resolved against the project dictionaries. */
export function conceptAliases(project: Project, key: ConceptKey): ResolvedAlias[] {
  const concept = findCodeSystem(project, key.system)?.concepts[key.code]
  return (concept?.aliases ?? []).map((alias) => {
    const dictionary = findCodeSystem(project, alias.system)
    const out: ResolvedAlias = { alias }
    if (dictionary) {
      out.dictionary = dictionary
      if (dictionary.concepts[alias.code]) out.target = { system: dictionary.url, code: alias.code }
    }
    return out
  })
}

/** The system of an alias as a key: a project dictionary by its url, else as written. */
function systemKey(project: Project, system: string): string {
  return findCodeSystem(project, system)?.url ?? system
}

/** The concepts that have `system|code` as an alias, in dictionary order. */
export function findByAlias(project: Project, system: string, code: string): ConceptKey[] {
  const wanted = systemKey(project, system)
  const out: ConceptKey[] = []
  for (const cs of Object.values(project.codeSystems)) {
    for (const c of cs.conceptOrder) {
      const concept = cs.concepts[c]
      if (concept?.aliases?.some((a) => a.code === code && systemKey(project, a.system) === wanted))
        out.push({ system: cs.url, code: c })
    }
  }
  return out
}
