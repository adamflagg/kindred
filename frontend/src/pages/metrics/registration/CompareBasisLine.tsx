import { DefRef } from '../../../kit/DefinitionNotes'
import { WaitingLine } from '../../../kit/WaitingLine'
import { AddedInLine, type AddedInRow } from '../../../components/metrics/AddedInLine'
import type { CompareBasis } from './overviewCompareBasis'

/**
 * The one line under a registration page's header that says what the page compares with, or why it
 * compares with nothing. The no-comparison sentence is appended to the basis in the same paragraph, so
 * explaining it never adds a row. What was added in to a picked session is a second, smaller line. It sits in normal flow (no negative margin): the page's `space-y`
 * gap is what keeps it clear of the summary cards below.
 */
export function CompareBasisLine({
  basis,
  unavailableLine,
  waiting = null,
  addedIn = [],
  year,
  compareYear = null,
}: {
  basis: CompareBasis | null
  unavailableLine: string | null
  /** Overview: how many wait for approval, when it is worth saying (`useWaitingForApproval`). */
  waiting?: number | null
  /** With a session picked: the compare year's sessions added to it (`useAddedIn`), named on a line of their own. */
  addedIn?: readonly AddedInRow[]
  /** The season on screen. */
  year: number
  compareYear?: number | null
}) {
  if (!basis && !unavailableLine) return null
  const line = (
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
      {waiting !== null && ' '}
      <WaitingLine count={waiting} />
    </p>
  )
  if (addedIn.length === 0 || compareYear === null) return line
  return (
    <div>
      {line}
      <AddedInLine rows={addedIn} year={year} priorYear={compareYear} className="mt-1" />
    </div>
  )
}
