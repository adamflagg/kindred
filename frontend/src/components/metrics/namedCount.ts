import { detailSessionName } from '../../utils/sessionName'
import { formatCount } from '../../utils/numberFormat'
import { foldName } from './foldedLine'

export interface NamedCount {
  name: string
  prior: number
}

/** "2a (14)": a session and its own figure, without the word "Session". */
export const namedCount = (session: NamedCount) =>
  `${foldName(session.name)} (${formatCount(session.prior)})`

/** The added sessions by the names staff gave them in `year`, their own season. */
export const namedAdded = (added: readonly NamedCount[], year: number): NamedCount[] =>
  added.map((s) => ({ ...s, name: detailSessionName(s.name, year) }))
