/**
 * Analytics › Today (#3207 PR 8): the small pieces every card shares.
 */
import { Fragment, type ReactNode } from 'react'
import { HELP_HEADER } from '../../../kit/kitStyles'
import { Tooltip } from '../../../kit/Tooltip'
import type { ApiTodayPriorPart } from '../../../types/api-types'
import { Busy, LoadError } from '../../../kit/QueryGuard'
import { formatCount } from '../../../utils/numberFormat'
import { DELTA_INK, deltaInk, type DeltaKind } from '../../../utils/deltaTokens'
import { PRIORITY_DAY_PENDING, PRIORITY_DAY_PENDING_CLASS } from '../../../utils/priorityDay'
import { foldedLine } from './todayModel'
import { LoadingBlock, StateLine } from '../../../kit/States'

/**
 * A change against last year in the app-wide delta tokens: "▲ 5", "▼ 22", "level", or "—" when last
 * year's figure can't be had. On the priority date itself a same-point change waits a day (ruling 9).
 */
export function Change({
  now,
  prior,
  kind = 'up-good',
  pending = false,
  testId,
}: {
  now: number
  prior: number | null | undefined
  kind?: DeltaKind
  pending?: boolean
  testId?: string
}) {
  if (pending) {
    return (
      <span data-testid={testId} className={PRIORITY_DAY_PENDING_CLASS}>
        {PRIORITY_DAY_PENDING}
      </span>
    )
  }
  if (prior == null) {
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
    <span data-testid={testId} className={`font-semibold tabular-nums ${deltaInk(delta, kind)}`}>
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
  children: (data: T) => ReactNode
}) {
  if (query.isLoading) {
    return <LoadingBlock variant="card">Loading {label}…</LoadingBlock>
  }
  if (query.error) return <LoadError label={label} error={query.error} onRetry={onRetry} />
  if (query.data === undefined) {
    return (
      <StateLine tone="mutedSm" as="div" className="py-8 text-center">
        No {label} data yet
      </StateLine>
    )
  }
  return (
    <Busy busy={query.isPlaceholderData} what={busyWhat}>
      {children(query.data)}
    </Busy>
  )
}

/**
 * A prior-year figure (PR 8b). From one last-year session alone it is plain text. When embedded sessions
 * folded into it (#15), or last year's session ran in parts, it is the kit's dotted-underline trigger
 * (HELP_HEADER), and hover, focus or a click-to-pin opens ui/Tooltip's bubble with the breakdown on one line
 * (#50, wording A, the round-5 mock): "2026: Session 2 268 · Starter Camp 2 58 · Session 3 66" (a folded name drops its
 * "Session "). The note on sessions added in shows only when one folded in.
 */
export function FoldedFigure({
  parts,
  priorYear,
  children,
}: {
  parts: readonly ApiTodayPriorPart[] | null
  priorYear: number
  children: ReactNode
}) {
  if (!parts) return <>{children}</>
  return (
    <Tooltip
      className={`${HELP_HEADER} rounded-sm p-0 font-normal tabular-nums`}
      content={
        <>
          <div>
            <span className="text-foreground font-semibold">{String(priorYear)}:</span>{' '}
            {foldedLine(parts).map(([name, n], i) => (
              <Fragment key={`${name}-${String(i)}`}>
                {i > 0 && ' · '}
                {name} <span className="font-semibold tabular-nums">{formatCount(n)}</span>
              </Fragment>
            ))}
          </div>
          {parts.some((p) => p.folded) && (
            <div className="text-muted-foreground mt-1">
              Sessions with no {String(priorYear + 1)} match are added to the session that contains
              them. Today only.
            </div>
          )}
        </>
      }
    >
      {children}
    </Tooltip>
  )
}
