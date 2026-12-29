/** A session's Max in words: the most campers staff would enroll, typed on Manage › Registration (#2942). */
import { formatCount } from './numberFormat'
import { sessionName } from './sessionName'

/** What a session's Max waits on, by its short name: the session itself, or its all-gender cabins. */
export const maxWaits = (
  row: {
    session_name: string
    session_type?: string | null | undefined
    max_missing?: readonly string[] | null | undefined
  },
  year: number
): string[] =>
  (row.max_missing ?? []).map((name) =>
    sessionName(name, name === row.session_name ? (row.session_type ?? '') : 'ag', 'short', year)
  )

/** "not set", naming what it waits on when the others have theirs: Overview's Capacity column. */
export const notSet = (waits: readonly string[] = []): string =>
  `not set${waits.length > 0 ? ` for ${waits.join(', ')}` : ''}`

/** "Max not set", on every other page. */
export const maxGap = (waits?: readonly string[]): string => `Max ${notSet(waits)}`

/** Places left under the Max, or how far over it. */
export const placesLeft = (left: number): string =>
  left < 0 ? `${formatCount(-left)} over` : formatCount(left)
