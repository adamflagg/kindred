/**
 * ChartSideTable - the table beside a donut that has many small groups (PM-5 = A, owner 2026-12-08).
 *
 * The donut draws no words on its slices: thin slices put their labels on top of each other. Every group gets a
 * row here instead, with its swatch, its count and either its percentage (a one-ring pie) or its count in each
 * outer-ring part (the two-ring donuts). A row's name opens the same drill-down as its slice, so a slice too thin
 * to click is still reachable.
 */

import { formatCount, formatPercent } from '../../utils/numberFormat'
import { TABLE_LOOK } from '../../kit/tableLooks'
import { BUTTON_LOOK } from '../../kit/buttonLooks'

const LOOK = TABLE_LOOK.sideTable

export interface SideTablePart {
  label: string
  /** The swatch beside the part's count: the part's own colour, or the row's colour at this opacity. */
  color?: string | undefined
  opacity: number
}

export interface SideTableRow {
  label: string
  color: string
  value: number
  /** A one-ring pie's share of the total, 0-100. */
  percentage?: number | undefined
  /** A two-ring donut's count in each part, in `parts` order. */
  parts?: readonly number[]
  onOpen?: (() => void) | undefined
}

interface ChartSideTableProps {
  labelHeader: string
  valueHeader: string
  rows: readonly SideTableRow[]
  /** Part columns (two-ring donuts). Without them the table shows a % column and a Total row. */
  parts?: readonly SideTablePart[]
}

// The name column reads left, every number column right (one alignment class each, so neither overrides the other)
export function ChartSideTable({ labelHeader, valueHeader, rows, parts }: ChartSideTableProps) {
  const total = rows.reduce((sum, r) => sum + r.value, 0)
  return (
    // Seven columns (Cancellations) don't fit a half-width card: the table scrolls inside the card, never past it
    <div className="max-w-full overflow-x-auto">
      <table className={LOOK.table}>
        <thead>
          <tr>
            <th className={LOOK.thLabel}>{labelHeader}</th>
            <th className={LOOK.th}>{valueHeader}</th>
            {parts ? (
              parts.map((p) => (
                <th key={p.label} className={LOOK.th}>
                  {p.label}
                </th>
              ))
            ) : (
              <th className={LOOK.th}>%</th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td className={LOOK.tdLabel}>
                <span className="flex items-center gap-1.5">
                  <span
                    className="h-3 w-3 flex-none rounded-[3px]"
                    style={{ backgroundColor: r.color }}
                  />
                  {/* A group with nobody in it would open an empty list */}
                  {r.onOpen && r.value > 0 ? (
                    <button type="button" onClick={r.onOpen} className={BUTTON_LOOK.labelLink}>
                      {r.label}
                    </button>
                  ) : (
                    <span>{r.label}</span>
                  )}
                </span>
              </td>
              <td className={`${LOOK.td} ${parts ? 'font-semibold' : ''}`}>
                {formatCount(r.value)}
              </td>
              {parts ? (
                parts.map((p, i) => {
                  const n = r.parts?.[i] ?? 0
                  return (
                    <td key={p.label} className={LOOK.td}>
                      {n > 0 ? (
                        <span className="inline-flex items-center gap-1">
                          <span
                            className="h-2 w-2 flex-none rounded-[2px]"
                            style={{ backgroundColor: p.color ?? r.color, opacity: p.opacity }}
                          />
                          {formatCount(n)}
                        </span>
                      ) : (
                        <span className="text-muted-foreground">–</span>
                      )}
                    </td>
                  )
                })
              ) : (
                <td className={`${LOOK.td} text-muted-foreground`}>
                  {formatPercent(r.percentage ?? (total > 0 ? (r.value / total) * 100 : 0))}
                </td>
              )}
            </tr>
          ))}
          {!parts && (
            <tr className={LOOK.totalRow}>
              <td className={`${LOOK.tdLabel} border-border border-t`}>Total</td>
              <td className={`${LOOK.td} border-border border-t`}>{formatCount(total)}</td>
              <td className={`${LOOK.td} border-border border-t`} />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}

/** The donut's middle: the total and what it counts. */
/** DonutCenter's layer: below the tooltip (SLICE_TOOLTIP_Z). */
export const DONUT_CENTER_Z = 0

export function DonutCenter({ total, unit }: { total: number; unit: string }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-0 flex flex-col items-center justify-center">
      <span className="text-foreground text-xl leading-6 font-bold">{formatCount(total)}</span>
      <span className="text-muted-foreground text-[11px]">{unit}</span>
    </div>
  )
}
