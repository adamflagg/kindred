/**
 * What a save (or anyone else's) changed on the page, read off the data: the sessions whose link, state or season is
 * not what it was. Their cards flash when the new data arrives. A session that came or went has no "before".
 */
import type { Session } from './lineageIndex'

const linkOf = (s: Session): string =>
  JSON.stringify([s.season, s.state, s.link, s.kept, s.marker, s.check, s.not_same, s.prev])

export function changedSessions(before: readonly Session[], after: readonly Session[]): Session[] {
  const was = new Map(before.map((s) => [s.id, linkOf(s)]))
  return after.filter((s) => was.has(s.id) && was.get(s.id) !== linkOf(s))
}
