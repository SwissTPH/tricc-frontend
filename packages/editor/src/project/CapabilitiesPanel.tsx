import { useEffect, useMemo, useState } from 'react'
import {
  declaredStatements,
  diffStatements,
  exportTargets,
  outputLabel,
  projectStatements,
  resolveStatement,
  statementProblem,
  statementSet,
  tickOutput,
  withStatement,
  withoutStatement,
  LANG_VERSION,
  type CapabilityPackageInfo,
  type Issue,
  type CapabilityRegistry,
  type Project,
  type Statement,
  type StatementChanges,
  type StatementSet,
} from '@tricc/core'
import { useCanWrite, useMutate, useProjectSnapshot, useRuntime } from '../runtime/context.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { errorMessage } from '../lib/error-message.js'

type Source = 'npm' | 'github'

interface PendingUpdate {
  pkg: string
  statement: Statement
  changes: StatementChanges
}

/**
 * The outputs of the project and their capability statements (feature/20261125-output-capabilities.md
 * §1.6, feature/20261217-output-strategies.md §1.2–§1.3): Export to lists every output TRICC
 * provides (its statements ship with the editor) and those of the statements loaded; ticking one
 * writes it to `output_strategies` and activates its statements, adding the bundled copy when the
 * project has none. Each output lists its statements (update, remove). A statement is added from
 * npm, GitHub Packages (with a token, kept only while the tab is open) or a file; it is active when
 * its output is ticked.
 */
export function CapabilitiesPanel() {
  const project = useProjectSnapshot()
  const runtime = useRuntime()
  const canWrite = useCanWrite()
  const mutate = useMutate()
  const factory = runtime.capabilityRegistry
  const [source, setSource] = useState<Source>('npm')
  const [token, setToken] = useState('')
  const [published, setPublished] = useState<CapabilityPackageInfo[] | undefined>()
  const [message, setMessage] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<PendingUpdate | undefined>()
  const entries = project.capabilities ?? []
  const statements = useMemo(() => projectStatements(project, LANG_VERSION), [project])
  const loaded = statements.loaded
  /** The problems of each statement (file, extends, lang), by package, shown beside it. */
  const problems = useMemo(() => {
    const by = new Map<string, Issue[]>()
    for (const i of statements.issues) {
      const pkg = i.location.conceptCode
      if (pkg === undefined) continue
      by.set(pkg, [...(by.get(pkg) ?? []), i])
    }
    return by
  }, [statements])
  const targets = useMemo(() => exportTargets(project), [project])
  const ticked = new Set(project.outputStrategies ?? [])
  /** Entries whose copy cannot be read: listed apart, so they can be removed. */
  const unreadable = entries.filter((e) => !loaded.has(e.package))

  const registry = (): CapabilityRegistry | undefined =>
    factory ? factory(source, source === 'github' ? token || undefined : undefined) : undefined

  const save = (set: StatementSet) => mutate((tx) => tx.setCapabilities(set.entries, set.files))

  const tick = (strategy: string, on: boolean) => {
    const { set, outputStrategies } = tickOutput(project, strategy, on)
    mutate((tx) => {
      tx.setCapabilities(set.entries, set.files)
      tx.setOutputStrategies(outputStrategies)
    })
  }

  const run = async (what: () => Promise<void>) => {
    setBusy(true)
    setMessage(undefined)
    try {
      await what()
    } catch (e) {
      setMessage(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const list = () =>
    run(async () => {
      const r = registry()
      if (r) setPublished(await r.list())
    })

  // A new project opens on the latest published statements.
  useEffect(() => {
    if (factory && entries.length === 0 && published === undefined) void list()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [factory])

  /** Add a statement, and the parents it extends that the source can give (inactive). */
  const add = (pkg: string, version: string) =>
    run(async () => {
      const r = registry()
      if (!r) return
      let set = statementSet(project)
      const chain: Statement[] = []
      let next: { pkg: string; version: string } | undefined = { pkg, version }
      while (next) {
        const data = await r.fetchStatement(next.pkg, next.version)
        const problem = statementProblem(data)
        if (problem)
          throw new Error(`${next.pkg}@${next.version} is not a capability statement (${problem}).`)
        const statement = data as Statement
        chain.push(statement)
        const parent: Statement['extends'] = statement.extends
        if (!parent || loaded.has(parent.package) || chain.some((c) => c.id === parent.package))
          break
        const versions = await r.versions(parent.package)
        const latest = [...versions].reverse()[0]
        if (!latest)
          throw new Error(
            `${statement.id} extends ${parent.package}, which ${r.url} does not have.`,
          )
        next = { pkg: parent.package, version: latest }
      }
      chain.forEach((statement, i) => {
        set = withStatement(
          set,
          statement,
          { source: r.source, registry: r.url },
          i === 0 && ticked.has(statement.strategy),
        )
      })
      save(set)
    })

  const upload = (file: File) =>
    run(async () => {
      let data: unknown
      try {
        data = JSON.parse(await readText(file))
      } catch {
        throw new Error(`${file.name} is not JSON.`)
      }
      const problem = statementProblem(data)
      if (problem) throw new Error(`${file.name} is not a capability statement (${problem}).`)
      const statement = data as Statement
      const existing = loaded.get(statement.id)
      if (existing) return preview(statement.id, statement)
      save(
        withStatement(
          statementSet(project),
          statement,
          { source: 'file' },
          ticked.has(statement.strategy),
        ),
      )
      if (
        statement.extends &&
        !loaded.has(statement.extends.package) &&
        !declaredStatements().has(statement.extends.package)
      )
        setMessage(`${statement.id} extends ${statement.extends.package}: load it too.`)
    })

  /** Compare the loaded statement with another version before replacing it. */
  const preview = async (pkg: string, statement: Statement) => {
    const before = new Map(loaded)
    const after = new Map(loaded)
    after.set(pkg, statement)
    try {
      const declared = declaredStatements()
      const changes = diffStatements(
        resolveStatement(pkg, before, { declared }),
        resolveStatement(pkg, after, { declared }),
      )
      setPending({ pkg, statement, changes })
    } catch (e) {
      throw new Error(errorMessage(e), { cause: e })
    }
  }

  const update = (pkg: string) =>
    run(async () => {
      const entry = entries.find((e) => e.package === pkg)
      const r =
        entry && entry.source !== 'file' && factory
          ? factory(entry.source, token || undefined)
          : undefined
      if (!entry || !r) return
      const versions = await r.versions(pkg)
      const latest = [...versions].reverse()[0]
      if (!latest || latest === entry.version) {
        setMessage(`${pkg} ${entry.version} is the latest version.`)
        return
      }
      const data = await r.fetchStatement(pkg, latest)
      const problem = statementProblem(data)
      if (problem) throw new Error(`${pkg}@${latest} is not a capability statement (${problem}).`)
      await preview(pkg, data as Statement)
    })

  const apply = () => {
    if (!pending) return
    const entry = entries.find((e) => e.package === pending.pkg)
    const src = entry?.source === 'file' || !entry ? 'file' : entry.source
    const r = src !== 'file' && factory ? factory(src) : undefined
    save(
      withStatement(statementSet(project), pending.statement, {
        source: src,
        ...(r ? { registry: entry?.registry ?? r.url } : {}),
      }),
    )
    setPending(undefined)
  }

  return (
    <section className="tricc-capabilities" data-testid="capabilities">
      <p className="tricc-overview__about">
        Tick the outputs the project is exported to. The build and the problems list check the
        drawing against the statements of the outputs ticked; a copy of each is kept in the project.
      </p>
      <h3>Export to</h3>
      {ticked.size === 0 && (
        <p data-testid="capabilities-empty">
          No output is ticked: nothing is checked
          {project.outputStrategies ? ', and the build needs an output (-O).' : '.'}
        </p>
      )}
      <ul className="tricc-capabilities__list" data-testid="export-targets">
        {targets.map((t) => (
          <li key={t.strategy} data-testid={`output-${t.strategy}`}>
            <label>
              <input
                type="checkbox"
                checked={t.ticked}
                disabled={!canWrite}
                data-testid={`output-tick-${t.strategy}`}
                onChange={(ev) => tick(t.strategy, ev.target.checked)}
              />{' '}
              <strong>{outputLabel(t.strategy)}</strong> <code>{t.strategy}</code>
              {t.description ? ` — ${t.description}` : ''}
            </label>
            {t.statements.length === 0 ? (
              <p
                className="tricc-capabilities__source"
                data-testid={`output-no-statement-${t.strategy}`}
              >
                No statement: built unchecked.
              </p>
            ) : (
              <ul>
                {t.statements.map((s) => (
                  <li key={s.package} data-testid={`capability-${s.package}`}>
                    <code>{s.package}</code> {s.version}{' '}
                    <span className="tricc-capabilities__source">
                      {s.inProject
                        ? sourceLabel(entries.find((e) => e.package === s.package)?.source)
                        : 'shipped with the editor'}
                      {s.inProject && t.ticked && !s.active ? ' · not active' : ''}
                    </span>
                    <StatementProblems issues={problems.get(s.package)} />
                    {canWrite && s.inProject && (
                      <>
                        {entries.find((e) => e.package === s.package)?.source !== 'file' &&
                          factory && (
                            <Button
                              variant="outline"
                              size="sm"
                              type="button"
                              disabled={busy}
                              data-testid={`capability-update-${s.package}`}
                              onClick={() => void update(s.package)}
                            >
                              Update
                            </Button>
                          )}
                        <Button
                          variant="outline"
                          size="sm"
                          type="button"
                          data-testid={`capability-remove-${s.package}`}
                          onClick={() => save(withoutStatement(statementSet(project), s.package))}
                        >
                          Remove
                        </Button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      {unreadable.length > 0 && (
        <ul className="tricc-capabilities__list" data-testid="capabilities-unreadable">
          {unreadable.map((e) => (
            <li key={e.package} data-testid={`capability-${e.package}`}>
              <code>{e.package}</code> {e.version} — its copy cannot be read.{' '}
              {canWrite && (
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  data-testid={`capability-remove-${e.package}`}
                  onClick={() => save(withoutStatement(statementSet(project), e.package))}
                >
                  Remove
                </Button>
              )}
              <StatementProblems issues={problems.get(e.package)} />
            </li>
          ))}
        </ul>
      )}

      {pending && (
        <div className="tricc-capabilities__update" data-testid="capability-changes">
          <p>
            Update <code>{pending.pkg}</code> to {pending.statement.version}:
          </p>
          <Changes changes={pending.changes} />
          <Button type="button" size="sm" data-testid="capability-apply" onClick={apply}>
            Apply
          </Button>{' '}
          <Button type="button" size="sm" variant="outline" onClick={() => setPending(undefined)}>
            Cancel
          </Button>
        </div>
      )}

      {canWrite && (
        <div className="tricc-capabilities__add">
          <h3>Add a statement</h3>
          {factory && (
            <>
              <label>
                From{' '}
                <select
                  value={source}
                  data-testid="capability-source"
                  onChange={(e) => {
                    setSource(e.target.value as Source)
                    setPublished(undefined)
                  }}
                >
                  <option value="npm">npm</option>
                  <option value="github">GitHub Packages</option>
                </select>
              </label>
              {source === 'github' && (
                <Input
                  size="sm"
                  type="password"
                  placeholder="GitHub token (read:packages), not saved"
                  value={token}
                  data-testid="capability-token"
                  onChange={(e) => setToken(e.target.value)}
                />
              )}
              <Button
                variant="outline"
                size="sm"
                type="button"
                disabled={busy}
                data-testid="capability-list"
                onClick={() => void list()}
              >
                List published statements
              </Button>
              {published && (
                <ul className="tricc-capabilities__published" data-testid="capability-published">
                  {published.map((p) => (
                    <li key={p.package}>
                      <code>{p.package}</code> {p.version}
                      {p.description ? ` — ${p.description}` : ''}{' '}
                      {loaded.has(p.package) ? (
                        <em>loaded</em>
                      ) : (
                        <Button
                          size="sm"
                          type="button"
                          disabled={busy}
                          data-testid={`capability-add-${p.package}`}
                          onClick={() => void add(p.package, p.version)}
                        >
                          Add
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          <label>
            Upload a statement.json{' '}
            <input
              type="file"
              accept=".json,application/json"
              data-testid="capability-file"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) void upload(file)
                e.target.value = ''
              }}
            />
          </label>
        </div>
      )}
      {message && (
        <p role="alert" data-testid="capability-message">
          {message}
        </p>
      )}
    </section>
  )
}

/** A file's text (FileReader: `Blob.text` is missing in some runtimes). */
function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(reader.error ?? new Error(`${file.name} could not be read.`))
    reader.readAsText(file)
  })
}

function Changes({ changes }: { changes: StatementChanges }) {
  const fields = Object.entries(changes)
  if (fields.length === 0) return <p>Nothing the check uses changes.</p>
  return (
    <ul>
      {fields.map(([field, { added, removed }]) => (
        <li key={field}>
          <strong>{field.replace('_', ' ')}</strong>
          {added.length > 0 && <> — added: {added.join(', ')}</>}
          {removed.length > 0 && <> — removed: {removed.join(', ')}</>}
        </li>
      ))}
    </ul>
  )
}

const sourceLabel = (source: string | undefined) =>
  source === 'file' ? 'file' : source === 'github' ? 'GitHub Packages' : 'npm'

/** How many outputs are ticked, for the tab badge. */
export const tickedOutputs = (project: Project) => (project.outputStrategies ?? []).length

/**
 * A statement's own problems in the Outputs tab: its copy (`E_CAPABILITY_FILE`), its parent
 * (`E_CAPABILITY_EXTENDS`, `W_CAPABILITY_EXTENDS`) and the tricc-lang it names
 * (`W_CAPABILITY_LANG`), with tricc's messages (feature/20261227-output-messages.md).
 */
function StatementProblems({ issues }: { issues: Issue[] | undefined }) {
  if (!issues?.length) return null
  return (
    <ul className="tricc-capabilities__problems" data-testid="capability-problems">
      {issues.map((i, n) => (
        <li key={n} data-rule={i.rule} data-severity={i.severity}>
          {i.severity === 'error' ? 'Error: ' : 'Warning: '}
          {i.message}
        </li>
      ))}
    </ul>
  )
}
