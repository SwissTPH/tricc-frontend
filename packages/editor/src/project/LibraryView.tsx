import { useState } from 'react'
import {
  activityKind,
  isProcessLabel,
  processOf,
  resolve,
  segmentUses,
  sortProcessLabelsFirst,
  type Project,
} from '@tricc/core'
import { useProjectSnapshot } from '../runtime/context.js'
import { Input } from '../components/ui/input.js'

/** The one Activities list; the `segments` route opens it too. */
export type LibraryKind = 'activity'

/**
 * The Activities tab opens this grid (feature/20261224-segments-and-dispatch.md §3): every page but
 * the building blocks. Process labels show as process chips, other labels as plain tags; "Segment in"
 * lists the interventions (and processes) that run the activity as a segment. The search matches
 * the title, the id, the name and the labels. A card opens its page.
 */
export function LibraryView({
  kind,
  onOpen,
}: {
  kind: LibraryKind
  onOpen: (activityId: string) => void
}) {
  const project = useProjectSnapshot()
  const lang = project.languages.default
  const [query, setQuery] = useState('')
  const title = (id: string) => resolve(project.activities[id]?.title, lang, lang) ?? id

  const usedBy = new Map<string, string[]>()
  for (const iv of project.interventions) {
    for (const ref of iv.activities) usedBy.set(ref.ref, [...(usedBy.get(ref.ref) ?? []), iv.id])
  }
  const callers = new Map<string, number>()
  for (const a of Object.values(project.activities)) {
    for (const n of Object.values(a.nodes)) {
      if (n.type === 'goto' && n.link) callers.set(n.link, (callers.get(n.link) ?? 0) + 1)
    }
  }

  const ids = Object.keys(project.activities)
    .sort()
    .filter((id) => activityKind(project.activities[id]!) !== 'block')
  const needle = query.trim().toLowerCase()
  const shown = needle
    ? ids.filter((id) => {
        const a = project.activities[id]!
        return [title(id), id, a.name ?? '', ...(a.labels ?? [])].some((text) =>
          text.toLowerCase().includes(needle),
        )
      })
    : ids

  return (
    <div className="tricc-library" data-testid={`library-view-${kind}`}>
      <header className="tricc-library__header">
        <h1>
          Activities <span className="tricc-library__count">{ids.length}</span>
        </h1>
        <Input
          size="sm"
          type="search"
          aria-label="Search activities"
          data-testid={`library-search-${kind}`}
          placeholder="Search by title, name or label"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </header>
      {ids.length === 0 ? (
        <p className="tricc-library__empty" data-testid={`library-none-${kind}`}>
          No activities yet. Use + New activity in the bar above to add one, or Import to bring one
          in from a file.
        </p>
      ) : shown.length === 0 ? (
        <p className="tricc-library__empty" data-testid={`library-no-match-${kind}`}>
          No activities match.
        </p>
      ) : (
        <ul className="tricc-library__grid" data-testid={`library-grid-${kind}`}>
          {shown.map((id) => {
            const activity = project.activities[id]!
            const drawn = activityKind(activity) === 'process'
            const nodes = activity.nodeOrder.length
            const calls = callers.get(id) ?? 0
            const segmentIn = segmentInText(project, id, drawn ? (usedBy.get(id) ?? []) : [])
            const users = drawn ? [] : (usedBy.get(id) ?? [])
            return (
              <li key={id}>
                <button
                  type="button"
                  className="tricc-library__card"
                  data-testid={`library-card-${id}`}
                  data-kind={drawn ? 'process' : 'activity'}
                  title={`Open ${title(id)}`}
                  onClick={() => onOpen(id)}
                >
                  <span className="tricc-library__title">{title(id)}</span>
                  <code className="tricc-library__id">{activity.name ?? id}</code>
                  <LabelChips labels={activity.labels ?? []} activityId={id} project={project} />
                  {drawn && (
                    <span className="tricc-library__process" data-testid={`library-drawn-${id}`}>
                      Drawn segment page: starts {processOf(activity, project.processes) ?? 'main'}
                    </span>
                  )}
                  <span className="tricc-library__meta">
                    {nodes} node{nodes === 1 ? '' : 's'}
                    {!drawn && ` · called from ${calls} place${calls === 1 ? '' : 's'}`}
                  </span>
                  {segmentIn && (
                    <span className="tricc-library__meta" data-testid={`library-segment-in-${id}`}>
                      Segment in {segmentIn}
                    </span>
                  )}
                  {users.length > 0 && (
                    <span className="tricc-library__meta">Used by {users.join(', ')}</span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

/** Process labels as process chips, first; other labels as plain tags. */
function LabelChips({
  labels,
  activityId,
  project,
}: {
  labels: string[]
  activityId: string
  project: Project
}) {
  if (labels.length === 0) return null
  const isProcess = (l: string) => isProcessLabel(l, project.processes)
  return (
    <span className="tricc-library__labels">
      {sortProcessLabelsFirst(labels, project.processes).map((label) => (
        <span
          key={label}
          className={isProcess(label) ? 'tricc-nav__process' : 'tricc-library__tag'}
          data-kind={isProcess(label) ? 'process' : 'label'}
          data-testid={`library-label-${activityId}-${label}`}
        >
          {label}
        </span>
      ))}
    </span>
  )
}

/**
 * "child (registration 30), adult (registration 31)": the segment rows that run the activity,
 * by intervention, then the interventions that list it as a drawn segment page.
 */
function segmentInText(project: Project, activityId: string, listedBy: string[]): string {
  const parts = segmentUses(project, activityId).map(
    (use) =>
      `${use.interventionId} (${use.process ?? 'no process'}${use.number !== undefined ? ` ${use.number}` : ''}${use.via === 'dispatch' ? `, by ${use.table}` : ''})`,
  )
  return [...parts, ...listedBy].join(', ')
}
