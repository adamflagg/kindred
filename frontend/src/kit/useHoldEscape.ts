import { useEffect } from 'react'

import { acquireOverlayToken, releaseOverlayToken } from './modalStack'

/**
 * Holds the top of the Esc stack (`modalStack.ts`) while a Headless list is open. Headless closes the list on Esc by
 * itself, but an editor or panel listens on `document` first: with nothing on the stack for the list, it took the key
 * and closed itself, unsaved typing and all (owner 2026-12-21). This only stands in the way; it closes nothing.
 * Every kit Listbox calls it from inside its button, where Headless says whether the list is open.
 */
export function useHoldEscape(open: boolean): void {
  useEffect(() => {
    if (!open) return
    const token = acquireOverlayToken()
    return () => releaseOverlayToken(token)
  }, [open])
}
