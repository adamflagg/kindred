/**
 * The CSS bars the pages draw inline, captured as drawn (kit capture, family `chart`): the four
 * track bars, the ratio bar, the fill meter, the diverging pace bar and the spend meter. Class
 * strings are copied from the call sites exactly; the capture changes no pixels.
 */
import clsx from 'clsx'
import { STRIPES, TRACK } from '../kitStyles'
import {
  CHART_HUE,
  DIVERGING_TONE,
  FOREST_FILL,
  SPEND_OVER_STRIPES,
  SPEND_ROUND_FILL,
  TRACK_TONE,
  type TrackTone,
} from './chartLook'

export type TrackBarVariant = 'utilization' | 'capacity' | 'share' | 'progress'

const pctText = (n: number): string => `${String(n)}%`

export function TrackBar({
  variant,
  pct,
  tone,
  label,
}: {
  readonly variant: TrackBarVariant
  /** Width of the fill in %, already clamped by the caller as today. */
  readonly pct: number
  readonly tone: TrackTone
  /** progress only: the track's aria-label. */
  readonly label?: string
}) {
  const width = pctText(pct)
  switch (variant) {
    case 'utilization':
      return (
        <div className="bg-muted h-2 w-full rounded-full">
          <div
            className={clsx('h-2 rounded-full transition-all', TRACK_TONE[tone])}
            style={{ width, willChange: 'width' }}
          />
        </div>
      )
    case 'capacity':
      return (
        <div className="dark:bg-muted h-2 flex-1 overflow-hidden rounded bg-stone-200">
          <div className={`h-full ${TRACK_TONE[tone]}`} style={{ width }} />
        </div>
      )
    case 'share':
      return (
        <div className="bg-muted h-5 flex-1 overflow-hidden rounded">
          <div className={`h-full rounded ${TRACK_TONE[tone]}`} style={{ width }} />
        </div>
      )
    case 'progress':
      return (
        <div
          className="bg-muted h-1.5 w-40 overflow-hidden rounded-full"
          role="progressbar"
          aria-label={label}
          aria-valuenow={pct}
        >
          <div
            className={`${TRACK_TONE[tone]} h-1.5 rounded-full transition-all`}
            style={{ width }}
          />
        </div>
      )
  }
}

export function RatioBar({ pct }: { readonly pct: number }) {
  return (
    <div className="bg-muted relative flex h-2.5 overflow-hidden rounded-full">
      <span
        className="min-w-1 bg-stone-300 dark:bg-stone-600"
        style={{ flexGrow: pct, flexShrink: 1, flexBasis: 0 }}
      />
      <span style={{ flexGrow: 100 - pct, flexShrink: 1, flexBasis: 0 }} />
    </div>
  )
}

/**
 * How full something is, what is over it striped. `list` is the slim bar of a list among charts (Session Details), in
 * the charts' own green; the other is Today's, in forest.
 */
export function FillMeter({
  pct,
  over,
  look = 'forest',
  testId,
}: {
  readonly pct: number | null
  readonly over: number
  readonly look?: 'forest' | 'list'
  readonly testId?: string
}) {
  const height = look === 'list' ? 'h-2' : 'h-2.5'
  if (pct === null) return <span className={`block ${height} rounded-full ${TRACK}`} />
  return (
    <span
      data-testid={testId}
      className={`relative block ${height} min-w-0 overflow-hidden rounded-full ${TRACK}`}
    >
      <i
        className={look === 'list' ? 'absolute inset-y-0' : `${FOREST_FILL} absolute inset-y-0`}
        style={{
          left: 0,
          width: pctText(Math.min(pct, 100)),
          ...(look === 'list' && { background: CHART_HUE.green }),
        }}
      />
      {over > 0 && (
        <i
          className={`absolute inset-y-0 ${STRIPES}`}
          style={{
            left: pctText(100 - Math.min(over, 100)),
            width: pctText(Math.min(over, 100)),
          }}
        />
      )}
    </span>
  )
}

export function DivergingBar({
  value,
  scale,
  show,
  upIsBad = false,
}: {
  readonly value: number
  readonly scale: number
  readonly show: boolean
  /** More is worse, as with cancellations: right in the bad tone, left in the good one. */
  readonly upIsBad?: boolean
}) {
  const tone = value > 0 !== upIsBad ? DIVERGING_TONE.good : DIVERGING_TONE.bad
  return (
    <span className="relative h-5">
      <span className="bg-muted/85 absolute inset-x-0 top-1.5 h-2 rounded" />
      <span className="bg-border dark:bg-muted-foreground/45 absolute top-px left-1/2 h-[18px] w-px" />
      {show && (
        <span
          data-pace-bar
          className={`absolute top-1.5 h-2 ${
            value > 0 ? 'left-1/2 rounded-r' : 'right-1/2 rounded-l'
          } ${tone}`}
          style={{ width: pctText((Math.abs(value) / scale) * 50) }}
        />
      )}
    </span>
  )
}

export function SpendMeter({
  title,
  fills,
  over,
  ghostPct,
}: {
  readonly title: string
  readonly fills: readonly {
    readonly round: 1 | 2 | 3
    readonly leftPct: number
    readonly widthPct: number
  }[]
  readonly over: { readonly leftPct: number; readonly widthPct: number | null } | null
  readonly ghostPct: number | null
}) {
  return (
    <div className="relative mt-1.5 h-2 min-w-[90px]" title={title}>
      <div className="bg-muted relative h-2 overflow-hidden rounded-full">
        {fills.map((fill) => (
          <i
            key={fill.round}
            className={`absolute inset-y-0 ${SPEND_ROUND_FILL[fill.round]}`}
            style={{ left: pctText(fill.leftPct), width: pctText(fill.widthPct) }}
          />
        ))}
        {over !== null && (
          <i
            className={`absolute inset-y-0 ${SPEND_OVER_STRIPES}`}
            style={{ left: pctText(over.leftPct), width: `${String(over.widthPct)}%` }}
          />
        )}
      </div>
      {ghostPct !== null && (
        <b
          data-testid="spend-ghost"
          className="border-muted-foreground absolute -top-[3px] -bottom-[3px] border-l-2 border-dotted"
          style={{ left: pctText(ghostPct) }}
        />
      )}
    </div>
  )
}
