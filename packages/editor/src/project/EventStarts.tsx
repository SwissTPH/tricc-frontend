import type { ReactNode } from 'react'
import { resolve, ucumSeconds, type EventStart, type Intervention, type Project } from '@tricc/core'
import { CqlExpressionField } from '../cql/CqlExpressionField.js'
import { BinIcon } from '../components/Dialog.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { Icon } from '../theme/Icon.js'

/**
 * How the intervention starts (fix/20261207-follow-up-start-lost.md): on demand, and as a task
 * after other interventions (`start: on: event` in tricc.yaml, the static trigger).
 * Each event start has its parent, a CQL condition over the parent's answers, a due delay and a
 * visibility window, all UCUM durations as tricc_oo reads them. The Create task nodes aimed at
 * the intervention (the dynamic trigger) are listed under them (`children`).
 */
export function EventStarts({
  intervention,
  project,
  readOnly,
  onReveal,
  onChange,
  children,
}: {
  intervention: Intervention
  project: Project
  readOnly: boolean
  onReveal?: (activityId: string, nodeId: string) => void
  onChange: (patch: Pick<Intervention, 'onDemand' | 'eventStarts'>) => void
  /** Shown under the starts: the Create task nodes aimed at this intervention. */
  children?: ReactNode
}) {
  const lang = project.languages.default
  const id = intervention.id
  const eventStarts = intervention.eventStarts ?? []
  const parents = project.interventions.filter((iv) => iv.id !== id)
  const set = (list: EventStart[], onDemand: boolean | undefined) =>
    onChange({ onDemand, eventStarts: list.length ? list : undefined })
  const edit = (index: number, next: EventStart) =>
    set(
      eventStarts.map((f, i) => (i === index ? next : f)),
      intervention.onDemand,
    )

  return (
    <fieldset className="tricc-iv-event-starts" data-testid={`iv-event-starts-${id}`}>
      <legend>Event start (after another intervention)</legend>
      <p>
        Offer this intervention as a task after another one is completed. Delays are UCUM durations
        such as “0 d”, “3 d” or “90 min” (units s, min, h, d, wk, mo).
      </p>
      <label className="tricc-check">
        <input
          type="checkbox"
          data-testid={`iv-on-demand-${id}`}
          checked={intervention.onDemand !== false}
          // Without an event start, on demand is the only way to open it.
          disabled={readOnly || (eventStarts.length === 0 && intervention.onDemand !== false)}
          onChange={(e) => set(eventStarts, e.target.checked ? undefined : false)}
        />
        Also offered on demand
      </label>
      {eventStarts.map((f, index) => {
        const row = `${id}-${index}`
        const known = parents.some((iv) => iv.id === f.intervention)
        return (
          <div key={index} className="tricc-iv-event-start" data-testid={`iv-event-start-${row}`}>
            <label htmlFor={`iv-es-parent-${row}`}>After</label>
            <select
              id={`iv-es-parent-${row}`}
              data-testid={`iv-es-parent-${row}`}
              value={f.intervention}
              disabled={readOnly}
              onChange={(e) => edit(index, { ...f, intervention: e.target.value })}
            >
              <option value="">Choose an intervention</option>
              {!known && f.intervention && (
                <option value={f.intervention}>{f.intervention} (not in this project)</option>
              )}
              {parents.map((iv) => (
                <option key={iv.id} value={iv.id}>
                  {resolve(iv.title, lang, lang) ?? iv.id}
                </option>
              ))}
            </select>
            <CqlExpressionField
              id={`iv-es-condition-${row}`}
              testId={`iv-es-condition-${row}`}
              label="When — CQL over the parent's answers (empty: always)"
              rows={2}
              value={f.condition ?? ''}
              readOnly={readOnly}
              onReveal={onReveal}
              onChange={(condition) => {
                const next: EventStart = { ...f, condition }
                if (!condition) delete next.condition
                edit(index, next)
              }}
            />
            <div className="tricc-iv-event-start__times">
              <Duration
                id={`iv-es-due-${row}`}
                label="Due after"
                value={f.due}
                placeholder="0 d"
                readOnly={readOnly}
                onChange={(due) => {
                  const next: EventStart = { ...f, due }
                  if (due === undefined) delete next.due
                  edit(index, next)
                }}
              />
              {(['before', 'after'] as const).map((side) => (
                <Duration
                  key={side}
                  id={`iv-es-window-${side}-${row}`}
                  label={side === 'before' ? 'Visible before' : 'Visible after'}
                  value={f.window?.[side]}
                  placeholder="0 d"
                  readOnly={readOnly}
                  onChange={(value) => {
                    const window: NonNullable<EventStart['window']> = {
                      ...f.window,
                      [side]: value,
                    }
                    if (value === undefined) delete window[side]
                    const next: EventStart = { ...f, window }
                    if (window.before === undefined && window.after === undefined)
                      delete next.window
                    edit(index, next)
                  }}
                />
              ))}
            </div>
            {!readOnly && (
              <Button
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                type="button"
                data-testid={`iv-es-remove-${row}`}
                onClick={() => {
                  const rest = eventStarts.filter((_, i) => i !== index)
                  // The last event start gone: the intervention is offered on demand again.
                  set(rest, rest.length ? intervention.onDemand : undefined)
                }}
              >
                <BinIcon />
                Remove
              </Button>
            )}
          </div>
        )
      })}
      {!readOnly && (
        <Button
          variant="outline"
          size="sm"
          type="button"
          data-testid={`iv-es-add-${id}`}
          disabled={parents.length === 0}
          onClick={() =>
            set(
              [...eventStarts, { intervention: parents[0]?.id ?? '', due: '0 d' }],
              eventStarts.length === 0 ? false : intervention.onDemand,
            )
          }
        >
          <Icon name="add" size={18} />
          Add event start
        </Button>
      )}
      {children}
    </fieldset>
  )
}

function Duration({
  id,
  label,
  value,
  placeholder,
  readOnly,
  onChange,
}: {
  id: string
  label: string
  value: string | undefined
  placeholder: string
  readOnly: boolean
  onChange: (value: string | undefined) => void
}) {
  const invalid = value !== undefined && value !== '' && ucumSeconds(value) === undefined
  return (
    <label htmlFor={id} className="tricc-iv-event-start__time">
      {label}
      <Input
        size="sm"
        id={id}
        data-testid={id}
        value={value ?? ''}
        placeholder={placeholder}
        disabled={readOnly}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value === '' ? undefined : e.target.value)}
      />
      {invalid && <span className="tricc-field-error">Not a UCUM duration such as “3 d”.</span>}
    </label>
  )
}
