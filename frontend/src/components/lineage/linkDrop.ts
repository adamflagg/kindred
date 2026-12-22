/** What can be dragged onto what, to link it: a session of the right page onto a card of the season before. */
import { isMarker, named, nightsText, type Session } from './lineageIndex'

export const mayDrag = (s: Session, right: number): boolean => s.season === right && !isMarker(s)

/** Its only current link is no target: a drop there would change nothing. */
export const takesLink = (target: Session, dragged: Session): boolean =>
  target.season === dragged.season - 1 &&
  !isMarker(target) &&
  !(dragged.prev.length === 1 && dragged.prev[0] === target.id)

/** Under the dragged name: what to do with it, or what a drop here does. */
export function dragWords(dragged: Session, over: Session | null): string {
  if (over) return `Link to ${named(over)}`
  const nights = dragged.nights === null ? '' : `, ${nightsText(dragged.nights)}`
  return `${dragged.season}${nights}. Drop on the ${dragged.season - 1} session it continues`
}
