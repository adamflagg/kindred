import type { ReactNode } from 'react'

import { formatCount, formatPercent } from '../utils/numberFormat'

/**
 * Places, or anything counted, ranked (owner, 2026-12-26, look review 4: "The list says it"). The bar lies behind the
 * name, so a row is one line and still a chart. It draws the rows in the order given, all of them: the page gives it
 * the box to scroll in and the switch that picks what is ranked.
 */

export type RankTone = 'blue' | 'emerald' | 'amber' | 'violet'

export interface RankRow {
  /** Unique in the list; it is the row's key and what `onPick` reports. */
  readonly name: string
  readonly count: number
  /** 0 to 100. Left out of every row of a list whose shares say nothing (a handful of requests by reason). */
  readonly percentage?: number
}

const BAR_TONE: Readonly<Record<RankTone, string>> = {
  blue: 'bg-blue-500/16 dark:bg-blue-400/22',
  emerald: 'bg-emerald-500/18 dark:bg-emerald-400/20',
  amber: 'bg-amber-500/22 dark:bg-amber-400/20',
  violet: 'bg-violet-500/15 dark:bg-violet-400/22',
}

const ROW =
  'relative flex min-h-[27px] w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm leading-[19px]'

export function RankList({
  label,
  rows,
  tone,
  empty,
  onPick,
  selected = null,
}: {
  /** The list's name, for tests ("Cities"). */
  readonly label: string
  readonly rows: readonly RankRow[]
  readonly tone: RankTone
  /** Said in place of the list when it has no rows. */
  readonly empty: ReactNode
  /** Opens a row; without it the rows are not pressable. */
  readonly onPick?: ((name: string) => void) | undefined
  /** The row ringed as the one picked here or elsewhere on the page. */
  readonly selected?: string | null
}) {
  if (rows.length === 0) return <p className="text-muted-foreground py-2 text-sm">{empty}</p>
  const top = Math.max(...rows.map((row) => row.count), 1)
  const shares = rows.some((row) => row.percentage !== undefined)
  return (
    <ol aria-label={label} className="flex flex-col gap-[3px]">
      {rows.map((row) => {
        const face = selected === row.name ? `${ROW} ring-primary ring-2 ring-inset` : ROW
        const inner = (
          <>
            {/* The bar's track ends where the figures start */}
            <span className={`absolute inset-y-0 left-0 ${shares ? 'right-[104px]' : 'right-12'}`}>
              <span
                data-rank-bar
                className={`absolute inset-y-0 left-0 rounded-md ${BAR_TONE[tone]}`}
                style={{ width: `${String((row.count / top) * 100)}%` }}
              />
            </span>
            <span className="relative min-w-0 flex-1 break-words">{row.name}</span>
            <span className="relative font-semibold tabular-nums">{formatCount(row.count)}</span>
            {row.percentage !== undefined && (
              <span className="text-muted-foreground relative w-12 text-right text-xs tabular-nums">
                {formatPercent(row.percentage)}
              </span>
            )}
          </>
        )
        return (
          <li key={row.name} className="break-inside-avoid">
            {onPick ? (
              <button
                type="button"
                className={`${face} hover:bg-muted cursor-pointer focus-visible:-outline-offset-2`}
                onClick={() => onPick(row.name)}
              >
                {inner}
              </button>
            ) : (
              <div className={face}>{inner}</div>
            )}
          </li>
        )
      })}
    </ol>
  )
}
