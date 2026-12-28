/**
 * Compare's column beside the list: every score before and after next to each other, then who is placed and how much
 * changes (owner, 2026-12-26, look review 4: "Beside the list"). It answers "is the second plan better" while the list
 * answers "who moves", so the page keeps it in view as the list scrolls.
 *
 * The scores come from the validator and the campers from the page's own comparison. They load and fail apart: a cabin
 * read that fails leaves the scores, and a validation that fails leaves the campers. "Families to call" also needs
 * Pre-Check's report, and without it that one line has no count.
 */
import type { ImpossibilityReport, ValidationStatistics } from '../services/solver'
import { BeforeAfter, BeforeAfterRow, type BeforeAfterChange } from '../kit/BeforeAfter'
import { FailedLine, QueryGuard } from '../kit/QueryGuard'
import { buildFamilyRows, countFamilies } from './PdfExport/familyRows'

type Stats = ValidationStatistics | null | undefined

export interface HowTheyCompareProps {
  isLoading: boolean
  error: Error | null
  onRetry?: () => void
  before: Stats
  after: Stats
  /** The requests no plan can meet, the same for both sides; the report is undefined until it is read. */
  preCheck: {
    report: ImpossibilityReport | undefined
    error: Error | null
    onRetry?: () => void
  }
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

/** One side's share: the percentage, and the counts behind it. Of 0 it is no share: a dash, not a bad 0%. */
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
  const shown = (side: Share | null) =>
    side && side.of > 0 ? (
      `${String(side.percent)}%`
    ) : (
      <span className="text-muted-foreground">—</span>
    )
  return (
    <BeforeAfterRow
      label={label}
      before={shown(b)}
      after={shown(a)}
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
  redWhenAny = false,
  detail,
  testId,
}: {
  label: string
  before: number | undefined
  after: number | undefined
  /** Each one is something to do, so a side that has any is red even when nothing changed. */
  redWhenAny?: boolean
  detail?: string | undefined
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
      alarm={redWhenAny ? { before: Boolean(before), after: Boolean(after) } : undefined}
      detail={detail}
      testId={testId}
    />
  )
}

/** Check Bunking's own "Families to contact" (owner, 2026-12-27, question 230), so both say the same of one plan. */
const familiesToCall = (side: Stats, report: ImpossibilityReport | undefined) =>
  side && report ? countFamilies(buildFamilyRows(side, report)) : undefined

export function HowTheyCompare({
  isLoading,
  error,
  onRetry,
  before,
  after,
  preCheck,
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
              before={familiesToCall(before, preCheck.report)}
              after={familiesToCall(after, preCheck.report)}
              redWhenAny
              detail={preCheck.report || preCheck.error ? undefined : 'Counting…'}
              testId="compare-families-to-call"
            />
            {preCheck.error && (
              <FailedLine onRetry={preCheck.onRetry}>
                {preCheck.report
                  ? 'The last refresh failed, so the families to call may be out of date.'
                  : 'The families to call could not be counted.'}
              </FailedLine>
            )}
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
            // More campers with a cabin is better, fewer is worse (owner, 2026-12-27, questions 225 and 256).
            change={changeOf(moves.totalCampers.left, moves.totalCampers.right, true)}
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
