import { TrendingDown, TrendingUp } from 'lucide-react'
import type { ReactNode } from 'react'

/**
 * Before and after, touching (design-language: Before and after): one line a figure, the two values side by side, so
 * nobody compares two far-apart boxes by memory. It is drawn on the page, narrow enough to stand beside the list it
 * sums up; the page makes it stay in view. The caller computes every figure and says which way is better, and which
 * side's figure is one staff must act on.
 */

const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_58px_76px] items-baseline'

const VERDICT = {
  better: 'text-emerald-700 dark:text-emerald-300',
  worse: 'text-red-600 dark:text-red-400',
} as const

export interface BeforeAfterChange {
  /** Which way the figure went: the arrow. */
  readonly moved: 'up' | 'down'
  /** What that means: the colour. */
  readonly verdict: keyof typeof VERDICT
}

export function BeforeAfter({
  title,
  before,
  after,
  children,
}: {
  readonly title: ReactNode
  readonly before: ReactNode
  readonly after: ReactNode
  readonly children: ReactNode
}) {
  return (
    <div className="text-sm">
      <div className={`${COLUMNS} text-muted-foreground pb-1.5 text-[13px]`}>
        <h3 className="text-foreground font-sans text-[15px] leading-[22px] font-semibold">
          {title}
        </h3>
        <span className="text-right">{before}</span>
        <span className="text-right">{after}</span>
      </div>
      {children}
    </div>
  )
}

export function BeforeAfterRow({
  label,
  before,
  after,
  change,
  alarm,
  detail,
  testId,
}: {
  readonly label: ReactNode
  readonly before: ReactNode
  readonly after: ReactNode
  /** Absent when the figure did not change, or there is nothing to judge it against. */
  readonly change?: BeforeAfterChange | undefined
  /** A side whose figure asks for action is red, changed or not; the arrow keeps its own colour. */
  readonly alarm?: { readonly before: boolean; readonly after: boolean } | undefined
  /** The counts behind a share. */
  readonly detail?: ReactNode
  readonly testId?: string | undefined
}) {
  const Arrow = change?.moved === 'up' ? TrendingUp : TrendingDown
  const changeInk = change ? VERDICT[change.verdict] : 'text-foreground'
  return (
    <div data-testid={testId} className={`${COLUMNS} border-border/70 border-t py-2`}>
      <span>{label}</span>
      <span
        className={`text-right text-[15px] tabular-nums ${alarm?.before ? VERDICT.worse : 'text-muted-foreground'}`}
      >
        {before}
      </span>
      <span
        className={`flex items-center justify-end gap-1 text-[17px] font-bold tabular-nums ${alarm?.after ? VERDICT.worse : changeInk}`}
      >
        {change && <Arrow className={`h-3.5 w-3.5 flex-none ${changeInk}`} />}
        {after}
      </span>
      {detail !== undefined && (
        <span className="text-muted-foreground col-span-3 text-xs">{detail}</span>
      )}
    </div>
  )
}
