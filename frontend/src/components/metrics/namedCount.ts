import { formatCount } from '../../utils/numberFormat'
import { foldName } from './foldedLine'

export interface NamedCount {
  name: string
  prior: number
}

/** "2a (14)": a session and its own figure, without the word "Session". */
export const namedCount = (session: NamedCount) =>
  `${foldName(session.name)} (${formatCount(session.prior)})`
