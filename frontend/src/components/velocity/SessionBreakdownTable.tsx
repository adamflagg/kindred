import type { ReactNode } from 'react'
import type { VelocityCurve, PriorYearSessionSummary } from '../../types/velocity'
import { sessionPriorOf } from './velocityCompare'
import { useTableSort } from '../../hooks/useTableSort'
import type { SortValue } from '../../utils/tableSort'
import { TableSortHeader } from '../../kit/TableSortHeader'
import { TableExportButtons } from '../metrics/TableExportButtons'
import { TABLE_LOOK, inCard } from '../../kit/tableLooks'
import { EmptyPanel } from '../../kit/States'

const LOOK = inCard(TABLE_LOOK.figures)
/** With no line to part them, a column of bars stands 32px clear of the figures before it. */
const CLEAR = 'pl-8'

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
  title: string
  /** Chips after the title. */
  beside?: ReactNode
  /** Under the table: what its figures compare. */
  notes?: ReactNode
  sortedBySession: VelocityCurve[]
  /** Keyed by current session cm_id when matched, else by canonical session name. */
  priorSessionMap: Map<number, PriorYearSessionSummary>
  columns: SessionColumnDef[]
  /** The CSV file name (<season>-<view>-<date>.csv). Giving one turns on sorting, Copy and Download CSV. */
  exportFile?: string
}

export function SessionBreakdownTable({
  title,
  beside,
  notes,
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
  const heading = (
    <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
      <h3 className="text-foreground text-base font-semibold">{title}</h3>
      {beside}
    </div>
  )
  if (sortedBySession.length === 0 && !hasTotal) {
    return (
      <>
        <div className={LOOK.titleBar}>{heading}</div>
        <EmptyPanel frame={false} title="No session data available" />
        {notes && <div className={LOOK.notes}>{notes}</div>}
      </>
    )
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

  const clear = (col: SessionColumnDef, i: number) =>
    i === 0 || col.className?.includes('text-right') ? '' : CLEAR

  return (
    <>
      <div className={LOOK.titleBar}>
        {heading}
        {sortable && (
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
        )}
      </div>
      <div className="overflow-x-auto">
        <table className={LOOK.table}>
          <thead>
            <tr>
              {onPage.map((col, i) =>
                sortable && col.value ? (
                  <TableSortHeader
                    key={col.header}
                    look={LOOK}
                    label={col.header}
                    align={col.className?.includes('text-right') ? 'right' : 'left'}
                    className={clear(col, i)}
                    direction={directionOf(col.header)}
                    onSort={() => sort.toggle(col.header)}
                  />
                ) : (
                  <th
                    key={col.header}
                    className={`${LOOK.th.replace('text-left', col.className ?? 'text-left')} ${clear(col, i)}`}
                  >
                    {col.header}
                  </th>
                )
              )}
            </tr>
          </thead>
          <tbody className={LOOK.bodyEnd}>
            {shown.map((session) => {
              const priorSession = priorOf(session)

              return (
                <tr key={session.session_cm_id} className={LOOK.rowMid}>
                  {onPage.map((col, i) => (
                    <td
                      key={col.header}
                      className={`${LOOK.tdWrap} ${col.className ?? ''} ${clear(col, i)}`}
                    >
                      {col.accessor(session, priorSession)}
                    </td>
                  ))}
                </tr>
              )
            })}
            {hasTotal && (
              <tr>
                {onPage.map((col, i) => (
                  <td
                    key={col.header}
                    className={`${LOOK.totalCell} ${col.className ?? ''} ${clear(col, i)}`}
                  >
                    {col.total?.cell}
                  </td>
                ))}
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {notes && <div className={LOOK.notes}>{notes}</div>}
    </>
  )
}
