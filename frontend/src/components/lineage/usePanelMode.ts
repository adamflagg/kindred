/**
 * Whether the to-link panel is open or folded into its rail. It opens with something to link on the right page; after
 * that only a click changes it, never a turn, and a click is remembered until the browser tab is reloaded. The one thing
 * it does by itself: when an edit takes the season on show from nothing to something, it opens, unless the user chose.
 */
import { useEffect, useRef, useState } from 'react'
import type { Session } from './lineageIndex'
import { dueCount, panelStartsOpen } from './panelItems'

/** How long the page shows what the edit did before the panel opens beside it. */
const OPEN_AFTER_MS = 350

let chosen: boolean | null = null

/** For tests: as after a reload. */
export function forgetPanelChoice(): void {
  chosen = null
}

interface Due {
  readonly season: number
  readonly count: number
}

export const opensByItself = (before: Due, now: Due): boolean =>
  before.season === now.season && before.count === 0 && now.count > 0

export interface PanelMode {
  readonly open: boolean
  /** The user's click. */
  readonly choose: (open: boolean) => void
}

export function usePanelMode(
  all: readonly Session[],
  right: number,
  motion: {
    /** Nothing on the page is moving. The panel waits for that before it opens by itself. */
    readonly still: boolean
    /** Plays the open or the fold, calling `change` when the page may change; not calling it drops the click. */
    readonly run: (change: () => void, open: boolean) => void
  }
): PanelMode {
  const { still } = motion
  const [open, setOpen] = useState(() => chosen ?? panelStartsOpen(all, right))
  const now: Due = { season: right, count: dueCount(all, right) }
  const [seen, setSeen] = useState(now)
  const [wanted, setWanted] = useState(false)
  if (seen.season !== now.season || seen.count !== now.count) {
    setSeen(now)
    setWanted(opensByItself(seen, now) || (wanted && seen.season === now.season && now.count > 0))
  }

  const run = useRef(motion.run)
  useEffect(() => {
    run.current = motion.run
  })

  useEffect(() => {
    if (!wanted || open || !still) return
    const timer = setTimeout(() => {
      if (chosen !== null) return
      run.current(() => {
        setWanted(false)
        setOpen(true)
      }, true)
    }, OPEN_AFTER_MS)
    return () => clearTimeout(timer)
  }, [wanted, open, still])

  return {
    open,
    choose: (next) =>
      motion.run(() => {
        chosen = next
        setWanted(false)
        setOpen(next)
      }, next),
  }
}
