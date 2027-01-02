/**
 * Analytics › Today (#3207 PR 8): the small pieces every card shares.
 */
import type { ReactNode } from 'react'
import { Busy, FailedLine, LoadError } from '../../../kit/QueryGuard'
import { unreadWords } from '../../../utils/failedReads'
import { formatCount } from '../../../utils/numberFormat'
import { DELTA_INK, deltaInk, type DeltaKind } from '../../../utils/deltaTokens'
import { EmptyPanel, LoadingBlock } from '../../../kit/States'
import { useWaiting } from '../../../kit/waiting'

/**
 * A change against last year in the app-wide delta tokens: "▲ 5", "▼ 22", "level", or "—" when last
 * year's figure can't be had. In a `WaitingScope` a gain or a shortfall is grey.
 */
export function Change({
  now,
  prior,
  kind = 'up-good',
  testId,
}: {
  /** Null: last year cancelled all of this year's, so there is no change whatever else it ran. */
  now: number | null
  prior: number | null | undefined
  kind?: DeltaKind
  testId?: string
}) {
  const waiting = useWaiting()
  if (now === null || prior == null) {
    return (
      <span data-testid={testId} className={DELTA_INK.neutral}>
        —
      </span>
    )
  }
  const delta = now - prior
  if (delta === 0) {
    return (
      <span data-testid={testId} className={`${DELTA_INK.neutral} font-semibold`}>
        level
      </span>
    )
  }
  return (
    <span
      data-testid={testId}
      className={`font-semibold tabular-nums ${deltaInk(delta, kind, waiting)}`}
    >
      {delta > 0 ? '▲' : '▼'} {formatCount(Math.abs(delta))}
    </span>
  )
}

/** The card's own loading, error ("Try again") and busy states, so one card never takes another down. */
export function CardState<T>({
  label,
  query,
  onRetry,
  busyWhat,
  notRead,
  failedLine,
  frame = true,
  children,
}: {
  label: string
  query: {
    data: T | undefined
    isLoading: boolean
    error: Error | null
    isPlaceholderData?: boolean
  }
  onRetry: () => void
  busyWhat: string
  /** What the card's answer could not read, in words: the card stays and the line over it says so. */
  notRead?: string | null
  /** Said on one line in place of the failed panel, which repeats the server's own words. */
  failedLine?: string
  /** False inside a card that already draws the box. */
  frame?: boolean
  children: (data: T) => ReactNode
}) {
  if (query.isLoading) {
    return <LoadingBlock>Loading {label}…</LoadingBlock>
  }
  if (query.error && query.data === undefined) {
    if (failedLine) return <FailedLine onRetry={onRetry}>{failedLine}</FailedLine>
    return <LoadError label={label} error={query.error} onRetry={onRetry} frame={frame} />
  }
  if (query.data === undefined) {
    return <EmptyPanel frame={frame} title={`No ${label} data yet`} />
  }
  return (
    <Busy
      busy={query.isPlaceholderData}
      what={busyWhat}
      refreshFailed={query.error !== null || Boolean(notRead)}
      failedWords={notRead ? unreadWords(notRead, query.error !== null) : undefined}
      onRetry={onRetry}
    >
      {children(query.data)}
    </Busy>
  )
}
