import { readLibrary } from '@tricc/core'
import { useCanWrite, useMutate, useProjectSnapshot } from '../runtime/context.js'
import { CqlExpressionField } from '../cql/CqlExpressionField.js'

/**
 * One CQL library of the project as text (feature/20261201-calculate-functions.md §3, "Open as
 * text"): the whole file in the CQL editor. The forms of the Logic tab read the same text.
 */
export function LibraryTextView({ library }: { library: string }) {
  const project = useProjectSnapshot()
  const canWrite = useCanWrite()
  const mutate = useMutate()
  const text = project.libraries[library]
  if (text === undefined) {
    return (
      <section className="tricc-logic" data-testid="library-text-view">
        <p className="tricc-dictionary__empty">The library {library} is not in the project.</p>
      </section>
    )
  }
  const parsed = readLibrary(library, text)
  const path = project.libraryPaths?.[library] ?? `cql/${library}.cql`
  return (
    <section
      className="tricc-logic"
      data-testid="library-text-view"
      aria-labelledby="library-heading"
    >
      <header className="tricc-editor__header">
        <h1 id="library-heading">
          Library {parsed.name ?? library} <code>{path}</code>
        </h1>
      </header>
      {parsed.error && (
        <p className="tricc-nav__note" role="alert" data-testid="library-text-error">
          {parsed.error} Until it is fixed, the Logic tab shows its entries as text only.
        </p>
      )}
      <CqlExpressionField
        id={`library-${library}`}
        testId="library-text"
        label="CQL"
        value={text}
        readOnly={!canWrite}
        rows={20}
        onChange={(next) => mutate((tx) => tx.setLibrary(library, next))}
      />
    </section>
  )
}
