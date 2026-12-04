import * as Y from 'yjs'
import type {
  Activity,
  ActivityParam,
  Project,
  ActivityUi,
  CanvasComment,
  CanvasGroup,
  NodeUi,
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
} from '../model/types.js'
import { uniqueImageId } from '../model/types.js'
import { normalizeLabels } from '../model/labels.js'
import {
  activityToY,
  codeSystemFromY,
  codeSystemToY,
  conceptFromY,
  conceptToY,
  imageToY,
  edgeToY,
  interventionToY,
  nodeToY,
  paramProjectFromDoc,
  projectFromDoc,
  ruleToY,
  tableFromY,
  tableToY,
  updateNodeY,
} from './codec.js'
import { syncedParamConcepts, syncedParams, paramConceptCode } from '../params/sync.js'
import { coerceArg, planParamRename } from '../params/rename.js'
import { forgetParams } from '../params/effective.js'
import { calculateCodeSystem } from '../terminology/dictionaries.js'
import { planMoveToRetrieval } from '../terminology/retrieval-migration.js'
import {
  libraryNameFor,
  newLibraryText,
  removeEntry,
  replaceEntry,
  type FunctionSave,
  type LibraryEntry,
} from '../terminology/logic-library.js'
import type { RetrievalSave } from '../terminology/retrieval-library.js'
import {
  expressionToY,
  localizedToY,
  newText,
  setPlain,
  setScalar,
  updateLocalized,
} from './ytypes.js'
import type { Expression } from '../format/schema/expression.js'
import { designationText, withDesignationText } from '../text/designation.js'
import { retargetImage } from '../text/render.js'
import type { LocalizedText } from '../format/schema/localized.js'

/**
 * The mutation surface, handed to `transact`.
 *
 * Every operation is scoped and named rather than exposing raw Y types — a caller cannot
 * reach the document except through these, which is what keeps undo coherent and the
 * structural rules (§3) enforceable in one place.
 */
export class Mutations {
  /**
   * The document's snapshot from just before the transaction (R2), while nothing has been
   * written yet: what the first mutation reads as "before". `dropBase` forgets it.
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
   * been written yet in this transaction, else a read of the document.
   */
  private beforeView(): Project {
    const base = this.base
    this.base = undefined
    return base ?? this.paramView()
  }

  /**
   * The project as the parameter sync needs it, read in the middle of the transaction: every
   * page, and the concepts of the calculate dictionary only (fix/20261204-project-rescans.md
   * R2). A full read spends most of its time on the other dictionaries' concepts.
   */
  private paramView(): Project {
    this.base = undefined
    const project = paramProjectFromDoc(this.doc)
    const calc = calculateCodeSystem(project)
    const key =
      calc && Object.keys(project.codeSystems).find((k) => project.codeSystems[k] === calc)
    const ym = key ? this.doc.getMap<Y.Map<unknown>>('codeSystems').get(key) : undefined
    if (key && ym) project.codeSystems[key] = codeSystemFromY(ym)
    return project
  }

  // ------------------------------------------------------------- activities

  private activities(): Y.Map<Y.Map<unknown>> {
    return this.doc.getMap<Y.Map<unknown>>('activities')
  }

  private activity(activityId: string): Y.Map<unknown> {
    const a = this.activities().get(activityId)
    if (!a) throw new Error(`no such activity: ${activityId}`)
    return a
  }

  addActivity(activity: Activity): void {
    if (this.activities().has(activity.id))
      throw new Error(`activity already exists: ${activity.id}`)
    this.activities().set(activity.id, activityToY(activity))
    if (activity.params?.length || Object.values(activity.nodes).some(isCall)) this.syncParams()
  }

  removeActivity(activityId: string): void {
    this.activities().delete(activityId)
  }

  /**
   * Delete an activity and take it off every intervention that lists it. Links to it
   * from other activities stay, so they show as missing and an undo restores them.
   */
  deleteActivity(activityId: string): void {
    const before = this.beforeView()
    for (const iv of this.doc.getMap<Y.Map<unknown>>('interventions').values()) {
      const refs = iv.get('activities') as Y.Array<Y.Map<unknown>> | undefined
      if (!refs) continue
      for (let i = refs.length - 1; i >= 0; i--) {
        if (refs.get(i).get('ref') === activityId) refs.delete(i, 1)
      }
    }
    this.removeActivity(activityId)
    this.syncParams(before)
  }

  setActivityTitle(activityId: string, title: LocalizedText): void {
    const a = this.activity(activityId)
    const existing = a.get('title') as Y.Map<Y.Text> | undefined
    if (existing) updateLocalized(existing, title)
    else a.set('title', localizedToY(title))
  }

  setActivityProcess(activityId: string, process: string | undefined): void {
    setScalar(this.activity(activityId), 'process', process)
  }

  /** The name is part of each parameter concept's code: those concepts move with it. */
  setActivityName(activityId: string, name: string | undefined): void {
    const view = this.beforeView()
    const before = view.activities[activityId]
    setScalar(this.activity(activityId), 'name', name)
    if (!before?.params?.length) return
    const cs = ownConcepts(calculateCodeSystem(view))
    for (const p of before.params) {
      this.moveParamConcept(
        paramConceptCode(before, p.name),
        paramConceptCode({ id: activityId, name }, p.name),
        cs,
      )
    }
    this.syncParams()
  }

  // ------------------------------------------------------------- parameters

  /** Replace a page's parameter rows, then bring computed rows and concepts up to date. */
  setActivityParams(activityId: string, params: ActivityParam[] | undefined): void {
    setPlain(this.activity(activityId), 'params', params?.length ? params : undefined)
    this.syncParams()
  }

  /**
   * Change one declared parameter. A new name follows through the call chain (§5.3); a new type
   * keeps the values set at calls where nothing is lost, and clears the others.
   */
  updateParam(activityId: string, name: string, next: ActivityParam): void {
    let project = this.beforeView()
    const before = project
    const activity = project.activities[activityId]
    const current = activity?.params?.find((p) => p.name === name)
    if (!activity || !current) throw new Error(`no such parameter: ${activityId}.${name}`)
    if (next.name !== name) {
      this.moveParamConcept(
        paramConceptCode(activity, name),
        paramConceptCode(activity, next.name),
        ownConcepts(calculateCodeSystem(project)),
      )
      const plan = planParamRename(project, activityId, name, next.name)
      for (const page of plan.activities) {
        if (page.params) setPlain(this.activity(page.id), 'params', page.params)
        for (const node of page.nodes) this.updateNodeOnly(page.id, node)
        for (const edge of page.edges) this.updateEdge(page.id, edge)
      }
      for (const iv of plan.interventions) this.updateIntervention(iv)
      project = this.paramView()
    }
    const rows = (project.activities[activityId]!.params ?? []).map((p) =>
      p.name === next.name ? next : p,
    )
    setPlain(this.activity(activityId), 'params', rows)
    if (next.type !== current.type) {
      for (const caller of Object.values(project.activities)) {
        for (const node of Object.values(caller.nodes)) {
          if (!isCall(node) || node.link !== activityId || node.args?.[next.name] === undefined)
            continue
          const args = { ...node.args }
          const value = coerceArg(args[next.name]!, next.type)
          if (value === undefined) delete args[next.name]
          else args[next.name] = value
          this.updateNodeOnly(caller.id, {
            ...node,
            args: Object.keys(args).length ? args : undefined,
          } as TriccNode)
        }
      }
    }
    this.syncParams(before)
  }

  /** Remove a parameter row. Values set for it at calls stay and are flagged until cleared. */
  removeParam(activityId: string, name: string): void {
    const before = this.beforeView()
    const activity = before.activities[activityId]
    if (!activity) throw new Error(`no such activity: ${activityId}`)
    const rows = (activity.params ?? []).filter((p) => p.name !== name)
    setPlain(this.activity(activityId), 'params', rows.length ? rows : undefined)
    this.syncParams(before)
  }

  /**
   * Bring every page's computed parameter rows, and the calculate dictionary's parameter
   * concepts, in line with the call graph. Runs inside the transaction that changed it.
   */
  syncParams(before?: Project): void {
    // A read of its own: the rows are set on it below, as they are in the document.
    const project = this.paramView()
    const rows = syncedParams(project, before)
    for (const [id, params] of rows) {
      setPlain(this.activity(id), 'params', params)
      const activity = project.activities[id]!
      if (params) activity.params = params
      else delete activity.params
    }
    if (rows.size > 0) forgetParams(project)
    const concepts = syncedParamConcepts(project)
    if (concepts.createDefault) {
      this.addCodeSystem(concepts.createDefault)
      this.setMeta('defaultCodeSystem', concepts.createDefault.url)
    }
    if (concepts.create) this.addCodeSystem(concepts.create)
    for (const concept of concepts.upserts) this.upsertConcept(concepts.system, concept)
    for (const code of concepts.removes) this.removeConcept(concepts.system, code)
    // Texts from a drawing are on the concepts now: the rows keep codes only.
    for (const activity of Object.values(project.activities)) {
      if (!activity.params?.some((p) => p.label || p.description)) continue
      setPlain(
        this.activity(activity.id),
        'params',
        activity.params.map(({ label: _l, description: _d, ...rest }) => rest),
      )
    }
  }

  /**
   * Give a parameter concept a new code, keeping its texts. `cs` is the calculate dictionary as
   * read before the first move; it is kept up to date here, so several moves need one read.
   */
  private moveParamConcept(from: string, to: string, cs: CodeSystem | undefined): void {
    if (from === to) return
    const concept = cs?.concepts[from]
    if (!cs || !concept || cs.concepts[to]) return
    this.removeConcept(cs.url, from)
    this.upsertConcept(cs.url, { ...concept, code: to })
    delete cs.concepts[from]
    cs.concepts[to] = { ...concept, code: to }
  }

  setActivityApplicability(activityId: string, applicability: Expression | undefined): void {
    const a = this.activity(activityId)
    if (applicability) a.set('applicability', expressionToY(applicability))
    else a.delete('applicability')
  }

  setActivityViewport(activityId: string, viewport: { x: number; y: number; zoom: number }): void {
    const a = this.activity(activityId)
    setPlain(a, 'ui', { ...((a.get('ui') as ActivityUi | undefined) ?? {}), viewport })
  }

  /** Add or replace a comment on the diagram (matched by id). */
  setComment(activityId: string, comment: CanvasComment): void {
    const a = this.activity(activityId)
    const ui = (a.get('ui') as ActivityUi | undefined) ?? {}
    const comments = [...(ui.comments ?? [])]
    const at = comments.findIndex((c) => c.id === comment.id)
    if (at >= 0) comments[at] = { ...comment }
    else comments.push({ ...comment })
    setPlain(a, 'ui', { ...ui, comments })
  }

  /** Add or replace a page group (matched by id). */
  setGroup(activityId: string, group: CanvasGroup): void {
    const a = this.activity(activityId)
    const groups = [...((a.get('groups') as CanvasGroup[] | undefined) ?? [])]
    const at = groups.findIndex((g) => g.id === group.id)
    if (at >= 0) groups[at] = { ...group }
    else groups.push({ ...group })
    setPlain(a, 'groups', groups)
  }

  /**
   * Remove a group, keeping what was in it where it is on screen: its nodes and inner groups
   * move to the group's own parent, with their positions made relative to that.
   */
  removeGroup(activityId: string, groupId: string): void {
    const a = this.activity(activityId)
    const all = (a.get('groups') as CanvasGroup[] | undefined) ?? []
    const group = all.find((g) => g.id === groupId)
    if (!group) return
    const nodes = a.get('nodes') as Y.Map<Y.Map<unknown>>
    for (const n of nodes.values()) {
      if (n.get('group') !== groupId) continue
      const ui = (n.get('ui') as NodeUi | undefined) ?? { x: 0, y: 0 }
      n.set('ui', { ...ui, x: ui.x + group.x, y: ui.y + group.y })
      setScalar(n, 'group', group.parent)
    }
    const groups = all
      .filter((g) => g.id !== groupId)
      .map((g) => {
        if (g.parent !== groupId) return g
        const next: CanvasGroup = { ...g, x: g.x + group.x, y: g.y + group.y }
        if (group.parent) next.parent = group.parent
        else delete next.parent
        return next
      })
    setPlain(a, 'groups', groups.length ? groups : undefined)
  }

  /** Put a node in a group (or none), at a position relative to it. */
  setNodeGroup(
    activityId: string,
    nodeId: string,
    group: string | undefined,
    x: number,
    y: number,
  ): void {
    const nodes = this.activity(activityId).get('nodes') as Y.Map<Y.Map<unknown>>
    const n = nodes.get(nodeId)
    if (!n) throw new Error(`no such node: ${nodeId}`)
    n.set('ui', { ...((n.get('ui') as NodeUi | undefined) ?? { x: 0, y: 0 }), x, y })
    setScalar(n, 'group', group)
  }

  removeComment(activityId: string, commentId: string): void {
    const a = this.activity(activityId)
    const ui = (a.get('ui') as ActivityUi | undefined) ?? {}
    const comments = (ui.comments ?? []).filter((c) => c.id !== commentId)
    const next: ActivityUi = { ...ui, comments }
    if (comments.length === 0) delete next.comments
    setPlain(a, 'ui', Object.keys(next).length ? next : undefined)
  }

  // ------------------------------------------------------------- nodes

  addNode(activityId: string, node: TriccNode): void {
    const a = this.activity(activityId)
    const nodes = a.get('nodes') as Y.Map<Y.Map<unknown>>
    if (nodes.has(node.id)) throw new Error(`node already exists: ${node.id}`)
    nodes.set(node.id, nodeToY(node))
    ;(a.get('nodeOrder') as Y.Array<string>).push([node.id])
    if (isCall(node)) this.syncParams()
  }

  updateNode(activityId: string, node: TriccNode): void {
    const nodes = this.activity(activityId).get('nodes') as Y.Map<Y.Map<unknown>>
    const existing = nodes.get(node.id)
    if (!existing) throw new Error(`no such node: ${node.id}`)
    const wasCall = isCallType(existing.get('type'))
    const before = wasCall || isCall(node) ? this.beforeView() : undefined
    updateNodeY(existing, node)
    // What a call sets, or where it goes, changes the parameters of the page holding it.
    if (before) this.syncParams(before)
  }

  /** `updateNode` without the parameter sync: for a caller that syncs once at the end. */
  private updateNodeOnly(activityId: string, node: TriccNode): void {
    const nodes = this.activity(activityId).get('nodes') as Y.Map<Y.Map<unknown>>
    const existing = nodes.get(node.id)
    if (!existing) throw new Error(`no such node: ${node.id}`)
    updateNodeY(existing, node)
  }

  /** Position only — the common, high-frequency mutation during a drag. */
  moveNode(activityId: string, nodeId: string, x: number, y: number): void {
    const nodes = this.activity(activityId).get('nodes') as Y.Map<Y.Map<unknown>>
    const n = nodes.get(nodeId)
    if (!n) throw new Error(`no such node: ${nodeId}`)
    const ui = (n.get('ui') as { x: number; y: number } | undefined) ?? { x: 0, y: 0 }
    n.set('ui', { ...ui, x, y })
  }

  removeNode(activityId: string, nodeId: string): void {
    const a = this.activity(activityId)
    const nodes = a.get('nodes') as Y.Map<Y.Map<unknown>>
    const before = isCallType(nodes.get(nodeId)?.get('type')) ? this.beforeView() : undefined
    nodes.delete(nodeId)
    removeFromOrder(a.get('nodeOrder') as Y.Array<string>, nodeId)
    if (before) this.syncParams(before)

    // Edges referencing a deleted node cannot survive — a dangling endpoint is not a
    // state the format permits, so removal is atomic with the node.
    const edges = a.get('edges') as Y.Map<Y.Map<unknown>>
    const order = a.get('edgeOrder') as Y.Array<string>
    for (const [id, e] of [...edges.entries()]) {
      if (e.get('source') === nodeId || e.get('target') === nodeId) {
        edges.delete(id)
        removeFromOrder(order, id)
      }
    }

    // A comment about the node stays on the diagram; it is just no longer about anything.
    const ui = a.get('ui') as ActivityUi | undefined
    if (ui?.comments?.some((c) => c.node === nodeId)) {
      setPlain(a, 'ui', {
        ...ui,
        comments: ui.comments.map((c) => {
          if (c.node !== nodeId) return c
          const { node: _node, ...rest } = c
          return rest
        }),
      })
    }
  }

  // ------------------------------------------------------------- edges

  addEdge(activityId: string, edge: TriccEdge): void {
    const a = this.activity(activityId)
    const nodes = a.get('nodes') as Y.Map<Y.Map<unknown>>
    if (!nodes.has(edge.source)) throw new Error(`edge source does not exist: ${edge.source}`)
    if (!nodes.has(edge.target)) throw new Error(`edge target does not exist: ${edge.target}`)
    const edges = a.get('edges') as Y.Map<Y.Map<unknown>>
    if (edges.has(edge.id)) throw new Error(`edge already exists: ${edge.id}`)
    edges.set(edge.id, edgeToY(edge))
    ;(a.get('edgeOrder') as Y.Array<string>).push([edge.id])
  }

  updateEdge(activityId: string, edge: TriccEdge): void {
    const edges = this.activity(activityId).get('edges') as Y.Map<Y.Map<unknown>>
    const existing = edges.get(edge.id)
    if (!existing) throw new Error(`no such edge: ${edge.id}`)
    setScalar(existing, 'source', edge.source)
    setScalar(existing, 'target', edge.target)
    setScalar(existing, 'value', edge.value)
    setPlain(existing, 'ui', edge.ui)
  }

  removeEdge(activityId: string, edgeId: string): void {
    const a = this.activity(activityId)
    ;(a.get('edges') as Y.Map<Y.Map<unknown>>).delete(edgeId)
    removeFromOrder(a.get('edgeOrder') as Y.Array<string>, edgeId)
  }

  // ------------------------------------------------------------- interventions

  addIntervention(intervention: Intervention): void {
    const m = this.doc.getMap<Y.Map<unknown>>('interventions')
    if (m.has(intervention.id)) throw new Error(`intervention already exists: ${intervention.id}`)
    m.set(intervention.id, interventionToY(intervention))
    this.doc.getArray<string>('interventionOrder').push([intervention.id])
  }

  updateIntervention(intervention: Intervention): void {
    const m = this.doc.getMap<Y.Map<unknown>>('interventions')
    if (!m.has(intervention.id)) throw new Error(`no such intervention: ${intervention.id}`)
    m.set(intervention.id, interventionToY(intervention))
  }

  removeIntervention(id: string): void {
    this.doc.getMap<Y.Map<unknown>>('interventions').delete(id)
    removeFromOrder(this.doc.getArray<string>('interventionOrder'), id)
  }

  // ------------------------------------------------------------- terminology

  /**
   * Move a prefilled value to a retrieval of the logic library: the entry is written (or an
   * identical one reused), references become `"#code"`, the node's edges are bridged and the
   * node is removed (feature/20261109-project-retrievals.md §5,
   * feature/20261201-calculate-functions.md §4). Returns the retrieval code.
   */
  moveToRetrieval(activityId: string, nodeId: string): string {
    const move = planMoveToRetrieval(projectFromDoc(this.doc), activityId, nodeId)
    if (move.save) this.saveRetrieval(move.save)
    for (const { activityId: a, node } of move.nodes) this.updateNodeOnly(a, node)
    for (const { activityId: a, edge } of move.edges) this.updateEdge(a, edge)
    for (const { activityId: a, expression } of move.applicability)
      this.setActivityApplicability(a, expression)
    for (const iv of move.interventions) this.updateIntervention(iv)
    this.removeNode(activityId, nodeId)
    for (const bridge of move.bridges) this.addEdge(activityId, bridge)
    return move.code
  }

  addCodeSystem(cs: CodeSystem): void {
    const m = this.doc.getMap<Y.Map<unknown>>('codeSystems')
    if (m.has(cs.url)) throw new Error(`code system already exists: ${cs.url}`)
    m.set(cs.url, codeSystemToY(cs))
  }

  upsertConcept(systemUrl: string, concept: Concept): void {
    const cs = this.doc.getMap<Y.Map<unknown>>('codeSystems').get(systemUrl)
    if (!cs) throw new Error(`no such code system: ${systemUrl}`)
    const concepts = cs.get('concepts') as Y.Map<Y.Map<unknown>>
    const isNew = !concepts.has(concept.code)
    const m = conceptToY(concept)
    concepts.set(concept.code, m)
    if (isNew) (cs.get('conceptOrder') as Y.Array<string>).push([concept.code])
  }

  removeConcept(systemUrl: string, code: string): void {
    const cs = this.doc.getMap<Y.Map<unknown>>('codeSystems').get(systemUrl)
    if (!cs) throw new Error(`no such code system: ${systemUrl}`)
    ;(cs.get('concepts') as Y.Map<Y.Map<unknown>>).delete(code)
    removeFromOrder(cs.get('conceptOrder') as Y.Array<string>, code)
  }

  // ------------------------------------------------------------- images

  private images(): Y.Map<Y.Map<unknown>> {
    return this.doc.getMap<Y.Map<unknown>>('images')
  }

  /**
   * Add an image. With `unique`, a taken id gets a free suffix instead of failing.
   * Returns the id it was stored under.
   */
  addImage(image: ProjectImage, opts: { unique?: boolean } = {}): string {
    const taken = new Set(this.images().keys())
    if (taken.has(image.id) && !opts.unique) throw new Error(`image already exists: ${image.id}`)
    const id = uniqueImageId(image.id, taken)
    this.images().set(id, imageToY({ ...image, id }))
    return id
  }

  /** New bytes under the same id: every text showing it shows the new picture. */
  replaceImage(image: ProjectImage): void {
    if (!this.images().has(image.id)) throw new Error(`no such image: ${image.id}`)
    this.images().set(image.id, imageToY(image))
  }

  /** Rename an image and every picture that shows it, in one step. */
  renameImage(from: string, to: string): void {
    if (from === to) return
    const m = this.images().get(from)
    if (!m) throw new Error(`no such image: ${from}`)
    if (this.images().has(to)) throw new Error(`image already exists: ${to}`)
    const image = { id: to, contentType: m.get('contentType'), data: m.get('data') } as ProjectImage
    this.images().delete(from)
    this.images().set(to, imageToY(image))
    this.retargetImages(from, to)
  }

  /** Delete an image and take its pictures out of every text. */
  removeImage(id: string): void {
    this.images().delete(id)
    this.retargetImages(id, undefined)
  }

  private retargetImages(from: string, to: string | undefined): void {
    for (const cs of this.doc.getMap<Y.Map<unknown>>('codeSystems').values()) {
      const concepts = cs.get('concepts') as Y.Map<Y.Map<unknown>>
      for (const [code, cm] of [...concepts.entries()]) {
        const concept = conceptFromY(cm)
        let changed = false
        const designations = concept.designations.map((d) => {
          const text = designationText(d)
          const next = retargetImage(text, from, to)
          if (next === text) return d
          changed = true
          return withDesignationText(d, next)
        })
        if (changed) concepts.set(code, conceptToY({ ...concept, designations }))
      }
    }
  }

  // ------------------------------------------------------------- decision tables

  private tables(): Y.Map<Y.Map<unknown>> {
    return this.doc.getMap<Y.Map<unknown>>('decisionTables')
  }

  private tableRules(tableId: string): Y.Array<Y.Array<string>> {
    const t = this.tables().get(tableId)
    if (!t) throw new Error(`no such decision table: ${tableId}`)
    return t.get('rules') as Y.Array<Y.Array<string>>
  }

  addDecisionTable(table: DecisionTable): void {
    if (this.tables().has(table.id)) throw new Error(`decision table already exists: ${table.id}`)
    this.tables().set(table.id, tableToY(table))
  }

  /**
   * Bring a table to `table`, touching only what differs: a changed cell is replaced in its
   * row, so a collaborator's edit to another row survives.
   */
  setDecisionTable(table: DecisionTable): void {
    const m = this.tables().get(table.id)
    if (!m) {
      this.addDecisionTable(table)
      return
    }
    setScalar(m, 'title', table.title || undefined)
    setScalar(m, 'hitPolicy', table.hitPolicy)
    setScalar(m, 'path', table.path)
    if (JSON.stringify(m.get('inputs')) !== JSON.stringify(table.inputs))
      setPlain(m, 'inputs', table.inputs)
    if (JSON.stringify(m.get('outputs')) !== JSON.stringify(table.outputs))
      setPlain(m, 'outputs', table.outputs)
    const rules = m.get('rules') as Y.Array<Y.Array<string>>
    const current = rules.toArray()
    if (current.length !== table.rules.length) {
      rules.delete(0, current.length)
      rules.insert(0, table.rules.map(ruleToY))
      return
    }
    table.rules.forEach((rule, i) => {
      const row = current[i]!
      const cells = row.toArray()
      if (cells.length !== rule.length) {
        rules.delete(i, 1)
        rules.insert(i, [ruleToY(rule)])
        return
      }
      rule.forEach((cell, j) => {
        if (cells[j] === cell) return
        row.delete(j, 1)
        row.insert(j, [cell])
      })
    })
  }

  removeDecisionTable(id: string): void {
    this.tables().delete(id)
  }

  /** Give a table another id. Calls to it are not rewritten; validation points them out. */
  renameDecisionTable(from: string, to: string): void {
    if (from === to) return
    const m = this.tables().get(from)
    if (!m) throw new Error(`no such decision table: ${from}`)
    if (this.tables().has(to)) throw new Error(`decision table already exists: ${to}`)
    const table = { ...tableFromY(m), id: to }
    delete table.path
    this.tables().delete(from)
    this.tables().set(to, tableToY(table))
  }

  setTableCell(tableId: string, row: number, column: number, value: string): void {
    const r = this.tableRules(tableId).get(row)
    if (!r) throw new Error(`no row ${row} in ${tableId}`)
    if (r.get(column) === value) return
    r.delete(column, 1)
    r.insert(column, [value])
  }

  insertTableRow(tableId: string, index: number, rule: string[]): void {
    this.tableRules(tableId).insert(index, [ruleToY(rule)])
  }

  removeTableRow(tableId: string, index: number): void {
    this.tableRules(tableId).delete(index, 1)
  }

  /** Move a row; `to` is its index once moved. */
  moveTableRow(tableId: string, from: number, to: number): void {
    if (from === to) return
    const rules = this.tableRules(tableId)
    const row = rules.get(from)
    if (!row) return
    const cells = row.toArray()
    rules.delete(from, 1)
    rules.insert(to, [ruleToY(cells)])
  }

  /** `tricc.yaml` `aliases`. Empty removes them. */
  setAliases(aliases: Record<string, FunctionAlias> | undefined): void {
    setPlain(
      this.doc.getMap<unknown>('meta'),
      'aliases',
      aliases && Object.keys(aliases).length > 0 ? aliases : undefined,
    )
  }

  // ------------------------------------------------------------- libraries & meta

  setLibrary(name: string, source: string): void {
    const libs = this.doc.getMap<Y.Text>('libraries')
    const existing = libs.get(name)
    if (existing) {
      // Only the changed middle is replaced, so an edit as text merges with others.
      applyTextDiff(existing, existing.toString(), source)
    } else {
      libs.set(name, newText(source))
    }
  }

  /**
   * Write one entry of a library (feature/20261201-calculate-functions.md §1): only the
   * characters that differ inside that entry's range change, so two authors editing two entries
   * do not conflict. A library that does not exist yet is created with its `library` line.
   *
   * @throws Error when the library does not scan; it is never rewritten.
   */
  setLibraryEntry(library: string, code: string, text: string, kind?: LibraryEntry['kind']): void {
    const libs = this.doc.getMap<Y.Text>('libraries')
    const existing = libs.get(library)
    const current = existing?.toString() ?? newLibraryText(libraryNameFor(library))
    const next = replaceEntry(library, current, code, text, kind)
    if (!existing) libs.set(library, newText(next))
    else applyTextDiff(existing, current, next)
  }

  /** Save a function from its page (`planFunctionSave`): the entry, then its concept. */
  saveFunction(plan: FunctionSave): void {
    if (plan.previous) this.removeLibraryEntry(plan.library, plan.previous, 'function')
    this.setLibraryEntry(plan.library, plan.code, plan.text, 'function')
    if (plan.createCodeSystem) this.addCodeSystem(plan.createCodeSystem)
    if (plan.previousConcept) this.removeConcept(plan.system, plan.previousConcept)
    this.upsertConcept(plan.system, plan.concept)
  }

  /**
   * Save a retrieval into the logic library (`planRetrievalSave`): its `define "#code"`, then
   * its label concept in the calculate dictionary.
   */
  saveRetrieval(plan: RetrievalSave): void {
    if (plan.previous) {
      this.removeLibraryEntry(plan.library, plan.previous, 'define')
      if (this.hasConcept(plan.system, plan.previous))
        this.removeConcept(plan.system, plan.previous)
    }
    this.setLibraryEntry(plan.library, plan.code, plan.text, 'define')
    if (plan.createCodeSystem) this.addCodeSystem(plan.createCodeSystem)
    if (plan.concept) this.upsertConcept(plan.system, plan.concept)
    else if (this.hasConcept(plan.system, plan.code)) this.removeConcept(plan.system, plan.code)
  }

  /** Remove a library retrieval and its label concept. */
  removeRetrieval(library: string, code: string, labelSystem?: string): void {
    this.removeLibraryEntry(library, code, 'define')
    if (labelSystem && this.hasConcept(labelSystem, code)) this.removeConcept(labelSystem, code)
  }

  private hasConcept(systemUrl: string, code: string): boolean {
    const cs = this.doc.getMap<Y.Map<unknown>>('codeSystems').get(systemUrl)
    return !!(cs?.get('concepts') as Y.Map<unknown> | undefined)?.has(code)
  }

  /** Remove one entry of a library; nothing when it is not there. */
  removeLibraryEntry(library: string, code: string, kind?: LibraryEntry['kind']): void {
    const existing = this.doc.getMap<Y.Text>('libraries').get(library)
    if (!existing) return
    const current = existing.toString()
    applyTextDiff(existing, current, removeEntry(library, current, code, kind))
  }

  removeLibrary(name: string): void {
    this.doc.getMap<Y.Text>('libraries').delete(name)
  }

  setProjectTitle(title: LocalizedText): void {
    updateLocalized(this.doc.getMap<Y.Text>('title'), title)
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
    setScalar(this.doc.getMap<unknown>('meta'), key, value)
  }

  setRepository(repository: ProjectRepository | undefined): void {
    setPlain(this.doc.getMap<unknown>('meta'), 'repository', repository)
  }

  /** Project labels; normalised (trimmed, no empties or duplicates). Empty removes them. */
  /** Replace the project's capability statements: the entries and their copies. */
  setCapabilities(entries: CapabilityEntry[], files: Record<string, string>): void {
    const meta = this.doc.getMap<unknown>('meta')
    setPlain(meta, 'capabilities', entries.length ? entries : undefined)
    setPlain(meta, 'capabilityFiles', Object.keys(files).length ? files : undefined)
  }

  setProjectLabels(labels: readonly string[] | undefined): void {
    const clean = normalizeLabels(labels ?? [])
    setPlain(this.doc.getMap<unknown>('meta'), 'labels', clean.length ? clean : undefined)
  }

  setProjectOwner(owner: ProjectOwner | undefined): void {
    setPlain(this.doc.getMap<unknown>('meta'), 'owner', owner)
  }
}

/** Replace the differing middle of `current` by that of `next`: common prefix and suffix stay. */
function applyTextDiff(text: Y.Text, current: string, next: string): void {
  if (current === next) return
  let start = 0
  const max = Math.min(current.length, next.length)
  while (start < max && current[start] === next[start]) start++
  let end = 0
  while (end < max - start && current[current.length - 1 - end] === next[next.length - 1 - end])
    end++
  const removed = current.length - start - end
  if (removed > 0) text.delete(start, removed)
  const inserted = next.slice(start, next.length - end)
  if (inserted) text.insert(start, inserted)
}

function isCallType(type: unknown): boolean {
  return type === 'goto' || type === 'block'
}

function isCall(node: TriccNode): boolean {
  return isCallType(node.type)
}

function removeFromOrder(arr: Y.Array<string>, id: string): void {
  const idx = arr.toArray().indexOf(id)
  if (idx >= 0) arr.delete(idx, 1)
}

/** A copy of a code system whose concept record can be changed without touching the original. */
function ownConcepts(cs: CodeSystem | undefined): CodeSystem | undefined {
  return cs && { ...cs, concepts: { ...cs.concepts } }
}
