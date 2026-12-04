import type { CodeSystem, Project } from '../model/types.js'
import { isCalculated, type NodeType } from '../format/schema/node-types.js'

/**
 * The project's data dictionaries, listed like activities (feature/20261014-project-search-and-dictionaries.md).
 *
 * - `default`: what the health worker reads (questions, answers, notes). Today's dictionary.
 * - `calculate`: values logic computes (calculations, counts, sums, diagnoses), the concepts a
 *   CQL library can define. Named after the default one, with `-calculate`.
 * - `retrieve`: data read before the consultation, referenced as `"#code"`
 *   (feature/20261109-project-retrievals.md). Named after the default one, with `-retrieve`.
 * - `other`: any other CodeSystem the project carries (a DAK, a shared dictionary).
 *
 * The default, calculate and retrieve dictionaries are always listed. One that does not exist yet has
 * no `codeSystem` and is created with its first concept.
 */
export interface Dictionary {
  url: string
  id: string
  kind: 'default' | 'calculate' | 'retrieve' | 'other'
  codeSystem?: CodeSystem
}

/** `meta.tag` system marking what a CodeSystem is for (tricc_oo block-params §5). */
export const CODESYSTEM_ROLE = 'http://tricc.org/fhir/CodeSystem/codesystem-role'

/** The role tag of the calculate dictionary. */
export const CALCULATE_ROLE_TAG = { system: CODESYSTEM_ROLE, code: 'calculate' } as const

/** The role tag of the retrieval dictionary. */
export const RETRIEVE_ROLE_TAG = { system: CODESYSTEM_ROLE, code: 'retrieve' } as const

export function hasRoleTag(cs: CodeSystem, code: string): boolean {
  return (cs.meta?.tag ?? []).some((t) => t.system === CODESYSTEM_ROLE && t.code === code)
}

/** The CodeSystem with the calculate role tag added, or itself when it has it. */
export function withCalculateTag(cs: CodeSystem): CodeSystem {
  if (hasRoleTag(cs, 'calculate')) return cs
  return { ...cs, meta: { ...cs.meta, tag: [...(cs.meta?.tag ?? []), { ...CALCULATE_ROLE_TAG }] } }
}

/** The CodeSystem with the retrieve role tag added, or itself when it has it. */
export function withRetrieveTag(cs: CodeSystem): CodeSystem {
  if (hasRoleTag(cs, 'retrieve')) return cs
  return { ...cs, meta: { ...cs.meta, tag: [...(cs.meta?.tag ?? []), { ...RETRIEVE_ROLE_TAG }] } }
}

/**
 * The calculate dictionary, found as tricc_oo finds it: the CodeSystem tagged with the
 * calculate role, then the one `tricc.yaml` names, then one called `calculate` or
 * `<default id>-calculate`.
 */
export function calculateCodeSystem(project: Project): CodeSystem | undefined {
  const tagged = Object.keys(project.codeSystems)
    .sort()
    .map((url) => project.codeSystems[url]!)
    .find((cs) => hasRoleTag(cs, 'calculate'))
  if (tagged) return tagged
  const named = findCodeSystem(project, project.calculateCodeSystem)
  if (named) return named
  const base = defaultCodeSystem(project)
  return (
    (base ? findCodeSystem(project, `${base.id}-calculate`) : undefined) ??
    findCodeSystem(project, 'calculate')
  )
}

/**
 * The retrieval dictionary, found like the calculate one: the CodeSystem tagged with the
 * retrieve role, then the one `tricc.yaml` names, then `<default id>-retrieve` or `retrieve`.
 */
export function retrieveCodeSystem(project: Project): CodeSystem | undefined {
  const tagged = Object.keys(project.codeSystems)
    .sort()
    .map((url) => project.codeSystems[url]!)
    .find((cs) => hasRoleTag(cs, 'retrieve'))
  if (tagged) return tagged
  const named = findCodeSystem(project, project.retrieveCodeSystem)
  if (named) return named
  const base = defaultCodeSystem(project)
  return (
    (base ? findCodeSystem(project, `${base.id}-retrieve`) : undefined) ??
    findCodeSystem(project, 'retrieve')
  )
}

/** Default first, then calculate, then retrieve, then the others by id. */
export function projectDictionaries(project: Project): Dictionary[] {
  const def = defaultCodeSystem(project)
  const calc = calculateCodeSystem(project)
  const ret = retrieveCodeSystem(project)
  const defUrl = def?.url ?? `https://tricc.org/CodeSystem/${project.id}`
  const defId = def?.id ?? project.id
  const out: Dictionary[] = [
    { url: defUrl, id: defId, kind: 'default', ...(def ? { codeSystem: def } : {}) },
    {
      url: calc?.url ?? `${defUrl}-calculate`,
      id: calc?.id ?? `${defId}-calculate`,
      kind: 'calculate',
      ...(calc ? { codeSystem: calc } : {}),
    },
    {
      url: ret?.url ?? `${defUrl}-retrieve`,
      id: ret?.id ?? `${defId}-retrieve`,
      kind: 'retrieve',
      ...(ret ? { codeSystem: ret } : {}),
    },
  ]
  const others = Object.values(project.codeSystems)
    .filter((cs) => cs !== def && cs !== calc && cs !== ret)
    .sort((a, b) => a.id.localeCompare(b.id))
  for (const cs of others) out.push({ url: cs.url, id: cs.id, kind: 'other', codeSystem: cs })
  return out
}

/** The dictionary a new concept for a node of this type goes to. */
export function dictionaryForType(project: Project, type: NodeType | undefined): Dictionary {
  const all = projectDictionaries(project)
  return (type && isCalculated(type) ? all[1] : all[0])!
}

/** An empty CodeSystem for a dictionary that does not exist yet. */
export function emptyCodeSystem(dictionary: Dictionary): CodeSystem {
  return {
    id: dictionary.id,
    url: dictionary.url,
    name: dictionary.id,
    ...(dictionary.kind === 'calculate'
      ? { title: 'Calculations and diagnoses', meta: { tag: [{ ...CALCULATE_ROLE_TAG }] } }
      : dictionary.kind === 'retrieve'
        ? { title: 'Retrievals', meta: { tag: [{ ...RETRIEVE_ROLE_TAG }] } }
        : {}),
    status: 'draft',
    content: 'complete',
    concepts: {},
    conceptOrder: [],
  }
}

/** `tricc.yaml` names the default CodeSystem by url, name, or id. */
export function findCodeSystem(project: Project, ref: string | undefined): CodeSystem | undefined {
  if (!ref) return undefined
  return (
    project.codeSystems[ref] ??
    Object.values(project.codeSystems).find((cs) => cs.name === ref || cs.id === ref)
  )
}

export function defaultCodeSystem(project: Project): CodeSystem | undefined {
  // A dictionary with a role (calculate, retrieve) is never the default one, even alone.
  const plain = Object.values(project.codeSystems).filter(
    (cs) => !(cs.meta?.tag ?? []).some((t) => t.system === CODESYSTEM_ROLE),
  )
  return (
    findCodeSystem(project, project.defaultCodeSystem) ??
    (Object.keys(project.codeSystems).length === 1 && plain.length === 1 ? plain[0] : undefined)
  )
}
