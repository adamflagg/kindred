/**
 * Brings a session's card into view and flashes it, whatever its season and tab: the panel's names and the drawer's
 * "Open 2025 in the book". What is asked for is kept until it is done, so a turn that is running delays it, never loses it.
 */
import { useEffect, useRef, useState, type RefObject } from 'react'
import { cardOf, flashCard } from './cardFlash'
import { isDue, sessionById, type Session } from './lineageIndex'
import { scrollToCard } from './ownScroll'

interface Wanted {
  readonly id: string
  /** It has been gone to once: if it is still not there, there is no way to it. */
  readonly gone: boolean
}

export function useShowCard({
  root,
  sessions,
  still,
  isShown,
  go,
}: {
  readonly root: RefObject<HTMLElement | null>
  readonly sessions: readonly Session[]
  /** Nothing on the page is moving. */
  readonly still: boolean
  readonly isShown: (session: Session) => boolean
  /** Turns to its season, or switches to its tab. */
  readonly go: (session: Session) => void
}): (session: Session) => void {
  const [wanted, setWanted] = useState<Wanted | null>(null)
  const act = useRef({ isShown, go })
  useEffect(() => {
    act.current = { isShown, go }
  })

  useEffect(() => {
    if (!wanted || !still) return
    let over = false
    // Out of the effect, because a turn commits its change at once.
    queueMicrotask(() => {
      if (over) return
      const session = sessionById(sessions, wanted.id)
      if (session && !act.current.isShown(session) && !wanted.gone) {
        setWanted({ ...wanted, gone: true })
        act.current.go(session)
        return
      }
      setWanted(null)
      const card = session && root.current && cardOf(root.current, session.id)
      if (!card) return
      scrollToCard(card)
      flashCard(card, isDue(session))
    })
    return () => {
      over = true
    }
  }, [wanted, still, sessions, root])

  return (session) => setWanted({ id: session.id, gone: false })
}
