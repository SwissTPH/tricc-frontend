import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  conceptCodeProblem,
  conceptCodeTaken,
  conceptReferences,
  cqlFieldText,
  cqlNames,
  referenceId,
  resolve,
  type ConceptKey,
  type ConceptMerge,
  type ConceptReference,
  type CqlFieldRef,
  type Project,
} from '@tricc/core'
import { useMutate, useOpenProject, useProjectSnapshot } from '../runtime/context.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { expressionNames, renderCqlLabels, type ExpressionName } from '../cql/names.js'

/**
 * Change a concept's code (feature/20261209-concept-code-change-and-aliases.md §3): the new
 * code, then every place using the concept with a checkbox. All picked renames the concept
 * everywhere; some picked splits them off to a copy with the new code. A code the dictionary
 * already has asks how to merge into that concept (§3, merge). One undo step.
 */
export function ChangeCodeDialog({
  conceptKey,
  onClose,
  onChanged,
}: {
  conceptKey: ConceptKey
  onClose: () => void
  /** After the change, with the concept key the picked places now use. */
  onChanged?: (key: ConceptKey) => void
}) {
  const project = useProjectSnapshot()
  const { document } = useOpenProject()
  const mutate = useMutate()
  const lang = project.languages.default
  const refs = useMemo(() => conceptReferences(project, conceptKey), [project, conceptKey])
  const groups = useMemo(() => groupReferences(project, refs, lang), [project, refs, lang])
  const names = useMemo(() => expressionNames(project, lang), [project, lang])
  const [to, setTo] = useState('')
  const [picked, setPicked] = useState<Set<string>>(() => new Set(refs.map(referenceId)))
  // A rename keeps the old code as a synonym by default (feature/20261205-concept-aliases.md §2).
  const [keepSynonym, setKeepSynonym] = useState(true)
  // Into an existing concept: how, picked under the code field. Cleared when the code changes.
  const [merge, setMerge] = useState<ConceptMerge | undefined>(undefined)
  const cardRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    cardRef.current?.querySelector<HTMLElement>('input')?.focus()
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const dialogs = window.document.querySelectorAll('[role="dialog"]')
      if (dialogs[dialogs.length - 1] !== cardRef.current) return
      event.preventDefault()
      event.stopImmediatePropagation()
      onClose()
    }
    window.document.addEventListener('keydown', onKey, true)
    return () => window.document.removeEventListener('keydown', onKey, true)
  }, [onClose])

  const code = to.trim()
  const taken = conceptCodeTaken(project, conceptKey, code)
  const problem = code ? conceptCodeProblem(project, conceptKey, code, Boolean(taken)) : undefined
  const everything = picked.size === refs.length
  const nothing = picked.size === 0 && refs.length > 0
  const error = !code
    ? undefined
    : (problem ??
      (nothing
        ? 'Pick at least one place, or all of them to rename.'
        : taken && !merge
          ? `Choose how to merge into ${code}, or change the code.`
          : undefined))

  const toggle = (ids: string[], on: boolean) => {
    const next = new Set(picked)
    for (const id of ids) {
      if (on) next.add(id)
      else next.delete(id)
    }
    setPicked(next)
  }

  const apply = () => {
    if (!code || error) return
    const chosen = refs.filter((r) => picked.has(referenceId(r)))
    // A change of its own on the undo stack, never merged with the edit before it.
    document.undo.breakGesture()
    mutate((tx) =>
      tx.changeConceptCode({
        key: conceptKey,
        to: code,
        refs: chosen,
        keepSynonym: everything && keepSynonym,
        ...(taken && merge ? { merge } : {}),
      }),
    )
    document.undo.breakGesture()
    onChanged?.({ system: conceptKey.system, code })
    onClose()
  }

  return createPortal(
    <div
      className="tricc-library-modal"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <div
        ref={cardRef}
        className="tricc-library-modal__card tricc-library-modal__card--wide tricc-change-code"
        role="dialog"
        aria-modal="true"
        aria-labelledby="change-code-title"
        data-testid="change-code-dialog"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="change-code-title">Change code of {conceptKey.code}</h2>
        <form
          className="tricc-form-grid"
          onSubmit={(e) => {
            e.preventDefault()
            apply()
          }}
        >
          <label htmlFor="change-code-to">New code</label>
          <Input
            id="change-code-to"
            data-testid="change-code-to"
            value={to}
            placeholder={conceptKey.code}
            onChange={(e) => {
              setTo(e.target.value)
              setMerge(undefined)
            }}
          />
          {taken ? (
            <div
              className="tricc-change-code__merge"
              role="group"
              aria-labelledby="change-code-merge-title"
              data-testid="change-code-merge"
            >
              <p id="change-code-merge-title">
                Concept code <strong>{code}</strong> exists
                {taken.display ? ` (${taken.display})` : ''}. How do you want to proceed?
              </p>
              <div className="tricc-change-code__merge-choices">
                <Button
                  variant={merge === 'replace' ? 'default' : 'outline'}
                  size="sm"
                  type="button"
                  aria-pressed={merge === 'replace'}
                  data-testid="change-code-merge-replace"
                  title={`${code} takes the display, texts, flavours and details of ${conceptKey.code}`}
                  onClick={() => setMerge('replace')}
                >
                  Replace concept details
                </Button>
                <Button
                  variant={merge === 'migrate' ? 'default' : 'outline'}
                  size="sm"
                  type="button"
                  aria-pressed={merge === 'migrate'}
                  data-testid="change-code-merge-migrate"
                  title={`${code} keeps its details; the flavours it lacks are copied from ${conceptKey.code}`}
                  onClick={() => setMerge('migrate')}
                >
                  Migrate usage to existing concept
                </Button>
              </div>
              <p className="tricc-concept__hint">
                The places picked then use {code}.{' '}
                {everything
                  ? `${conceptKey.code} is removed.`
                  : `The others keep ${conceptKey.code}.`}{' '}
                To stop, change the code or cancel.
              </p>
            </div>
          ) : (
            <p className="tricc-concept__hint">
              All places picked: the concept takes the new code everywhere. Some picked: a copy with
              the new code takes them, and the others keep {conceptKey.code}.
            </p>
          )}
        </form>

        {refs.length === 0 ? (
          <p data-testid="change-code-unused">Nothing uses this concept yet.</p>
        ) : (
          <>
            <div className="tricc-change-code__bar">
              <span>
                {picked.size} of {refs.length} places picked
              </span>
              <Button
                variant="outline"
                size="sm"
                type="button"
                data-testid="change-code-all"
                onClick={() => setPicked(new Set(refs.map(referenceId)))}
              >
                All
              </Button>
              <Button
                variant="outline"
                size="sm"
                type="button"
                data-testid="change-code-none"
                onClick={() => setPicked(new Set())}
              >
                None
              </Button>
            </div>
            <div className="tricc-change-code__list" data-testid="change-code-refs">
              {groups.map((group) => {
                const ids = group.rows.map((row) => row.id)
                const count = ids.filter((id) => picked.has(id)).length
                return (
                  <fieldset key={group.key} className="tricc-change-code__group">
                    <legend>
                      <label>
                        <GroupBox
                          testId={`change-code-group-${group.key}`}
                          checked={count === ids.length}
                          indeterminate={count > 0 && count < ids.length}
                          onChange={(on) => toggle(ids, on)}
                        />
                        {group.title}
                      </label>
                    </legend>
                    {group.rows.map((row) => (
                      <label key={row.id} className="tricc-change-code__row">
                        <input
                          type="checkbox"
                          data-testid={`change-code-ref-${row.id}`}
                          checked={picked.has(row.id)}
                          onChange={(e) => toggle([row.id], e.target.checked)}
                        />
                        <span>
                          {row.label}
                          {row.ref.kind === 'cql' && (
                            <CqlContext
                              text={row.text ?? ''}
                              from={row.ref.from}
                              to={row.ref.to}
                              names={names}
                            />
                          )}
                        </span>
                      </label>
                    ))}
                  </fieldset>
                )
              })}
            </div>
          </>
        )}

        {everything && (
          <label className="tricc-change-code__keep">
            <input
              type="checkbox"
              data-testid="change-code-keep-synonym"
              checked={keepSynonym}
              onChange={(e) => setKeepSynonym(e.target.checked)}
            />
            Keep the old code as a synonym (an alias &quot;Same as {conceptKey.code}&quot;)
          </label>
        )}
        {error && (
          <p className="tricc-import-note" data-testid="change-code-error">
            {error}
          </p>
        )}
        <div className="tricc-library-modal__actions">
          <Button
            size="sm"
            type="button"
            data-testid="change-code-apply"
            disabled={!code || Boolean(error)}
            onClick={apply}
          >
            {taken ? (everything ? 'Merge' : 'Move') : everything ? 'Rename' : 'Split'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            type="button"
            data-testid="change-code-cancel"
            onClick={onClose}
          >
            Cancel
          </Button>
        </div>
      </div>
    </div>,
    window.document.body,
  )
}

function GroupBox({
  checked,
  indeterminate,
  onChange,
  testId,
}: {
  checked: boolean
  indeterminate: boolean
  onChange: (on: boolean) => void
  testId: string
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate
  }, [indeterminate])
  return (
    <input
      ref={ref}
      type="checkbox"
      data-testid={testId}
      data-state={indeterminate ? 'indeterminate' : checked ? 'checked' : 'unchecked'}
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
  )
}

const AROUND = 20

/** About 40 characters of readable CQL around one use, the use itself marked. */
function CqlContext({
  text,
  from,
  to,
  names,
}: {
  text: string
  from: number
  to: number
  names: Map<string, ExpressionName>
}) {
  // The window never cuts a quoted name in two.
  let start = Math.max(0, from - AROUND)
  let end = Math.min(text.length, to + AROUND)
  for (const n of cqlNames(text)) {
    if (n.from < start && n.to > start) start = n.from
    if (n.from < end && n.to > end) end = n.to
  }
  const before = renderCqlLabels(text.slice(start, from), names)
  const use = renderCqlLabels(text.slice(from, to), names)
  const after = renderCqlLabels(text.slice(to, end), names)
  return (
    <code className="tricc-change-code__cql">
      {start > 0 ? '…' : ''}
      {before}
      <mark>{use}</mark>
      {after}
      {end < text.length ? '…' : ''}
    </code>
  )
}

interface Row {
  id: string
  ref: ConceptReference
  label: string
  /** The CQL field's text, for a CQL use. */
  text?: string
}

interface Group {
  key: string
  title: string
  rows: Row[]
}

/** The references grouped by activity, then interventions, tables and retrievals. */
function groupReferences(project: Project, refs: ConceptReference[], lang: string): Group[] {
  const groups = new Map<string, Group>()
  const add = (key: string, title: string, row: Row) => {
    let group = groups.get(key)
    if (!group) {
      group = { key, title, rows: [] }
      groups.set(key, group)
    }
    group.rows.push(row)
  }
  const activityTitle = (id: string) => resolve(project.activities[id]?.title, lang, lang) ?? id
  const nodeName = (activityId: string, nodeId: string) => {
    const node = project.activities[activityId]?.nodes[nodeId]
    return node?.name ?? resolve(node?.label, lang, lang) ?? nodeId
  }
  const ivTitle = (id: string) => {
    const iv = project.interventions.find((i) => i.id === id)
    return resolve(iv?.title, lang, lang) ?? id
  }
  for (const ref of refs) {
    const id = referenceId(ref)
    switch (ref.kind) {
      case 'node':
        add(`a-${ref.activityId}`, activityTitle(ref.activityId), {
          id,
          ref,
          label: `${nodeName(ref.activityId, ref.nodeId)}${ref.via === 'name' ? ' (by its name)' : ''}`,
        })
        break
      case 'option': {
        const option = project.activities[ref.activityId]?.nodes[ref.nodeId]?.options?.find(
          (o) => o.id === ref.optionId,
        )
        add(`a-${ref.activityId}`, activityTitle(ref.activityId), {
          id,
          ref,
          label: `${nodeName(ref.activityId, ref.nodeId)}, answer ${option?.name ?? ref.optionId}`,
        })
        break
      }
      case 'source':
        add(`a-${ref.activityId}`, activityTitle(ref.activityId), {
          id,
          ref,
          label: `${nodeName(ref.activityId, ref.nodeId)}, prefilled value read`,
        })
        break
      case 'value': {
        const what =
          ref.field === 'notAvailable' ? 'not available' : `value of ${ref.field.slice(5)}`
        if (ref.interventionId !== undefined)
          add('interventions', 'Interventions', {
            id,
            ref,
            label: `${ivTitle(ref.interventionId)}, ${what}`,
          })
        else
          add(`a-${ref.activityId}`, activityTitle(ref.activityId!), {
            id,
            ref,
            label: `${nodeName(ref.activityId!, ref.nodeId!)}, ${what}`,
          })
        break
      }
      case 'cql': {
        const w = ref.where
        const row = { id, ref, label: cqlPlace(project, w), text: cqlFieldText(project, w) ?? '' }
        if (w.interventionId !== undefined)
          add('interventions', 'Interventions', {
            ...row,
            label: `${ivTitle(w.interventionId)}, applicability`,
          })
        else add(`a-${w.activityId}`, activityTitle(w.activityId!), row)
        break
      }
      case 'table': {
        const table = project.decisionTables?.[ref.tableId]
        add('tables', 'Decision tables', {
          id,
          ref,
          label: `${table?.title ?? ref.tableId}, column ${ref.column}`,
        })
        break
      }
      case 'retrieval':
        add('retrievals', 'Retrievals', { id, ref, label: `${ref.code} reads it` })
        break
    }
  }
  return [...groups.values()]
}

const FIELD_LABELS: Record<string, string> = {
  relevance: 'condition',
  calculate: 'calculation',
  expression: 'expression',
  constraint: 'constraint',
  default: 'default',
  condition: 'condition',
  reference: 'reference',
  applicability: 'applicability',
  value: 'link condition',
}

function cqlPlace(project: Project, w: CqlFieldRef): string {
  const field = w.field.startsWith('args.')
    ? `argument ${w.field.slice(5)}`
    : w.field.startsWith('options.')
      ? `answer ${w.field.slice(8)} condition`
      : (FIELD_LABELS[w.field] ?? w.field)
  if (w.nodeId !== undefined) {
    const node = project.activities[w.activityId!]?.nodes[w.nodeId]
    return `${node?.name ?? w.nodeId}, ${field}`
  }
  if (w.edgeId !== undefined) {
    const activity = project.activities[w.activityId!]
    const edge = activity?.edges[w.edgeId]
    const source = edge ? (activity?.nodes[edge.source]?.name ?? edge.source) : w.edgeId
    return `link from ${source}, ${field}`
  }
  return `activity ${field}`
}
