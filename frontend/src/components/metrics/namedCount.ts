import { pickedSessionName } from '../../utils/sessionName'
import { formatCount } from '../../utils/numberFormat'
import { foldName } from './foldedLine'

export interface NamedCount {
  name: string
  prior: number
}

/** One added to a picked session: `added_to` is that session, which matters once several are picked. */
export interface AddedCount extends NamedCount {
  added_to?: number
}

/** "2a (14)": a session and its own figure, without the word "Session". */
export const namedCount = (session: NamedCount) =>
  `${foldName(session.name)} (${formatCount(session.prior)})`

/** The added sessions as the picked one beside them is named, each by `year`, their own season. */
export const namedAdded = (added: readonly NamedCount[], year: number): NamedCount[] =>
  added.map((s) => ({ ...s, name: pickedSessionName({ name: s.name, year }) }))

/** One of this year's sessions and the sessions added to its prior figure. */
export interface AddedInRow {
  cmId: number
  name: string
  added: readonly NamedCount[]
}

/** The one picked session by name, or with several picked, what to call each by its CampMinder ID. */
export type PickedName = string | ((cmId: number) => string)

/** A row for each picked session that anything was added to, in the order the server names them. */
export function addedRows(
  name: PickedName,
  added: readonly AddedCount[],
  priorYear: number
): AddedInRow[] {
  const rows = new Map<string, { cmId: number; added: AddedCount[] }>()
  for (const session of added) {
    const cmId = session.added_to ?? 0
    const host = typeof name === 'string' ? name : name(cmId)
    const row = rows.get(host)
    if (row) row.added.push(session)
    else rows.set(host, { cmId, added: [session] })
  }
  return [...rows].map(([host, row]) => ({
    cmId: row.cmId,
    name: host,
    added: namedAdded(row.added, priorYear),
  }))
}
