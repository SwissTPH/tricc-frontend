import { useProjectSnapshot } from '../runtime/context.js'
import { TableEditor } from './TableEditor.js'
import { TableList } from './TableList.js'

/**
 * Decision tables (feature/20261120-decision-table-editor.md): the list, and one table in a
 * grid with its test panel. Expressions call a table with `DMN('<id>', …)`.
 */
export function TablesView({
  open,
  onOpen,
  onOpenNode,
}: {
  /** The table on screen; undefined shows the list. */
  open?: string
  onOpen: (id: string | undefined) => void
  onOpenNode?: (activityId: string, nodeId: string) => void
}) {
  const project = useProjectSnapshot()
  const table = open ? project.decisionTables?.[open] : undefined
  if (table) {
    return <TableEditor table={table} onOpen={onOpen} {...(onOpenNode ? { onOpenNode } : {})} />
  }
  return <TableList onOpen={onOpen} />
}
