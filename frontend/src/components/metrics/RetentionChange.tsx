/**
 * The change figure on Retention's breakdowns (#3207 PR 11): every chart and table that compares
 * with last year uses this cell, header and legend, so the wording, the small-row rule (#91) and
 * the delta ink are one thing.
 */
import { DefRef } from '../../kit/DefinitionNotes'
import { DELTA_INK } from '../../utils/deltaTokens'
import { formatCount } from '../../utils/numberFormat'
import { NOT_IN_SHORT_FIGURES } from '../../kit/charts/chartLook'
import {
  changeArrow,
  changeInk,
  formatSignedPoints,
  formatSignedPointsBare,
  isSmallBase,
  pointsBetween,
  type RetentionCompareView,
} from '../../utils/retentionCompare'

/** One row's change against last year. */
export function RetentionChange({
  rate,
  priorRate,
  baseCount,
  showCount = false,
  compact = false,
  suffix = '',
}: {
  rate: number
  priorRate: number | null | undefined
  baseCount: number
  /** Only where the row shows its base nowhere else (#91: never restate a visible base). */
  showCount?: boolean
  /** A narrow chart face: the unit drops ("+2.2"); the tooltip keeps the words. */
  compact?: boolean
  /** Words after the figure, inside its ink (the headline's " vs final", #85). */
  suffix?: string
}) {
  const points = pointsBetween(rate, priorRate)
  if (points === null) return <span className={DELTA_INK.neutral}>—</span>

  const small = isSmallBase(baseCount)
  const value = compact ? formatSignedPointsBare(points) : formatSignedPoints(points)
  const count = showCount
    ? compact
      ? ` ·\u00a0${formatCount(baseCount)}`
      : ` · ${formatCount(baseCount)} campers`
    : ''
  // "+100.0" is the one change too long for a narrow column's short figures: closed up, two neighbours don't touch
  const tight =
    compact && value.length > '+99.9'.length
      ? '@min-[27px]:@max-[33px]:text-[9.5px] @min-[27px]:@max-[33px]:tracking-tighter'
      : ''
  // #91: a small row keeps its change, muted and without the arrow, so it reads as a soft figure
  if (small)
    return (
      <span className={`${DELTA_INK.neutral} font-normal ${tight}`}>
        {`${value}${count}${suffix}`}
      </span>
    )
  // On a narrow chart face the line may break, but only before a count; in `VerticalBarChart`'s narrow columns the arrow
  // stands close to its figure (not beside a count: "+30.0 · 40" closed up reads as one number)
  const arrow = changeArrow(points)
  return (
    <span
      className={`${changeInk(points)} font-medium ${compact && !count ? '@max-[42px]:[word-spacing:-0.3em]' : ''} ${tight}`}
    >
      {compact && arrow ? (
        <span className={NOT_IN_SHORT_FIGURES}>{arrow.replace(' ', '\u00a0')}</span>
      ) : (
        arrow
      )}
      {`${value}${count}${suffix}`}
    </span>
  )
}

/** "Change vs same point last year¹": heads a compared chart or column. */
export function RetentionCompareHeader({ compare }: { compare: RetentionCompareView }) {
  return (
    <span className="text-muted-foreground text-xs font-medium whitespace-nowrap">
      Change {compare.label}
      <DefRef n={compare.noteN} />
    </span>
  )
}
