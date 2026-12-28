/**
 * The hover card a chart draws for one point, slice, link or cell (kit capture, family `chart`).
 * The words inside stay module code; only the card is the kit's. Class strings are copied from the
 * call sites exactly; the capture changes no pixels.
 */
import type { CSSProperties, ReactNode, Ref } from 'react'

const LOOK = {
  /** The Recharts tooltip card (slices, trend, retention and velocity lines). */
  card: 'bg-card border-border rounded-lg border p-3 shadow-lg',
  /** The session-flow link card. */
  popover: 'bg-popover text-popover-foreground rounded-md border px-3 py-2 text-sm shadow-md',
  /** The heatmap cell card that follows the cursor (portalled, fixed). */
  cursor:
    'bg-popover pointer-events-none fixed z-[100] max-w-[260px] min-w-[180px] rounded-lg border p-3 shadow-lg',
} as const

export type ChartTooltipCardVariant = keyof typeof LOOK

export function ChartTooltipCard({
  variant = 'card',
  tooltip,
  style,
  ref,
  children,
}: {
  readonly variant?: ChartTooltipCardVariant
  /** The card's `data-tooltip` tag, for tests and outside-click checks. */
  readonly tooltip?: string
  /** Placement only (the cursor card's position). */
  readonly style?: CSSProperties
  /** To measure the card before placing it. */
  readonly ref?: Ref<HTMLDivElement>
  readonly children: ReactNode
}) {
  return (
    <div ref={ref} data-tooltip={tooltip} className={LOOK[variant]} style={style}>
      {children}
    </div>
  )
}
