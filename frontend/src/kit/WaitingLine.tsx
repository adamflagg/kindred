import type { ReactNode } from 'react'
import { Clock } from 'lucide-react'
import { formatCount } from '../utils/numberFormat'
import { KIT_WARN_INK, KIT_WARN_LINE } from './tokens'
import { waitingContext } from './waiting'

/**
 * "140 waiting for approval, so this will rise": beside an enrolled count set against last year, around an opening,
 * when the office has not caught up with the sign-ups (owner 2026-12-22). `count` null draws nothing; the page decides
 * how many is worth saying. Its changes turn grey through a `WaitingScope`.
 */
export function WaitingLine({ count }: { count: number | null }) {
  if (count === null) return null
  return (
    <span
      data-testid="waiting-line"
      className={`${KIT_WARN_LINE} ${KIT_WARN_INK} inline-flex items-center gap-1.5 px-2 py-0.5 text-xs whitespace-nowrap`}
    >
      <Clock className="h-3.5 w-3.5 flex-none" />
      <span>
        <b>{formatCount(count)} waiting for approval</b>, so this will rise
      </span>
    </span>
  )
}

/** The block of a page whose enrolled counts a `WaitingLine` speaks for: a plain div, `className` placing its children. */
export function WaitingScope({
  on,
  className,
  children,
}: {
  on: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <waitingContext.Provider value={on}>
      <div className={className}>{children}</div>
    </waitingContext.Provider>
  )
}
