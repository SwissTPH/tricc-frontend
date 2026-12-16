import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  ORG_ACCESS_ROLES,
  SHARING_ROLE_LABELS,
  type Person,
  type SharedPerson,
  type SharingPort,
  type SharingRole,
} from '@tricc/core'
import { useOpenProject, useRuntime } from '../runtime/context.js'
import { Dialog } from '../components/Dialog.js'
import { Button } from '../components/ui/button.js'
import { Input } from '../components/ui/input.js'
import { errorMessage } from '../lib/error-message.js'

/**
 * Naming people in discussions on the platform: the `@` picker, the assignee, and **Add external
 * person** (tricc_platform feature/20261216-organisations-sharing.md §5, §6). Shown only when the
 * discussion port has people and the runtime has a sharing port.
 */

/** The sharing port when people can be named here, else undefined. */
export function usePeopleSource(): SharingPort | undefined {
  const runtime = useRuntime()
  return runtime.discussion.people ? runtime.sharing : undefined
}

/** A tag for a person, in the form the comments use. */
export function tagFor(person: Pick<SharedPerson, 'id' | 'name'>): string {
  return `@[${person.name.replace(/[[\]]/g, '')}](user:${person.id})`
}

/** The `@query` being typed just before the caret, if any. */
export function mentionAt(text: string, caret: number): { start: number; query: string } | null {
  const before = text.slice(0, caret)
  const match = /(^|\s)@([^\s@[\]()]{0,40})$/.exec(before)
  if (!match) return null
  return { start: before.length - match[2]!.length - 1, query: match[2]! }
}

function usePeople(source: SharingPort | undefined, projectId: string, query: string | null) {
  // Results are kept with the query they answer, so a stale answer is never shown.
  const [found, setFound] = useState<{ query: string; people: SharedPerson[] } | undefined>()
  useEffect(() => {
    if (!source || query === null) return
    let live = true
    const timer = setTimeout(() => {
      source.people(projectId, query).then(
        (people) => live && setFound({ query, people }),
        () => live && setFound({ query, people: [] }),
      )
    }, 150)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [source, projectId, query])
  return query !== null && found?.query === query ? found.people : []
}

function sourceText(person: SharedPerson): string {
  if (person.source === 'pending') return 'pending'
  if (person.source === 'directory') return 'not on the project'
  return person.role ? SHARING_ROLE_LABELS[person.role] : ''
}

/** The list under a field: people, then Add external person. */
function PeopleList({
  people,
  highlighted,
  onPick,
  onAdd,
  testId,
}: {
  people: SharedPerson[]
  highlighted: number
  onPick: (person: SharedPerson) => void
  onAdd: () => void
  testId: string
}) {
  return (
    <ul className="tricc-people-list" role="listbox" data-testid={testId}>
      {people.map((person, index) => (
        <li
          key={person.id}
          role="option"
          aria-selected={index === highlighted}
          data-testid="people-option"
          onMouseDown={(event) => {
            event.preventDefault()
            onPick(person)
          }}
        >
          <span>{person.name}</span>
          <small>{sourceText(person)}</small>
        </li>
      ))}
      <li
        role="option"
        aria-selected={highlighted === people.length}
        data-testid="people-add-external"
        className="tricc-people-list__add"
        onMouseDown={(event) => {
          event.preventDefault()
          onAdd()
        }}
      >
        Add external person…
      </li>
    </ul>
  )
}

/**
 * Name someone who is not on the project. A dialog over what is being written, so a draft is
 * kept; no email is sent until an owner or organisation admin validates the person.
 */
export function AddPersonDialog({
  initialName = '',
  onClose,
  onAdded,
}: {
  initialName?: string
  onClose: () => void
  onAdded: (person: SharedPerson) => void
}) {
  const runtime = useRuntime()
  const open = useOpenProject()
  const [name, setName] = useState(initialName)
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<SharingRole>('reviewer')
  const [scope, setScope] = useState<'project' | 'organisation'>('project')
  const [organisation, setOrganisation] = useState<string | undefined>(undefined)
  const [error, setError] = useState<string | undefined>(undefined)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    runtime.sharing?.get(open.ref.id).then(
      (sharing) => live && setOrganisation(sharing.organisation?.name),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [runtime, open.ref.id])

  const valid = name.trim() !== '' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  const save = async () => {
    if (!runtime.sharing || !valid) return
    setBusy(true)
    setError(undefined)
    try {
      onAdded(
        await runtime.sharing.addPending(open.ref.id, {
          name: name.trim(),
          email: email.trim(),
          role,
          scope,
        }),
      )
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <Dialog
      testId="add-person-dialog"
      titleId="add-person-title"
      title="Add external person"
      onClose={onClose}
    >
      <p>
        They can be tagged and assigned at once. No email is sent: an owner (or an organisation
        admin) validates them first, and then they are invited.
      </p>
      <label htmlFor="add-person-name">Name</label>
      <Input
        id="add-person-name"
        data-testid="add-person-name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <label htmlFor="add-person-email">Email</label>
      <Input
        id="add-person-email"
        type="email"
        data-testid="add-person-email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <label htmlFor="add-person-role">Role</label>
      <select
        id="add-person-role"
        data-testid="add-person-role"
        value={role}
        onChange={(e) => setRole(e.target.value as SharingRole)}
      >
        {ORG_ACCESS_ROLES.map((r) => (
          <option key={r} value={r}>
            {SHARING_ROLE_LABELS[r]}
          </option>
        ))}
      </select>
      {organisation && (
        <fieldset className="tricc-add-person__scope">
          <legend>Add them to</legend>
          <label>
            <input
              type="radio"
              name="add-person-scope"
              data-testid="add-person-scope-project"
              checked={scope === 'project'}
              onChange={() => setScope('project')}
            />{' '}
            This project
          </label>
          <label>
            <input
              type="radio"
              name="add-person-scope"
              data-testid="add-person-scope-organisation"
              checked={scope === 'organisation'}
              onChange={() => setScope('organisation')}
            />{' '}
            The organisation {organisation}
          </label>
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="tricc-library-modal__actions">
        <Button
          type="button"
          size="sm"
          data-testid="add-person-save"
          disabled={!valid || busy}
          onClick={() => void save()}
        >
          Add
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Dialog>
  )
}

/**
 * The `@` picker of a comment field. Returns the key handler for the field and the list to show
 * under it; `onInsert` receives the new text and caret.
 */
export function useMentions({
  text,
  caret,
  onInsert,
}: {
  text: string
  caret: number
  onInsert: (text: string, caret: number) => void
}) {
  const source = usePeopleSource()
  const open = useOpenProject()
  const [dismissed, setDismissed] = useState<number | undefined>(undefined)
  const [adding, setAdding] = useState<{ start: number; query: string } | undefined>(undefined)
  const [moved, setMoved] = useState<{ query: string; index: number } | undefined>(undefined)
  const at = source ? mentionAt(text, caret) : null
  const active = at && dismissed !== at.start ? at : null
  const people = usePeople(source, open.ref.id, active ? active.query : null)
  // The highlight belongs to the query it was moved in; a new query starts at the top.
  const highlighted = active && moved?.query === active.query ? moved.index : 0
  const setHighlighted = (fn: (index: number) => number) =>
    active && setMoved({ query: active.query, index: fn(highlighted) })

  const insert = (person: SharedPerson, where: { start: number; query: string }) => {
    const tag = `${tagFor(person)} `
    const end = where.start + 1 + where.query.length
    onInsert(text.slice(0, where.start) + tag + text.slice(end), where.start + tag.length)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLElement>): boolean => {
    if (!active) return false
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      const count = people.length + 1
      setHighlighted((h) => (h + (event.key === 'ArrowDown' ? 1 : count - 1)) % count)
      return true
    }
    if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault()
      const person = people[highlighted]
      if (person) insert(person, active)
      else setAdding(active)
      return true
    }
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      setDismissed(active.start)
      return true
    }
    return false
  }

  const list = active ? (
    <PeopleList
      people={people}
      highlighted={highlighted}
      testId="mention-picker"
      onPick={(person) => insert(person, active)}
      onAdd={() => setAdding(active)}
    />
  ) : null

  const dialog = adding ? (
    <AddPersonDialog
      initialName={adding.query}
      onClose={() => setAdding(undefined)}
      onAdded={(person) => {
        insert(person, adding)
        setAdding(undefined)
      }}
    />
  ) : null

  return { onKeyDown, list, dialog }
}

/** Who a discussion waits for: one person, or nobody. */
export function AssigneeControl({
  discussionId,
  assignee,
}: {
  discussionId: string
  assignee: Person | null | undefined
}) {
  const runtime = useRuntime()
  const open = useOpenProject()
  const source = usePeopleSource()
  const [choosing, setChoosing] = useState(false)
  const [query, setQuery] = useState('')
  const [adding, setAdding] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const field = useRef<HTMLInputElement>(null)
  const people = usePeople(source, open.ref.id, choosing ? query : null)
  useEffect(() => {
    if (choosing) field.current?.focus()
  }, [choosing])
  if (!source || !runtime.discussion.assign) {
    return assignee ? (
      <p className="tricc-discussion__assignee">Assigned to {assignee.name}</p>
    ) : null
  }
  const assign = async (person: Person | null) => {
    setError(undefined)
    try {
      await runtime.discussion.assign!(open, discussionId, person)
      setChoosing(false)
      setQuery('')
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  return (
    <div className="tricc-discussion__assignee" data-testid="discussion-assignee">
      <span>
        {assignee ? (
          <>
            Assigned to <strong>{assignee.name}</strong>
          </>
        ) : (
          'Unassigned'
        )}
      </span>
      {!choosing && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          data-testid="discussion-assign"
          onClick={() => setChoosing(true)}
        >
          {assignee ? 'Change' : 'Assign'}
        </Button>
      )}
      {choosing && (
        <div className="tricc-discussion__assign-picker">
          <Input
            ref={field}
            data-testid="discussion-assign-search"
            placeholder="Name or email"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                setChoosing(false)
              }
            }}
          />
          <PeopleList
            people={people}
            highlighted={-1}
            testId="assign-picker"
            onPick={(person) => void assign({ id: person.id, name: person.name })}
            onAdd={() => setAdding(true)}
          />
          <Button
            type="button"
            size="sm"
            variant="outline"
            data-testid="discussion-unassign"
            onClick={() => void assign(null)}
          >
            Unassigned
          </Button>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {adding && (
        <AddPersonDialog
          initialName={query}
          onClose={() => setAdding(false)}
          onAdded={(person) => {
            setAdding(false)
            void assign({ id: person.id, name: person.name })
          }}
        />
      )}
    </div>
  )
}
