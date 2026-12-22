import { useEffect } from 'react'
import { sessionById, type Session } from './lineageIndex'

/** The session an overlay is open on, read from the data on every render. Closes the overlay once the data has lost it. */
export function useLiveSession(
  all: readonly Session[],
  id: string,
  onClose: () => void
): Session | undefined {
  const session = sessionById(all, id)
  const gone = session === undefined
  useEffect(() => {
    if (gone) onClose()
  }, [gone, onClose])
  return session
}
