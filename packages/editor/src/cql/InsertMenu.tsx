import { useEffect, useRef, useState } from 'react'
import type { DecisionTable } from '@tricc/core'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '../components/ui/command.js'
import { Button } from '../components/ui/button.js'
import { FUNCTION_LABELS, functionCallText, functionHelp } from './function-labels.js'
import type { ExpressionName } from './names.js'
import type { CallableFunction } from './project-functions.js'
import { tableCallText, tableResultLabel } from './TableAssist.js'

/**
 * One Insert button for the CQL side (feature/20261128-cql-editor-and-readable-view.md §1.6):
 * functions, decision tables, questions and concepts, settings and prefilled values, inserted
 * at the cursor.
 */
export function InsertMenu({
  testId,
  tables,
  names,
  params,
  retrievals,
  bodyParams,
  functions,
  inBlock,
  onInsert,
}: {
  testId: string
  tables: DecisionTable[]
  names: Map<string, ExpressionName>
  params: { name: string; label: string }[]
  retrievals: { code: string; label: string }[]
  /** In a function body: its parameters, inserted by name. */
  bodyParams?: { name: string; type: string }[]
  /** The project's functions, offered above the catalogue ones. */
  functions?: CallableFunction[]
  inBlock?: boolean
  onInsert: (text: string, select?: [number, number]) => void
}) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])

  const pick = (text: string, select?: [number, number]) => {
    setOpen(false)
    onInsert(text, select)
  }
  const named = [...names.values()].filter(
    (n) => n.source !== 'retrieval' && n.kind !== 'prefilled',
  )
  const groups = [
    {
      heading: 'Inputs (questions and collected concepts)',
      items: named.filter((n) => n.kind !== 'calculated'),
    },
    { heading: 'Calculated', items: named.filter((n) => n.kind === 'calculated') },
  ]

  return (
    <div className="tricc-cql-insert" ref={ref}>
      <Button
        variant="outline"
        size="sm"
        type="button"
        aria-expanded={open}
        aria-haspopup="listbox"
        data-testid={`${testId}-insert`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((v) => !v)}
      >
        Insert ▾
      </Button>
      {open && (
        <div
          className="tricc-cql-insert__menu"
          data-testid={`${testId}-insert-menu`}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              setOpen(false)
            }
          }}
        >
          <Command loop>
            <CommandInput placeholder="Search functions, tables, questions…" autoFocus />
            <CommandList>
              <CommandEmpty>Nothing matches.</CommandEmpty>
              {bodyParams && bodyParams.length > 0 && (
                <CommandGroup heading="Parameters">
                  {bodyParams.map((p) => (
                    <CommandItem
                      key={p.name}
                      value={`parameter ${p.name}`}
                      data-testid={`${testId}-insert-parameter-${p.name}`}
                      onSelect={() => pick(p.name)}
                    >
                      <code>{p.name}</code>
                      <span className="tricc-cql-insert__help">{p.type}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {tables.length > 0 && (
                <CommandGroup heading="Decision tables">
                  {tables.map((t) => (
                    <CommandItem
                      key={t.id}
                      value={`table ${t.id} ${t.title ?? ''}`}
                      data-testid={`${testId}-insert-table-${t.id}`}
                      onSelect={() => pick(tableCallText(t))}
                    >
                      <span>{t.title || t.id}</span>
                      <code className="tricc-cql-insert__code">{t.id}</code>
                      <span
                        className="tricc-cql-insert__help"
                        data-testid={`${testId}-insert-table-${t.id}-type`}
                      >
                        → {tableResultLabel(t)}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {functions && functions.length > 0 && (
                <CommandGroup heading="Project functions">
                  {functions.map((f) => (
                    <CommandItem
                      key={f.code}
                      value={`project function ${f.code} ${f.label}`}
                      title={f.help}
                      data-testid={`${testId}-insert-project-function-${f.code}`}
                      onSelect={() => {
                        const call = functionCallText(
                          f.code,
                          f.params.map((p) => p.name),
                        )
                        pick(call.text, call.select)
                      }}
                    >
                      <code>
                        {f.code}({f.params.map((p) => p.name).join(', ')})
                      </code>
                      <span className="tricc-cql-insert__help">{f.label}</span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              <CommandGroup heading="Functions">
                {Object.entries(FUNCTION_LABELS).map(([name, f]) => {
                  const blocked = inBlock && !!f.reads
                  return (
                    <CommandItem
                      key={name}
                      value={`function ${name} ${f.label}`}
                      disabled={blocked}
                      title={
                        blocked ? 'Reads stored data; not allowed in a block.' : functionHelp(name)
                      }
                      data-testid={`${testId}-insert-function-${name}`}
                      onSelect={() => {
                        const call = functionCallText(name)
                        pick(call.text, call.select)
                      }}
                    >
                      <code>
                        {name}({f.params.join(', ')})
                      </code>
                      <span className="tricc-cql-insert__help">
                        {blocked ? 'Reads stored data; not allowed in a block.' : f.help}
                      </span>
                    </CommandItem>
                  )
                })}
              </CommandGroup>
              {groups.map(
                (g) =>
                  g.items.length > 0 && (
                    <CommandGroup key={g.heading} heading={g.heading}>
                      {g.items.map((n) => (
                        <CommandItem
                          key={n.code}
                          value={`name ${n.code} ${n.label}`}
                          data-testid={`${testId}-insert-name-${n.code}`}
                          onSelect={() => pick(`"${n.code}"`)}
                        >
                          <span>{n.label}</span>
                          {n.label !== n.code && (
                            <code className="tricc-cql-insert__code">{n.code}</code>
                          )}
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  ),
              )}
              {params.length > 0 && (
                <CommandGroup heading="Settings">
                  {params.map((p) => (
                    <CommandItem
                      key={p.name}
                      value={`param ${p.name} ${p.label}`}
                      data-testid={`${testId}-insert-param-${p.name}`}
                      onSelect={() => pick(`{{${p.name}}}`)}
                    >
                      <span>{p.label}</span>
                      <code className="tricc-cql-insert__code">{`{{${p.name}}}`}</code>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
              {retrievals.length > 0 && (
                <CommandGroup heading="Prefilled values">
                  {retrievals.map((r) => (
                    <CommandItem
                      key={r.code}
                      value={`retrieval ${r.code} ${r.label}`}
                      data-testid={`${testId}-insert-retrieval-${r.code}`}
                      onSelect={() => pick(`"${r.code}"`)}
                    >
                      <span>{r.label}</span>
                      <code className="tricc-cql-insert__code">{r.code}</code>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </div>
      )}
    </div>
  )
}
