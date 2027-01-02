import { useMemo, useState } from 'react'
import {
  effectiveParams,
  expressionFunctionIssues,
  expressionTableIssues,
  isBlock,
  paramLabel,
  projectRetrievals,
} from '@tricc/core'
import { useProjectSnapshot } from '../runtime/context.js'
import { expressionNames } from './names.js'
import { presentCql } from './present.js'
import { useLang } from './lang.js'
import { lintCql } from './lint.js'
import { readableCql } from './readable.js'
import { CqlReadable } from './CqlReadable.js'
import { CqlEditor, EditorButton, type CqlEditorContext } from './CqlEditor.js'
import { CqlDialog } from './CqlDialog.js'
import { callableFunctions } from './project-functions.js'

/**
 * An expression written in CQL (feature/20261128-cql-editor-and-readable-view.md).
 *
 * Shows the readable version, folded to three lines past five, with Show all (the large window)
 * and Edit. Editing opens the two-sided editor in place; Open large moves it to the window.
 * The stored text is never rewritten.
 */
export function CqlExpressionField({
  id,
  testId,
  label,
  value,
  readOnly,
  rows = 3,
  hideLabel,
  activityId,
  onReveal,
  bodyParams,
  excludeFunctions,
  extraIssues,
  onChange,
  presenceField,
}: {
  id: string
  testId: string
  label: string
  value: string
  readOnly: boolean
  rows?: number
  /** Read-only places that already name the expression (a summary row). */
  hideLabel?: boolean
  /** Names in this activity win when the same code is used in several places. */
  activityId?: string
  /** Open the question a name points at. */
  onReveal?: (activityId: string, nodeId: string) => void
  /** A function body: its parameters, offered in completion and Insert. */
  bodyParams?: { name: string; type: string }[]
  /** Project functions not offered here: in a function body, itself and those that call it. */
  excludeFunctions?: string[]
  /** Problems the caller found (a function page checks its draft), listed under the field. */
  extraIssues?: { rule: string; severity: string; message: string }[]
  onChange: (value: string) => void
  /** Live presence: the expression's stable key, `<activityId>/<nodeId>/<property>`. */
  presenceField?: string
}) {
  const project = useProjectSnapshot()
  const lang = project.languages.default
  const names = useMemo(
    () => expressionNames(project, lang, activityId),
    [project, lang, activityId],
  )
  const parser = useLang()
  const marks = useMemo(
    () => lintCql(value, presentCql(value).diagnostics, parser),
    [value, parser],
  )
  const effective = useMemo(
    () => (activityId ? effectiveParams(project, activityId) : []),
    [project, activityId],
  )
  const params = useMemo(
    () =>
      effective.map((p) => ({ name: p.name, label: paramLabel(project, p.declaredIn, p.param) })),
    [project, effective],
  )
  const retrievals = useMemo(() => {
    return projectRetrievals(project).map((r) => ({ code: r.code, label: r.label ?? r.code }))
  }, [project])
  const tables = useMemo(
    () => Object.values(project.decisionTables ?? {}).sort((a, b) => a.id.localeCompare(b.id)),
    [project],
  )
  const functions = useMemo(
    () => callableFunctions(project, excludeFunctions),
    [project, excludeFunctions],
  )
  const readable = useMemo(
    () =>
      readableCql(value, {
        names,
        paramLabel: (name) => params.find((p) => p.name === name)?.label,
        tables: project.decisionTables,
        aliases: project.aliases,
        functions,
      }),
    [value, names, params, project, functions],
  )
  const tableIssues = useMemo(
    () => [
      ...expressionTableIssues(project, value),
      ...expressionFunctionIssues(project, value),
      ...(extraIssues ?? []),
    ],
    [project, value, extraIssues],
  )
  const activity = activityId ? project.activities[activityId] : undefined
  const ctx: CqlEditorContext = useMemo(
    () => ({
      project,
      names,
      params,
      retrievals,
      tables,
      inBlock: activity ? isBlock(activity) : false,
      activityId,
      onReveal,
      bodyParams,
      excludeFunctions,
      functions,
    }),
    [
      project,
      names,
      params,
      retrievals,
      tables,
      activity,
      activityId,
      onReveal,
      bodyParams,
      excludeFunctions,
      functions,
    ],
  )

  // Nothing to read in an empty editable field: open the editor straight away.
  const [editing, setEditing] = useState(() => !readOnly && value === '')
  const [dialog, setDialog] = useState<'read' | 'edit' | null>(null)
  const inline = editing && !readOnly && dialog === null

  return (
    <div className="tricc-cql" data-editing={inline || undefined}>
      <div className="tricc-cql__head" hidden={hideLabel && readOnly}>
        <label htmlFor={inline ? id : undefined} id={`${id}-label`}>
          {label}
        </label>
        {!inline && !readOnly && (
          <EditorButton testId={`${testId}-edit`} label="Edit" onClick={() => setEditing(true)} />
        )}
      </div>
      {inline ? (
        <CqlEditor
          id={id}
          testId={testId}
          value={value}
          readOnly={false}
          rows={rows}
          mode="edit"
          readable={readable}
          marks={marks}
          issues={tableIssues}
          ctx={ctx}
          onChange={onChange}
          onCancel={() => setEditing(false)}
          presenceField={presenceField}
          actions={
            <>
              <EditorButton
                testId={`${testId}-open-dialog`}
                label="Open large"
                icon="open_in_new"
                onClick={() => setDialog('edit')}
              />
              <EditorButton
                testId={`${testId}-done`}
                label="Done"
                icon="check"
                onClick={() => setEditing(false)}
              />
            </>
          }
        />
      ) : (
        <CqlReadable
          readable={readable}
          testId={testId}
          names={names}
          functions={functions}
          tables={project.decisionTables}
          onReveal={onReveal}
          clamp
          onShowAll={() => setDialog('read')}
          onActivate={readOnly ? undefined : () => setEditing(true)}
        />
      )}
      {/* While the editor is open its problems are shown in it, at the line they are on. */}
      {!inline && (marks.length > 0 || tableIssues.length > 0) && (
        <ul className="tricc-cql__lint" data-testid={`${testId}-lint`}>
          {marks.map((d) => (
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
      {dialog && (
        <CqlDialog
          id={id}
          label={label}
          testId={testId}
          value={value}
          readOnly={readOnly}
          rows={rows}
          mode={dialog}
          onMode={setDialog}
          readable={readable}
          marks={marks}
          issues={tableIssues}
          ctx={ctx}
          onChange={onChange}
          onClose={() => setDialog(null)}
          presenceField={presenceField}
        />
      )}
    </div>
  )
}
