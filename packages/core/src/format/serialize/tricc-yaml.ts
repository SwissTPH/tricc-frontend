import type {
  Activity,
  CapabilityEntry,
  CustomProcess,
  EventStart,
  Intervention,
  Project,
  ProjectImage,
  ProjectOwner,
  ProjectRepository,
  SegmentEntry,
  SegmentInput,
} from '../../model/types.js'
import {
  activityPath,
  blockPath,
  codeSystemPath,
  libraryPath,
  tablePath,
  PATHS,
} from '../../model/types.js'
import { decodeAliases, encodeAliases } from '../../decision-table/file.js'
import { isBlock } from '../../model/activity-kind.js'
import { normalizeLabels, slugify } from '../../model/labels.js'
import { resolve, type LocalizedText } from '../schema/localized.js'
import { activitiesFromDrawio } from '../drawio.js'
import { parseDocument } from 'yaml'
import { fromYaml } from './yaml.js'
import { fileText, type ProjectFiles } from './files.js'

/**
 * `tricc.yaml` is the project file. Activity bodies are `activities/<id>.activity.yaml`.
 * The same path may be listed on more than one intervention. `project.json` is not written.
 *
 * An intervention with no activity file yet is kept under `draft_interventions`, which
 * `tricc_oo` ignores, so an empty intervention is not lost on save and is not sent to
 * the backend as an empty glob.
 *
 * `start` is the `on: demand` start (its condition is the intervention applicability) and
 * the `on: event` starts (`Intervention.eventStarts`, the static trigger), with `due` and
 * `window` as UCUM durations, written back as read (fix/20261207-follow-up-start-lost.md). An
 * `on: follow_up` start, the earlier name, is read as `on: event` and saved as such.
 * A `create_task` node is the dynamic trigger: its delay is an ISO-8601 period, saved on the
 * activity file (feature/20261204-flow-nodes-contract.md §1).
 */

const YAML_EXT = /\.(yaml|yml)$/i
const DRAWIO_EXT = /\.drawio$/i

export function encodeTriccYaml(project: Project): Record<string, unknown> {
  const lang = project.languages.default
  const o: Record<string, unknown> = {}
  const title = writeText(project.title, lang)
  o['title'] = title.text ?? project.id
  if (title.map) o['titles'] = title.map
  const description = writeText(project.description, lang)
  if (description.text) o['description'] = description.text
  if (description.map) o['descriptions'] = description.map
  put(o, 'id', project.id)
  put(o, 'system', project.system)
  put(o, 'code', project.code)
  put(o, 'version', project.version)
  if (project.labels?.length) o['labels'] = [...project.labels]
  if (project.owner) o['owner'] = { id: project.owner.id, name: project.owner.name }
  o['input_strategy'] = 'YamlStrategy'
  // absent stays absent: tricc_oo builds its default (feature/20261217-output-strategies.md §1.1)
  if (project.outputStrategies) o['output_strategies'] = [...project.outputStrategies]
  o['parameters'] = {
    languages: {
      default: project.languages.default,
      available: [...project.languages.available],
    },
  }

  const terms = Object.values(project.codeSystems)
    .map((cs) => cs.path ?? codeSystemPath(cs.id))
    .sort()
  if (terms.length > 0) o['terminology'] = terms
  const libs = Object.keys(project.libraries)
    .sort()
    .map((name) => project.libraryPaths?.[name] ?? libraryPath(name))
  if (libs.length > 0) o['libraries'] = libs
  if (project.contexts.length > 0) o['contexts'] = project.contexts.map((c) => ({ ...c }))
  put(o, 'default_code_system', project.defaultCodeSystem)
  put(o, 'calculate_code_system', project.calculateCodeSystem)
  put(o, 'retrieve_code_system', project.retrieveCodeSystem)
  const tables = Object.values(project.decisionTables ?? {})
    .map((t) => t.path ?? tablePath(t.id))
    .sort()
  if (tables.length > 0) o['decision_tables'] = tables
  if (project.aliases && Object.keys(project.aliases).length > 0)
    o['aliases'] = encodeAliases(project.aliases)
  put(o, 'media_path', project.mediaPath)
  if (project.audit !== undefined) o['audit'] = project.audit
  if (project.repository) o['repository'] = encodeRepository(project.repository)
  if (project.capabilities?.length) o['capabilities'] = project.capabilities.map(encodeCapability)
  if (project.outputs) o['outputs'] = structuredClone(project.outputs)
  if (project.processes?.length) o['processes'] = project.processes.map(encodeProcess)
  // Building blocks are listed like activities; interventions never list them.
  const blocks = Object.keys(project.activities)
    .sort()
    .filter((id) => isBlock(project.activities[id]!))
    .map((id) => ({ id, path: blockPath(id) }))
  if (blocks.length > 0) o['blocks'] = blocks

  const interventions: Record<string, unknown>[] = []
  const drafts: Record<string, unknown>[] = []
  for (const iv of project.interventions) {
    const encoded = encodeIntervention(iv, project, lang)
    // An intervention that lists segments is complete without an activity list (tricc#207 §2.1).
    if (encoded.files.length > 0 || iv.segments?.length) interventions.push(encoded.item)
    else drafts.push(encoded.draft)
  }
  o['interventions'] = interventions
  if (drafts.length > 0) o['draft_interventions'] = drafts
  return o
}

function encodeIntervention(
  iv: Intervention,
  project: Project,
  lang: string,
): { files: string[]; item: Record<string, unknown>; draft: Record<string, unknown> } {
  const files: string[] = []
  const seen = new Set<string>()
  for (const ref of iv.activities) {
    const activity = project.activities[ref.ref]
    // A building block is listed under `blocks` and reached by calls, never by an intervention.
    if (!activity || isBlock(activity)) continue
    const path = activityPath(ref.ref)
    if (seen.has(path)) continue
    seen.add(path)
    files.push(path)
  }

  const item: Record<string, unknown> = { id: iv.id }
  const title = writeText(iv.title, lang)
  item['title'] = title.text ?? iv.id
  if (title.map) item['titles'] = title.map
  const description = writeText(iv.description, lang)
  if (description.text) item['description'] = description.text
  if (description.map) item['descriptions'] = description.map
  put(item, 'name', iv.name)
  const intent = writeText(iv.applicability?.intent, lang)
  if (intent.text) item['intent'] = intent.text
  if (intent.map) item['intents'] = intent.map
  // Never `segments: []` (contract C5): tricc_oo rejects an empty list.
  if (iv.segments?.length) item['segments'] = iv.segments.map(encodeSegment)
  if (files.length > 0) item['activity'] = files

  item['start'] = encodeStarts(iv)
  if (iv.trigger && iv.trigger.mode !== 'on-demand') item['trigger'] = { ...iv.trigger }
  if (iv.args && Object.keys(iv.args).length > 0) item['args'] = structuredClone(iv.args)
  if (iv.requires?.length) item['requires'] = [...iv.requires]
  if (iv.labels?.length) item['labels'] = [...iv.labels]

  const draft: Record<string, unknown> = { ...item, activities: iv.activities.map((r) => r.ref) }
  delete draft['activity']
  // A draft keeps its demand condition as `condition`, and `start` only when it has event starts.
  if (!iv.eventStarts?.length) {
    delete draft['start']
    if (iv.applicability?.expression) draft['condition'] = iv.applicability.expression
  }
  return { files, item, draft }
}

/** One `segments` entry, keys in the order of tricc#207 §2.1. */
function encodeSegment(entry: SegmentEntry): Record<string, unknown> {
  const o: Record<string, unknown> = {}
  if (entry.process !== undefined) o['process'] = entry.process
  if (entry.activity !== undefined) o['activity'] = entry.activity
  if (entry.dispatch !== undefined) o['dispatch'] = entry.dispatch
  // An explicit null binding is written as YAML null (contract C7).
  if (entry.inputs && Object.keys(entry.inputs).length > 0) o['inputs'] = { ...entry.inputs }
  if (entry.args && Object.keys(entry.args).length > 0) o['args'] = structuredClone(entry.args)
  for (const [key, value] of Object.entries(entry.unknown ?? {}))
    if (!(key in o)) o[key] = structuredClone(value)
  return o
}

const SEGMENT_KEYS = new Set(['process', 'activity', 'dispatch', 'inputs', 'args'])

/** `segments`: a list of mappings. Not a list: absent. A scalar entry is kept as an empty one. */
export function readSegments(value: unknown): SegmentEntry[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.map((raw) => {
    const entry: SegmentEntry = {}
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return entry
    const rec = raw as Record<string, unknown>
    for (const key of ['process', 'activity', 'dispatch'] as const) {
      const v = rec[key]
      if (typeof v === 'string' && v.trim() !== '') entry[key] = v.trim()
    }
    const inputs = rec['inputs']
    if (inputs && typeof inputs === 'object' && !Array.isArray(inputs)) {
      const out: Record<string, SegmentInput> = {}
      // A number or boolean keeps its YAML type, so a save writes it back unchanged.
      for (const [name, v] of Object.entries(inputs as Record<string, unknown>))
        out[name] =
          v === null || v === undefined
            ? null
            : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean'
              ? v
              : String(v)
      if (Object.keys(out).length > 0) entry.inputs = out
    }
    const args = readArgs(rec['args'])
    if (args) entry.args = args
    const unknown = Object.entries(rec).filter(([key]) => !SEGMENT_KEYS.has(key))
    if (unknown.length > 0) entry.unknown = Object.fromEntries(unknown)
    return entry
  })
}

/** One `processes` entry: `id`, then `after` when given. */
function encodeProcess(p: CustomProcess): Record<string, unknown> {
  return p.after !== undefined ? { id: p.id, after: p.after } : { id: p.id }
}

/**
 * `tricc.yaml` `processes` (contract C2): the custom processes, in order. An entry without a text
 * `id` is kept with an empty id (validation reports it). Not a list: absent.
 */
export function readProcesses(raw: unknown): CustomProcess[] | undefined {
  if (!Array.isArray(raw)) return undefined
  return raw.map((item) => {
    const rec =
      item && typeof item === 'object' && !Array.isArray(item)
        ? (item as Record<string, unknown>)
        : typeof item === 'string'
          ? { id: item }
          : {}
    const p: CustomProcess = { id: typeof rec['id'] === 'string' ? rec['id'].trim() : '' }
    if (typeof rec['after'] === 'string' && rec['after'].trim()) p.after = rec['after'].trim()
    return p
  })
}

/**
 * `start`: one mapping, or a list when there are several. Key order as tricc_oo documents it:
 * `on`, `intervention`, `condition`, `due`, `window`. With no start at all, `on: demand`.
 */
function encodeStarts(iv: Intervention): unknown {
  const starts: Record<string, unknown>[] = []
  const eventStarts = iv.eventStarts ?? []
  if (iv.onDemand !== false || eventStarts.length === 0) {
    const demand: Record<string, unknown> = { on: 'demand' }
    if (iv.applicability?.expression) demand['condition'] = iv.applicability.expression
    starts.push(demand)
  }
  for (const f of eventStarts) {
    const start: Record<string, unknown> = { on: 'event', intervention: f.intervention }
    if (f.condition) start['condition'] = f.condition
    if (f.due !== undefined) start['due'] = f.due
    if (f.window && (f.window.before !== undefined || f.window.after !== undefined)) {
      const window: Record<string, unknown> = {}
      if (f.window.before !== undefined) window['before'] = f.window.before
      if (f.window.after !== undefined) window['after'] = f.window.after
      start['window'] = window
    }
    starts.push(start)
  }
  return starts.length === 1 ? starts[0] : starts
}

export interface TriccYamlRead {
  id: string
  title?: LocalizedText
  description?: LocalizedText
  system?: string
  code?: string
  version?: string
  languages: { default: string; available: string[] }
  interventions: Intervention[]
  contexts: Project['contexts']
  defaultCodeSystem?: string
  calculateCodeSystem?: string
  retrieveCodeSystem?: string
  aliases?: Project['aliases']
  mediaPath?: string
  audit?: boolean
  repository?: ProjectRepository
  labels?: string[]
  capabilities?: CapabilityEntry[]
  outputStrategies?: string[]
  outputs?: Project['outputs']
  processes?: CustomProcess[]
  owner?: ProjectOwner
  /**
   * Interventions whose `start` says `on: follow_up`, the name of `on: event` before 2026-12-07
   * (fix/20261207-follow-up-start-lost.md): read as event starts, saved as `on: event`.
   */
  renamedEventStarts: string[]
  /** Activities expanded from `.drawio` pages. The source file is left as it was. */
  drawioActivities: Record<string, Activity>
  /** Pictures drawn on those pages, referenced by their nodes' `media.image`. */
  drawioImages: Record<string, ProjectImage>
  expandedDrawio: boolean
}

/**
 * Build interventions from `tricc.yaml`. A `.drawio` path is opened in place:
 * each page becomes an activity. `project.json`, if present beside this file, is not read.
 */
export function readTriccYamlMeta(
  text: string,
  files: ProjectFiles,
  activityIdByPath: Map<string, string>,
  takenActivityIds: Set<string>,
): TriccYamlRead {
  let raw: unknown
  try {
    raw = fromYaml(text)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    throw new Error(
      `tricc.yaml could not be parsed (${message}). Fix the YAML, then import the folder again.`,
      { cause: e },
    )
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('tricc.yaml must be a mapping with a title and an interventions list.')
  }
  const doc = raw as Record<string, unknown>
  const languages = readLanguages(doc['parameters'])
  const title = readText(doc['title'], doc['titles'], languages.default)
  const description = readText(doc['description'], doc['descriptions'], languages.default)

  const drawioActivities: Record<string, Activity> = {}
  const drawioIdsByPath = new Map<string, string[]>()
  const drawioImages: Record<string, ProjectImage> = {}
  let expandedDrawio = false

  const interventions: Intervention[] = []
  const list = doc['interventions']
  if (list !== undefined && !Array.isArray(list)) {
    throw new Error(
      'tricc.yaml interventions must be a list. Each entry needs an id and an activity list.',
    )
  }
  const seenIds = new Set<string>()
  for (const entry of list ?? []) {
    const iv = readIntervention(
      entry,
      files,
      activityIdByPath,
      takenActivityIds,
      drawioActivities,
      drawioIdsByPath,
      drawioImages,
      languages.default,
      () => {
        expandedDrawio = true
      },
    )
    interventions.push(iv)
    seenIds.add(iv.id)
  }
  for (const entry of asList(doc['draft_interventions'])) {
    const iv = readDraft(entry, languages.default)
    if (seenIds.has(iv.id)) continue
    interventions.push(iv)
  }

  const result: TriccYamlRead = {
    id:
      typeof doc['id'] === 'string' && doc['id'].trim()
        ? doc['id'].trim()
        : slugify(plain(title) ?? 'project', 'project'),
    languages,
    interventions,
    contexts: readContexts(doc['contexts']),
    renamedEventStarts: [...asList(list), ...asList(doc['draft_interventions'])]
      .filter((entry) => hasFollowUpStart(entry))
      .map((entry) => String((entry as Record<string, unknown>)['id']).trim()),
    drawioActivities,
    drawioImages,
    expandedDrawio,
  }
  if (title) result.title = title
  if (description) result.description = description
  if (typeof doc['system'] === 'string') result.system = doc['system']
  if (typeof doc['code'] === 'string') result.code = doc['code']
  if (typeof doc['version'] === 'string') result.version = doc['version']
  if (typeof doc['default_code_system'] === 'string')
    result.defaultCodeSystem = doc['default_code_system']
  if (typeof doc['calculate_code_system'] === 'string')
    result.calculateCodeSystem = doc['calculate_code_system']
  if (typeof doc['retrieve_code_system'] === 'string')
    result.retrieveCodeSystem = doc['retrieve_code_system']
  if (typeof doc['media_path'] === 'string') result.mediaPath = doc['media_path']
  if (typeof doc['audit'] === 'boolean') result.audit = doc['audit']
  const aliases = decodeAliases(doc['aliases'])
  if (aliases) result.aliases = aliases
  const repository = readRepository(doc['repository'])
  if (repository) result.repository = repository
  const labels = readLabels(doc['labels'])
  if (labels) result.labels = labels
  const owner = readOwner(doc['owner'])
  if (owner) result.owner = owner
  const capabilities = readCapabilities(doc['capabilities'])
  if (capabilities) result.capabilities = capabilities
  const outputStrategies = readOutputStrategies(doc['output_strategies'])
  if (outputStrategies) result.outputStrategies = outputStrategies
  const outputs = readOutputs(doc['outputs'])
  if (outputs) result.outputs = outputs
  const processes = readProcesses(doc['processes'])
  if (processes) result.processes = processes
  return result
}

/**
 * `tricc.yaml` `output_strategies`: the names as written, an unknown one included; `[]` is kept
 * (nothing ticked). Not a list: absent.
 */
export function readOutputStrategies(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined
  return raw
    .filter((s): s is string => typeof s === 'string' && s.trim() !== '')
    .map((s) => s.trim())
}

/**
 * `tricc.yaml` `outputs`: the settings per output, written back unchanged, unknown keys included.
 * A block left empty (`opensrp:`) is read as `{}`, as tricc_oo does.
 */
export function readOutputs(raw: unknown): Record<string, Record<string, unknown>> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Record<string, Record<string, unknown>> = {}
  for (const [key, block] of Object.entries(raw as Record<string, unknown>)) {
    if (block === null || block === undefined) out[key] = {}
    else if (typeof block === 'object' && !Array.isArray(block))
      out[key] = structuredClone(block) as Record<string, unknown>
  }
  return out
}

/**
 * Labels: a list, or one comma-separated string as an author may type it. Trimmed, empty
 * ones dropped, the first of duplicates kept.
 */
export function readLabels(value: unknown): string[] | undefined {
  const raw = typeof value === 'string' ? value.split(',') : asList(value)
  const labels = normalizeLabels(raw.filter((v): v is string => typeof v === 'string'))
  return labels.length > 0 ? labels : undefined
}

function readOwner(value: unknown): ProjectOwner | undefined {
  if (typeof value === 'string' && value.trim()) return { id: value.trim(), name: value.trim() }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const rec = value as Record<string, unknown>
  const id = typeof rec['id'] === 'string' ? rec['id'].trim() : ''
  const name = typeof rec['name'] === 'string' ? rec['name'].trim() : ''
  if (!id && !name) return undefined
  return { id: id || name, name: name || id }
}

function encodeRepository(repo: ProjectRepository): Record<string, unknown> {
  const o: Record<string, unknown> = { host: repo.host, url: repo.url, branch: repo.branch }
  if (repo.path) o['path'] = repo.path
  return o
}

/** `tricc.yaml` `repository`, or undefined when it is missing or incomplete. */
export function readRepository(raw: unknown): ProjectRepository | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const r = raw as Record<string, unknown>
  const host = r['host']
  if (host !== 'github' && host !== 'gitlab') return undefined
  if (typeof r['url'] !== 'string' || typeof r['branch'] !== 'string') return undefined
  const url = r['url'].trim().replace(/\/+$/, '')
  const branch = r['branch'].trim()
  if (!url || !branch) return undefined
  const repo: ProjectRepository = { host, url, branch }
  const path = typeof r['path'] === 'string' ? r['path'].trim().replace(/^\/+|\/+$/g, '') : ''
  if (path) repo.path = path
  return repo
}

/** `text` with `repository` set. The rest of the file, comments included, stays as it was. */
export function setTriccYamlRepository(text: string, repository: ProjectRepository): string {
  const doc = parseDocument(text)
  doc.set('repository', encodeRepository(repository))
  return doc.toString({ indent: 2, lineWidth: 100 })
}

/** The `repository` of a `tricc.yaml` text, without reading the rest of the project. */
export function repositoryOfTriccYaml(text: string): ProjectRepository | undefined {
  try {
    const raw = fromYaml(text)
    return raw && typeof raw === 'object'
      ? readRepository((raw as Record<string, unknown>)['repository'])
      : undefined
  } catch {
    return undefined
  }
}

function readIntervention(
  entry: unknown,
  files: ProjectFiles,
  activityIdByPath: Map<string, string>,
  takenActivityIds: Set<string>,
  drawioActivities: Record<string, Activity>,
  drawioIdsByPath: Map<string, string[]>,
  drawioImages: Record<string, ProjectImage>,
  lang: string,
  onDrawio: () => void,
): Intervention {
  if (!entry || typeof entry !== 'object') {
    throw new Error(
      'An intervention in tricc.yaml is not a mapping. Give it an id and an activity list.',
    )
  }
  const rec = entry as Record<string, unknown>
  const id = typeof rec['id'] === 'string' ? rec['id'].trim() : ''
  if (!id) {
    throw new Error(
      'An intervention in tricc.yaml has no id. Add an id so it can be told apart from the others.',
    )
  }
  const groups = activityGroups(rec['activity'])
  const refs: string[] = []
  const seen = new Set<string>()
  for (const group of groups) {
    const paths = resolveGlobs(group, Object.keys(files))
    for (const path of paths) {
      const activityIds = DRAWIO_EXT.test(path)
        ? drawioPages(
            path,
            files,
            takenActivityIds,
            drawioActivities,
            drawioIdsByPath,
            drawioImages,
            lang,
            onDrawio,
          )
        : activityIdByPath.get(path)
          ? [activityIdByPath.get(path) as string]
          : []
      if (activityIds.length === 0) {
        throw new Error(
          `"${path}" is listed on intervention "${id}" but is not an activity file this editor can read. Check that it is YAML with an id and a nodes list, or a draw.io file.`,
        )
      }
      for (const activityId of activityIds) {
        if (seen.has(activityId)) continue
        seen.add(activityId)
        refs.push(activityId)
      }
    }
  }
  if (refs.length === 0 && !Array.isArray(rec['segments'])) {
    throw new Error(
      `Intervention "${id}" has no activity files. In tricc.yaml, point activity at an existing activities/<id>.activity.yaml path or a .drawio file.`,
    )
  }
  return finishIntervention(
    rec,
    id,
    refs.map((ref) => ({ ref })),
    lang,
  )
}

function drawioPages(
  path: string,
  files: ProjectFiles,
  taken: Set<string>,
  into: Record<string, Activity>,
  cache: Map<string, string[]>,
  images: Record<string, ProjectImage>,
  lang: string,
  onDrawio: () => void,
): string[] {
  const cached = cache.get(path)
  if (cached) return cached
  const text = fileText(files[path])
  if (text === undefined) return []
  let pages: Activity[]
  try {
    pages = activitiesFromDrawio(text, taken, lang, images)
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    throw new Error(`Could not open the draw.io file "${path}" (${message}).`, { cause: e })
  }
  const ids: string[] = []
  for (const activity of pages) {
    into[activity.id] = activity
    ids.push(activity.id)
  }
  cache.set(path, ids)
  onDrawio()
  return ids
}

function readDraft(entry: unknown, lang: string): Intervention {
  if (!entry || typeof entry !== 'object') {
    throw new Error('A draft intervention in tricc.yaml is not a mapping.')
  }
  const rec = entry as Record<string, unknown>
  const id = typeof rec['id'] === 'string' ? rec['id'].trim() : ''
  if (!id) throw new Error('A draft intervention in tricc.yaml has no id.')
  const refs = asList(rec['activities'])
    .map((item) => (typeof item === 'string' ? item : ''))
    .filter(Boolean)
    .map((ref) => ({ ref }))
  const iv = finishIntervention(rec, id, refs, lang)
  if (typeof rec['condition'] === 'string' && rec['condition'].trim()) {
    iv.applicability = { ...iv.applicability, expression: rec['condition'].trim() }
  }
  return iv
}

function finishIntervention(
  rec: Record<string, unknown>,
  id: string,
  activities: Intervention['activities'],
  lang: string,
): Intervention {
  const iv: Intervention = { id, activities }
  const title = readText(rec['title'], rec['titles'], lang)
  if (title) iv.title = title
  const description = readText(rec['description'], rec['descriptions'], lang)
  if (description) iv.description = description
  // `code` is what this app wrote before `tricc_oo` named the key `name` (2026-10-08).
  const name = [rec['name'], rec['code']].find(
    (v): v is string => typeof v === 'string' && v.trim() !== '',
  )
  if (name) iv.name = name.trim()
  const intent = readText(rec['intent'], rec['intents'], lang)
  const starts = readStarts(rec['start'])
  const trigger = readTrigger(rec['trigger'])
  iv.trigger = trigger ?? { mode: 'on-demand' }
  const args = readArgs(rec['args'])
  if (args) iv.args = args
  const requires = asList(rec['requires']).filter(
    (v): v is string => typeof v === 'string' && v !== '',
  )
  if (requires.length > 0) iv.requires = requires
  const labels = readLabels(rec['labels'])
  if (labels) iv.labels = labels
  const segments = readSegments(rec['segments'])
  if (segments) iv.segments = segments
  if (intent || starts?.condition) {
    iv.applicability = {}
    if (intent) iv.applicability.intent = intent
    if (starts?.condition) iv.applicability.expression = starts.condition
  }
  if (starts && !starts.onDemand) iv.onDemand = false
  if (starts?.eventStarts.length) iv.eventStarts = starts.eventStarts
  return iv
}

/** `args`: parameter values by name. Literals, concepts (`{system, code}`) and `{{name}}`. */
export function readArgs(value: unknown): Intervention['args'] | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const out: NonNullable<Intervention['args']> = {}
  for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[key] = v
    else if (v && typeof v === 'object') {
      const r = v as Record<string, unknown>
      if (typeof r['system'] === 'string' && typeof r['code'] === 'string') {
        out[key] = { system: r['system'], code: r['code'] }
      }
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

function readTrigger(value: unknown): Intervention['trigger'] | undefined {
  if (!value || typeof value !== 'object') return undefined
  const mode = (value as Record<string, unknown>)['mode']
  if (mode !== 'on-demand' && mode !== 'planned' && mode !== 'event') return undefined
  const trigger: NonNullable<Intervention['trigger']> = { mode }
  const event = (value as Record<string, unknown>)['event']
  if (typeof event === 'string') trigger.event = event
  return trigger
}

/** An intervention entry with a start written `on: follow_up` (now `on: event`). */
function hasFollowUpStart(entry: unknown): boolean {
  if (!entry || typeof entry !== 'object') return false
  const start = (entry as Record<string, unknown>)['start']
  return (Array.isArray(start) ? start : [start]).some(
    (s) => !!s && typeof s === 'object' && (s as Record<string, unknown>)['on'] === 'follow_up',
  )
}

interface StartsRead {
  /** An `on: demand` start is present (or `start` is absent: tricc_oo's default). */
  onDemand: boolean
  /** The first `on: demand` start's condition. */
  condition?: string
  eventStarts: EventStart[]
}

/**
 * `start`, a mapping or a list (tricc_oo `TriccInterventionStart`). Undefined when it is
 * absent, which tricc_oo reads as `on: demand`. Entries with another `on` are dropped.
 */
function readStarts(value: unknown): StartsRead | undefined {
  if (value === undefined || value === null) return undefined
  const items = Array.isArray(value) ? value : [value]
  const out: StartsRead = { onDemand: false, eventStarts: [] }
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const on = typeof rec['on'] === 'string' ? rec['on'] : 'demand'
    const condition =
      typeof rec['condition'] === 'string' && rec['condition'].trim()
        ? rec['condition'].trim()
        : undefined
    if (on === 'demand') {
      if (!out.onDemand && condition) out.condition = condition
      out.onDemand = true
    } else if (on === 'event' || on === 'follow_up') {
      const parent = typeof rec['intervention'] === 'string' ? rec['intervention'].trim() : ''
      const start: EventStart = { intervention: parent }
      if (condition) start.condition = condition
      const due = readDuration(rec['due'])
      if (due !== undefined) start.due = due
      const w = rec['window']
      if (w && typeof w === 'object' && !Array.isArray(w)) {
        const before = readDuration((w as Record<string, unknown>)['before'])
        const after = readDuration((w as Record<string, unknown>)['after'])
        if (before !== undefined || after !== undefined) {
          start.window = {}
          if (before !== undefined) start.window.before = before
          if (after !== undefined) start.window.after = after
        }
      }
      out.eventStarts.push(start)
    }
  }
  if (!out.onDemand && out.eventStarts.length === 0) out.onDemand = true
  return out
}

/** A UCUM duration as written. A bare number is seconds in tricc_oo, so it gets `s`. */
function readDuration(value: unknown): string | undefined {
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value === 'number') return `${value} s`
  return String(value).trim()
}

function activityGroups(activity: unknown): string[][] {
  if (activity === undefined) return []
  if (Array.isArray(activity)) return [activity.map(String)]
  if (activity && typeof activity === 'object') {
    return Object.values(activity as Record<string, unknown>).map((globs) =>
      Array.isArray(globs) ? globs.map(String) : [],
    )
  }
  throw new Error(
    'An intervention activity must be a list of paths or a mapping of strategy to paths, as in tricc.yaml.',
  )
}

function resolveGlobs(globs: string[], paths: string[]): string[] {
  const matched: string[] = []
  const seen = new Set<string>()
  for (const glob of globs) {
    const pattern = glob.trim().replace(/\\/g, '/').replace(/^\.\//, '')
    if (!pattern) continue
    const hits = paths.filter((p) => matchGlob(pattern, p)).sort()
    const kept = hits.filter((p) => YAML_EXT.test(p) || DRAWIO_EXT.test(p))
    if (kept.length === 0) {
      throw new Error(
        `activity glob "${pattern}" matched no activity files in this folder. Check the path against the files you imported.`,
      )
    }
    for (const hit of kept) {
      if (seen.has(hit)) continue
      seen.add(hit)
      matched.push(hit)
    }
  }
  return matched
}

/** `*` does not match a slash. An exact path matches that file only. */
export function matchGlob(pattern: string, path: string): boolean {
  if (!pattern.includes('*')) return pattern === path
  const re = new RegExp(
    '^' +
      pattern
        .split('*')
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('[^/]*') +
      '$',
  )
  return re.test(path)
}

function readLanguages(parameters: unknown): { default: string; available: string[] } {
  const fallback = { default: 'en', available: ['en'] }
  if (!parameters || typeof parameters !== 'object') return fallback
  const languages = (parameters as Record<string, unknown>)['languages']
  if (!languages) return fallback
  if (typeof languages === 'string') return { default: languages, available: [languages] }
  if (Array.isArray(languages)) {
    const available = languages.map(String).filter(Boolean)
    const def = available[0] ?? 'en'
    return { default: def, available: available.length > 0 ? available : [def] }
  }
  if (typeof languages === 'object') {
    const rec = languages as Record<string, unknown>
    const available = Array.isArray(rec['available'])
      ? rec['available'].map(String).filter(Boolean)
      : []
    const def =
      typeof rec['default'] === 'string' && rec['default'] ? rec['default'] : (available[0] ?? 'en')
    if (!available.includes(def)) available.unshift(def)
    return { default: def, available }
  }
  return fallback
}

function readContexts(value: unknown): Project['contexts'] {
  if (!Array.isArray(value)) return []
  const out: Project['contexts'] = []
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    if (typeof rec['system'] !== 'string' || typeof rec['code'] !== 'string') continue
    const ctx: Project['contexts'][number] = { system: rec['system'], code: rec['code'] }
    if (typeof rec['display'] === 'string') ctx.display = rec['display']
    if (typeof rec['version'] === 'string') ctx.version = rec['version']
    out.push(ctx)
  }
  return out
}

function readText(primary: unknown, map: unknown, lang: string): LocalizedText | undefined {
  if (map && typeof map === 'object' && !Array.isArray(map)) {
    const out: LocalizedText = {}
    for (const [key, value] of Object.entries(map as Record<string, unknown>)) {
      if (typeof value === 'string' && value) out[key] = value
    }
    if (Object.keys(out).length > 0) return out
  }
  if (typeof primary === 'string' && primary.trim()) return { [lang]: primary.trim() }
  return undefined
}

function writeText(
  value: LocalizedText | undefined,
  lang: string,
): { text?: string; map?: LocalizedText } {
  if (!value) return {}
  const keys = Object.keys(value).filter((key) => value[key])
  if (keys.length === 0) return {}
  const text = resolve(value, lang, lang) ?? value[keys[0]!]
  if (keys.length === 1 && keys[0] === lang) return { text }
  return { text, map: { ...value } }
}

function plain(value: LocalizedText | undefined): string | undefined {
  if (!value) return undefined
  const first = Object.values(value).find(Boolean)
  return first
}

function asList(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function put(target: Record<string, unknown>, key: string, value: unknown): void {
  if (value !== undefined) target[key] = value
}

export function triccConfigText(files: ProjectFiles): string | undefined {
  return fileText(files[PATHS.tricc] ?? files['tricc.yml'])
}

/** The `decision_tables` entries of `tricc.yaml`: paths or globs relative to it. */
export function triccLibraryGlobs(text: string): string[] {
  try {
    const raw = fromYaml(text) as Record<string, unknown> | null
    const list = raw && typeof raw === 'object' ? raw['libraries'] : undefined
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

export function triccTableGlobs(text: string): string[] {
  try {
    const raw = fromYaml(text) as Record<string, unknown> | null
    const list = raw && typeof raw === 'object' ? raw['decision_tables'] : undefined
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

/** Language block only, so activity files can be decoded before interventions are. */
/** The `terminology` entries of `tricc.yaml`: paths or globs relative to it. */
export function triccTerminologyGlobs(text: string): string[] {
  try {
    const raw = fromYaml(text) as Record<string, unknown> | null
    const list = raw && typeof raw === 'object' ? raw['terminology'] : undefined
    return Array.isArray(list) ? list.filter((v): v is string => typeof v === 'string') : []
  } catch {
    return []
  }
}

export function peekTriccLanguages(text: string): { default: string; available: string[] } {
  try {
    const raw = fromYaml(text)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { default: 'en', available: ['en'] }
    }
    return readLanguages((raw as Record<string, unknown>)['parameters'])
  } catch {
    return { default: 'en', available: ['en'] }
  }
}

/** `tricc.yaml` `capabilities[]`, in tricc_oo's key order (feature/20261125-output-capabilities.md). */
function encodeCapability(entry: CapabilityEntry): Record<string, unknown> {
  const o: Record<string, unknown> = {
    package: entry.package,
    version: entry.version,
    source: entry.source,
  }
  if (entry.registry) o['registry'] = entry.registry
  o['file'] = entry.file
  if (entry.sha256) o['sha256'] = entry.sha256
  o['active'] = entry.active
  return o
}

/** The entries of `tricc.yaml` `capabilities` that name a package, a version and a file. */
export function readCapabilities(raw: unknown): CapabilityEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: CapabilityEntry[] = []
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue
    const r = item as Record<string, unknown>
    if (typeof r['package'] !== 'string' || typeof r['file'] !== 'string') continue
    const source = r['source'] === 'github' || r['source'] === 'file' ? r['source'] : 'npm'
    const entry: CapabilityEntry = {
      package: r['package'],
      version: String(r['version'] ?? ''),
      source,
      file: r['file'],
      active: r['active'] !== false,
    }
    if (typeof r['registry'] === 'string') entry.registry = r['registry']
    if (typeof r['sha256'] === 'string') entry.sha256 = r['sha256']
    out.push(entry)
  }
  return out.length ? out : undefined
}
