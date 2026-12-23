/** The line that names the sessions added in to a prior figure, on every page that adds them: never only on hover. */
import { Fragment } from 'react'
import { namedCount, type NamedCount } from './namedCount'

/** One of this year's sessions and the sessions added to its prior figure. */
export interface AddedInRow {
  cmId: number
  name: string
  added: readonly NamedCount[]
}

function listed(items: readonly string[]): string {
  return items.length < 2
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${String(items.at(-1))}`
}

/** "Added in, as Today does: **Session 2** includes 2025’s 2a (14) and Starter Camp 2 (10)." */
export function AddedInLine({
  rows,
  priorYear,
  className = 'mt-2',
}: {
  rows: readonly AddedInRow[]
  priorYear: number
  className?: string
}) {
  if (rows.length === 0) return null
  return (
    <p className={`text-muted-foreground text-xs ${className}`}>
      Added in, as Today does:{' '}
      {rows.map((row, i) => (
        <Fragment key={row.cmId}>
          {i > 0 && ' · '}
          <b className="text-foreground font-medium">{row.name}</b>
          {` includes ${String(priorYear)}’s ${listed(row.added.map(namedCount))}`}
        </Fragment>
      ))}
      .
    </p>
  )
}
