/**
 * A menu and a small confirm lie over the drawer with no scrim of their own, and close on the mousedown. The click that
 * follows then lands on the drawer's scrim, which would close the drawer too: the drawer asks here first.
 */
import { useEffect } from 'react'

let open = 0

/** Counts the caller as such a layer while it is mounted. */
export function useLightLayer(): void {
  useEffect(() => {
    open++
    return () => {
      open--
    }
  }, [])
}

export const lightLayerOpen = (): boolean => open > 0
