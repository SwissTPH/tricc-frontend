import type * as Y from 'yjs'
import type {
  Activity,
  ActivityParam,
  Project,
  CanvasComment,
  CanvasGroup,
  Intervention,
  TriccEdge,
  TriccNode,
  Concept,
  CodeSystem,
  ProjectImage,
  ProjectOwner,
  CapabilityEntry,
  ProjectRepository,
  DecisionTable,
  FunctionAlias,
} from '../../model/types.js'
import type { FunctionSave, LibraryEntry } from '../../terminology/logic-library/index.js'
import type { RetrievalSave } from '../../terminology/retrieval-library.js'
import type { ConceptCodeChange, ConceptCodeChangeInput } from '../../terminology/references.js'
import type { Expression } from '../../format/schema/expression.js'
import type { LocalizedText } from '../../format/schema/localized.js'
import * as activityOps from './activity.js'
import * as canvasOps from './canvas.js'
import * as graphOps from './graph.js'
import * as imagesOps from './images.js'
import * as interventionsOps from './interventions.js'
import * as librariesOps from './libraries.js'
import * as paramsOps from './params.js'
import * as projectOps from './project.js'
import * as tablesOps from './tables.js'
import * as terminologyOps from './terminology.js'

/**
 * The mutation surface, handed to `transact`.
 *
 * Every operation is scoped and named rather than exposing raw Y types — a caller cannot
 * reach the document except through these, which is what keeps undo coherent and the
 * structural rules (§3) enforceable in one place.
 */
export class Mutations {
  /**
   * The document's snapshot from just before the transaction (fix/20261204-project-rescans.md
   * R2), while nothing has been written yet: what the first mutation reads as "before".
   * `dropBase` forgets it.
   */
  private base: Project | undefined

  constructor(
    private readonly doc: Y.Doc,
    base?: Project,
  ) {
    this.base = base
  }

  /** The transaction has moved on from the snapshot it started at. */
  dropBase(): void {
    this.base = undefined
  }

  /**
   * The project before the change about to be made: the starting snapshot when nothing has
   * been written yet in this transaction, else a read of the parameter view.
   */
  private readonly beforeView = (): Project => {
    const base = this.base
    this.base = undefined
    return base ?? paramsOps.paramView(this.doc)
  }

  addActivity(activity: Activity): void {
    activityOps.addActivity(this.doc, activity)
  }

  removeActivity(activityId: string): void {
    activityOps.removeActivity(this.doc, activityId)
  }

  /**
   * Delete an activity and take it off every intervention that lists it. Links to it
   * from other activities stay, so they show as missing and an undo restores them.
   */
  deleteActivity(activityId: string): void {
    activityOps.deleteActivity(this.doc, activityId, this.beforeView)
  }

  setActivityTitle(activityId: string, title: LocalizedText): void {
    activityOps.setActivityTitle(this.doc, activityId, title)
  }

  /** The `process` of a page rooted by `start` (contract C3); undefined removes it. */
  setActivityProcess(activityId: string, process: string | undefined): void {
    activityOps.setActivityProcess(this.doc, activityId, process)
  }

  /** Free tags; a CPG process name is a process label (tricc#207 §2.1). Empty clears them. */
  setActivityLabels(activityId: string, labels: string[] | undefined): void {
    activityOps.setActivityLabels(this.doc, activityId, labels)
  }

  /** The name is part of each parameter concept's code: those concepts move with it. */
  setActivityName(activityId: string, name: string | undefined): void {
    activityOps.setActivityName(this.doc, activityId, name, this.beforeView)
  }

  /** A block's outputs: undefined, every input and calculation; `[]`, none. */
  setBlockOutputs(activityId: string, outputs: string[] | undefined): void {
    activityOps.setBlockOutputs(this.doc, activityId, outputs)
  }

  /** Replace a page's parameter rows, then bring computed rows and concepts up to date. */
  setActivityParams(activityId: string, params: ActivityParam[] | undefined): void {
    paramsOps.setActivityParams(this.doc, activityId, params)
  }

  /**
   * Change one declared parameter. A new name follows through the call chain (§5.3); a new type
   * keeps the values set at calls where nothing is lost, and clears the others.
   */
  updateParam(activityId: string, name: string, next: ActivityParam): void {
    paramsOps.updateParam(this.doc, activityId, name, next, this.beforeView)
  }

  /** Remove a parameter row. Values set for it at calls stay and are flagged until cleared. */
  removeParam(activityId: string, name: string): void {
    paramsOps.removeParam(this.doc, activityId, name, this.beforeView)
  }

  /**
   * Bring every page's computed parameter rows, and the calculate dictionary's parameter
   * concepts, in line with the call graph. Runs inside the transaction that changed it.
   */
  syncParams(before?: Project): void {
    this.base = undefined
    paramsOps.syncParams(this.doc, before)
  }

  setActivityApplicability(activityId: string, applicability: Expression | undefined): void {
    activityOps.setActivityApplicability(this.doc, activityId, applicability)
  }

  setActivityViewport(activityId: string, viewport: { x: number; y: number; zoom: number }): void {
    activityOps.setActivityViewport(this.doc, activityId, viewport)
  }

  /** Add or replace a comment on the diagram (matched by id). */
  setComment(activityId: string, comment: CanvasComment): void {
    canvasOps.setComment(this.doc, activityId, comment)
  }

  /** Add or replace a page group (matched by id). */
  setGroup(activityId: string, group: CanvasGroup): void {
    canvasOps.setGroup(this.doc, activityId, group)
  }

  /**
   * Remove a group, keeping what was in it where it is on screen: its nodes and inner groups
   * move to the group's own parent, with their positions made relative to that.
   */
  removeGroup(activityId: string, groupId: string): void {
    canvasOps.removeGroup(this.doc, activityId, groupId)
  }

  /** Put a node in a group (or none), at a position relative to it. */
  setNodeGroup(
    activityId: string,
    nodeId: string,
    group: string | undefined,
    x: number,
    y: number,
  ): void {
    canvasOps.setNodeGroup(this.doc, activityId, nodeId, group, x, y)
  }

  removeComment(activityId: string, commentId: string): void {
    canvasOps.removeComment(this.doc, activityId, commentId)
  }

  addNode(activityId: string, node: TriccNode): void {
    graphOps.addNode(this.doc, activityId, node)
  }

  updateNode(activityId: string, node: TriccNode): void {
    graphOps.updateNode(this.doc, activityId, node, this.beforeView)
  }

  /** Position only — the common, high-frequency mutation during a drag. */
  moveNode(activityId: string, nodeId: string, x: number, y: number): void {
    graphOps.moveNode(this.doc, activityId, nodeId, x, y)
  }

  removeNode(activityId: string, nodeId: string): void {
    graphOps.removeNode(this.doc, activityId, nodeId, this.beforeView)
  }

  addEdge(activityId: string, edge: TriccEdge): void {
    graphOps.addEdge(this.doc, activityId, edge)
  }

  updateEdge(activityId: string, edge: TriccEdge): void {
    graphOps.updateEdge(this.doc, activityId, edge)
  }

  removeEdge(activityId: string, edgeId: string): void {
    graphOps.removeEdge(this.doc, activityId, edgeId)
  }

  addIntervention(intervention: Intervention): void {
    interventionsOps.addIntervention(this.doc, intervention)
  }

  updateIntervention(intervention: Intervention): void {
    interventionsOps.updateIntervention(this.doc, intervention)
  }

  removeIntervention(id: string): void {
    interventionsOps.removeIntervention(this.doc, id)
  }

  /**
   * Move a prefilled value to a retrieval of the logic library: the entry is written (or an
   * identical one reused), references become `"#code"`, the node's edges are bridged and the
   * node is removed (feature/20261109-project-retrievals.md §5,
   * feature/20261201-calculate-functions.md §4). Returns the retrieval code.
   */
  moveToRetrieval(activityId: string, nodeId: string): string {
    return terminologyOps.moveToRetrieval(this.doc, activityId, nodeId)
  }

  /**
   * Change a concept's code: rename it everywhere (every reference picked) or split the picked
   * references off to a copy (feature/20261209-concept-code-change-and-aliases.md §2).
   */
  changeConceptCode(change: ConceptCodeChangeInput): ConceptCodeChange {
    return terminologyOps.changeConceptCode(this.doc, change)
  }

  addCodeSystem(cs: CodeSystem): void {
    terminologyOps.addCodeSystem(this.doc, cs)
  }

  upsertConcept(systemUrl: string, concept: Concept): void {
    terminologyOps.upsertConcept(this.doc, systemUrl, concept)
  }

  removeConcept(systemUrl: string, code: string): void {
    terminologyOps.removeConcept(this.doc, systemUrl, code)
  }

  /**
   * Add an image. With `unique`, a taken id gets a free suffix instead of failing.
   * Returns the id it was stored under.
   */
  addImage(image: ProjectImage, opts: { unique?: boolean } = {}): string {
    return imagesOps.addImage(this.doc, image, opts)
  }

  /** New bytes under the same id: every text showing it shows the new picture. */
  replaceImage(image: ProjectImage): void {
    imagesOps.replaceImage(this.doc, image)
  }

  /** Rename an image and every picture that shows it, in one step. */
  renameImage(from: string, to: string): void {
    imagesOps.renameImage(this.doc, from, to)
  }

  /** Delete an image and take its pictures out of every text. */
  removeImage(id: string): void {
    imagesOps.removeImage(this.doc, id)
  }

  addDecisionTable(table: DecisionTable): void {
    tablesOps.addDecisionTable(this.doc, table)
  }

  /**
   * Bring a table to `table`, touching only what differs: a changed cell is replaced in its
   * row, so a collaborator's edit to another row survives.
   *
   * With `inputChanges` (an edit in the table editor), the segments that call the table follow
   * its inputs in the same step: a renamed input's binding moves to the new name, a removed
   * input's binding goes (fix/20261229-dispatch-input-rename.md). Without it (a merged proposal,
   * which writes the interventions itself) they are left as they are.
   */
  setDecisionTable(table: DecisionTable, inputChanges?: tablesOps.TableInputChanges): void {
    tablesOps.setDecisionTable(this.doc, table, inputChanges)
  }

  removeDecisionTable(id: string): void {
    tablesOps.removeDecisionTable(this.doc, id)
  }

  /** Give a table another id. Calls to it are not rewritten; validation points them out. */
  renameDecisionTable(from: string, to: string): void {
    tablesOps.renameDecisionTable(this.doc, from, to)
  }

  setTableCell(tableId: string, row: number, column: number, value: string): void {
    tablesOps.setTableCell(this.doc, tableId, row, column, value)
  }

  insertTableRow(tableId: string, index: number, rule: string[]): void {
    tablesOps.insertTableRow(this.doc, tableId, index, rule)
  }

  removeTableRow(tableId: string, index: number): void {
    tablesOps.removeTableRow(this.doc, tableId, index)
  }

  /** Move a row; `to` is its index once moved. */
  moveTableRow(tableId: string, from: number, to: number): void {
    tablesOps.moveTableRow(this.doc, tableId, from, to)
  }

  /** `tricc.yaml` `aliases`. Empty removes them. */
  setAliases(aliases: Record<string, FunctionAlias> | undefined): void {
    librariesOps.setAliases(this.doc, aliases)
  }

  setLibrary(name: string, source: string): void {
    librariesOps.setLibrary(this.doc, name, source)
  }

  /**
   * Write one entry of a library (feature/20261201-calculate-functions.md §1): only the
   * characters that differ inside that entry's range change, so two authors editing two entries
   * do not conflict. A library that does not exist yet is created with its `library` line.
   *
   * @throws Error when the library does not scan; it is never rewritten.
   */
  setLibraryEntry(library: string, code: string, text: string, kind?: LibraryEntry['kind']): void {
    librariesOps.setLibraryEntry(this.doc, library, code, text, kind)
  }

  /** Save a function from its page (`planFunctionSave`): the entry, then its concept. */
  saveFunction(plan: FunctionSave): void {
    librariesOps.saveFunction(this.doc, plan)
  }

  /**
   * Save a retrieval into the logic library (`planRetrievalSave`): its `define "#code"`, then
   * its label concept in the calculate dictionary.
   */
  saveRetrieval(plan: RetrievalSave): void {
    librariesOps.saveRetrieval(this.doc, plan)
  }

  /** Remove a library retrieval and its label concept. */
  removeRetrieval(library: string, code: string, labelSystem?: string): void {
    librariesOps.removeRetrieval(this.doc, library, code, labelSystem)
  }

  /** Remove one entry of a library; nothing when it is not there. */
  removeLibraryEntry(library: string, code: string, kind?: LibraryEntry['kind']): void {
    librariesOps.removeLibraryEntry(this.doc, library, code, kind)
  }

  removeLibrary(name: string): void {
    librariesOps.removeLibrary(this.doc, name)
  }

  setProjectTitle(title: LocalizedText): void {
    projectOps.setProjectTitle(this.doc, title)
  }

  setMeta(
    key:
      | 'system'
      | 'code'
      | 'version'
      | 'mediaPath'
      | 'defaultCodeSystem'
      | 'calculateCodeSystem'
      | 'retrieveCodeSystem',
    value: string | undefined,
  ): void {
    projectOps.setMeta(this.doc, key, value)
  }

  /** Keep an audit log of changes, or stop (feature/20261213-audit-log.md). */
  setAudit(enabled: boolean): void {
    projectOps.setAudit(this.doc, enabled)
  }

  setRepository(repository: ProjectRepository | undefined): void {
    projectOps.setRepository(this.doc, repository)
  }

  /** Project labels; normalised (trimmed, no empties or duplicates). Empty removes them. */
  /** Replace the project's capability statements: the entries and their copies. */
  setCapabilities(entries: CapabilityEntry[], files: Record<string, string>): void {
    projectOps.setCapabilities(this.doc, entries, files)
  }

  /** The outputs ticked (`output_strategies`); `undefined` removes the key, `[]` keeps it. */
  setOutputStrategies(names: readonly string[] | undefined): void {
    projectOps.setOutputStrategies(this.doc, names)
  }

  /** `tricc.yaml` `outputs`, the settings per output; `undefined` removes the key. */
  setOutputs(outputs: Record<string, Record<string, unknown>> | undefined): void {
    projectOps.setOutputs(this.doc, outputs)
  }

  setProjectLabels(labels: readonly string[] | undefined): void {
    projectOps.setProjectLabels(this.doc, labels)
  }

  setProjectOwner(owner: ProjectOwner | undefined): void {
    projectOps.setProjectOwner(this.doc, owner)
  }

  /** The project languages: the default first, without duplicates. */
  setProjectLanguages(available: readonly string[]): void {
    projectOps.setProjectLanguages(this.doc, available)
  }
}
