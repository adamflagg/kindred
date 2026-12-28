/**
 * Which sessions run ahead of or behind the comparison year, inside By session (#3207 PR 12, DELTA-PACE). It was a card
 * of its own; owner's pick A (2026-12-26) puts its bars in the table's change column and its counts beside the heading.
 * Rulings #93 to #99 stand: "level" within PACE_LEVEL_CAMPERS and no bar, sessions not offered named apart, the viewed
 * season decides same day or final. The model is `buildPaceModel`; to rank by change, sort the column (#101).
 *
 * Cancellations by session has the same parts with `cancellations`: more is worse there, so the bar and the figure turn
 * red to the right.
 */
import { Chip } from '../../kit/Chip'
import { DivergingBar } from '../../kit/charts/Bars'
import { KIT_SMALL } from '../../kit/tokens'
import { deltaInk } from '../../utils/deltaTokens'
import { formatCount, formatSignedCount } from '../../utils/numberFormat'
import { PACE_LEVEL_CAMPERS, PACE_MIN_SCALE } from './velocityPace'
import type { PaceModel, PaceRow } from './velocityPace'

/** A session's change: its bar from the middle, and the figure. */
export function SessionChange({
  row,
  scale,
  cancellations = false,
}: {
  row: PaceRow
  scale: number
  cancellations?: boolean
}) {
  return (
    <span className="grid grid-cols-[1fr_52px] items-center gap-3">
      <DivergingBar
        value={row.change}
        scale={scale}
        show={!row.level && row.change !== 0}
        upIsBad={cancellations}
      />
      <b
        className={`text-right font-semibold tabular-nums ${row.level ? 'text-muted-foreground' : deltaInk(row.change, cancellations ? 'up-bad' : 'up-good')}`}
      >
        {formatSignedCount(row.change)}
      </b>
    </span>
  )
}

const PACE_ORDER = ['behind', 'level', 'ahead', 'new'] as const
const CANCELLED_ORDER = ['ahead', 'level', 'behind', 'new'] as const
const CANCELLED_WORD = { ahead: 'more', level: 'level', behind: 'fewer', new: 'new' } as const

export function PaceChips({
  counts,
  cancellations = false,
}: {
  counts: PaceModel['counts']
  cancellations?: boolean
}) {
  return (
    <span className="flex flex-wrap gap-1.5">
      {(cancellations ? CANCELLED_ORDER : PACE_ORDER).map(
        (kind) =>
          counts[kind] > 0 && (
            <Chip key={kind} shape="pill" tone="stone">
              <b className="text-foreground font-semibold tabular-nums">
                {formatCount(counts[kind])}
              </b>{' '}
              {cancellations ? CANCELLED_WORD[kind] : kind}
            </Chip>
          )
      )}
    </span>
  )
}

/** Under the table: what the change compares, and last year's sessions this year does not offer (#96). */
export function PaceLines({
  model,
  year,
  priorYear,
  over,
  cancellations = false,
}: {
  model: PaceModel
  year: number
  priorYear: number
  over: boolean
  cancellations?: boolean
}) {
  const then = String(priorYear)
  const level = cancellations
    ? `as many as in ${then}`
    : `within ${String(PACE_LEVEL_CAMPERS)} campers of ${then}`
  return (
    <>
      <p className={`${KIT_SMALL} mt-2`}>
        {`${over ? 'Both seasons’ final counts' : 'Both on the same registration day'}. Level: ${level}, no bar. New: didn’t run in ${then}. Bars share one scale: the largest change here, at least ${String(PACE_MIN_SCALE)}.`}
      </p>
      {model.notOffered.length > 0 && (
        <p className={`${KIT_SMALL} mt-2`}>
          {`Not offered in ${String(year)}, so not compared: `}
          {model.notOffered.map((s, i) => (
            <span key={s.name}>
              {i > 0 && ' · '}
              <b className="text-foreground font-medium">{s.name}</b>
              {` (${formatCount(s.prior)} in ${then})`}
            </span>
          ))}
          .
        </p>
      )}
    </>
  )
}
