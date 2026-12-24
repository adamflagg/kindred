/**
 * QueryGuard - Loading/error/empty state handler for any data-fetching surface (kit `state` family).
 *
 * Eliminates boilerplate loading/error/empty state patterns that were
 * repeated across 5+ metrics page components (~25 lines each).
 *
 * D-UNCOVERED (owner, 2026-10-15; #3207): an error offers "Try again" (the app itself asks once more only when the
 * connection drops or the server is briefly away: utils/queryRetry.ts), and while the previous result stands in for
 * the next one (`keepPreviousData`) the old numbers dim and go inert under "Loading 2025…", so a new season's
 * label never sits over the old season's numbers unmarked. Pages that handle their states inline
 * use `LoadError` and `Busy` directly.
 */

import type { ReactNode } from 'react'
import { AlertCircle } from 'lucide-react'
import { LoadingBlock, Spinner, StateLine } from './States'
import { KIT_BTN } from './tokens'

/** The red error line, with "Try again" when the page can refetch. */
export function LoadError({
  label,
  error,
  onRetry,
}: {
  label: string
  error: Error
  onRetry?: (() => void) | undefined
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 py-12">
      <div className="flex items-center text-red-600 dark:text-red-400">
        <AlertCircle className="mr-2 h-6 w-6" />
        <span>
          Failed to load {label} data: {error.message}
        </span>
      </div>
      {onRetry && (
        <button type="button" data-app-chrome className={KIT_BTN} onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  )
}

/**
 * The busy cue: while `busy`, the children dim and go inert under "Loading {what}…". By default they are drawn afresh when
 * it starts and ends, so a table forgets its sort; `steady` keeps them, for a page whose own controls start the wait. It
 * puts two plain wrappers around the children, so use it round a page's one root element.
 */
export function Busy({
  busy,
  what,
  steady = false,
  children,
}: {
  busy: boolean | undefined
  what: string | undefined
  steady?: boolean
  children: ReactNode
}) {
  if (!busy && !steady) return <>{children}</>
  return (
    <div className={busy ? 'space-y-2' : undefined}>
      {busy && (
        <p className="text-muted-foreground flex items-center gap-1.5 text-sm">
          <Spinner size="4" tone="primary" />
          {what ? `Loading ${what}…` : 'Loading…'}
        </p>
      )}
      <div
        inert={Boolean(busy)}
        className={
          busy ? 'pointer-events-none opacity-50 transition-opacity select-none' : undefined
        }
      >
        {children}
      </div>
    </div>
  )
}

interface QueryGuardProps<T> {
  isLoading: boolean
  error: Error | null
  data: T | undefined
  label: string
  emptyMessage?: string
  /** Refetch, offered as "Try again" on an error. */
  onRetry?: (() => void) | undefined
  /** The query is showing the previous result while the next loads. */
  isPlaceholderData?: boolean | undefined
  /** What is loading, for "Loading 2025…": the season (or scope) being fetched. */
  loadingLabel?: string | undefined
  children: (data: T) => ReactNode
}

export function QueryGuard<T>({
  isLoading,
  error,
  data,
  label,
  emptyMessage,
  onRetry,
  isPlaceholderData,
  loadingLabel,
  children,
}: QueryGuardProps<T>) {
  if (isLoading) {
    return <LoadingBlock variant="page">Loading {label} data...</LoadingBlock>
  }

  if (error) {
    return <LoadError label={label} error={error} onRetry={onRetry} />
  }

  if (!data) {
    return (
      <StateLine tone="muted" as="div" className="flex items-center justify-center py-12">
        {emptyMessage ?? 'No data available'}
      </StateLine>
    )
  }

  return (
    <Busy busy={isPlaceholderData} what={loadingLabel}>
      {children(data)}
    </Busy>
  )
}
