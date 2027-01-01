import type { LocalizedText } from '../format/schema/localized.js'
import type { Expression } from '../format/schema/expression.js'
import type { PmDoc } from '../text/schema.js'
import type { ConceptRef } from '../format/schema/concept.js'
import type { NodeType } from '../format/schema/node-types.js'
import type { ParamType } from '../format/schema/activity.js'
import type { CommentColor } from '../format/schema/discussion.js'

export type { ParamType, CommentColor }

/**
 * The normalized in-memory model. Plain, immutable data — this is what `snapshot()`
 * returns and what validation, serialization and pure logic consume. No Yjs types
 * appear here by design (feature/20260825-document-model.md §12).
 *
 * Collections are keyed by id rather than arrays: it mirrors the CRDT shape and makes
 * lookup O(1). Order, where it matters, is carried explicitly.
 */

export interface NodeUi {
  x: number
  y: number
  width?: number
  height?: number
  color?: string
  collapsed?: boolean
}

export interface EdgeUi {
  waypoints?: { x: number; y: number }[]
  labelOffset?: { x: number; y: number }
}

export interface SelectOption {
  id: string
  name?: string
  label?: LocalizedText
  concept?: ConceptRef
  relevance?: Expression
  /**
   * The "none of these" answer: choosing it means none of the others applies (tricc_oo
   * `is_none`). At most one per select; a select may have none.
   */
  is_none?: boolean
  /** Legacy picture (draw.io, `media.image`): moved into the questionnaire text on load. */
  media?: { image: string }
}

/** A literal argument, or `{{name}}` (a string) binding it to a setting of the calling page. */
export type ParamValue = string | number | boolean | ConceptRef

/**
 * One entry of a page's `params`: declared by the author, or computed from what the page calls
 * (saved the same way; which it is, is recomputed from the call graph). Labels and help texts
 * live on the parameter's concept, not here: the activity YAML holds codes only.
 */
export interface ActivityParam {
  name: string
  type: ParamType
  /** Choice: the option codes, in order. */
  options?: string[]
  default?: ParamValue
  required?: boolean
  /**
   * Texts read from a draw.io `parameters` shape. Transient: moved to the parameter's concept
   * when the page joins a project, never written to the activity YAML.
   */
  label?: LocalizedText
  description?: LocalizedText
}

export interface NotAvailable {
  name?: string
  label?: LocalizedText
  concept?: ConceptRef
}

export type WaitReference = string[] | { activity: string } | { expression: string }

export interface TriccNode {
  id: string
  type: NodeType
  /** The page group (section) the node is in. Its `ui` position is then relative to the group. */
  group?: string
  name?: string
  label?: LocalizedText
  /**
   * The default-language label as a formatted document, when the source (a draw.io shape) had
   * bold, breaks, lists or `${}`. Read-only and transient: the text migration moves it to
   * the concept; it is never written to a file or kept in the document.
   */
  labelDoc?: PmDoc
  hint?: LocalizedText
  help?: LocalizedText
  concept?: ConceptRef

  relevance?: Expression
  calculate?: Expression
  expression?: Expression
  constraint?: Expression
  constraintMessage?: LocalizedText

  required?: boolean
  default?: string
  min?: number
  max?: number
  /** Quantity: the human-readable unit, for example `C` or `kg`. */
  unit?: string
  /** Quantity: unit system. UCUM when the author sets one. */
  unit_system?: string
  /** Quantity: code inside `unit_system`, for example `Cel` or `kg`. */
  unit_code?: string
  repeat?: number
  instance?: number
  /**
   * Show as (feature/20261126-questionnaire-pages.md): `page` on its own form page, `asGroup` a
   * section (true) or inline in the enclosing one (false). Absent defers to the default, or on a
   * goto / Use block to the called start node. Carried by activity and block starts, gotos and
   * Use blocks.
   */
  page?: boolean
  asGroup?: boolean
  /**
   * Which of its concept's questionnaire texts the node shows: a flavour code of the concept
   * (feature/20261125-concept-text-flavours.md). Absent means the default text.
   */
  flavour?: string

  reference?: string | WaitReference
  /** Goto: the activity it goes to. Use block (`block`): the block it uses. */
  link?: string
  /**
   * Values set for this call (Use block, Go to activity), by parameter name. A parameter not
   * listed is inherited from the calling page, then takes its default.
   */
  args?: Record<string, ParamValue>

  listName?: string
  options?: SelectOption[]

  severity?: 'light' | 'mild' | 'moderate' | 'severe'
  priority?: number

  context?: 'patient' | 'facility' | 'practitioner' | 'location' | 'encounter' | 'history'
  period?: string
  /**
   * Populate: the concept read. A code in the default dictionary, or a concept in another
   * one. Without it, the concept named like the node (fix/20261109-populate-source-period.md).
   */
  source?: string | { system: string; code: string }

  /**
   * Legacy process-start form id. Read only: `readProject` moves it to the name of the
   * interventions that list the process, then drops it. It is never written.
   */
  form_id?: string
  process?: string

  /**
   * `create_task` (formerly `continue_with`): when the flow reaches the node and `condition`
   * holds, a task is created for `intervention`, due after `delay`, an ISO-8601 period (`P3D`).
   * An intervention `start.due` stays a UCUM duration (`3 d`); this field does not reuse that
   * spelling. feature/20261204-flow-nodes-contract.md.
   */
  intervention?: string
  condition?: string
  delay?: string

  media?: { image: string }
  notAvailable?: NotAvailable

  /** Deprecated; preserved on round-trip, never authored. */
  save?: string

  ui?: NodeUi
}

export interface TriccEdge {
  id: string
  source: string
  target: string
  value?: string
  ui?: EdgeUi
}

/**
 * A comment on the diagram: a note for authors, never part of the guideline. It lives in the
 * activity's `ui` block, which `tricc_oo` ignores, and it may be *about* a node: the canvas
 * draws that as a dashed line, never as an edge, so conversion never sees it.
 */
export interface CanvasComment {
  id: string
  text: string
  color: CommentColor
  x: number
  y: number
  width?: number
  height?: number
  /** The node this comment is about, if any. */
  node?: string
}

/**
 * A group of nodes: a TRICC page group (draw.io `container_page`, `tricc_oo` `TriccGroup`),
 * which exports as a section of the form. `name` is a concept code, so its title comes from
 * the dictionary like any text; `label` is only read from older files and moved there.
 *
 * On the canvas it is a frame. `x`/`y` are relative to the `parent` group when it has one, as
 * the positions of the nodes in a group are relative to it. Layout is frontend-only.
 */
export interface CanvasGroup {
  id: string
  name?: string
  label?: LocalizedText
  parent?: string
  /** Shown on its own form page (default false). */
  page?: boolean
  /** A section of the form (default true); false: only a frame, its nodes join the enclosing one. */
  asGroup?: boolean
  color: CommentColor
  x: number
  y: number
  width: number
  height: number
}

/** Presentation only: how the activity is drawn. No semantics; `tricc_oo` ignores it. */
export interface ActivityUi {
  viewport?: { x: number; y: number; zoom: number }
  comments?: CanvasComment[]
}

export interface Activity {
  id: string
  /** Page groups (sections of the form), in order. Nodes join one through `group`. */
  groups?: CanvasGroup[]
  /** Machine name. `tricc_oo` uses it as the activity name, else the title slug. */
  name?: string
  title?: LocalizedText
  /**
   * The process of a page rooted by `start` (a drawn segment page), as written in the file: kept
   * on read and on write whatever its value (CPG, custom, `main`; contract C3). Not a label.
   */
  process?: string
  /**
   * Free tags, as on an intervention (feature/20261224-segments-and-dispatch.md §1). A label that
   * is a CPG process name is a process label (`isProcessLabel`): the activity is meant to run as a
   * segment of that process (pages rooted by `activity_start`; a drawn page keeps `process`).
   */
  labels?: string[]
  applicability?: Expression
  /** Parameters, declared and computed alike (feature/20261028-snippets-tab-and-params.md §3). */
  params?: ActivityParam[]
  /**
   * A block's outputs: template names of its inner inputs and calculations. Absent: every one
   * of them; `[]`: none (feature/20261106-block-outputs-and-abstract-concepts.md §1.2).
   */
  outputs?: string[]
  ui?: ActivityUi
  /** Keyed by node id. */
  nodes: Record<string, TriccNode>
  /** Keyed by edge id. */
  edges: Record<string, TriccEdge>
  /** Authored order, so serialization is stable and reviewable. */
  nodeOrder: string[]
  edgeOrder: string[]
}

/** A path to one activity file. The same ref may appear on more than one intervention. */
export interface ActivityRef {
  ref: string
}

export interface Trigger {
  mode: 'on-demand' | 'planned' | 'event'
  event?: string
}

/**
 * A UCUM time quantity as `tricc.yaml` writes it: `3 d`, `90 min`. Units `s`, `min`, `h`, `d`,
 * `wk`, `mo` (tricc_oo `converters/duration.py`). Not an ISO-8601 period.
 */
export type UcumDuration = string

/**
 * `start: {on: event, …}` in `tricc.yaml` (tricc_oo `TriccInterventionStart`; `on: follow_up`
 * before 2026-12-07, migrated on read): the static trigger that offers this intervention as a
 * task after `intervention` is completed (fix/20261207-follow-up-start-lost.md). A Create task node is the dynamic trigger, kept apart
 * (feature/20261204-flow-nodes-contract.md §1).
 */
export interface EventStart {
  /** The parent intervention id. Required by tricc_oo. */
  intervention: string
  /** CQL over the parent's answers. Absent: always offered after the parent. */
  condition?: string
  /** Delay after the parent, UCUM (`0 d`). Required by tricc_oo; absent only while authoring. */
  due?: UcumDuration
  /** How long before / after `due` the task is visible. Each side defaults to `0 d`. */
  window?: { before?: UcumDuration; after?: UcumDuration }
}

export interface Intervention {
  id: string
  /** Machine name. `tricc_oo` names the intervention's form from it, else from `id`. */
  name?: string
  title?: LocalizedText
  description?: LocalizedText
  /**
   * Who this intervention is for. Saved as the `on: demand` start's `condition` (and the intent
   * text beside it). Not written when `onDemand` is false.
   */
  applicability?: Expression
  /**
   * `false` when `tricc.yaml` has no `on: demand` start: the intervention is only offered as a
   * task after another intervention. Absent means it is offered on demand.
   */
  onDemand?: boolean
  /** The `on: event` starts, in file order. */
  eventStarts?: EventStart[]
  trigger?: Trigger
  /**
   * Flat list. Without `segments`, a process page (rooted by `start`) is itself an activity in
   * this list, not a group of pages. With `segments`, the activities reached otherwise (by a task,
   * a block); the segments' activities need not be listed.
   */
  activities: ActivityRef[]
  /**
   * `tricc.yaml` `interventions[].segments` (tricc#207 §2.1): which activity runs in which process,
   * in order. Absent: the intervention works as before, its `start` pages are its segments.
   */
  segments?: SegmentEntry[]
  /** Parameter values for everything the intervention lists: the top of every call chain. */
  args?: Record<string, ParamValue>
  /** Scope: the other interventions (ids) this one works with. */
  requires?: string[]
  /** Free tags for finding and grouping interventions while authoring. tricc_oo ignores them. */
  labels?: string[]
}

/**
 * One segment of an intervention (tricc#207 §2.1): a CPG `process`, then an `activity` id, or a
 * `dispatch` (a decision table with an `activity` output) with its `inputs` bound by name. `args`
 * are the parameter values for the call. Nothing else: a conditional segment is a dispatch.
 */
/** A dispatch binding as written in `tricc.yaml`: CQL text, or a YAML scalar. */
export type SegmentInput = string | number | boolean | null

export interface SegmentEntry {
  process?: string
  activity?: string
  dispatch?: string
  /**
   * Dispatch: the table's inputs bound by name, each a CQL expression; `null` is an explicit bound
   * null (`inputs: {x: null}`, contract C7), kept on round trip. A YAML number or boolean is kept
   * as such (`{flag: true}` is written back `true`, not `'true'`); it binds its CQL text.
   */
  inputs?: Record<string, SegmentInput>
  args?: Record<string, ParamValue>
  /**
   * Keys outside §2.1 (`applicability` included) as read: kept so validation names them
   * (`E_SEGMENT_ENTRY`) and a save does not lose them.
   */
  unknown?: Record<string, unknown>
}

export interface TriccContext {
  system: string
  code: string
  display?: string
  version?: string
}

/** A FHIR concept designation, kept as written so its use and extensions survive a save. */
export interface Designation {
  language: string
  value: string
  /** FHIR `designation.use`. Absent means display. See `terminology/designation.ts`. */
  use?: { system?: string; code?: string }
  /** FHIR extensions as written, e.g. an intervention scope. */
  extension?: unknown[]
}

export interface Concept {
  system: string
  code: string
  display?: string
  definition?: string
  /** In file order. Several may share a language when their uses differ. */
  designations: Designation[]
  /** Keys of the FHIR concept that TRICC does not model (e.g. `id`), written back unchanged. */
  extra?: Record<string, unknown>
  /** Property codes read as `valueString` rather than `valueCode`, so a save writes them back the same way. */
  stringProperties?: string[]
  dataType?: string
  conceptType?: string
  unit?: string
  source?: string
  sourceVersion?: string
  targetResource?: string
  targetPath?: string
  /**
   * `parameter` for the concept of a page parameter (it holds no value, only the declaration);
   * `template` for an abstract concept, the concept of a node name holding `{{setting}}`
   * (feature/20261106-block-outputs-and-abstract-concepts.md §1.3).
   */
  kind?: string
  /** FHIR `notSelectable`: an abstract concept is never picked or offered outside its block. */
  notSelectable?: boolean
  /** An abstract concept: the id of the block (or page with settings) that owns it. */
  owner?: string
  /** A parameter concept: its option codes (choice). */
  paramOptions?: string[]
  /** A parameter concept: its default, as text. */
  paramDefault?: string
  /** An entry of the retrieval dictionary (feature/20261109-project-retrievals.md §1). */
  retrieval?: Retrieval
  /**
   * Made from a generic name ending with `_` (`label_` + the item id), so its code says
   * nothing yet. Property `fuzzy` (`valueBoolean`), to find the concepts to review.
   */
  fuzzy?: boolean
  /**
   * Other codes for the concept: the same, broader or narrower, in a project dictionary or an
   * external terminology. Properties `synonym` / `broader` / `narrower` with a `valueCoding`, in
   * file order (feature/20261205-concept-aliases.md).
   */
  aliases?: ConceptAlias[]
}

/** How an alias's code relates to the concept (property code). */
export type AliasRelation = 'synonym' | 'broader' | 'narrower'

/** One alias of a concept: `relation` says how `system|code` relates to it. */
export interface ConceptAlias {
  relation: AliasRelation
  system: string
  code: string
  display?: string
}

/** Where a retrieval reads. `custom` holds its own expressions. */
export type RetrievalContext =
  'patient' | 'facility' | 'practitioner' | 'location' | 'encounter' | 'history' | 'custom'

/** One expression of a custom retrieval, as FHIR `Expression`. */
export interface RetrievalExpression {
  /** `text/cql` or `text/x-xlsform`. */
  language: string
  expression: string
}

/** What a retrieval reads (feature/20261109-project-retrievals.md §1). */
export interface Retrieval {
  context: RetrievalContext
  /** Catalogue code (`terminology/retrieval.ts`). Missing: the context's default. */
  function?: string
  /** The concept read. */
  reads?: { system: string; code: string }
  /** ISO-8601, `encounter`, `history` and `custom` only. */
  period?: string
  /** `custom` only, one per export language. */
  expressions?: RetrievalExpression[]
}

/** A FHIR Coding as found in `meta.tag`. */
export interface Coding {
  system?: string
  code?: string
  display?: string
}

export interface CodeSystem {
  id: string
  url: string
  /** FHIR `meta`, kept as read. `tag` marks a dictionary's role (`codesystem-role`). */
  meta?: { tag?: Coding[]; [key: string]: unknown }
  version?: string
  name?: string
  title?: string
  description?: string
  status: 'draft' | 'active' | 'retired' | 'unknown'
  content: 'not-present' | 'example' | 'fragment' | 'complete' | 'supplement'
  caseSensitive?: boolean
  /**
   * Where the file lives when it is not `terminology/<id>.codesystem.json`, e.g. a
   * `tricc_oo` export listed in `tricc.yaml`. Saving writes it back there.
   */
  path?: string
  /** Keyed by concept code. */
  concepts: Record<string, Concept>
  conceptOrder: string[]
}

export type DiscussionStatus = 'open' | 'pending' | 'resolved' | 'wont_change'

/** A person as written in the files: an id, and the name shown then. */
export interface Person {
  id: string
  name: string
}

/** What a discussion is about. A sticky note is a `comment`. */
export type Anchor =
  | { kind: 'project' }
  | { kind: 'intervention'; interventionId: string }
  | { kind: 'activity'; activityId: string }
  | { kind: 'node'; activityId: string; nodeId: string }
  | { kind: 'edge'; activityId: string; edgeId: string }
  | { kind: 'group'; activityId: string; groupId: string }
  | { kind: 'comment'; activityId: string; commentId: string }
  | { kind: 'concept'; system: string; code: string }
  | { kind: 'image'; imageId: string }

export interface DiscussionComment {
  id: string
  author: Person
  /** ISO 8601, UTC. */
  at: string
  /** Plain text. `@[Name](user:<id>)` is a tag made on the platform. */
  text?: string
  edited?: string
  /** Removed by its author or a moderator: the text is gone, the place is kept. */
  deleted?: boolean
}

export interface DiscussionEvent {
  at: string
  by: Person
  status?: DiscussionStatus
  /** The one category, when it changed. Stored as a list so the file can name it. */
  labels?: string[]
  /** Platform only. `null` is "unassigned". */
  assignee?: Person | null
}

export interface DiscussionResolution {
  by: Person
  at: string
  note?: string
  version?: string
}

export interface Discussion {
  id: string
  about: Anchor
  /** The element's name when the discussion started; shown once the element is gone. */
  label: string
  status: DiscussionStatus
  /** The category. One id. An empty list is a discussion that was not classified. */
  labels: string[]
  /** Platform only. */
  assignee?: Person
  comments: DiscussionComment[]
  events: DiscussionEvent[]
  resolution?: DiscussionResolution
}

/** A project's categories. A discussion carries one of these. */
export interface DiscussionLabel {
  id: string
  name: string
  color: CommentColor
}

export interface Project {
  formatVersion: string
  id: string
  system?: string
  code?: string
  version?: string
  title?: LocalizedText
  description?: LocalizedText
  /** Free tags for finding projects while authoring. tricc_oo ignores them. */
  labels?: string[]
  /** Who looks after the project. Authoring information; tricc_oo ignores it. */
  owner?: ProjectOwner
  languages: { default: string; available: string[] }
  interventions: Intervention[]
  contexts: TriccContext[]
  /** Keyed by canonical url. */
  codeSystems: Record<string, CodeSystem>
  defaultCodeSystem?: string
  /**
   * The calculate dictionary (canonical url): concepts of calculations, counts, sums and
   * diagnoses, the values a CQL library can define. See feature/20261014-project-search-and-dictionaries.md.
   */
  calculateCodeSystem?: string
  /**
   * The retrieval dictionary (canonical url, id or name): data read before the consultation,
   * referenced as `"#code"`. See feature/20261109-project-retrievals.md.
   */
  retrieveCodeSystem?: string
  /**
   * Decision tables (`tables/<id>.yaml`, listed by `tricc.yaml` `decision_tables`), keyed by
   * id. Called from expressions as `DMN('<id>', …)`. See feature/20261120-decision-table-editor.md.
   */
  decisionTables?: Record<string, DecisionTable>
  /** Function aliases (`tricc.yaml` `aliases`), e.g. `DrugDosage` → `DMN(table, age, weight)`. */
  aliases?: Record<string, FunctionAlias>
  /** Keyed by library name; value is the CQL source. */
  libraries: Record<string, string>
  /**
   * Where a library was read from, when not `cql/<name>.cql` (a `tricc.yaml` `libraries` entry
   * such as `libraries/*.cql`). It is written back there.
   */
  libraryPaths?: Record<string, string>
  /** Keyed by activity id. */
  activities: Record<string, Activity>
  mediaPath?: string
  /**
   * Keep an audit log of changes (`tricc.yaml` `audit`; feature/20261213-audit-log.md). New
   * projects start with it on; absent means off.
   */
  audit?: boolean
  /** The image library, keyed by id. Texts show them as `image` nodes (`Binary/<id>`). */
  images?: Record<string, ProjectImage>
  /** The git repository the project lives in, when it has one. */
  repository?: ProjectRepository
  /** Conversations about elements. Absent until the first one, so a save stays the same. */
  discussions?: Record<string, Discussion>
  /** The categories a discussion can be. One discussion carries one of them. */
  discussionLabels?: DiscussionLabel[]
  /** Discussion files that could not be read, kept so a save does not delete them. */
  discussionKeep?: Record<string, string>
  /**
   * Output capability statements loaded in the project (`tricc.yaml` `capabilities`;
   * feature/20261125-output-capabilities.md). Absent until the first one.
   */
  capabilities?: CapabilityEntry[]
  /** The statement copies under `capabilities/`, by path, as text: kept byte for byte (sha256). */
  capabilityFiles?: Record<string, string>
  /**
   * The outputs ticked under Export to: `tricc.yaml` `output_strategies`
   * (feature/20261217-output-strategies.md §1.1). Absent: the key stays absent and tricc_oo builds
   * its default; `[]`: nothing ticked (tricc_oo needs `-O`). A name no statement gives is kept.
   */
  outputStrategies?: string[]
  /** `tricc.yaml` `outputs`: the settings per output, by key, written back unchanged. */
  outputs?: Record<string, Record<string, unknown>>
  /**
   * `tricc.yaml` `processes`: the project's custom processes (contract C2), in declaration order.
   * Absent: none.
   */
  processes?: CustomProcess[]
}

/**
 * A custom process of `tricc.yaml` `processes` (contract C2): numbered after the CPG process
 * `after` names (its number + 10, + 20 … in declaration order), or from 0 without `after`.
 */
export interface CustomProcess {
  id: string
  after?: string
}

/** One loaded capability statement: `tricc.yaml` `capabilities[]`, written back unchanged. */
export interface CapabilityEntry {
  /** The npm package, e.g. `@tricc/capabilities-fhir`. */
  package: string
  version: string
  source: 'npm' | 'github' | 'file'
  /** npm / github: the registry it came from. */
  registry?: string
  /** The copy, relative to `tricc.yaml`: `capabilities/<package>@<version>.json`. */
  file: string
  sha256?: string
  active: boolean
}

/** How the matching rows of a decision table give its result. */
export const HIT_POLICIES = ['first', 'unique', 'rule_order'] as const
export type HitPolicy = (typeof HIT_POLICIES)[number]

/** The value type of a decision table column. */
export const TABLE_COLUMN_TYPES = [
  'string',
  'integer',
  'decimal',
  'boolean',
  'quantity',
  'activity',
] as const
export type TableColumnType = (typeof TABLE_COLUMN_TYPES)[number]

export interface TableColumn {
  name: string
  type: TableColumnType
  /** A concept code: the value read when a call leaves the argument out. Optional on inputs. */
  concept?: string
  /**
   * `quantity` columns: the UCUM unit the cells are written in (`kg`, `mo`, `mL`). Required on
   * a quantity column, absent on the others (feature/20261127-decision-table-quantities.md).
   */
  unit?: string
  /**
   * Inputs only: the retrievals (`#code`) a call that leaves the argument out may read, in order,
   * after the concept and an earlier call (feature/20261201-calculate-functions.md §1).
   */
  retrievals?: string[]
}

/** A decision table (feature/20261120-decision-table-editor.md, tricc decision-tables). */
export interface DecisionTable {
  id: string
  title?: string
  hitPolicy: HitPolicy
  inputs: TableColumn[]
  outputs: TableColumn[]
  /** One row per rule: one cell per input, then one per output. Cells are kept as written. */
  rules: string[][]
  /**
   * A dispatch table (one `activity` output, tricc#207 §1.1): `null` for a static dispatch, or the
   * id of the abstract block every target implements (a choice at run time). Absent: not written.
   */
  runtimeAbstract?: string | null
  /** A dispatch table: no row (or a `null` target) is an error (default) or calls nothing. */
  onNoMatch?: 'error' | 'skip'
  /** Where the file was read from, when not `tables/<id>.yaml`. */
  path?: string
}

/** `aliases.<Name>` in `tricc.yaml`: the call's arguments mapped to table inputs by name. */
export interface FunctionAlias {
  function: 'DMN' | 'DMNFirst' | 'DMNList'
  /** `table` for the table id, then input names. */
  args: string[]
}

/** A person, as the project names its owner: an identity id and a display name. */
export interface ProjectOwner {
  id: string
  name: string
}

/**
 * Where the project lives on a git host: `tricc.yaml` `repository`. It travels with the
 * project; which commit a copy started from is the app's business, not the project's.
 */
export interface ProjectRepository {
  host: 'github' | 'gitlab'
  /** The repository's web address, e.g. `https://github.com/SwissTPH/almanach`. */
  url: string
  /** The branch changes are proposed to. */
  branch: string
  /** The project folder inside the repository; absent for the root. */
  path?: string
}

/** A picture of the image library. The bytes never change; a replace is a new value. */
export interface ProjectImage {
  id: string
  contentType: ImageContentType
  data: Uint8Array
}

export const IMAGE_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/svg+xml': 'svg',
} as const
export type ImageContentType = keyof typeof IMAGE_TYPES

const IMAGE_EXTENSIONS: Record<string, ImageContentType> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
}

/** The content type of an image file name, by its extension. */
export function imageTypeOf(path: string): ImageContentType | undefined {
  const ext = /\.([a-z0-9]+)$/i.exec(path)?.[1]?.toLowerCase()
  return ext ? IMAGE_EXTENSIONS[ext] : undefined
}

/** An image id from a file name: lower case, `-` for anything else. */
export function imageIdFrom(name: string): string {
  const id = name
    .replace(/\.[a-z0-9]+$/i, '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
  return id || 'image'
}

/** `id`, or `id-2`, `id-3`… when taken. */
export function uniqueImageId(id: string, taken: Record<string, unknown> | Set<string>): string {
  const has = (k: string) => (taken instanceof Set ? taken.has(k) : k in taken)
  if (!has(id)) return id
  let n = 2
  while (has(`${id}-${n}`)) n++
  return `${id}-${n}`
}

/** The folder holding the image files (`<media_path>/images`). */
export function imagesDir(project: Pick<Project, 'mediaPath'>): string {
  return `${(project.mediaPath ?? PATHS.media).replace(/\/+$/, '')}/images`
}

export function imagePath(
  project: Pick<Project, 'mediaPath'>,
  image: Pick<ProjectImage, 'id' | 'contentType'>,
): string {
  return `${imagesDir(project)}/${image.id}.${IMAGE_TYPES[image.contentType]}`
}

/** Where a project's files live, relative to the project root. */
export const PATHS = {
  /** Legacy editor file. Ignored on open and never written. */
  project: 'project.json',
  /** The project file. Activity bodies live beside it under `activities/`. */
  tricc: 'tricc.yaml',
  activities: 'activities',
  /** Building blocks: `blocks/<id>.block.yaml`, listed in `tricc.yaml` `blocks`. */
  blocks: 'blocks',
  terminology: 'terminology',
  cql: 'cql',
  media: 'media',
  discussions: 'discussions',
  tables: 'tables',
  /** Audit entries, one file each, append-only (feature/20261213-audit-log.md §3). */
  audit: 'audit',
  /** Proposals, one file each (feature/20261213-proposed-changes.md §4). */
  proposals: 'proposals',
} as const

export function activityPath(id: string): string {
  return `${PATHS.activities}/${id}.activity.yaml`
}
export function blockPath(id: string): string {
  return `${PATHS.blocks}/${id}.block.yaml`
}
export function codeSystemPath(id: string): string {
  return `${PATHS.terminology}/${id}.codesystem.json`
}
export function tablePath(id: string): string {
  return `${PATHS.tables}/${id}.yaml`
}
export function libraryPath(name: string): string {
  return `${PATHS.cql}/${name}.cql`
}
