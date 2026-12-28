import { CHART_CARD, CHART_INK } from './chartLook'

/** The ring on a season's line: a day that was another day for the season on screen. */
export function SeasonRing({ cx, cy, color }: { cx: number; cy: number; color: string }) {
  return <circle cx={cx} cy={cy} r={4} fill={CHART_CARD} stroke={color} strokeWidth={2} />
}

/** The same ring in a line of words, to say what it means. */
export function SeasonRingKey() {
  return (
    <svg width={11} height={11} className="inline align-[-1px]" aria-hidden="true">
      <SeasonRing cx={5.5} cy={5.5} color={CHART_INK} />
    </svg>
  )
}
