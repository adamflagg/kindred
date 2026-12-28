import { useCallback, useEffect, useRef } from 'react'

/**
 * For work that waits on the server: whether what it was started for (a session, a camper, one opening of a window)
 * is still what is on screen when the answer comes. Ask the function of the render the work began in.
 */
export function useStillShown(what: string): () => boolean {
  const shown = useRef<string | null>(null)
  useEffect(() => {
    shown.current = what
    return () => {
      shown.current = null
    }
  }, [what])
  return useCallback(() => shown.current === what, [what])
}
