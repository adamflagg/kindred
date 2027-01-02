import { useState, type ReactNode } from 'react'
import type { WeeklyDataPoint } from '../../types/velocity'
import { PhaseBadge } from '../../pages/metrics/trends/PhaseBadge'
import type { SortValue } from '../../utils/tableSort'
import { TableExportButtons } from '../metrics/TableExportButtons'
import { CELL_BG } from '../../kit/kitStyles'
import { TABLE_LOOK, inCard } from '../../kit/tableLooks'
import { EmptyPanel } from '../../kit/States'
import { BUTTON_LOOK } from '../../kit/buttonLooks'
import { formatCount } from '../../utils/numberFormat'

const LOOK = inCard(TABLE_LOOK.figures)

export interface DeltaColumnDef {
  header: string
  accessor: (week: WeeklyDataPoint, priorWeek?: WeeklyDataPoint) => ReactNode
  className?: string
  /** The figure behind the cell, for the CSV. */
  value?: (week: WeeklyDataPoint, priorWeek?: WeeklyDataPoint) => SortValue
}

interface WeeklyDeltaTableProps {
  title: string
  weeks: WeeklyDataPoint[]
  priorWeekMap: Map<number, WeeklyDataPoint> | null
  columns: DeltaColumnDef[]
  /** Each week's registration openings, in order: two can fall in one week. */
  phaseByWeek?: Map<number, Array<{ phase: string; label: string }>>
  /** The CSV file name. Giving one adds Copy and Download CSV; the weeks stay in time order (no sort). */
  exportFile?: string
  /** Show this many weeks, the rest behind "Show all N weeks". The CSV always has every week. */
  firstWeeks?: number
  /** The week in progress (week_number), none for a finished season. Past the first weeks it stays in view under the gap. */
  currentWeek?: number | undefined
}

export function WeeklyDeltaTable({
  title,
  weeks,
  priorWeekMap,
  columns,
  phaseByWeek,
  exportFile,
  firstWeeks = Infinity,
  currentWeek,
}: WeeklyDeltaTableProps) {
  const [showAll, setShowAll] = useState(false)
  const heading = <h3 className="text-foreground text-base font-semibold">{title}</h3>
  if (weeks.length === 0) {
    return (
      <>
        <div className={LOOK.titleBar}>{heading}</div>
        <EmptyPanel frame={false} title="No weekly data available" />
      </>
    )
  }

  const currentIndex =
    currentWeek === undefined ? -1 : weeks.findIndex((w) => w.week_number === currentWeek)
  const current = weeks[currentIndex]
  const gapped = !showAll && currentIndex >= firstWeeks && current !== undefined
  const shown = showAll ? weeks : weeks.slice(0, firstWeeks)
  const toggle = (
    <button
      className={BUTTON_LOOK.primaryLinkXsCancellationVelocity}
      onClick={() => setShowAll(!showAll)}
    >
      {showAll
        ? `Show the first ${formatCount(firstWeeks)} weeks`
        : `Show all ${formatCount(weeks.length)} weeks`}
    </button>
  )
  const renderWeek = (week: WeeklyDataPoint) => {
    const priorPoint = priorWeekMap?.get(week.week_number)
    // A week of fewer than seven days is amber: its row's fill shows through cells without one of their own
    const cell = week.is_partial ? LOOK.tdWrap.replace(` ${CELL_BG}`, '') : LOOK.tdWrap
    return (
      <tr
        key={week.week_start}
        className={`${LOOK.rowMid} ${week.is_partial ? 'bg-amber-50/50 dark:bg-amber-950/20' : ''}`}
      >
        <td className={`${cell} font-medium`}>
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
          <td key={col.header} className={`${cell} ${col.className ?? ''}`}>
            {col.accessor(week, priorPoint)}
          </td>
        ))}
      </tr>
    )
  }

  return (
    <>
      <div className={LOOK.titleBar}>
        {heading}
        {exportFile !== undefined && (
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
        )}
      </div>
      <div className="overflow-x-auto">
        <table className={LOOK.table}>
          <thead>
            <tr>
              <th className={LOOK.th}>Week</th>
              {columns.map((col) => (
                <th
                  key={col.header}
                  className={LOOK.th.replace('text-left', col.className ?? 'text-left')}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className={LOOK.bodyEnd}>
            {shown.map(renderWeek)}
            {gapped && (
              <tr data-app-chrome>
                <td colSpan={columns.length + 1} className={`${LOOK.td} text-center`}>
                  {toggle}
                </td>
              </tr>
            )}
            {gapped && renderWeek(current)}
          </tbody>
        </table>
      </div>
      {weeks.length > firstWeeks && !gapped && (
        <div className={LOOK.footBar} data-app-chrome>
          {toggle}
        </div>
      )}
    </>
  )
}
