import type { ReactNode } from 'react'
import type { VelocityCurve, PriorYearSessionSummary } from '../../types/velocity'
import { sessionPriorOf } from './velocityCompare'
import { useTableSort } from '../../hooks/useTableSort'
import type { SortValue } from '../../utils/tableSort'
import { TableSortHeader } from '../../kit/TableSortHeader'
import { TableExportButtons } from '../metrics/TableExportButtons'
import { TABLE_LOOK } from '../../kit/tableLooks'
import { EmptyPanel } from '../../kit/States'

const LOOK = TABLE_LOOK.report

export interface SessionColumnDef {
  header: string
  accessor: (session: VelocityCurve, priorData?: PriorYearSessionSummary) => ReactNode
  className?: string
  /** The figure behind the cell, for sorting and the CSV; a column without one is not sorted and exports empty. */
  value?: (session: VelocityCurve, priorData?: PriorYearSessionSummary) => SortValue
  /** The column's cell in a total row, and its figure for the CSV. Any column with one gives the table that row. */
  total?: { cell: ReactNode; value: SortValue }
  /** The first click puts the lowest on top: a change, where the most behind is what staff look for. */
  lowestFirst?: boolean
  /** In the copy and the CSV only: the page shows the figure somewhere else. */
  exportOnly?: boolean
}

interface SessionBreakdownTableProps {
  sortedBySession: VelocityCurve[]
  /** Keyed by current session cm_id when matched, else by canonical session name. */
  priorSessionMap: Map<number, PriorYearSessionSummary>
  columns: SessionColumnDef[]
  /** The CSV file name (<season>-<view>-<date>.csv). Giving one turns on sorting, Copy and Download CSV. */
  exportFile?: string
}

export function SessionBreakdownTable({
  sortedBySession,
  priorSessionMap,
  columns,
  exportFile,
}: SessionBreakdownTableProps) {
  // By header, not place: the columns change with the view, the comparison and the split
  const lead = columns[0]?.header ?? ''
  const sort = useTableSort<string>(lead, [
    lead,
    ...columns.filter((col) => col.lowestFirst).map((col) => col.header),
  ])
  const hasTotal = columns.some((col) => col.total)
  if (sortedBySession.length === 0 && !hasTotal) {
    return <EmptyPanel frame={false} title="No session data available" />
  }

  const priorOf = (session: VelocityCurve) => sessionPriorOf(session, priorSessionMap)
  const sortable = exportFile !== undefined
  const onPage = columns.filter((col) => !col.exportOnly)
  // A sort on a column that is gone goes with it, back to the table's own order
  const sorted = sort.active && onPage.find((col) => col.header === sort.active?.field)
  const directionOf = (header: string) =>
    sorted || !sort.active ? sort.direction(header) : header === lead ? 'ascending' : null
  const shown =
    sortable && sorted
      ? sort.apply(sortedBySession, (session) => sorted.value?.(session, priorOf(session)))
      : sortedBySession

  return (
    <div className="overflow-x-auto">
      {sortable && (
        <div className="flex justify-end px-4 pb-2">
          <TableExportButtons
            filename={exportFile}
            headers={columns.map((col) => col.header)}
            rows={[
              ...shown.map((session) =>
                columns.map((col) => col.value?.(session, priorOf(session)) ?? null)
              ),
              ...(hasTotal ? [columns.map((col) => col.total?.value ?? null)] : []),
            ]}
          />
        </div>
      )}
      <table className={LOOK.table}>
        <thead>
          <tr className={LOOK.headRow}>
            {onPage.map((col) =>
              sortable && col.value ? (
                <TableSortHeader
                  key={col.header}
                  label={col.header}
                  align={col.className?.includes('text-right') ? 'right' : 'left'}
                  direction={directionOf(col.header)}
                  onSort={() => sort.toggle(col.header)}
                />
              ) : (
                <th key={col.header} className={`${LOOK.th} ${col.className ?? 'text-left'}`}>
                  {col.header}
                </th>
              )
            )}
          </tr>
        </thead>
        <tbody>
          {shown.map((session) => {
            const priorSession = priorOf(session)

            return (
              <tr key={session.session_cm_id} className={LOOK.row}>
                {onPage.map((col) => (
                  <td key={col.header} className={`${LOOK.td} ${col.className ?? ''}`}>
                    {col.accessor(session, priorSession)}
                  </td>
                ))}
              </tr>
            )
          })}
          {hasTotal && (
            <tr className={LOOK.totalRow}>
              {onPage.map((col) => (
                <td key={col.header} className={`${LOOK.totalCell} ${col.className ?? ''}`}>
                  {col.total?.cell}
                </td>
              ))}
            </tr>
          )}
        </tbody>
      </table>
    </div>
  )
}
