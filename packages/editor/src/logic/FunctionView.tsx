import { useMemo, useState } from 'react'
import {
  bareCodeIsEnough,
  calculateCodeSystem,
  callersOf,
  conceptRefSystem,
  conceptRefText,
  findFunction,
  FUNCTION_TYPES,
  functionUsage,
  libraryEntries,
  parseConceptRef,
  planFunctionSave,
  projectFunctions,
  projectLibraries,
  projectRetrievals,
  replaceEntry,
  retrieveCodeSystem,
  validateFunctions,
  type FunctionParam,
  type Project,
  type ProjectFunction,
  isRetrievalCode,
} from '@tricc/core'
import { useCanWrite, useMutate, useProjectSnapshot } from '../runtime/context.js'
import { CqlExpressionField } from '../cql/CqlExpressionField.js'
import { Typeahead, type TypeaheadOption } from '../components/Typeahead.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { SimpleSelect } from '../components/ui/select.js'
import { errorMessage } from '../lib/error-message.js'

/**
 * A function of the logic library (feature/20261201-calculate-functions.md §3): name, label,
 * return type, parameters with their fallback concept and allowed retrievals, the formula in
 * the CQL editor, and where it is called. Save writes the `define function` and its tags into
 * the library it lives in (the logic library for a new one), and its label into the calculate
 * dictionary.
 */
export function FunctionView({
  code,
  onSaved,
  onDeleted,
  onOpenFunction,
  onOpenNode,
}: {
  /** The function shown; undefined: a new one. */
  code?: string
  /** After Save, with the saved code (it may have changed). */
  onSaved?: (code: string) => void
  onDeleted?: () => void
  onOpenFunction?: (code: string) => void
  onOpenNode?: (activityId: string, nodeId: string) => void
}) {
  const project = useProjectSnapshot()
  const canWrite = useCanWrite()
  const mutate = useMutate()
  const functions = useMemo(() => projectFunctions(project), [project])
  const fn = code ? findFunction(functions, code) : undefined
  const brokenLibrary = fn?.library
    ? projectLibraries(project).find((l) => l.key === fn.library)?.error
    : undefined
  // A function whose library does not scan, or a define that cannot be read: text only.
  const unreadable = code && !fn ? libraryEntries(project).find((e) => e.code === code) : undefined
  const [draft, setDraft] = useState<Draft>(() => toDraft(project, fn))
  const [error, setError] = useState<string | undefined>(undefined)
  const readOnly = !canWrite || !!brokenLibrary

  const original = useMemo(() => toDraft(project, fn), [project, fn])
  const dirty = JSON.stringify(draft) !== JSON.stringify(original)

  const issues = useMemo(() => draftIssues(project, draft, fn), [project, draft, fn])
  const blocking = issues.filter((i) => i.severity === 'error' && i.rule.startsWith('draft.'))
  const usage = useMemo(() => (fn ? functionUsage(project, fn.code) : []), [project, fn])
  const conceptOptions = useMemo(() => fallbackOptions(project), [project])
  const retrievalOptions = useMemo(() => retrievalChoices(project), [project])
  const excluded = useMemo(
    () => (fn ? [fn.code, ...callersOf(functions, fn.code)] : [draft.code]),
    [functions, fn, draft.code],
  )

  if (unreadable) {
    return (
      <section className="tricc-logic tricc-function" data-testid="function-view">
        <header className="tricc-editor__header">
          <h1>{code}</h1>
        </header>
        <p className="tricc-nav__note" data-testid="function-unreadable">
          {unreadable.error ?? 'This library cannot be read.'} It is shown as written and is not
          changed until the library is fixed (Open as text).
        </p>
        <pre className="tricc-logic__text">{unreadable.text}</pre>
      </section>
    )
  }

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))
  const setParam = (i: number, patch: Partial<FunctionParam>) =>
    setDraft((d) => ({
      ...d,
      params: d.params.map((p, k) => {
        if (k !== i) return p
        const next: FunctionParam = { ...p, ...patch }
        if (!next.fallback) delete next.fallback
        if (!next.fallback || !next.fallbackSystem) delete next.fallbackSystem
        if (!next.retrievals?.length) delete next.retrievals
        return next
      }),
    }))

  const save = () => {
    setError(undefined)
    try {
      const plan = planFunctionSave(
        project,
        {
          code: draft.code.trim(),
          label: draft.label,
          params: draft.params.map((p) => ({ ...p, name: p.name.trim() })),
          returns: draft.returns,
          body: draft.body,
          tags: fn?.tags ?? {},
        },
        { ...(fn?.library ? { library: fn.library } : {}), ...(fn ? { previous: fn.code } : {}) },
      )
      mutate((tx) => tx.saveFunction(plan))
      onSaved?.(plan.code)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  const remove = () => {
    if (!fn) return
    if (!window.confirm(`Delete the function ${fn.code}? Calls to it will show an error.`)) return
    mutate((tx) => {
      if (fn.library) tx.removeLibraryEntry(fn.library, fn.code, 'function')
    })
    onDeleted?.()
  }

  return (
    <section
      className="tricc-logic tricc-function"
      data-testid="function-view"
      aria-labelledby="function-heading"
    >
      <header className="tricc-editor__header">
        <h1 id="function-heading">
          {fn ? `Function ${fn.code}` : 'New function'}
          {fn?.library && (
            <span className="tricc-function__library" data-testid="function-library">
              {' '}
              — {fn.library}
            </span>
          )}
        </h1>
        {!readOnly && (
          <span className="tricc-function__actions">
            <Button
              size="sm"
              type="button"
              data-testid="function-save"
              disabled={!dirty || blocking.length > 0}
              title={blocking[0]?.message}
              onClick={save}
            >
              Save
            </Button>
            {fn && (
              <Button
                variant="outline"
                size="sm"
                type="button"
                data-testid="function-delete"
                disabled={!fn.library}
                onClick={remove}
              >
                Delete
              </Button>
            )}
          </span>
        )}
      </header>
      {brokenLibrary && (
        <p className="tricc-nav__note" data-testid="function-library-error">
          The library {fn!.library} cannot be read ({brokenLibrary}). Fix it as text first.
        </p>
      )}
      {fn?.sources.includes('dictionary') && fn.sources.length === 1 && (
        <p className="tricc-nav__note" data-testid="function-from-dictionary">
          This function is described in the calculate dictionary by another tool. Saving moves it
          into the logic library.
        </p>
      )}
      {error && (
        <p className="tricc-function__error" role="alert" data-testid="function-error">
          {error}
        </p>
      )}

      <div className="tricc-function__grid">
        <label htmlFor="function-code">Name</label>
        <Input
          id="function-code"
          size="sm"
          data-testid="function-code"
          value={draft.code}
          disabled={readOnly}
          placeholder="IsAdult"
          onChange={(e) => set({ code: e.target.value })}
        />
        <label htmlFor="function-label">Label</label>
        <Input
          id="function-label"
          size="sm"
          data-testid="function-label"
          value={draft.label}
          disabled={readOnly}
          placeholder="is adult"
          onChange={(e) => set({ label: e.target.value })}
        />
        <label htmlFor="function-returns">Returns</label>
        <SimpleSelect
          id="function-returns"
          testId="function-returns"
          size="sm"
          value={draft.returns}
          disabled={readOnly}
          onValueChange={(v) => set({ returns: v })}
          options={typeOptions(draft.returns)}
        />
      </div>

      <h2>Parameters</h2>
      <table className="tricc-function__params" data-testid="function-params">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Type</th>
            <th scope="col">If not given, use the latest value of</th>
            <th scope="col">Else read it from</th>
            <th scope="col">
              <span className="tricc-visually-hidden">Remove</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {draft.params.map((p, i) => (
            <tr key={i} data-testid={`function-param-${i}`}>
              <td>
                <Input
                  size="sm"
                  aria-label={`Parameter ${i + 1} name`}
                  data-testid={`function-param-${i}-name`}
                  value={p.name}
                  disabled={readOnly}
                  onChange={(e) => setParam(i, { name: e.target.value })}
                />
              </td>
              <td>
                <SimpleSelect
                  testId={`function-param-${i}-type`}
                  ariaLabel={`Parameter ${i + 1} type`}
                  size="sm"
                  value={p.type}
                  disabled={readOnly}
                  onValueChange={(v) => setParam(i, { type: v })}
                  options={typeOptions(p.type)}
                />
              </td>
              <td>
                {p.fallback ? (
                  <span
                    className="tricc-function__chip"
                    data-testid={`function-param-${i}-fallback`}
                  >
                    {conceptOptions.find((o) => o.id === fallbackId(project, p))?.label ??
                      p.fallback}{' '}
                    <code>
                      {p.fallbackSystem ? `${p.fallbackSystem}|${p.fallback}` : p.fallback}
                    </code>
                    {!readOnly && (
                      <button
                        type="button"
                        className="tricc-function__x"
                        aria-label={`Clear the fallback of ${p.name}`}
                        data-testid={`function-param-${i}-fallback-clear`}
                        onClick={() =>
                          setParam(i, { fallback: undefined, fallbackSystem: undefined })
                        }
                      >
                        ×
                      </button>
                    )}
                  </span>
                ) : (
                  <Typeahead
                    label={`Fallback concept of ${p.name || `parameter ${i + 1}`}`}
                    testId={`function-param-${i}-fallback-pick`}
                    options={conceptOptions}
                    disabled={readOnly}
                    placeholder="No fallback"
                    emptyMessage="No concept or question has that name."
                    onSelect={(id) =>
                      setParam(i, { fallbackSystem: undefined, ...fallbackOf(project, id) })
                    }
                  />
                )}
              </td>
              <td>
                <span className="tricc-function__chips">
                  {(p.retrievals ?? []).map((r) => (
                    <span
                      key={r}
                      className="tricc-function__chip"
                      data-testid={`function-param-${i}-retrieval-${r}`}
                    >
                      {retrievalOptions.find((o) => o.id === r)?.label ?? r} <code>{r}</code>
                      {!readOnly && (
                        <button
                          type="button"
                          className="tricc-function__x"
                          aria-label={`Remove ${r} from ${p.name}`}
                          onClick={() =>
                            setParam(i, { retrievals: (p.retrievals ?? []).filter((x) => x !== r) })
                          }
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </span>
                {!readOnly && (
                  <Typeahead
                    label={`Retrievals of ${p.name || `parameter ${i + 1}`}`}
                    testId={`function-param-${i}-retrieval-pick`}
                    options={retrievalOptions.filter((o) => !p.retrievals?.includes(o.id))}
                    placeholder="Add a retrieval"
                    emptyMessage="No retrieval matches."
                    exhaustedMessage="Every retrieval is listed."
                    onSelect={(id) => setParam(i, { retrievals: [...(p.retrievals ?? []), id] })}
                  />
                )}
              </td>
              <td>
                {!readOnly && (
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    aria-label={`Remove parameter ${p.name || i + 1}`}
                    data-testid={`function-param-${i}-remove`}
                    onClick={() => set({ params: draft.params.filter((_, k) => k !== i) })}
                  >
                    Remove
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!readOnly && (
        <Button
          variant="outline"
          size="sm"
          type="button"
          data-testid="function-param-add"
          onClick={() =>
            set({
              params: [...draft.params, { name: nextParamName(draft.params), type: 'Decimal' }],
            })
          }
        >
          + Parameter
        </Button>
      )}

      <CqlExpressionField
        id="function-body"
        testId="function-body"
        label="Formula"
        value={draft.body}
        readOnly={readOnly}
        rows={4}
        bodyParams={draft.params.filter((p) => p.name.trim())}
        excludeFunctions={excluded}
        extraIssues={issues}
        onChange={(body) => set({ body })}
      />

      <h2>Called in</h2>
      {usage.length === 0 ? (
        <p className="tricc-nav__hint" data-testid="function-called-none">
          {fn ? 'No expression calls this function yet.' : 'Save the function, then call it.'}
        </p>
      ) : (
        <ul className="tricc-function__usage" data-testid="function-called">
          {usage.map((u, i) => (
            <li key={i}>
              {u.inFunction ? (
                <button
                  type="button"
                  className="tricc-chip"
                  data-testid={`function-called-function-${u.inFunction}`}
                  onClick={() => onOpenFunction?.(u.inFunction!)}
                >
                  Function {u.inFunction}
                </button>
              ) : u.site?.activityId && u.site.nodeId ? (
                <button
                  type="button"
                  className="tricc-chip"
                  data-testid={`function-called-node-${u.site.nodeId}`}
                  onClick={() => onOpenNode?.(u.site!.activityId!, u.site!.nodeId!)}
                >
                  {nodeLabel(project, u.site.activityId, u.site.nodeId)} · {u.site.field}
                </button>
              ) : (
                <span>
                  {u.site?.interventionId ?? u.site?.activityId} · {u.site?.field}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

interface Draft {
  code: string
  label: string
  returns: string
  params: FunctionParam[]
  body: string
}

function toDraft(project: Project, fn: ProjectFunction | undefined): Draft {
  if (!fn) return { code: '', label: '', returns: 'Boolean', params: [], body: '' }
  const concept = calculateCodeSystem(project)?.concepts[fn.code]
  return {
    code: fn.code,
    label: concept?.display ?? '',
    returns: fn.returns,
    params: fn.params.map((p) => ({ ...p })),
    body: fn.body,
  }
}

const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/**
 * Problems of the draft: its own (`draft.*`, they block Save) and the project checks run on the
 * project as it would be saved, for this function.
 */
function draftIssues(project: Project, draft: Draft, fn: ProjectFunction | undefined) {
  const out: { rule: string; severity: 'error' | 'warning'; message: string }[] = []
  const code = draft.code.trim()
  if (!NAME.test(code)) {
    out.push({
      rule: 'draft.name',
      severity: 'error',
      message: 'The name is a word of letters, digits and _ that starts with a letter (IsAdult).',
    })
    return out
  }
  const other = findFunction(projectFunctions(project), code)
  if (other && other.code !== fn?.code) {
    out.push({
      rule: 'draft.name-taken',
      severity: 'error',
      message: `There is already a function ${other.code}. Pick another name.`,
    })
  }
  const names = draft.params.map((p) => p.name.trim())
  names.forEach((n, i) => {
    if (!NAME.test(n)) {
      out.push({
        rule: 'draft.param-name',
        severity: 'error',
        message: `Parameter ${i + 1} needs a name of letters, digits and _.`,
      })
    } else if (names.findIndex((m) => m.toLowerCase() === n.toLowerCase()) !== i) {
      out.push({
        rule: 'draft.param-twice',
        severity: 'error',
        message: `Two parameters are named ${n}. Each needs its own name.`,
      })
    }
  })
  if (out.length) return out
  // The project as it would be after Save, checked for this function only.
  try {
    const plan = planFunctionSave(
      project,
      { ...draft, code, tags: fn?.tags ?? {} },
      { ...(fn?.library ? { library: fn.library } : {}), ...(fn ? { previous: fn.code } : {}) },
    )
    const libraries = { ...project.libraries }
    libraries[plan.library] = replaceEntry(
      plan.library,
      libraries[plan.library] ?? '',
      plan.previous ?? plan.code,
      plan.text,
      'function',
    )
    const after: Project = { ...project, libraries }
    for (const i of validateFunctions(after)) {
      if (i.location.functionCode !== plan.code || i.rule === 'E_CQL_SYNTAX') continue
      out.push({
        rule: i.rule,
        severity: i.severity === 'error' ? 'error' : 'warning',
        message: i.message,
      })
    }
  } catch {
    // The library does not scan: the page is read-only and says so.
  }
  return out
}

function typeOptions(current: string) {
  const all: string[] = [...FUNCTION_TYPES]
  if (current && !all.includes(current)) all.unshift(current)
  return all.map((t) => ({ value: t, label: t }))
}

function nextParamName(params: FunctionParam[]): string {
  for (let i = 1; ; i++) {
    const name = `p${i}`
    if (!params.some((p) => p.name === name)) return name
  }
}

/** A fallback is a concept code or the name of a question or calculation (engine §2.3). */
/**
 * The concepts and named nodes a parameter may fall back to. A concept's id is
 * `system|code`, a node's its name; `fallbackOf` turns the id into what the tag holds.
 */
function fallbackOptions(project: Project): TypeaheadOption[] {
  const skip = retrieveCodeSystem(project)
  const seen = new Set<string>()
  const out: TypeaheadOption[] = []
  for (const cs of Object.values(project.codeSystems)) {
    if (cs === skip) continue
    for (const code of cs.conceptOrder) {
      // `#code`: a retrieval's label, not a value to fall back to.
      if (isRetrievalCode(code)) continue
      seen.add(code)
      out.push({
        id: `${cs.url}|${code}`,
        label: cs.concepts[code]?.display ?? code,
        hint: conceptRefText(project, { system: cs.url, code }),
      })
    }
  }
  for (const a of Object.values(project.activities)) {
    for (const n of Object.values(a.nodes)) {
      if (!n.name || seen.has(n.name)) continue
      seen.add(n.name)
      out.push({ id: n.name, label: n.name, hint: n.type })
    }
  }
  return out
}

/**
 * A picked fallback: the code, and its dictionary only when the code alone could name another
 * concept (not in the default or calculate dictionary, or in more than one dictionary).
 */
function fallbackOf(
  project: Project,
  id: string,
): Pick<FunctionParam, 'fallback' | 'fallbackSystem'> {
  const ref = parseConceptRef(id)
  if (!ref.system || bareCodeIsEnough(project, ref.system, ref.code)) return { fallback: ref.code }
  return { fallback: ref.code, fallbackSystem: ref.system }
}

/** The option id of a parameter's fallback. */
function fallbackId(project: Project, p: FunctionParam): string | undefined {
  if (!p.fallback) return undefined
  const cs = conceptRefSystem(project, {
    ...(p.fallbackSystem ? { system: p.fallbackSystem } : {}),
    code: p.fallback,
  })
  return cs?.concepts[p.fallback] ? `${cs.url}|${p.fallback}` : p.fallback
}

function retrievalChoices(project: Project): TypeaheadOption[] {
  return projectRetrievals(project).map((r) => ({
    id: r.code,
    label: r.label ?? r.code,
    hint: r.code,
  }))
}

function nodeLabel(project: Project, activityId: string, nodeId: string): string {
  const node = project.activities[activityId]?.nodes[nodeId]
  return node?.name ?? nodeId
}
