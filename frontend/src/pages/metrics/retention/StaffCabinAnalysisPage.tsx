/**
 * StaffCabinAnalysisPage - Staff-centric view of cabin retention rates.
 *
 * Table layout: rows = staff members, columns = sessions, cells = bunk name + retention %.
 * Overall column shows weighted average retention across all sessions.
 * Sortable by staff name or overall retention.
 * A session where somebody had two cabins is that many columns wide, in the table and in the download.
 * Portal-based tooltips with co-staff info on hover.
 * Session columns in the order last year ran them.
 */

import { formatRate } from '../../../utils/numberFormat'
import { useState, useMemo, useCallback } from 'react'
import { Users } from 'lucide-react'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useStaffRetentionData } from '../../../hooks/useStaffRetentionData'
import type { StaffRetentionRow } from '../../../hooks/useStaffRetentionData'
import { useMetricsSessions } from '../../../hooks/useMetricsSessions'
import { FailedLine, QueryGuard } from '../../../kit/QueryGuard'
import { SortableColumnHeader, type SortDirection } from '../../../kit/SortableColumnHeader'
import { BunkCellTooltip } from '../../../components/metrics/BunkStaffTooltip'
import type { BunkStaffInfo } from '../../../hooks/useBunkStaff'
import { getRetentionCellColor } from '../../../utils/retentionColors'
import { buildSessionDateLookup, compareByDateThenName } from '../../../utils/sessionUtils'
import { TableExportButtons } from '../../../components/metrics/TableExportButtons'
import { csvFilename } from '../../../components/metrics/exportFilename'
import { RetiredMark } from '../../../kit/RetiredMark'
import { HEAT_TONE } from '../../../kit/charts/chartLook'
import { KeyRow, KeySwatch } from '../../../kit/Legend'
import { TABLE_LOOK } from '../../../kit/tableLooks'
import { KIT_TH_GREY } from '../../../kit/tokens'
import { Card } from '../../../kit/CardSurface'

type SortField = 'name' | 'overall'
type SortDir = 'asc' | 'desc'

interface HoveredCell {
  rowPersonId: string
  session: string // session name or '__overall__'
  bunkName: string
}

const LOOK = TABLE_LOOK.heatmapStaff

function sortRows(rows: StaffRetentionRow[], field: SortField, dir: SortDir): StaffRetentionRow[] {
  return rows.toSorted((a, b) => {
    let cmp: number
    if (field === 'name') {
      cmp = a.name.localeCompare(b.name)
    } else {
      cmp = a.overallRetention - b.overallRetention
    }
    return dir === 'desc' ? -cmp : cmp
  })
}

/** No attribute for one column, the usual case. */
const colSpan = (columns: number) => (columns > 1 ? columns : undefined)

export default function StaffCabinAnalysisPage() {
  const { currentYear } = useCurrentYear()
  const priorYear = currentYear - 1

  const { staffRows, sessions, bunkStaff, isLoading, error, refetch } = useStaffRetentionData(
    priorYear,
    currentYear
  )
  const {
    data: priorSessions,
    isLoading: sessionsLoading,
    isPlaceholderData: otherSeasonsOrder,
    isError: sessionsFailed,
    refetch: refetchSessions,
  } = useMetricsSessions(priorYear)
  const [sortField, setSortField] = useState<SortField>('name')
  const [sortDir, setSortDir] = useState<SortDir>('asc')
  const [hoveredCell, setHoveredCell] = useState<HoveredCell | null>(null)
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 })

  // The columns are last year's sessions, so they stand in last year's order.
  const sessionDateLookup = useMemo(
    () => buildSessionDateLookup(priorSessions ?? []),
    [priorSessions]
  )
  const sortedSessions = useMemo(
    () => sessions.toSorted((a, b) => compareByDateThenName(a, b, sessionDateLookup)),
    [sessions, sessionDateLookup]
  )

  const sortedRows = useMemo(
    () => sortRows(staffRows, sortField, sortDir),
    [staffRows, sortField, sortDir]
  )

  // The most cabins anybody had in a session: how many columns it takes.
  const cabinCount = useMemo(
    () =>
      new Map(
        sessions.map((session) => [
          session,
          Math.max(1, ...staffRows.map((row) => row.sessionData.get(session)?.length ?? 0)),
        ])
      ),
    [sessions, staffRows]
  )
  const cabinsIn = (session: string) => cabinCount.get(session) ?? 1

  // It comes for admins only; a blank column would read as nobody having left.
  const hasStatus = staffRows.some((row) => row.status !== undefined)

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    } else {
      setSortField(field)
      setSortDir(field === 'overall' ? 'desc' : 'asc')
    }
  }

  const sortDirectionFor = (field: SortField): SortDirection | null =>
    sortField === field ? (sortDir === 'desc' ? 'descending' : 'ascending') : null

  const handleMouseEnter = useCallback(
    (e: React.MouseEvent, rowPersonId: string, session: string, bunkName: string) => {
      setHoveredCell({ rowPersonId, session, bunkName })
      setTooltipPos({ x: e.clientX + 10, y: e.clientY + 10 })
    },
    []
  )

  const handleMouseMove = useCallback(
    (e: React.MouseEvent) => {
      if (hoveredCell) {
        setTooltipPos({ x: e.clientX + 10, y: e.clientY + 10 })
      }
    },
    [hoveredCell]
  )

  const handleMouseLeave = useCallback(() => {
    setHoveredCell(null)
  }, [])

  // Compute tooltip data from hovered cell
  const tooltipData = useMemo(() => {
    if (!hoveredCell) return null

    const row = staffRows.find((r) => r.personId === hoveredCell.rowPersonId)
    if (!row) return null

    if (hoveredCell.session === '__overall__') {
      return {
        bunkName: 'Overall',
        retention: {
          returnedCount: row.totalReturnedCount,
          baseCount: row.totalBaseCount,
          rate: row.overallRetention,
        },
        staff: undefined as BunkStaffInfo[] | undefined,
      }
    }

    const sessionData = row.sessionData
      .get(hoveredCell.session)
      ?.find((cabin) => cabin.bunkName === hoveredCell.bunkName)
    if (!sessionData) return null

    // Look up co-staff from bunkStaff map, filtering out current row's person
    const key = `${hoveredCell.session}|${hoveredCell.bunkName}`
    const allStaff = bunkStaff.get(key)
    const coStaff = allStaff?.filter((s: BunkStaffInfo) => s.personId !== hoveredCell.rowPersonId)
    const staffList = coStaff && coStaff.length > 0 ? coStaff : undefined

    return {
      bunkName: hoveredCell.bunkName,
      retention: {
        returnedCount: sessionData.returnedCount,
        baseCount: sessionData.baseCount,
        rate: sessionData.retentionRate,
      },
      staff: staffList,
    }
  }, [hoveredCell, staffRows, bunkStaff])

  // Wrap data for QueryGuard: it needs a truthy data object
  const guardData = staffRows.length > 0 ? { staffRows, sessions } : undefined

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between">
        <div>
          <h2 className="text-foreground flex items-center gap-2 text-lg font-semibold">
            <Users className="text-primary h-5 w-5" />
            Staff Cabin Analysis ({priorYear})
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">
            Retention rates by staff member across their cabin assignments
          </p>
        </div>
      </div>

      <QueryGuard
        isLoading={isLoading || sessionsLoading || otherSeasonsOrder}
        error={error}
        data={guardData}
        label="staff retention"
        onRetry={refetch}
        emptyMessage="No staff retention data available"
      >
        {() => (
          <>
            {sessionsFailed && !priorSessions && (
              <FailedLine onRetry={() => void refetchSessions()}>
                Last year&apos;s session dates could not be loaded, so the sessions may be out of
                order.
              </FailedLine>
            )}
            <Card pad="4" tour="retention-staff-table">
              <div className="mb-3 flex justify-end">
                <TableExportButtons
                  filename={csvFilename(currentYear, 'Staff cabin analysis')}
                  headers={[
                    'Staff',
                    ...(hasStatus ? ['Status'] : []),
                    ...sortedSessions.flatMap((session) =>
                      Array.from({ length: cabinsIn(session) }, (_, i) =>
                        i === 0
                          ? [`${session} bunk`, `${session} retention %`]
                          : [`${session} bunk ${i + 1}`, `${session} bunk ${i + 1} retention %`]
                      ).flat()
                    ),
                    'Overall retention %',
                  ]}
                  rows={sortedRows.map((row) => [
                    row.name,
                    ...(hasStatus ? [row.status ?? ''] : []),
                    ...sortedSessions.flatMap((session) =>
                      Array.from({ length: cabinsIn(session) }, (_, i) => {
                        const cell = row.sessionData.get(session)?.[i]
                        return cell
                          ? [cell.bunkName, Math.round(cell.retentionRate * 1000) / 10]
                          : [null, null]
                      }).flat()
                    ),
                    Math.round(row.overallRetention * 1000) / 10,
                  ])}
                />
              </div>
              <div className="overflow-x-auto">
                <table className={LOOK.table} role="table">
                  <thead>
                    <tr data-tour="retention-staff-header-row">
                      <SortableColumnHeader
                        label="Staff"
                        direction={sortDirectionFor('name')}
                        onSort={() => handleSort('name')}
                        className={LOOK.pinHead}
                        buttonClassName={`${KIT_TH_GREY} hover:text-foreground px-3 py-2 font-medium select-none`}
                      />
                      {sortedSessions.map((session) => (
                        <th
                          key={session}
                          role="columnheader"
                          className={LOOK.th}
                          colSpan={colSpan(cabinsIn(session))}
                        >
                          {session}
                        </th>
                      ))}
                      <SortableColumnHeader
                        label="Overall"
                        direction={sortDirectionFor('overall')}
                        onSort={() => handleSort('overall')}
                        className={LOOK.pinEnd}
                        buttonClassName={`${KIT_TH_GREY} hover:text-foreground justify-center px-3 py-2 text-center font-medium select-none`}
                      />
                    </tr>
                  </thead>
                  <tbody>
                    {sortedRows.map((row) => (
                      <tr key={row.personId}>
                        <th scope="row" className={LOOK.pinCell}>
                          {row.status && row.status !== 'active' ? (
                            <>
                              <span className="line-through opacity-60">{row.name}</span>{' '}
                              <span className="text-muted-foreground text-[10px] font-normal">
                                ({row.status})
                              </span>
                            </>
                          ) : (
                            row.name
                          )}
                          {/* OD-08: a counselor CampMinder no longer returns keeps the row, marked. */}
                          {row.retiredAt !== undefined && (
                            <div className="mt-0.5 font-normal">
                              <RetiredMark retiredAt={row.retiredAt} />
                            </div>
                          )}
                        </th>
                        {sortedSessions.map((session) => {
                          const cabins = row.sessionData.get(session)
                          if (!cabins) {
                            return (
                              <td
                                key={session}
                                className={LOOK.tdEmpty}
                                colSpan={colSpan(cabinsIn(session))}
                              >
                                ---
                              </td>
                            )
                          }
                          // The last cabin takes the columns this counselor leaves over.
                          return cabins.map((data, i) => (
                            <td
                              key={`${session}|${data.bunkName}`}
                              colSpan={colSpan(i === cabins.length - 1 ? cabinsIn(session) - i : 1)}
                              className={`${LOOK.td} ${getRetentionCellColor(data.retentionRate)}`}
                              onMouseEnter={(e) =>
                                handleMouseEnter(e, row.personId, session, data.bunkName)
                              }
                              onMouseMove={handleMouseMove}
                              onMouseLeave={handleMouseLeave}
                            >
                              <div className="text-[10px] leading-tight opacity-80">
                                {data.bunkName}
                              </div>
                              <div className="font-bold">{formatRate(data.retentionRate)}</div>
                            </td>
                          ))
                        })}
                        <td
                          className={`${LOOK.tdOverall} ${getRetentionCellColor(row.overallRetention)}`}
                          onMouseEnter={(e) =>
                            handleMouseEnter(e, row.personId, '__overall__', 'Overall')
                          }
                          onMouseMove={handleMouseMove}
                          onMouseLeave={handleMouseLeave}
                        >
                          {formatRate(row.overallRetention)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Legend */}
              <KeyRow
                variant="heat"
                lead="Retention:"
                tour="retention-staff-legend"
                items={[
                  {
                    key: 'low',
                    swatch: <KeySwatch shape="heat" tone={HEAT_TONE.low} />,
                    label: 'Low (<40%)',
                  },
                  {
                    key: 'mid',
                    swatch: <KeySwatch shape="heat" tone={HEAT_TONE.mid} />,
                    label: 'Mid (40-60%)',
                  },
                  {
                    key: 'high',
                    swatch: <KeySwatch shape="heat" tone={HEAT_TONE.high} />,
                    label: 'High (≥60%)',
                  },
                ]}
              />

              <BunkCellTooltip
                bunkName={tooltipData?.bunkName ?? ''}
                retention={tooltipData?.retention ?? { returnedCount: 0, baseCount: 0, rate: 0 }}
                staff={tooltipData?.staff}
                staffLabel="Co-Staff"
                isVisible={!!tooltipData}
                position={tooltipPos}
              />
            </Card>
          </>
        )}
      </QueryGuard>
    </div>
  )
}
