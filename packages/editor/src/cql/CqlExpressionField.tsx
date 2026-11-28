import { useMemo, useRef, useState } from 'react'
import { effectiveParams, expressionTableIssues, paramLabel, retrieveCodeSystem } from '@tricc/core'
import { TableAssist, tableCallText } from './TableAssist.js'
import { useProjectSnapshot } from '../runtime/context.js'
import { expressionNames, truncateLabel, type ExpressionName } from './names.js'
import { presentCql, type CqlDiagnostic } from './present.js'
import { useLang, type LangModule } from './lang.js'
import { Button } from '../components/ui/button.js'
import { Textarea } from '../components/ui/textarea.js'

/**
 * An expression the author already wrote in CQL.
 *
 * The textarea is the stored text. The line under it shows a concept or question label
 * in place of a code, with a tooltip and an About action. Nothing here rewrites the expression.
 */
export function CqlExpressionField({
  id,
  testId,
  label,
  value,
  readOnly,
  rows = 3,
  activityId,
  onReveal,
  onChange,
}: {
  id: string
  testId: string
  label: string
  value: string
  readOnly: boolean
  rows?: number
  /** Names in this activity win when the same code is used in several places. */
  activityId?: string
  /** Open the question a name points at. */
  onReveal?: (activityId: string, nodeId: string) => void
  onChange: (value: string) => void
}) {
  const project = useProjectSnapshot()
  const lang = project.languages.default
  const names = useMemo(
    () => expressionNames(project, lang, activityId),
    [project, lang, activityId],
  )
  const { tokens, diagnostics: quick } = presentCql(value)
  const parser = useLang()
  const diagnostics = useMemo(() => lint(value, quick, parser), [value, quick, parser])
  const params = useMemo(
    () => (activityId ? effectiveParams(project, activityId) : []),
    [project, activityId],
  )
  const retrievals = useMemo(() => {
    const cs = retrieveCodeSystem(project)
    return (cs?.conceptOrder ?? []).map((code) => ({
      code,
      label: cs!.concepts[code]?.display ?? code,
    }))
  }, [project])
  const [openIndex, setOpenIndex] = useState<number | null>(null)
  const [cursor, setCursor] = useState<number | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const tables = Object.values(project.decisionTables ?? {}).sort((a, b) =>
    a.id.localeCompare(b.id),
  )
  const tableIssues = useMemo(() => expressionTableIssues(project, value), [project, value])
  const insert = (text: string) => {
    const sep = value === '' || /\s$/.test(value) ? '' : ' '
    onChange(`${value}${sep}${text}`)
  }
  const track = (el: HTMLTextAreaElement) =>
    setCursor(el.selectionStart === el.selectionEnd ? el.selectionStart : null)
  /** Replace `[from, cursor)` by `text` and put the cursor after it. */
  const complete = (from: number, text: string) => {
    const at = cursor ?? value.length
    onChange(value.slice(0, from) + text + value.slice(at))
    const next = from + text.length
    setCursor(next)
    requestAnimationFrame(() => {
      inputRef.current?.focus()
      inputRef.current?.setSelectionRange(next, next)
    })
  }

  return (
    <div className="tricc-cql">
      <label htmlFor={id}>{label}</label>
      <Textarea
        size="sm"
        id={id}
        rows={rows}
        className="tricc-cql__input"
        data-testid={testId}
        value={value}
        readOnly={readOnly}
        disabled={readOnly}
        spellCheck={false}
        ref={inputRef}
        onChange={(e) => {
          onChange(e.target.value)
          track(e.target)
        }}
        onSelect={(e) => track(e.currentTarget)}
        onBlur={() => setCursor(null)}
      />
      {!readOnly && (
        <TableAssist
          project={project}
          text={value}
          cursor={cursor}
          testId={testId}
          onComplete={complete}
        />
      )}
      {tables.length > 0 && !readOnly && (
        <select
          className="tricc-cql__insert"
          aria-label="Insert a decision table"
          data-testid={`${testId}-insert-table`}
          value=""
          onChange={(e) => {
            const table = tables.find((t) => t.id === e.target.value)
            if (table) insert(tableCallText(table))
          }}
        >
          <option value="">Insert a table…</option>
          {tables.map((t) => (
            <option key={t.id} value={t.id}>
              {t.title ? `${t.title} (${t.id})` : t.id}
            </option>
          ))}
        </select>
      )}
      {params.length > 0 && !readOnly && (
        <select
          className="tricc-cql__insert"
          aria-label="Insert a setting"
          data-testid={`${testId}-insert-param`}
          value=""
          onChange={(e) => {
            if (!e.target.value) return
            insert(`{{${e.target.value}}}`)
          }}
        >
          <option value="">Insert a setting…</option>
          <optgroup label="Parameters">
            {params.map((p) => (
              <option key={p.name} value={p.name}>
                {paramLabel(project, p.declaredIn, p.param)}
              </option>
            ))}
          </optgroup>
        </select>
      )}
      {retrievals.length > 0 && !readOnly && (
        <select
          className="tricc-cql__insert"
          aria-label="Insert a retrieval"
          data-testid={`${testId}-insert-retrieval`}
          value=""
          onChange={(e) => {
            if (e.target.value) insert(`"${e.target.value}"`)
          }}
        >
          <option value="">Insert a retrieval…</option>
          {retrievals.map((r) => (
            <option key={r.code} value={r.code}>
              {r.label} ({r.code})
            </option>
          ))}
        </select>
      )}
      {tokens.length > 0 && (
        <p className="tricc-cql__read" data-testid={`${testId}-display`}>
          {tokens.map((token, index) => {
            if (token.kind === 'name' && token.label) {
              return (
                <NameChip
                  key={index}
                  testId={testId}
                  index={index}
                  code={token.label}
                  info={names.get(token.label)}
                  open={openIndex === index}
                  onToggle={() => setOpenIndex((current) => (current === index ? null : index))}
                  onReveal={onReveal}
                />
              )
            }
            if (token.kind === 'param') {
              const p = params.find((e) => e.name === token.label)
              const shown = p ? paramLabel(project, p.declaredIn, p.param) : token.label!
              return (
                <span
                  key={index}
                  className={
                    p
                      ? 'tricc-cql__name tricc-cql__param'
                      : 'tricc-cql__name tricc-cql__name--unknown'
                  }
                  data-testid={`${testId}-param-${index}`}
                  data-param={token.label}
                  title={
                    p
                      ? `Setting ${shown} — {{${token.label}}}, set where the page is used`
                      : `{{${token.label}}} — this page has no such setting`
                  }
                >
                  {shown}
                </span>
              )
            }
            if (token.kind === 'text') return <span key={index}>{token.text}</span>
            return (
              <span key={index} className={`tricc-cql__${token.kind}`}>
                {token.text}
              </span>
            )
          })}
        </p>
      )}
      {(diagnostics.length > 0 || tableIssues.length > 0) && (
        <ul className="tricc-cql__lint" data-testid={`${testId}-lint`}>
          {diagnostics.map((d) => (
            <li key={d.message} data-severity={d.severity}>
              {d.message}
            </li>
          ))}
          {tableIssues.map((i) => (
            <li key={`${i.rule}-${i.message}`} data-severity={i.severity} data-rule={i.rule}>
              {i.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/**
 * The field's messages: the shared parser's once it is loaded (the build's own rules), the fast
 * tokenizer's until then. A plain syntax error keeps the tokenizer's wording when it has one
 * ("missing its closing quote"); a construct outside the profile uses `errors.json`.
 */
function lint(
  value: string,
  quick: CqlDiagnostic[],
  lang: LangModule | undefined,
): CqlDiagnostic[] {
  if (!lang || value.trim() === '') return quick
  const [error] = lang.parseCql(value).errors
  if (!error) return []
  if (error.code === 'E_CQL_SYNTAX' && quick.length > 0) return quick
  const where = value.includes('\n')
    ? `line ${error.line}, column ${error.column + 1}`
    : `column ${error.column + 1}`
  return [{ severity: 'error', message: `${error.message} (${where})` }]
}

function NameChip({
  testId,
  index,
  code,
  info,
  open,
  onToggle,
  onReveal,
}: {
  testId: string
  index: number
  code: string
  info: ExpressionName | undefined
  open: boolean
  onToggle: () => void
  onReveal?: (activityId: string, nodeId: string) => void
}) {
  const named = !!info && info.label !== code
  const shown = named ? truncateLabel(info.label) : code
  const tip = nameTip(code, info)
  const canShow = !!(info?.activityId && info.nodeId && onReveal)

  return (
    <span className={named ? 'tricc-cql__name' : 'tricc-cql__name tricc-cql__name--unknown'}>
      <span data-testid={`${testId}-term-${index}`} data-code={code} title={tip}>
        {shown}
      </span>
      <button
        type="button"
        className="tricc-cql__about"
        aria-expanded={open}
        aria-label={`About ${shown}`}
        title={tip}
        data-testid={`${testId}-about-${index}`}
        onClick={onToggle}
      >
        i
      </button>
      {open && (
        <span className="tricc-cql__card" role="note" data-testid={`${testId}-card-${index}`}>
          <strong>{info?.label ?? code}</strong>
          <span>{code}</span>
          {info?.definition && <span>{info.definition}</span>}
          {info?.system && <span>{info.system}</span>}
          {info?.source === 'retrieval' && <span>Read before the consultation</span>}
          {info?.activityTitle && <span>Question in {info.activityTitle}</span>}
          {!info && <span>This name has no concept label in the project.</span>}
          {canShow && (
            <Button
              variant="outline"
              size="sm"
              type="button"
              data-testid={`${testId}-show-${index}`}
              onClick={() => onReveal!(info!.activityId!, info!.nodeId!)}
            >
              Show question
            </Button>
          )}
        </span>
      )}
    </span>
  )
}

function nameTip(code: string, info: ExpressionName | undefined): string {
  if (info && info.label !== code) return `${info.label} — ${code}`
  if (info?.activityTitle) return `${code} — question in ${info.activityTitle}`
  return `${code} — no concept label in this project`
}
