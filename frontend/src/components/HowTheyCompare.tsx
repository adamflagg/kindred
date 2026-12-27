/**
 * Compare's column beside the list: every score before and after next to each other, then who is placed and how much
 * changes (owner, 2026-12-26, look review 4: "Beside the list"). It answers "is the second plan better" while the list
 * answers "who moves", so the page keeps it in view as the list scrolls.
 *
 * The scores come from the validator and the campers from the page's own comparison. They load and fail apart: a cabin
 * read that fails leaves the scores, and a validation that fails leaves the campers.
 */
import type { ValidationStatistics } from '../services/solver'
import { BeforeAfter, BeforeAfterRow, type BeforeAfterChange } from '../kit/BeforeAfter'
import { QueryGuard } from '../kit/QueryGuard'

type Stats = ValidationStatistics | null | undefined

export interface HowTheyCompareProps {
  isLoading: boolean
  error: Error | null
  onRetry?: () => void
  before: Stats
  after: Stats
  /** The page's comparison; undefined until both sides are read. */
  moves:
    | {
        totalCampers: { left: number; right: number }
        movedCount: number
        newlyAssignedCount: number
        newlyUnassignedCount: number
        unchangedCount: number
        changePercentage: number
      }
    | undefined
  /** Count the moved, new and gone here: Split View has no filter that does. */
  sayMoves: boolean
}

/** One side's share: the percentage, and the counts behind it. */
interface Share {
  percent: number
  met: number
  of: number
}

const shareOf = (met = 0, of = 0): Share => ({
  percent: of > 0 ? Math.round((met / of) * 100) : 0,
  met,
  of,
})

const oneRequest = (s: ValidationStatistics) =>
  shareOf(s.mp_campers_with_at_least_one_satisfied, s.mp_campers_total)
const allRequests = (s: ValidationStatistics) =>
  shareOf(s.mp_campers_with_all_satisfied, s.mp_campers_total)
/** The validator's own rate, as everywhere else that shows it. */
const staffRequests = (s: ValidationStatistics): Share => ({
  percent: Math.round((s.staff_request_satisfaction_rate ?? 0) * 100),
  met: s.satisfied_staff_requests ?? 0,
  of: s.staff_requests ?? 0,
})

function changeOf(
  before: number,
  after: number,
  moreIsBetter: boolean
): BeforeAfterChange | undefined {
  if (before === after) return undefined
  const moved = after > before ? 'up' : 'down'
  return { moved, verdict: after > before === moreIsBetter ? 'better' : 'worse' }
}

/** A share of campers or requests: more is better. Nobody to count on a side, nothing to judge. */
function ShareRow({
  label,
  before,
  after,
  share,
  unit = '',
  testId,
}: {
  label: string
  before: Stats
  after: Stats
  share: (s: ValidationStatistics) => Share
  unit?: string
  testId: string
}) {
  const b = before ? share(before) : null
  const a = after ? share(after) : null
  const counts = (side: Share | null, what = '') =>
    side ? `${String(side.met)} of ${String(side.of)}${what}` : 'not available'
  return (
    <BeforeAfterRow
      label={label}
      before={b ? `${String(b.percent)}%` : '—'}
      after={a ? `${String(a.percent)}%` : '—'}
      change={a && b && a.of > 0 && b.of > 0 ? changeOf(b.percent, a.percent, true) : undefined}
      detail={`${counts(b)} before, ${counts(a, unit)} after`}
      testId={testId}
    />
  )
}

/** A count of campers or families to worry about: fewer is better. */
function CountRow({
  label,
  before,
  after,
  testId,
}: {
  label: string
  before: number | undefined
  after: number | undefined
  testId: string
}) {
  return (
    <BeforeAfterRow
      label={label}
      before={before ?? '—'}
      after={after ?? '—'}
      change={
        before !== undefined && after !== undefined ? changeOf(before, after, false) : undefined
      }
      testId={testId}
    />
  )
}

export function HowTheyCompare({
  isLoading,
  error,
  onRetry,
  before,
  after,
  moves,
  sayMoves,
}: HowTheyCompareProps) {
  const sides = { before, after }
  return (
    <BeforeAfter title="How they compare" before="Before" after="After">
      <QueryGuard
        isLoading={isLoading}
        error={error}
        // One side's score alone is no comparison.
        data={error && !(before && after) ? undefined : (before ?? after ?? undefined)}
        label="validation"
        onRetry={onRetry}
        emptyMessage="No validation data available"
        frame={false}
      >
        {() => (
          <>
            <ShareRow
              label="At least one request"
              {...sides}
              share={oneRequest}
              unit=" campers"
              testId="compare-one-request"
            />
            <ShareRow
              label="All requests"
              {...sides}
              share={allRequests}
              unit=" campers"
              testId="compare-all-requests"
            />
            <ShareRow
              label="Staff requests"
              {...sides}
              share={staffRequests}
              testId="compare-staff-requests"
            />
            <CountRow
              label="Families to call"
              before={before ? (before.negative_request_violations ?? 0) : undefined}
              after={after ? (after.negative_request_violations ?? 0) : undefined}
              testId="compare-families-to-call"
            />
            <CountRow
              label="Isolated campers"
              before={before ? (before.isolation_risks ?? 0) : undefined}
              after={after ? (after.isolation_risks ?? 0) : undefined}
              testId="compare-isolated"
            />
          </>
        )}
      </QueryGuard>
      {moves && (
        <>
          <BeforeAfterRow
            label="Campers placed"
            before={moves.totalCampers.left}
            after={moves.totalCampers.right}
            testId="compare-placed"
          />
          <p
            data-testid="compare-moves"
            className="text-muted-foreground border-border/70 border-t pt-2.5 text-[13px] leading-[19px]"
          >
            <b className="text-foreground tabular-nums">{moves.changePercentage}%</b> of campers
            change
            {sayMoves &&
              `: ${String(moves.movedCount)} moved, ${String(moves.newlyAssignedCount)} new, ${String(moves.newlyUnassignedCount)} gone`}
            . <b className="text-foreground tabular-nums">{moves.unchangedCount}</b> stay in the
            same cabin.
          </p>
        </>
      )}
    </BeforeAfter>
  )
}
