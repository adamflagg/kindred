import { createContext } from 'react'

/** How far down the page a row begins by itself. Held in view (`sticky`) it reports the place it is held at instead. */
export function placeInPage(row: HTMLElement): number {
  row.style.position = 'static'
  const top = row.getBoundingClientRect().top + window.scrollY
  row.style.position = ''
  return top
}

/** What a tab in a held tab row tells it (`StickyNav`), so that the tab opens at its start. `tab` is the tab's own id. */
interface HeldTabs {
  /** A click is about to open the tab. */
  readonly opening: (tab: string) => void
  /** The tab is the open one, and its page is drawn. */
  readonly opened: (tab: string) => void
}

/** Null outside a tab row that is held in view: there a tab scrolls nothing. */
export const heldTabsContext = createContext<HeldTabs | null>(null)
