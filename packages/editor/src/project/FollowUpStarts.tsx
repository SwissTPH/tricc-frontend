import {
  resolve,
  ucumSeconds,
  type FollowUpStart,
  type Intervention,
  type Project,
} from '@tricc/core'
import { CqlExpressionField } from '../cql/CqlExpressionField.js'
import { BinIcon } from '../components/Dialog.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { Icon } from '../theme/Icon.js'

/**
 * How the intervention starts (fix/20261123-follow-up-start-lost.md): on demand, and as a
 * follow-up of other interventions (`start: on: follow_up` in tricc.yaml). Each follow-up has
 * its parent, a CQL condition over the parent's answers, a due delay and a visibility window,
 * all UCUM durations as tricc_oo reads them.
 */
export function FollowUpStarts({
  intervention,
  project,
  readOnly,
  onReveal,
  onChange,
}: {
  intervention: Intervention
  project: Project
  readOnly: boolean
  onReveal?: (activityId: string, nodeId: string) => void
  onChange: (patch: Pick<Intervention, 'onDemand' | 'followUps'>) => void
}) {
  const lang = project.languages.default
  const id = intervention.id
  const followUps = intervention.followUps ?? []
  const parents = project.interventions.filter((iv) => iv.id !== id)
  const set = (list: FollowUpStart[], onDemand: boolean | undefined) =>
    onChange({ onDemand, followUps: list.length ? list : undefined })
  const edit = (index: number, next: FollowUpStart) =>
    set(
      followUps.map((f, i) => (i === index ? next : f)),
      intervention.onDemand,
    )

  return (
    <fieldset className="tricc-iv-follow-ups" data-testid={`iv-follow-ups-${id}`}>
      <legend>Follow-up of</legend>
      <p>
        Offer this intervention as a task after another one is completed. Delays are UCUM durations
        such as “0 d”, “3 d” or “90 min” (units s, min, h, d, wk, mo).
      </p>
      <label className="tricc-check">
        <input
          type="checkbox"
          data-testid={`iv-on-demand-${id}`}
          checked={intervention.onDemand !== false}
          // Without a follow-up start, on demand is the only way to open it.
          disabled={readOnly || (followUps.length === 0 && intervention.onDemand !== false)}
          onChange={(e) => set(followUps, e.target.checked ? undefined : false)}
        />
        Also offered on demand
      </label>
      {followUps.map((f, index) => {
        const row = `${id}-${index}`
        const known = parents.some((iv) => iv.id === f.intervention)
        return (
          <div key={index} className="tricc-iv-follow-up" data-testid={`iv-follow-up-${row}`}>
            <label htmlFor={`iv-fu-parent-${row}`}>After</label>
            <select
              id={`iv-fu-parent-${row}`}
              data-testid={`iv-fu-parent-${row}`}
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
              id={`iv-fu-condition-${row}`}
              testId={`iv-fu-condition-${row}`}
              label="When — CQL over the parent's answers (empty: always)"
              rows={2}
              value={f.condition ?? ''}
              readOnly={readOnly}
              onReveal={onReveal}
              onChange={(condition) => {
                const next: FollowUpStart = { ...f, condition }
                if (!condition) delete next.condition
                edit(index, next)
              }}
            />
            <div className="tricc-iv-follow-up__times">
              <Duration
                id={`iv-fu-due-${row}`}
                label="Due after"
                value={f.due}
                placeholder="0 d"
                readOnly={readOnly}
                onChange={(due) => {
                  const next: FollowUpStart = { ...f, due }
                  if (due === undefined) delete next.due
                  edit(index, next)
                }}
              />
              {(['before', 'after'] as const).map((side) => (
                <Duration
                  key={side}
                  id={`iv-fu-window-${side}-${row}`}
                  label={side === 'before' ? 'Visible before' : 'Visible after'}
                  value={f.window?.[side]}
                  placeholder="0 d"
                  readOnly={readOnly}
                  onChange={(value) => {
                    const window: NonNullable<FollowUpStart['window']> = {
                      ...f.window,
                      [side]: value,
                    }
                    if (value === undefined) delete window[side]
                    const next: FollowUpStart = { ...f, window }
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
                data-testid={`iv-fu-remove-${row}`}
                onClick={() => {
                  const rest = followUps.filter((_, i) => i !== index)
                  // The last follow-up gone: the intervention is offered on demand again.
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
          data-testid={`iv-fu-add-${id}`}
          disabled={parents.length === 0}
          onClick={() =>
            set(
              [...followUps, { intervention: parents[0]?.id ?? '', due: '0 d' }],
              followUps.length === 0 ? false : intervention.onDemand,
            )
          }
        >
          <Icon name="add" size={18} />
          Add follow-up start
        </Button>
      )}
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
    <label htmlFor={id} className="tricc-iv-follow-up__time">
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
