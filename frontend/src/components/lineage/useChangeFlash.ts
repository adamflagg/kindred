/** When new data arrives, flashes the cards on show whose link, state or season it changed, once nothing moves. */
import { useEffect, useRef, type RefObject } from 'react'
import { cardOf, flashCard } from './cardFlash'
import { changedSessions } from './changedSessions'
import { isDue, type Session } from './lineageIndex'

export function useChangeFlash(
  root: RefObject<HTMLElement | null>,
  sessions: readonly Session[],
  still: boolean
): void {
  const seen = useRef(sessions)
  const changed = useRef(new Map<string, Session>())
  useEffect(() => {
    for (const s of changedSessions(seen.current, sessions)) changed.current.set(s.id, s)
    seen.current = sessions
    if (!still || !root.current) return
    for (const s of changed.current.values()) {
      const card = cardOf(root.current, s.id)
      if (card) flashCard(card, isDue(s))
    }
    changed.current.clear()
  }, [root, sessions, still])
}
