/**
 * ChartSideTable - the table beside a donut that has many small groups (PM-5 = A, owner 2026-12-08).
 *
 * The donut draws no words on its slices: thin slices put their labels on top of each other. Every group gets a
 * row here instead, with its swatch, its count and either its percentage (a one-ring pie) or its count in each
 * outer-ring part (the two-ring donuts). A row's name opens the same drill-down as its slice, so a slice too thin
 * to click is still reachable.
 */

import { formatCount, formatPercent } from '../../utils/numberFormat'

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
const CELL = 'px-1.5 py-0.5 whitespace-nowrap'
const HEAD = `${CELL} text-muted-foreground border-border border-b text-[11.5px] font-medium`
const TH = `${HEAD} text-right`
const TH_NAME = `${HEAD} text-left`
const TD = `${CELL} text-right tabular-nums`
const TD_NAME = `${CELL} text-left`

export function ChartSideTable({ labelHeader, valueHeader, rows, parts }: ChartSideTableProps) {
  const total = rows.reduce((sum, r) => sum + r.value, 0)
  return (
    // Seven columns (Cancellations) don't fit a half-width card: the table scrolls inside the card, never past it
    <div className="max-w-full overflow-x-auto">
      <table className="text-foreground border-collapse text-[12.5px]">
        <thead>
          <tr>
            <th className={TH_NAME}>{labelHeader}</th>
            <th className={TH}>{valueHeader}</th>
            {parts ? (
              parts.map((p) => (
                <th key={p.label} className={TH}>
                  {p.label}
                </th>
              ))
            ) : (
              <th className={TH}>%</th>
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td className={TD_NAME}>
                <span className="flex items-center gap-1.5">
                  <span
                    className="h-3 w-3 flex-none rounded-[3px]"
                    style={{ backgroundColor: r.color }}
                  />
                  {/* A group with nobody in it would open an empty list */}
                  {r.onOpen && r.value > 0 ? (
                    <button type="button" onClick={r.onOpen} className="text-left hover:underline">
                      {r.label}
                    </button>
                  ) : (
                    <span>{r.label}</span>
                  )}
                </span>
              </td>
              <td className={`${TD} ${parts ? 'font-semibold' : ''}`}>{formatCount(r.value)}</td>
              {parts ? (
                parts.map((p, i) => {
                  const n = r.parts?.[i] ?? 0
                  return (
                    <td key={p.label} className={TD}>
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
                <td className={`${TD} text-muted-foreground`}>
                  {formatPercent(r.percentage ?? (total > 0 ? (r.value / total) * 100 : 0))}
                </td>
              )}
            </tr>
          ))}
          {!parts && (
            <tr className="font-semibold">
              <td className={`${TD_NAME} border-border border-t`}>Total</td>
              <td className={`${TD} border-border border-t`}>{formatCount(total)}</td>
              <td className={`${TD} border-border border-t`} />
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
