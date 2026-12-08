import { DefRef } from '../../../components/camperships/kit/DefinitionNotes'
import type { CompareBasis } from './overviewCompareBasis'

/**
 * The one line under a registration page's header that says what the page compares with, or why it
 * compares with nothing. The no-comparison sentence is appended to the basis in the same paragraph, so
 * explaining it never adds a row. It sits in normal flow (no negative margin): the page's `space-y`
 * gap is what keeps it clear of the summary cards below.
 */
export function CompareBasisLine({
  basis,
  unavailableLine,
}: {
  basis: CompareBasis | null
  unavailableLine: string | null
}) {
  if (!basis && !unavailableLine) return null
  return (
    <p className="text-muted-foreground text-sm">
      {basis && (
        <>
          <span className="text-foreground font-medium">{basis.label}</span>
          {': '}
          <span>{basis.text}</span>
          {basis.notes.map((note) => (
            <DefRef key={note.n} n={note.n} />
          ))}
        </>
      )}
      {basis && unavailableLine && ' '}
      {unavailableLine && <span>{unavailableLine}</span>}
    </p>
  )
}
