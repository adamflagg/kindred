/** The lines that name the sessions added in to a prior figure, on every page that adds them: never only on hover. */
import { andList } from '../../utils/andList'
import { Fragment } from 'react'
import { formatCount } from '../../utils/numberFormat'
import {
  addedRows,
  type AddedCount,
  type AddedInRow,
  type NamedCount,
  type PickedName,
} from './namedCount'

export type { AddedInRow }

const counted = (session: NamedCount) => `${session.name} (${formatCount(session.prior)})`

/**
 * "To compare fairly, 2026’s **Session 2** also counts Session 1b (36), which ran during the same dates and isn’t offered
 * in 2027." (owner, 2026-12-22: plain words). `year` is the season on screen, which the added sessions have no match in.
 */
export function AddedInLine({
  rows,
  year,
  priorYear,
  note,
  className = 'mt-2',
}: {
  rows: readonly AddedInRow[]
  year: number
  priorYear: number
  note?: string | undefined
  className?: string
}) {
  if (rows.length === 0) return null
  const one = rows.length === 1 && rows[0]?.added.length === 1
  return (
    <p className={`text-muted-foreground text-xs ${className}`}>
      {`To compare fairly, ${String(priorYear)}’s `}
      {rows.map((row, i) => (
        <Fragment key={row.cmId}>
          {i > 0 && (i === rows.length - 1 ? ', and ' : ', ')}
          <b className="text-foreground font-medium">{row.name}</b>
          {` also counts ${andList(row.added.map(counted))}`}
        </Fragment>
      ))}
      {one
        ? `, which ran during the same dates and isn’t offered in ${String(year)}.`
        : `. They ran during the same dates and aren’t offered in ${String(year)}.`}
      {note && ` ${note}`}
    </p>
  )
}

/** What one earlier season added to the picked sessions. */
export interface AddedInSeason {
  year: number
  added: readonly AddedCount[]
}

/**
 * The same line where a page shows several earlier seasons (Trends > Overview): each season's added sessions, the newest
 * first. With one such season it is `AddedInLine`'s own sentence. `note` ends it, where the page's own figures need one.
 */
export function AddedInSeasonsLine({
  name,
  year,
  seasons,
  note,
}: {
  name: PickedName
  year: number
  seasons: readonly AddedInSeason[]
  note?: string
}) {
  const adding = seasons
    .filter((s) => s.added.length > 0)
    .map((s) => ({ year: s.year, rows: addedRows(name, s.added, s.year) }))
    .sort((a, b) => b.year - a.year)
  const [first] = adding
  if (first === undefined) return null
  if (adding.length === 1) {
    return (
      <AddedInLine rows={first.rows} year={year} priorYear={first.year} note={note} className="" />
    )
  }
  const hosts = new Set(adding.flatMap((s) => s.rows.map((row) => row.name)))
  const [host] = hosts
  const each = adding.map((s) => {
    const rows = s.rows.map((row) => {
      const added = andList(row.added.map(counted))
      return hosts.size > 1 ? `${added} with ${row.name}` : added
    })
    return `${andList(rows)} in ${String(s.year)}`
  })
  return (
    <p className="text-muted-foreground text-xs">
      {'To compare fairly, earlier seasons '}
      {hosts.size === 1 && (
        <>
          {'of '}
          <b className="text-foreground font-medium">{host}</b>{' '}
        </>
      )}
      {`also count sessions that ran during the same dates and aren’t offered in ${String(year)}: ${each
        .slice(0, -1)
        .join(', ')}, and ${String(each.at(-1))}.`}
      {note && ` ${note}`}
    </p>
  )
}
