import { useState, type ReactNode } from 'react'
import type { WeeklyDataPoint } from '../../types/velocity'
import { PhaseBadge } from '../../pages/metrics/trends/PhaseBadge'
import type { SortValue } from '../../utils/tableSort'
import { TableExportButtons } from '../metrics/TableExportButtons'
import { TABLE_LOOK } from '../../kit/tableLooks'
import { EmptyPanel } from '../../kit/States'
import { BUTTON_LOOK } from '../../kit/buttonLooks'
import { formatCount } from '../../utils/numberFormat'

const LOOK = TABLE_LOOK.report

export interface DeltaColumnDef {
  header: string
  accessor: (week: WeeklyDataPoint, priorWeek?: WeeklyDataPoint) => ReactNode
  className?: string
  /** The figure behind the cell, for the CSV. */
  value?: (week: WeeklyDataPoint, priorWeek?: WeeklyDataPoint) => SortValue
}

interface WeeklyDeltaTableProps {
  weeks: WeeklyDataPoint[]
  priorWeekMap: Map<number, WeeklyDataPoint> | null
  columns: DeltaColumnDef[]
  /** Each week's registration openings, in order: two can fall in one week. */
  phaseByWeek?: Map<number, Array<{ phase: string; label: string }>>
  /** The CSV file name. Giving one adds Copy and Download CSV; the weeks stay in time order (no sort). */
  exportFile?: string
  /** Show this many weeks, the rest behind "Show all N weeks". The CSV always has every week. */
  firstWeeks?: number
}

export function WeeklyDeltaTable({
  weeks,
  priorWeekMap,
  columns,
  phaseByWeek,
  exportFile,
  firstWeeks = Infinity,
}: WeeklyDeltaTableProps) {
  const [showAll, setShowAll] = useState(false)
  if (weeks.length === 0) {
    return <EmptyPanel variant="velocity" title="No weekly data available" />
  }

  return (
    <div className="overflow-x-auto">
      {exportFile !== undefined && (
        <div className="flex justify-end px-4 py-2">
          <TableExportButtons
            filename={exportFile}
            headers={['Week', ...columns.map((col) => col.header)]}
            rows={weeks.map((week) => {
              const priorPoint = priorWeekMap?.get(week.week_number)
              return [
                week.week_label,
                ...columns.map((col) => col.value?.(week, priorPoint) ?? null),
              ]
            })}
          />
        </div>
      )}
      <table className={LOOK.table}>
        <thead>
          <tr className={LOOK.headRow}>
            <th className={LOOK.thLeft}>Week</th>
            {columns.map((col) => (
              <th key={col.header} className={`${LOOK.th} ${col.className ?? 'text-left'}`}>
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(showAll ? weeks : weeks.slice(0, firstWeeks)).map((week) => {
            const priorPoint = priorWeekMap?.get(week.week_number)

            return (
              <tr
                key={week.week_start}
                className={`${LOOK.row} ${week.is_partial ? 'bg-amber-50/50 dark:bg-amber-950/20' : ''}`}
              >
                <td className={LOOK.tdLabel}>
                  {week.week_label}
                  {phaseByWeek?.get(week.week_number)?.map((marker) => (
                    <PhaseBadge key={marker.phase} phase={marker.phase} label={marker.label} />
                  ))}
                  {week.is_partial && (
                    <span className="ml-1.5 text-xs font-normal text-amber-600 dark:text-amber-400">
                      ({week.days_in_week}/7 days)
                    </span>
                  )}
                </td>
                {columns.map((col) => (
                  <td key={col.header} className={`${LOOK.td} ${col.className ?? ''}`}>
                    {col.accessor(week, priorPoint)}
                  </td>
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
      {weeks.length > firstWeeks && (
        <div className={LOOK.footBar} data-app-chrome>
          <button
            className={BUTTON_LOOK.primaryLinkXsCancellationVelocity}
            onClick={() => setShowAll(!showAll)}
          >
            {showAll
              ? `Show the first ${formatCount(firstWeeks)} weeks`
              : `Show all ${formatCount(weeks.length)} weeks`}
          </button>
        </div>
      )}
    </div>
  )
}
