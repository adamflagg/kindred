/** A session's Max in words: the most campers staff would enroll, typed on Manage › Registration (#2942). */
import { formatCount } from './numberFormat'
import { sessionName } from './sessionName'

/** "Max not set", naming the session or all-gender cabins it waits on when the others have theirs. */
export function maxGap(missing: readonly string[] | null | undefined): string {
  const names = (missing ?? []).map((name) => sessionName(name, undefined, 'short'))
  return `Max not set${names.length > 0 ? ` for ${names.join(', ')}` : ''}`
}

/** Places left under the Max, or how far over it. */
export const placesLeft = (left: number): string =>
  left < 0 ? `${formatCount(-left)} over` : formatCount(left)
