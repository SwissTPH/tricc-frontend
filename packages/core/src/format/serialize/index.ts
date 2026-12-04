import type { Activity, Project } from '../../model/types.js'
import {
  activityPath,
  blockPath,
  codeSystemPath,
  imagePath,
  imagesDir,
  imageIdFrom,
  imageTypeOf,
  libraryPath,
  tablePath,
  uniqueImageId,
  PATHS,
  type ProjectImage,
} from '../../model/types.js'
import { IMAGE_ID } from '../../text/schema.js'
import { decodeActivity, decodeCodeSystem, encodeActivity, encodeCodeSystem } from '../codec.js'
import { moveTextsToConcepts } from '../../terminology/texts-to-concepts.js'
import { isBlock } from '../../model/activity-kind.js'
import { migrateLinkReferences } from '../../model/links.js'
import { migrateInlineInstances } from '../inline-instance.js'
import { applyParamSync } from '../../params/sync.js'
import {
  calculateCodeSystem,
  retrieveCodeSystem,
  withCalculateTag,
  withRetrieveTag,
} from '../../terminology/dictionaries.js'
import { fromJson, fromYaml, toJson, toYaml } from './yaml.js'
import {
  encodeTriccYaml,
  peekTriccLanguages,
  readTriccYamlMeta,
  triccConfigText,
  triccLibraryGlobs,
  triccTableGlobs,
  triccTerminologyGlobs,
  matchGlob,
} from './tricc-yaml.js'
import { decodeTableFile, encodeTableFile } from '../../decision-table/file.js'
import {
  discussionFromFile,
  discussionToFile,
  labelsFromFile,
  labelsToFile,
} from '../../discussion/files.js'
import { FORMAT_VERSION } from '../schema/project.js'
import { FormatVersionError, checkFileFormat } from '../migrations/index.js'

/** One file: text, or bytes for the images under `<media_path>/images/`. */
export type FileContent = string | Uint8Array

/** The file set that makes up a project on disk. Keys are project-relative paths. */
export type ProjectFiles = Record<string, FileContent>

/** Whether a path holds bytes rather than text: an image file. */
export function isBinaryPath(path: string): boolean {
  return imageTypeOf(path) !== undefined && !path.endsWith('.svg')
}

/** A file's text. Bytes are decoded as UTF-8 (an SVG, or an adapter that read everything raw). */
export function fileText(content: FileContent | undefined): string | undefined {
  if (content === undefined || typeof content === 'string') return content
  return new TextDecoder().decode(content)
}

/** A file's bytes. Text is encoded as UTF-8. */
export function fileBytes(content: FileContent): Uint8Array {
  return typeof content === 'string' ? new TextEncoder().encode(content) : content
}

export function sameContent(a: FileContent | undefined, b: FileContent | undefined): boolean {
  if (a === b) return true
  if (a === undefined || b === undefined) return false
  if (typeof a === 'string' && typeof b === 'string') return false
  const x = fileBytes(a)
  const y = fileBytes(b)
  if (x.length !== y.length) return false
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false
  return true
}

export interface ReadResult {
  project: Project
  /**
   * Why the files differ from what the next save writes, when they do: `drawio`,
   * `activity-paths`, `concept-texts`, `params`, `image-names`, `inline-instance`, or
   * `format-version` (an activity file declared an older format version and was migrated), or
   * `flow-nodes` (a `continue_with`, or a link-out paired by name: `warnings` names each).
   */
  migratedFrom?: string
  /**
   * Files read although they declare a newer minor format version than this build, and flow
   * nodes migrated on read (`node.deprecated-continue-with`, `link.reference-from-name`).
   */
  warnings?: string[]
}

/**
 * File texts kept per activity, code system, decision table and discussion object, for
 * `writeChanged` (fix/20261204-project-rescans.md R5). Only for projects nobody changes in place,
 * such as `ProjectDocument` snapshots: an unchanged entry is the same object from one snapshot to
 * the next, so its text is not written again; a changed one is a new object.
 */
export class FileCache {
  private readonly texts = new WeakMap<object, { key: string; text: string }>()

  text(entry: object, key: string, write: () => string): string {
    const hit = this.texts.get(entry)
    if (hit?.key === key) return hit.text
    const text = write()
    this.texts.set(entry, { key, text })
    return text
  }
}

/** Serialize a whole project to its file set. `project.json` is never written. */
export function writeProject(project: Project, cache?: FileCache): ProjectFiles {
  const files: ProjectFiles = {}
  const lang = project.languages.default
  const text = (entry: object, key: string, write: () => string) =>
    cache ? cache.text(entry, key, write) : write()

  // Same activities, referenced by path. Not a second copy of the flow.
  files[PATHS.tricc] = toYaml(encodeTriccYaml(project))

  for (const id of Object.keys(project.activities).sort()) {
    const a = project.activities[id]
    if (!a) continue
    files[pagePath(a)] = text(a, `${lang}|${project.formatVersion ?? ''}`, () =>
      toYaml(encodeActivity(a, lang, project.formatVersion)),
    )
  }
  // The calculate and retrieve dictionaries always carry their role tag, so tricc_oo finds
  // the same ones.
  const calculate = calculateCodeSystem(project)
  const retrieve = retrieveCodeSystem(project)
  for (const url of Object.keys(project.codeSystems).sort()) {
    const cs = project.codeSystems[url]
    if (!cs) continue
    const role = cs === calculate ? 'calculate' : cs === retrieve ? 'retrieve' : ''
    files[cs.path ?? codeSystemPath(cs.id)] = text(cs, role, () =>
      toJson(
        encodeCodeSystem(
          role === 'calculate'
            ? withCalculateTag(cs)
            : role === 'retrieve'
              ? withRetrieveTag(cs)
              : cs,
        ),
      ),
    )
  }
  for (const name of Object.keys(project.libraries).sort()) {
    files[project.libraryPaths?.[name] ?? libraryPath(name)] = project.libraries[name] as string
  }
  for (const id of Object.keys(project.decisionTables ?? {}).sort()) {
    const table = project.decisionTables?.[id]
    if (table)
      files[table.path ?? tablePath(table.id)] = text(table, '', () => encodeTableFile(table))
  }
  for (const id of Object.keys(project.images ?? {}).sort()) {
    const image = project.images?.[id]
    if (image) files[imagePath(project, image)] = image.data
  }
  for (const path of Object.keys(project.capabilityFiles ?? {}).sort()) {
    files[path] = project.capabilityFiles![path]!
  }
  writeDiscussions(project, files, text)
  return files
}

/** Where a page is saved: a building block under `blocks/`, any other activity under `activities/`. */
export function pagePath(activity: Activity): string {
  return isBlock(activity) ? blockPath(activity.id) : activityPath(activity.id)
}

/** Discussions are their own files. A project with none writes no `discussions/` folder. */
function writeDiscussions(
  project: Project,
  files: ProjectFiles,
  text: (entry: object, key: string, write: () => string) => string,
): void {
  for (const [path, text] of Object.entries(project.discussionKeep ?? {}).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    files[path] = text
  }
  for (const id of Object.keys(project.discussions ?? {}).sort()) {
    const discussion = project.discussions?.[id]
    if (!discussion) continue
    files[`${PATHS.discussions}/${id}.discussion.yaml`] = text(discussion, '', () =>
      toYaml(discussionToFile(discussion)),
    )
  }
  if (project.discussionLabels && project.discussionLabels.length > 0) {
    files[`${PATHS.discussions}/labels.yaml`] = toYaml(labelsToFile(project.discussionLabels))
  }
}

function readDiscussionsInto(project: Project, files: ProjectFiles): void {
  const discussions: NonNullable<Project['discussions']> = {}
  const keep: Record<string, string> = {}
  for (const path of Object.keys(files).sort()) {
    if (!path.startsWith(`${PATHS.discussions}/`)) continue
    const text = fileText(files[path]) ?? ''
    if (path === `${PATHS.discussions}/labels.yaml`) {
      let labels
      try {
        labels = labelsFromFile(fromYaml(text))
      } catch {
        labels = undefined
      }
      if (labels) project.discussionLabels = labels
      else keep[path] = text
      continue
    }
    if (!path.endsWith('.discussion.yaml')) {
      keep[path] = text
      continue
    }
    let discussion
    try {
      discussion = discussionFromFile(fromYaml(text))
    } catch {
      discussion = undefined
    }
    if (discussion) discussions[discussion.id] = discussion
    else keep[path] = text
  }
  if (Object.keys(discussions).length > 0) project.discussions = discussions
  if (Object.keys(keep).length > 0) project.discussionKeep = keep
}

/**
 * Serialize only what changed, given the previous file set. With `cache`, an entry whose object
 * was written before is not serialised again (see `FileCache` for when that is safe).
 */
export function writeChanged(
  project: Project,
  previous: ProjectFiles,
  options: { cache?: FileCache } = {},
): {
  files: ProjectFiles
  changed: string[]
  removed: string[]
} {
  const files = writeProject(project, options.cache)
  const changed = Object.keys(files).filter((p) => !sameContent(previous[p], files[p]))
  // A `.drawio` stays in the folder. Saving writes activity YAML and points
  // tricc.yaml at those paths; it does not delete or rewrite the drawing.
  // Anything else that is not part of the project file set (a README, media
  // that was never in the baseline) is left alone. `project.json` is removed
  // when it was part of the baseline, because it is no longer the document.
  const images = `${imagesDir(project)}/`
  const removed = Object.keys(previous).filter(
    (p) =>
      !(p in files) && (isManaged(p) || (p.startsWith(images) && imageTypeOf(p) !== undefined)),
  )
  return { files, changed, removed }
}

function isManaged(path: string): boolean {
  if (path.endsWith('.drawio')) return false
  return (
    path === PATHS.project ||
    path === PATHS.tricc ||
    path === 'tricc.yml' ||
    path.startsWith(`${PATHS.activities}/`) ||
    path.startsWith(`${PATHS.blocks}/`) ||
    path.startsWith(`${PATHS.terminology}/`) ||
    path.startsWith(`${PATHS.cql}/`) ||
    path.startsWith(`${PATHS.tables}/`) ||
    path.startsWith(`${PATHS.discussions}/`) ||
    path.startsWith(`${CAPABILITIES_DIR}/`)
  )
}

const ACTIVITY_RE = /^(activities|blocks)\/[^/]+\.ya?ml$/
const CODESYSTEM_RE = /^terminology\/(.+)\.codesystem\.json$/
const LIBRARY_RE = /^cql\/(.+)\.cql$/
/** Capability statement copies (feature/20261125-output-capabilities.md §1.1). */
export const CAPABILITIES_DIR = 'capabilities'
const CAPABILITY_RE = /^capabilities\/.+\.json$/

/** Parse a file set into a project. Deterministic: same files always give the same structure. */
export function readProject(files: ProjectFiles): ReadResult {
  const triccRaw = triccConfigText(files)
  if (triccRaw === undefined) {
    throw new Error(
      `missing ${PATHS.tricc} — not a TRICC project directory. Add a tricc.yaml whose activity paths point at activity YAML or draw.io files.`,
    )
  }
  // An old project.json beside tricc.yaml is not the document. It is ignored.
  return readFromTriccYaml(files, triccRaw)
}

/**
 * `tricc.yaml` plus activity YAML. A listed `.drawio` is expanded into activities.
 * Saving then writes those activities as YAML. The drawing file is not the saved form.
 */
function readFromTriccYaml(files: ProjectFiles, triccRaw: string): ReadResult {
  const languages = peekTriccLanguages(triccRaw)
  const {
    project: loaded,
    idByPath,
    formatMigrated,
    flowMigrated,
    formatWarnings,
  } = attachFiles(
    {
      formatVersion: FORMAT_VERSION,
      id: 'project',
      languages,
      interventions: [],
      contexts: [],
    },
    files,
    languages.default,
  )
  readListedTerminology(loaded, files, triccTerminologyGlobs(triccRaw))
  readTables(loaded, files, triccTableGlobs(triccRaw))
  readListedLibraries(loaded, files, triccLibraryGlobs(triccRaw))
  const meta = readTriccYamlMeta(triccRaw, files, idByPath, new Set(Object.keys(loaded.activities)))
  loaded.id = meta.id
  loaded.languages = meta.languages
  loaded.interventions = meta.interventions
  loaded.contexts = meta.contexts
  if (meta.title) loaded.title = meta.title
  if (meta.description) loaded.description = meta.description
  if (meta.system) loaded.system = meta.system
  if (meta.code) loaded.code = meta.code
  if (meta.version) loaded.version = meta.version
  if (meta.defaultCodeSystem) loaded.defaultCodeSystem = meta.defaultCodeSystem
  if (meta.calculateCodeSystem) loaded.calculateCodeSystem = meta.calculateCodeSystem
  if (meta.retrieveCodeSystem) loaded.retrieveCodeSystem = meta.retrieveCodeSystem
  if (meta.aliases) loaded.aliases = meta.aliases
  if (meta.mediaPath) loaded.mediaPath = meta.mediaPath
  if (meta.repository) loaded.repository = meta.repository
  if (meta.labels) loaded.labels = meta.labels
  if (meta.owner) loaded.owner = meta.owner
  if (meta.capabilities) loaded.capabilities = meta.capabilities
  const renamedImages = readImages(loaded, files)
  mergeImages(loaded, meta.drawioImages, Object.values(meta.drawioActivities))
  for (const [id, activity] of Object.entries(meta.drawioActivities)) {
    if (loaded.activities[id]) {
      throw new Error(
        `The draw.io page "${id}" uses the same id as an activity file already in this folder. Rename one of them so each activity is stored once.`,
      )
    }
    loaded.activities[id] = activity
  }
  // A drawing lists its pages on the intervention; a building block is used, never listed.
  for (const iv of loaded.interventions) {
    iv.activities = iv.activities.filter(
      (r) => !loaded.activities[r.ref] || !isBlock(loaded.activities[r.ref]!),
    )
  }
  migrateFormIds(loaded)
  // Texts move from the activity files to the concepts they stand for.
  const texts = moveTextsToConcepts(loaded)
  // Computed parameters and parameter concepts follow the call graph, also after an outside edit.
  const params = applyParamSync(loaded)
  // A goto's `instance: -1` becomes Show as: Inline, with a discussion on the node.
  const inlined = migrateInlineInstances(loaded)
  const result: ReadResult = { project: loaded }
  if (formatWarnings.length > 0) result.warnings = formatWarnings
  // Opening a diagram is unsaved until activity YAML is written, so the next
  // save points tricc.yaml at those files and the edit is not lost.
  if (meta.expandedDrawio) result.migratedFrom = 'drawio'
  // An activity file at another path than activities/<id>.activity.yaml is moved there on
  // the next save. Treating it as a migration keeps the baseline equal to the folder, so
  // the save renames it and rewrites tricc.yaml, instead of leaving two copies of one id.
  else if (
    [...idByPath].some(
      ([path, id]) => loaded.activities[id] && path !== pagePath(loaded.activities[id]!),
    )
  ) {
    result.migratedFrom = 'activity-paths'
  }
  // Labels, hints and help moved into the CodeSystem: the first save writes both.
  else if (texts.touched.length > 0) result.migratedFrom = 'concept-texts'
  // Computed parameters or their concepts were brought up to date: the next save writes them.
  else if (params) result.migratedFrom = 'params'
  // An image file whose name is not a valid id is saved under its id, once.
  else if (renamedImages) result.migratedFrom = 'image-names'
  else if (inlined > 0) result.migratedFrom = 'inline-instance'
  // An activity file in an older format version was migrated: the next save writes the current one.
  else if (formatMigrated) result.migratedFrom = 'format-version'
  // A continue_with or a link-out paired by name: the next save writes create_task and reference.
  else if (flowMigrated) result.migratedFrom = 'flow-nodes'
  return result
}

/**
 * Add pictures that came with imported activities (draw.io) to the project library. Ids follow
 * the activities' `media.image`: an id taken by other bytes is given a free one and the
 * references in `activities` are rewritten. Returns the images that are new to the library.
 */
export function mergeImages(
  project: Project,
  incoming: Record<string, ProjectImage>,
  activities: Activity[],
): ProjectImage[] {
  const added: ProjectImage[] = []
  const rename = new Map<string, string>()
  const library = (project.images ??= {})
  for (const image of Object.values(incoming)) {
    const existing = library[image.id]
    if (existing && sameContent(existing.data, image.data)) continue
    const id = existing ? uniqueImageId(image.id, { ...library, ...incoming }) : image.id
    if (id !== image.id) rename.set(image.id, id)
    library[id] = { ...image, id }
    added.push(library[id]!)
  }
  if (Object.keys(library).length === 0) delete project.images
  if (rename.size === 0) return added
  for (const activity of activities) {
    for (const node of Object.values(activity.nodes)) {
      for (const item of [node, ...(node.options ?? [])]) {
        const to = item.media && rename.get(item.media.image)
        if (to) item.media = { image: to }
      }
    }
  }
  return added
}

/**
 * The image library: every image file under `<media_path>/images/`. The file name is the id;
 * a name that is not a valid id (capitals, spaces) is turned into one. Returns whether any was.
 */
function readImages(project: Project, files: ProjectFiles): boolean {
  const dir = `${imagesDir(project)}/`
  const images: Record<string, ProjectImage> = {}
  let renamed = false
  for (const path of Object.keys(files).sort()) {
    if (!path.startsWith(dir) || path.slice(dir.length).includes('/')) continue
    const contentType = imageTypeOf(path)
    const content = files[path]
    if (!contentType || content === undefined) continue
    const stem = path.slice(dir.length).replace(/\.[^.]+$/, '')
    let id = IMAGE_ID.test(stem) ? stem : imageIdFrom(stem)
    if (images[id]) id = uniqueImageId(id, images)
    if (id !== stem || imagePath(project, { id, contentType }) !== path) renamed = true
    images[id] = { id, contentType, data: fileBytes(content) }
  }
  if (Object.keys(images).length > 0) project.images = images
  return renamed
}

/**
 * `form_id` is a remnant of the time one drawing was one form. The intervention names
 * the form now. An intervention with no name takes the `form_id` of the first process
 * it lists, so existing form names do not change. Then `form_id` is dropped everywhere.
 */
export function migrateFormIds(project: Project): void {
  for (const iv of project.interventions) {
    if (iv.name) continue
    for (const ref of iv.activities) {
      const activity = project.activities[ref.ref]
      const start = activity && Object.values(activity.nodes).find((n) => n.type === 'start')
      if (start?.form_id) {
        iv.name = start.form_id
        break
      }
    }
  }
  for (const activity of Object.values(project.activities)) {
    for (const node of Object.values(activity.nodes)) delete node.form_id
  }
}

/**
 * CodeSystems that `tricc.yaml` lists under `terminology` (paths or globs, as `tricc_oo`
 * reads them), wherever they sit. A file already read from `terminology/` is not read twice.
 */
function readListedTerminology(project: Project, files: ProjectFiles, globs: string[]): void {
  if (globs.length === 0) return
  const patterns = globs.map(globToRegExp)
  for (const path of Object.keys(files).sort()) {
    if (!path.endsWith('.json') || CODESYSTEM_RE.test(path)) continue
    if (!patterns.some((re) => re.test(path))) continue
    let raw: unknown
    try {
      raw = fromJson(fileText(files[path]) as string)
    } catch {
      continue
    }
    if (!raw || (raw as { resourceType?: unknown }).resourceType !== 'CodeSystem') continue
    const cs = decodeCodeSystem(raw)
    if (project.codeSystems[cs.url]) continue
    if (path !== codeSystemPath(cs.id)) cs.path = path
    project.codeSystems[cs.url] = cs
  }
}

/**
 * Decision tables that `tricc.yaml` lists under `decision_tables` (paths or globs). A file that
 * cannot be read stops the import with its reason: a table silently left out would change doses.
 */
function readTables(project: Project, files: ProjectFiles, globs: string[]): void {
  if (globs.length === 0) return
  const patterns = globs.map((g) => g.trim().replace(/^\.\//, '')).filter(Boolean)
  const tables: NonNullable<Project['decisionTables']> = {}
  for (const path of Object.keys(files).sort()) {
    if (!/\.ya?ml$/.test(path) || !patterns.some((p) => matchGlob(p, path))) continue
    const table = decodeTableFile(fileText(files[path]) ?? '', path)
    if (tables[table.id]) {
      throw new Error(
        `Two files declare the decision table "${table.id}". Keep one, or give the other its own id.`,
      )
    }
    if (path !== tablePath(table.id)) table.path = path
    tables[table.id] = table
  }
  if (Object.keys(tables).length > 0) project.decisionTables = tables
}

/**
 * Libraries `tricc.yaml` lists outside `cql/` (the engine's `libraries: [libraries/*.cql]`):
 * read under their file name, and written back to the same path.
 */
function readListedLibraries(project: Project, files: ProjectFiles, globs: string[]): void {
  const patterns = globs.map((g) => g.trim().replace(/^\.\//, '')).filter(Boolean)
  for (const path of Object.keys(files).sort()) {
    if (!path.endsWith('.cql') || LIBRARY_RE.test(path)) continue
    if (!patterns.some((p) => matchGlob(p, path))) continue
    const name = path.slice(path.lastIndexOf('/') + 1, -'.cql'.length)
    if (project.libraries[name] !== undefined) {
      throw new Error(
        `Two library files are named "${name}.cql". Rename one: a library is known by its file name.`,
      )
    }
    project.libraries[name] = fileText(files[path]) ?? ''
    ;(project.libraryPaths ??= {})[name] = path
  }
}

function globToRegExp(glob: string): RegExp {
  const body = glob
    .replace(/^\.\//, '')
    .split('**')
    .map((part) =>
      part
        .split('*')
        .map((chunk) => chunk.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('[^/]*'),
    )
    .join('.*')
  return new RegExp(`^${body}$`)
}

function attachFiles(
  meta: Omit<Project, 'activities' | 'codeSystems' | 'libraries'>,
  files: ProjectFiles,
  lang: string,
): {
  project: Project
  idByPath: Map<string, string>
  formatMigrated: boolean
  flowMigrated: boolean
  formatWarnings: string[]
} {
  const project: Project = { ...meta, activities: {}, codeSystems: {}, libraries: {} }
  const idByPath = new Map<string, string>()
  let formatMigrated = false
  let flowMigrated = false
  const formatWarnings: string[] = []
  for (const path of Object.keys(files).sort()) {
    if (isBinaryPath(path)) continue
    const content = fileText(files[path]) as string
    if (ACTIVITY_RE.test(path)) {
      let activity
      try {
        const checked = checkFileFormat(fromYaml(content), path)
        if (checked.migrated) formatMigrated = true
        if (checked.warning) formatWarnings.push(checked.warning)
        activity = decodeActivity(checked.raw, lang)
        const flow = migrateFlowNodes(checked.raw, activity)
        if (flow.length > 0) {
          flowMigrated = true
          formatWarnings.push(...flow)
        }
      } catch (e) {
        // A format version this build cannot read keeps its class, so callers can tell it apart.
        if (e instanceof FormatVersionError) throw e
        const message = e instanceof Error ? e.message : String(e)
        throw new Error(
          `${path} could not be read as an activity (${message}). Fix that file, or remove it from the folder, then import again.`,
          { cause: e },
        )
      }
      if (project.activities[activity.id]) {
        throw new Error(
          `Two files declare the activity id "${activity.id}". An activity is stored once — keep one file and point every intervention at it.`,
        )
      }
      project.activities[activity.id] = activity
      idByPath.set(path, activity.id)
      continue
    }
    if (CODESYSTEM_RE.test(path)) {
      const cs = decodeCodeSystem(fromJson(content))
      project.codeSystems[cs.url] = cs
      continue
    }
    const lm = LIBRARY_RE.exec(path)
    if (lm) project.libraries[lm[1] as string] = content
    if (CAPABILITY_RE.test(path)) (project.capabilityFiles ??= {})[path] = content
  }
  readDiscussionsInto(project, files)
  return { project, idByPath, formatMigrated, flowMigrated, formatWarnings }
}

/**
 * Flow nodes read in an older spelling (feature/20261204-flow-nodes-contract.md §1): a
 * `continue_with` is a `create_task` (the schema reads the alias), and a link-out paired by its
 * name gets that name as its reference. One warning per node, naming its code; the next save
 * writes the new form.
 */
function migrateFlowNodes(raw: unknown, activity: Activity): string[] {
  const warnings: string[] = []
  const nodes = (raw as { nodes?: unknown } | null)?.nodes
  for (const n of Array.isArray(nodes) ? nodes : []) {
    const r = n as { id?: unknown; type?: unknown }
    if (r?.type !== 'continue_with') continue
    warnings.push(
      `node.deprecated-continue-with: activity "${activity.id}", node "${String(r.id)}": Continue with is now Create task (create_task); the next save writes the new name.`,
    )
  }
  for (const id of migrateLinkReferences(activity)) {
    warnings.push(
      `link.reference-from-name: activity "${activity.id}", node "${id}": this link-out was paired by its name; it now jumps to the link-in "${activity.nodes[id]!.reference as string}" by reference.`,
    )
  }
  return warnings
}

/** An empty project, ready to author into. */
export function createProject(opts: { id: string; title?: string; language?: string }): Project {
  const lang = opts.language ?? 'en'
  const project: Project = {
    formatVersion: FORMAT_VERSION,
    id: opts.id,
    languages: { default: lang, available: [lang] },
    interventions: [],
    contexts: [],
    codeSystems: {},
    libraries: {},
    activities: {},
  }
  if (opts.title !== undefined) project.title = { [lang]: opts.title }
  return project
}

/**
 * A normal, reusable activity: rooted by `activity_start`, carrying no process.
 */
export function createActivity(opts: { id: string; title?: string; language?: string }): Activity {
  const lang = opts.language ?? 'en'
  const rootId = 'start'
  const activity: Activity = {
    id: opts.id,
    nodeOrder: [rootId],
    edgeOrder: [],
    nodes: {
      [rootId]: {
        id: rootId,
        type: 'activity_start',
        ui: { x: 80, y: 40 },
      },
    },
    edges: {},
  }
  if (opts.title !== undefined) activity.title = { [lang]: opts.title }
  return activity
}

/**
 * A building block: rooted by `block_start`, ending at an activity end. Used with
 * different settings from a Use block node.
 */
export function createBlock(opts: { id: string; title?: string; language?: string }): Activity {
  const lang = opts.language ?? 'en'
  const activity: Activity = {
    id: opts.id,
    nodeOrder: ['start', 'end'],
    edgeOrder: ['e-start-end'],
    nodes: {
      start: { id: 'start', type: 'block_start', ui: { x: 80, y: 40 } },
      end: { id: 'end', type: 'activity_end', ui: { x: 80, y: 200 } },
    },
    edges: { 'e-start-end': { id: 'e-start-end', source: 'start', target: 'end' } },
  }
  if (opts.title !== undefined) activity.title = { [lang]: opts.title }
  return activity
}

/**
 * A process activity: rooted by `start` carrying the process, and wrapping calls to
 * normal activities. `process` is on the activity: the start node is the activity.
 */
export function createProcessActivity(opts: {
  id: string
  process: string
  title?: string
  language?: string
  /** Normal activities to call, in order. */
  calls?: string[]
}): Activity {
  const lang = opts.language ?? 'en'
  const rootId = 'start'
  const activity: Activity = {
    id: opts.id,
    process: opts.process,
    nodeOrder: [rootId],
    edgeOrder: [],
    nodes: {
      [rootId]: {
        id: rootId,
        type: 'start',
        ui: { x: 80, y: 40 },
      },
    },
    edges: {},
  }
  if (opts.title !== undefined) activity.title = { [lang]: opts.title }

  let previous = rootId
  let y = 140
  for (const call of opts.calls ?? []) {
    const nodeId = `call-${call}`
    activity.nodes[nodeId] = { id: nodeId, type: 'goto', link: call, ui: { x: 80, y } }
    activity.nodeOrder.push(nodeId)
    const edgeId = `e-${previous}-${nodeId}`
    activity.edges[edgeId] = { id: edgeId, source: previous, target: nodeId }
    activity.edgeOrder.push(edgeId)
    previous = nodeId
    y += 96
  }

  const endId = 'end'
  activity.nodes[endId] = { id: endId, type: 'end', ui: { x: 80, y } }
  activity.nodeOrder.push(endId)
  const lastEdge = `e-${previous}-${endId}`
  activity.edges[lastEdge] = { id: lastEdge, source: previous, target: endId }
  activity.edgeOrder.push(lastEdge)

  return activity
}

export { FormatVersionError, toYaml, fromYaml, toJson, fromJson }
