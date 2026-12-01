import { useMemo, type ComponentProps } from 'react'
import { expressionTableIssues } from '@tricc/core'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../components/ui/dialog.js'
import { CqlEditor, EditorButton } from './CqlEditor.js'

/**
 * The large window (feature/20261128-cql-editor-and-readable-view.md §1.1): the same editor,
 * in read mode with the CQL folded (Show all), or in edit mode with both sides. Edits apply
 * as they are typed; Done closes it.
 */
export function CqlDialog({
  label,
  testId,
  mode,
  onMode,
  onClose,
  ...editor
}: Omit<ComponentProps<typeof CqlEditor>, 'fill' | 'actions' | 'mode' | 'testId'> & {
  label: string
  testId: string
  mode: 'edit' | 'read'
  onMode?: (mode: 'edit') => void
  onClose: () => void
}) {
  const dialogId = `${testId}-dialog`
  // Table problems (unknown table, argument units, result types) as under the inline field.
  const tableIssues = useMemo(
    () => expressionTableIssues(editor.ctx.project, editor.value),
    [editor.ctx.project, editor.value],
  )
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="tricc-cql-dialog"
        data-testid={`${testId}-window`}
        showCloseButton={false}
        onOpenAutoFocus={(e) => mode === 'read' && e.preventDefault()}
      >
        <DialogTitle className="tricc-cql-dialog__title">{label}</DialogTitle>
        <DialogDescription className="sr-only">
          The expression in CQL and in readable form.
        </DialogDescription>
        <CqlEditor
          key={mode}
          {...editor}
          id={`${editor.id}-dialog`}
          testId={dialogId}
          mode={mode}
          readOnly={editor.readOnly || mode === 'read'}
          rows={12}
          fill
          onCancel={onClose}
          actions={
            <>
              {mode === 'read' && onMode && !editor.readOnly && (
                <EditorButton
                  testId={`${dialogId}-edit`}
                  label="Edit"
                  onClick={() => onMode('edit')}
                />
              )}
              <EditorButton testId={`${dialogId}-done`} label="Done" onClick={onClose} />
            </>
          }
        />
        {(editor.marks.length > 0 || tableIssues.length > 0) && (
          <ul className="tricc-cql__lint" data-testid={`${dialogId}-lint`}>
            {editor.marks.map((d) => (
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
      </DialogContent>
    </Dialog>
  )
}
