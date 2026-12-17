/**
 * The outputs of a project (feature/20261217-output-strategies.md §1.2, §1.3): the Export to list
 * and ticking. An output is a strategy (`XLSFormCHTStrategy`); it is ticked when it is in
 * `Project.outputStrategies`. Ticking it activates the project's statements of that strategy,
 * adding the bundled copy when the project has none; unticking deactivates them. One concept:
 * `active` is still written to `tricc.yaml` for tricc_oo.
 */
import type { Project } from '../model/types.js'
import { bundledStatements } from './bundled.js'
import { NPM_REGISTRY } from './npm-registry.js'
import {
  projectStatements,
  statementSet,
  withActive,
  withStatement,
  type StatementSet,
} from './project.js'
import { versionSatisfies, type Statement } from './statement.js'

/** How an author reads an output's name; a strategy not listed shows as it is written. */
const OUTPUT_LABELS: Record<string, string> = {
  XLSFormStrategy: 'XLSForm',
  XLSFormCDSSStrategy: 'CDSS',
  XLSFormCHTStrategy: 'CHT',
  XLSFormCHTHFStrategy: 'CHT health facility',
  FHIRStrategy: 'FHIR',
  OpenSRPStrategy: 'OpenSRP',
  HTMLStrategy: 'HTML',
  OpenMRSStrategy: 'OpenMRS',
  DHIS2Strategy: 'DHIS2',
}

/** `XLSFormCHTHFStrategy` → `CHT health facility`. */
export const outputLabel = (strategy: string) => OUTPUT_LABELS[strategy] ?? strategy

/** One statement under an output of the Export to list. */
export interface OutputStatement {
  package: string
  version: string
  description?: string
  /** Loaded in the project (else bundled with the editor, or a registry's). */
  inProject: boolean
  active: boolean
}

/** One output of the Export to list. */
export interface ExportTarget {
  strategy: string
  /** What it writes, from its first statement (e.g. "CHT app forms."). */
  description?: string
  ticked: boolean
  /** The statements giving this strategy: the project's first, then the others available. */
  statements: OutputStatement[]
}

const compareVersions = (a: string, b: string) =>
  versionSatisfies(a, `>${b}`) ? 1 : a === b ? 0 : -1

/**
 * The Export to list: the bundled statements, the statements loaded in the project and
 * `available` (a registry's, when there is one), grouped by strategy, plus a ticked name no
 * statement gives. Never empty: the bundled statements ship with the editor.
 */
export function exportTargets(
  project: Project,
  available: readonly Statement[] = [],
): ExportTarget[] {
  const { loaded } = projectStatements(project)
  const entries = new Map((project.capabilities ?? []).map((e) => [e.package, e]))
  const ticked = new Set(project.outputStrategies ?? [])
  const byStrategy = new Map<string, ExportTarget>()
  const target = (strategy: string): ExportTarget => {
    let t = byStrategy.get(strategy)
    if (!t) {
      t = { strategy, ticked: ticked.has(strategy), statements: [] }
      byStrategy.set(strategy, t)
    }
    return t
  }
  for (const statement of loaded.values()) {
    const t = target(statement.strategy)
    t.description ??= statement.description
    t.statements.push({
      package: statement.id,
      version: statement.version,
      ...(statement.description ? { description: statement.description } : {}),
      inProject: true,
      active: entries.get(statement.id)?.active ?? false,
    })
  }
  // the newest of the others per package, when the project does not have it
  const others = new Map<string, Statement>()
  for (const statement of [...bundledStatements(), ...available]) {
    const seen = others.get(statement.id)
    if (!seen || compareVersions(statement.version, seen.version) > 0)
      others.set(statement.id, statement)
  }
  for (const statement of others.values()) {
    const t = target(statement.strategy)
    t.description ??= statement.description
    if (loaded.has(statement.id)) continue
    t.statements.push({
      package: statement.id,
      version: statement.version,
      ...(statement.description ? { description: statement.description } : {}),
      inProject: false,
      active: false,
    })
  }
  for (const name of project.outputStrategies ?? []) target(name)
  return [...byStrategy.values()]
}

/** The result of ticking or unticking an output: the statements and `outputStrategies` to write. */
export interface OutputTick {
  set: StatementSet
  outputStrategies: string[]
}

/**
 * Tick or untick an output. Ticking adds the strategy to `outputStrategies` and activates the
 * project's statements of that strategy; when it has none, the newest of `available` (the bundled
 * statements by default) is added with its parents (inactive unless already active). Unticking
 * removes the strategy and deactivates its statements. Every other entry and name is kept.
 */
export function tickOutput(
  project: Project,
  strategy: string,
  ticked: boolean,
  available: readonly Statement[] = bundledStatements(),
): OutputTick {
  const current = project.outputStrategies ?? []
  const outputStrategies = ticked
    ? current.includes(strategy)
      ? [...current]
      : [...current, strategy]
    : current.filter((name) => name !== strategy)
  let set = statementSet(project)
  const { loaded } = projectStatements(project)
  if (ticked && ![...loaded.values()].some((s) => s.strategy === strategy)) {
    const byId = new Map<string, Statement>()
    for (const s of available) {
      const seen = byId.get(s.id)
      if (!seen || compareVersions(s.version, seen.version) > 0) byId.set(s.id, s)
    }
    const top = [...byId.values()].find((s) => s.strategy === strategy)
    if (top) {
      // parents first, so the copies resolve
      const chain: Statement[] = []
      for (
        let s: Statement | undefined = top;
        s;
        s = s.extends ? byId.get(s.extends.package) : undefined
      )
        chain.unshift(s)
      for (const s of chain) {
        if (loaded.has(s.id)) continue
        set = withStatement(set, s, { source: 'npm', registry: NPM_REGISTRY }, s === top)
      }
    }
  }
  const strategyOf = new Map<string, string>([...loaded.values()].map((s) => [s.id, s.strategy]))
  for (const s of available) if (!strategyOf.has(s.id)) strategyOf.set(s.id, s.strategy)
  for (const entry of set.entries)
    if (strategyOf.get(entry.package) === strategy) set = withActive(set, entry.package, ticked)
  return { set, outputStrategies }
}
