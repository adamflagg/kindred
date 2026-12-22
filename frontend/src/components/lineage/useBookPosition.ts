/**
 * Which two seasons and which tab the book is open at, and their URL. It opens on the app's season; `?book=` (the
 * right page) and `?type=` win over it, and every turn and tab switch writes both, replacing.
 *
 * Not `?year=`: that is the season being viewed on every page (`CurrentYearContext`), so writing it here would change
 * the season in the app's bar on every turn, and turning a page must not. A link here with `?year=` still opens on that
 * season, because it is the app's season by then.
 *
 * A turn needs its change in the page at once, and the router commits a URL later, so the position is held here too. A
 * link that names another page of the book is followed; the book's own writes carry `OWN` and are not.
 */
import { useState } from 'react'
import { useLocation, useSearchParams } from 'react-router'
import type { SessionLineageExplorerResponse } from '../../types/api-generated'

export const BOOK_PARAM = 'book'

const OWN = 'lineage-book'

type Data = Pick<
  SessionLineageExplorerResponse,
  'seasons' | 'first_season' | 'newest_season' | 'tabs' | 'sessions'
>

export interface BookPosition {
  tab: string
  /** The older season, on the left page; the right page is the season after it. */
  left: number
  setTab: (tab: string) => void
  setLeft: (left: number) => void
  /** Both at once. */
  goTo: (next: { tab: string; left: number }) => void
}

const hasSessions = (data: Data, season: number) => data.sessions.some((s) => s.season === season)

/** The left page that puts `right` on the right one. The first season can only sit on the left. */
const leftOf = (data: Data, right: number) =>
  Math.max(data.first_season, Math.min(right, data.newest_season) - 1)

/** The left page for the app's season, or null when the book has nothing of that season. */
export const leftForSeason = (data: Data, season: number): number | null =>
  hasSessions(data, season) ? leftOf(data, season) : null

function openingLeft(data: Data, param: string | null, initialSeason: number): number {
  const asked = data.seasons.find((y) => String(y) === param)
  if (asked !== undefined) return leftOf(data, asked)
  return (
    leftForSeason(data, initialSeason) ??
    leftOf(data, Math.max(...data.sessions.map((s) => s.season)))
  )
}

export function useBookPosition(data: Data, initialSeason: number): BookPosition {
  const [params, setParams] = useSearchParams()
  const { state } = useLocation()
  const opening = () => ({
    tab: params.get('type') ?? '',
    left: openingLeft(data, params.get(BOOK_PARAM), initialSeason),
  })
  const [at, setAt] = useState(opening)

  const asked = `${params.get('type') ?? ''} ${params.get(BOOK_PARAM) ?? ''}`
  const [seen, setSeen] = useState(asked)
  if (asked !== seen) {
    setSeen(asked)
    if (state !== OWN) setAt(opening())
  }
  // A refetch can drop a tab, so the choice is checked on every render, not only on the way in.
  const tab = data.tabs.some((t) => t.key === at.tab) ? at.tab : (data.tabs[0]?.key ?? '')

  const go = (next: { tab: string; left: number }) => {
    setAt(next)
    setParams(
      (prev) => {
        const search = new URLSearchParams(prev)
        search.set(BOOK_PARAM, String(next.left + 1))
        search.set('type', next.tab)
        return search
      },
      { replace: true, state: OWN }
    )
  }
  return {
    tab,
    left: at.left,
    setTab: (next) => go({ tab: next, left: at.left }),
    setLeft: (left) => go({ tab, left }),
    goTo: go,
  }
}
