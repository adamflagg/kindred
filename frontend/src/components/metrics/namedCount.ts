import { pickedSessionName } from '../../utils/sessionName'
import { formatCount } from '../../utils/numberFormat'
import { foldName } from './foldedLine'

export interface NamedCount {
  name: string
  prior: number
}

/** "2a (14)": a session and its own figure, without the word "Session". */
export const namedCount = (session: NamedCount) =>
  `${foldName(session.name)} (${formatCount(session.prior)})`

/** The added sessions as the picked one beside them is named, each by `year`, their own season. */
export const namedAdded = (added: readonly NamedCount[], year: number): NamedCount[] =>
  added.map((s) => ({ ...s, name: pickedSessionName({ name: s.name, year }) }))
