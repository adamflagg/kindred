/**
 * QueryGuard - Loading/error/empty state handler for any data-fetching surface (kit `state` family).
 *
 * Eliminates boilerplate loading/error/empty state patterns that were
 * repeated across 5+ metrics page components (~25 lines each).
 *
 * D-UNCOVERED (owner, 2026-10-15; #3207): an error offers "Try again" (the app itself asks once more only when the
 * connection drops or the server is briefly away: utils/queryRetry.ts), and while the previous result stands in for
 * the next one (`keepPreviousData`) the old numbers dim and go inert under "Loading 2025…", so a new season's
 * label never sits over the old season's numbers unmarked. When a refresh fails after the page is up, the page stays
 * under one line that says so (`FailedLine`), also when parts of it with a guard of their own failed too. Pages that handle their states inline use `LoadError`,
 * `FailedLine` and `Busy` directly.
 */

import { useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { lineAboveContext } from './lineAbove'
import { EmptyPanel, ErrorPanel, LoadingBlock, Spinner, StateLine } from './States'
import { KIT_BTN, KIT_LINK_SM } from './tokens'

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

/** The band is as dark in both themes, so its red is the same in both. */
const BAND_FAILED =
  'flex-none text-[13px] leading-5 whitespace-nowrap text-red-200 dark:text-red-200'
const BAND_AGAIN = 'font-medium text-white underline dark:text-white'

/**
 * One small line with "Try again", where the failed panel would be too much. By default it stands over a page that keeps
 * its data when a later refresh failed (owner, 2026-12-26): `QueryGuard` and `Busy` draw it, and a page with neither puts
 * it above what it keeps. With words of its own it names something small that could not be read.
 */
export function FailedLine({
  look,
  onRetry,
  className = 'mb-2',
  children = 'The last refresh failed, so this may be out of date.',
}: {
  /** On the green band of a board (`SessionHead`), where the red of the page is too dark. */
  look?: 'band'
  onRetry?: (() => void) | undefined
  /** Placement only. */
  className?: string
  children?: ReactNode
}) {
  const again = onRetry && (
    <>
      {' '}
      <button
        type="button"
        data-app-chrome
        className={look === 'band' ? BAND_AGAIN : KIT_LINK_SM}
        onClick={onRetry}
      >
        Try again
      </button>
    </>
  )
  if (look === 'band')
    return (
      <p className={BAND_FAILED}>
        {children}
        {again}
      </p>
    )
  return (
    <StateLine tone="error" small className={className}>
      {children}
      {again}
    </StateLine>
  )
}

/**
 * The busy cue: while `busy`, the children dim and go inert under "Loading {what}…". By default they are drawn afresh when
 * it starts and ends, so a table forgets its sort; `steady` keeps them, for a page whose own controls start the wait. It
 * puts two plain wrappers around the children, so use it round a page's one root element.
 *
 * One line for a page: a part inside whose refresh failed too draws none, and Try again asks for it as well.
 */
export function Busy({
  busy,
  what,
  steady = false,
  refreshFailed = false,
  failedWords,
  onRetry,
  children,
}: {
  busy: boolean | undefined
  what: string | undefined
  steady?: boolean
  /** The page is up and its last refresh failed: `FailedLine` stands above it. */
  refreshFailed?: boolean
  /** What that line says when it is not about a refresh: a compare year never read (`utils/failedReads.ts`). */
  failedWords?: string | undefined
  onRetry?: (() => void) | undefined
  children: ReactNode
}) {
  const above = useContext(lineAboveContext)
  // Words of its own say something else than the line above, so they always show.
  const plain = refreshFailed && failedWords === undefined
  const joins = plain && above !== null
  useEffect(() => (joins && onRetry ? above(onRetry) : undefined), [joins, above, onRetry])
  const [parts] = useState(() => new Set<() => void>())
  const join = useCallback(
    (retry: () => void) => {
      parts.add(retry)
      return () => void parts.delete(retry)
    },
    [parts]
  )
  const retryAll = onRetry && (() => [onRetry, ...parts].forEach((retry) => retry()))
  // The note keeps its own place in the tree, so the page under it is never drawn afresh when it comes or goes.
  const note = refreshFailed && !joins && <FailedLine onRetry={retryAll}>{failedWords}</FailedLine>
  const page = (
    <lineAboveContext.Provider value={plain && !joins && onRetry ? join : above}>
      {children}
    </lineAboveContext.Provider>
  )
  if (!busy && !steady) {
    return (
      <>
        {note}
        {page}
      </>
    )
  }
  const region = (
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
        {page}
      </div>
    </div>
  )
  return (
    <>
      {note}
      {region}
    </>
  )
}

interface QueryGuardProps<T> {
  isLoading: boolean
  /** The read's own error, as it is: with `data` it is a refresh that failed, and the page stays under one line. */
  error: Error | null
  /** Undefined until the read has loaded. A page made of several reads gives it only once all of them have. */
  data: T | undefined
  /** With `data`: what the one line says in place of "The last refresh failed" (`Busy`). */
  failedWords?: string | undefined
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
  failedWords,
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

  if (error && !data) {
    return <LoadError label={label} error={error} onRetry={onRetry} frame={frame} />
  }

  if (!data) {
    return <EmptyPanel frame={frame} title={emptyMessage ?? 'No data available'} />
  }

  return (
    <Busy
      busy={isPlaceholderData}
      what={loadingLabel}
      refreshFailed={error !== null}
      failedWords={failedWords}
      onRetry={onRetry}
    >
      {children(data)}
    </Busy>
  )
}
