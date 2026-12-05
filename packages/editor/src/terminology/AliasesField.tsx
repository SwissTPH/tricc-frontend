import {
  ALIAS_LABELS,
  ALIAS_SYSTEMS,
  aliasDirection,
  aliasText,
  findCodeSystem,
  projectDictionaries,
  type AliasRelation,
  type ConceptAlias,
  type Project,
} from '@tricc/core'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { SimpleSelect } from '../components/ui/select.js'

/** The system select's value for a typed URI. */
const EXTERNAL = 'external'
/** At most this many codes are suggested for a dictionary. */
const MAX_CODES = 500

/**
 * The Aliases section of the concept window (feature/20261205-concept-aliases.md §2): rows of
 * relationship, system (a project dictionary or a typed URI), code and optional display. The
 * rows are part of the concept's draft, saved with it.
 */
export function AliasesField({
  project,
  ownSystem,
  self,
  value,
  onChange,
  disabled,
}: {
  project: Project
  /** The concept's dictionary. */
  ownSystem: string
  /** The concept's code, for the tooltips. */
  self: string
  value: ConceptAlias[]
  onChange: (next: ConceptAlias[]) => void
  disabled: boolean
}) {
  const dictionaries = projectDictionaries(project).filter((d) => d.codeSystem)
  if (disabled) {
    return value.length === 0 ? (
      <p className="tricc-concept__hint tricc-aliases" data-testid="concept-aliases-empty">
        No other codes.
      </p>
    ) : (
      <ul className="tricc-aliases" data-testid="concept-aliases">
        {value.map((a, i) => (
          <li key={i} data-testid={`concept-alias-${i}`}>
            {aliasText(project, a, ownSystem)}
          </li>
        ))}
      </ul>
    )
  }
  const update = (i: number, patch: Partial<ConceptAlias>) =>
    onChange(
      value.map((a, j) => {
        if (j !== i) return a
        const next = { ...a, ...patch }
        if (!next.display) delete next.display
        return next
      }),
    )
  return (
    <div className="tricc-aliases" data-testid="concept-aliases">
      {value.map((a, i) => {
        const dictionary = findCodeSystem(project, a.system)
        const kind = dictionary ? dictionary.url : EXTERNAL
        const codes = dictionary ? dictionary.conceptOrder.slice(0, MAX_CODES) : []
        const listId = `concept-alias-${i}-codes`
        return (
          <div key={i} className="tricc-aliases__row" data-testid={`concept-alias-${i}`}>
            <span title={aliasDirection(a.relation, a.code || 'the other code', self)}>
              <SimpleSelect
                testId={`concept-alias-${i}-relation`}
                ariaLabel="Relationship"
                size="sm"
                value={a.relation}
                onValueChange={(v) => update(i, { relation: v as AliasRelation })}
                options={(Object.keys(ALIAS_LABELS) as AliasRelation[]).map((r) => ({
                  value: r,
                  label: ALIAS_LABELS[r],
                }))}
              />
            </span>
            <SimpleSelect
              testId={`concept-alias-${i}-system`}
              ariaLabel="System"
              size="sm"
              value={kind}
              onValueChange={(v) => update(i, { system: v === EXTERNAL ? '' : v })}
              options={[
                ...dictionaries.map((d) => ({
                  value: d.url,
                  label: d.url === ownSystem ? `${d.id} (this dictionary)` : d.id,
                })),
                { value: EXTERNAL, label: 'Other terminology…' },
              ]}
            />
            {kind === EXTERNAL && (
              <>
                <Input
                  data-testid={`concept-alias-${i}-uri`}
                  aria-label="System URI"
                  placeholder="http://snomed.info/sct"
                  list="concept-alias-systems"
                  value={a.system}
                  onChange={(e) => update(i, { system: e.target.value })}
                />
                <datalist id="concept-alias-systems">
                  {ALIAS_SYSTEMS.map((s) => (
                    <option key={s.url} value={s.url}>
                      {s.label}
                    </option>
                  ))}
                </datalist>
              </>
            )}
            <Input
              data-testid={`concept-alias-${i}-code`}
              aria-label="Code"
              placeholder="Code"
              list={codes.length > 0 ? listId : undefined}
              value={a.code}
              onChange={(e) => update(i, { code: e.target.value })}
            />
            {codes.length > 0 && (
              <datalist id={listId}>
                {codes.map((c) => (
                  <option key={c} value={c}>
                    {dictionary?.concepts[c]?.display ?? c}
                  </option>
                ))}
              </datalist>
            )}
            <Input
              data-testid={`concept-alias-${i}-display`}
              aria-label="Display"
              placeholder="Display (optional)"
              value={a.display ?? ''}
              onChange={(e) => update(i, { display: e.target.value })}
            />
            <Button
              variant="outline"
              size="sm"
              type="button"
              className="text-destructive"
              data-testid={`concept-alias-${i}-remove`}
              title="Remove this alias"
              onClick={() => onChange(value.filter((_, j) => j !== i))}
            >
              Remove
            </Button>
          </div>
        )
      })}
      <Button
        variant="outline"
        size="sm"
        type="button"
        data-testid="concept-alias-add"
        onClick={() => onChange([...value, { relation: 'synonym', system: ownSystem, code: '' }])}
      >
        + Alias
      </Button>
    </div>
  )
}

/** The rows to save: trimmed, without an empty code or system. */
export function cleanAliases(value: readonly ConceptAlias[]): ConceptAlias[] {
  return value
    .map((a) => {
      const out: ConceptAlias = {
        relation: a.relation,
        system: a.system.trim(),
        code: a.code.trim(),
      }
      const display = a.display?.trim()
      if (display) out.display = display
      return out
    })
    .filter((a) => a.code && a.system)
}
