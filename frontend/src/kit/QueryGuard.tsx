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
import { EmptyPanel, ErrorPanel, LoadingBlock, Spinner } from './States'
import { KIT_BTN } from './tokens'

/** The failed panel, with "Try again" when the page can refetch. */
export function LoadError({
  label,
  error,
  onRetry,
  frame = true,
}: {
  label: string
  error: Error
  onRetry?: (() => void) | undefined
  /** False inside a card that already draws the box. */
  frame?: boolean
}) {
  return (
    <ErrorPanel
      frame={frame}
      title={`Failed to load ${label} data: ${error.message}`}
      action={
        onRetry && (
          <button type="button" data-app-chrome className={KIT_BTN} onClick={onRetry}>
            Try again
          </button>
        )
      }
    />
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
  /** False inside a card that already draws the box: the failed and empty panels drop their border. */
  frame?: boolean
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
  frame = true,
  children,
}: QueryGuardProps<T>) {
  if (isLoading) {
    return <LoadingBlock>Loading {label} data...</LoadingBlock>
  }

  if (error) {
    return <LoadError label={label} error={error} onRetry={onRetry} frame={frame} />
  }

  if (!data) {
    return <EmptyPanel frame={frame} title={emptyMessage ?? 'No data available'} />
  }

  return (
    <Busy busy={isPlaceholderData} what={loadingLabel}>
      {children(data)}
    </Busy>
  )
}
