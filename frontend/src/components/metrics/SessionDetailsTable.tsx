import type { ApiOverviewPair } from '../../types/api-types'
import type { SessionBreakdown } from '../../types/metrics'
import type { SessionLineageMap } from '../../utils/sessionLineage'
import { namedRow, seasonSessionNames } from '../../utils/sessionName'
import { unmatchedLabel, type SessionsRun } from '../../utils/sessionPairing'
import { Chip } from '../../kit/Chip'
import { FoldedFigure } from './FoldedFigure'
import {
  buildSessionDetailRows,
  sessionDetailTotals,
  type PickedCampers,
  type SessionDetailRow,
} from './sessionDetailRows'
import { formatCount, formatPercent, formatSignedCount } from '../../utils/numberFormat'
import { notSet } from '../../utils/sessionMax'
import { deltaInk } from '../../utils/deltaTokens'
import { useTableSort } from '../../hooks/useTableSort'
import { TableSortHeader } from '../../kit/TableSortHeader'
import { useWaiting } from '../../kit/waiting'
import { TableExportButtons } from './TableExportButtons'
import { useCsvFilename } from '../../hooks/useCsvFilename'
import { TABLE_LOOK } from '../../kit/tableLooks'
import { KIT_SMALL } from '../../kit/tokens'

const LOOK = TABLE_LOOK.report

/** The words a picked split adds under its change, as Today's Session fill does. */
const TOGETHER_LINE = `${KIT_SMALL} block font-normal`

type Field = 'name' | 'enrolled' | 'capacity' | 'utilization' | 'prior' | 'delta'

function deltaClass(delta: number | null, waiting: boolean): string {
  return deltaInk(delta ?? 0, 'up-good', waiting)
}

function utilizationClass(utilization: number): string {
  if (utilization > 100) return 'text-red-600 dark:text-red-400'
  if (utilization >= 90) return 'text-emerald-600 dark:text-emerald-400'
  return 'text-foreground'
}

/**
 * The sum row's label (OD-49 = B, owner 2026-12-08). It adds each session's enrolled count, so a camper in two
 * sessions counts in both; the page's headline Total Enrolled counts each camper once. Same word in the CSV.
 */
const TOTAL_LABEL = 'Total placements'

/**
 * The Overview's Session Details table. In compare mode a prior-year session with no current
 * match shows as its own row after the current ones, with a muted "not offered in {year}" pill
 * (decision 43 / K8), or "another length in {year}" when it runs at another length than the one picked.
 */
export function SessionDetailsTable({
  current,
  prior,
  isComparing,
  currentYear,
  compareYear,
  lineages,
  picked,
  pairs,
  run,
}: {
  current: readonly SessionBreakdown[]
  prior: readonly SessionBreakdown[] | null | undefined
  isComparing: boolean
  currentYear: number
  compareYear: number | null
  /** The session lineage map that pairs the two seasons; no comparison until it has loaded. */
  lineages: SessionLineageMap | undefined
  /** With one session picked, its campers each year, as the cards count them. */
  picked?: PickedCampers | undefined
  /** With no session picked, the sessions a split or a merge links to several of last year's, by Today's rule. */
  pairs?: readonly ApiOverviewPair[] | undefined
  /** The sessions each season ran in the page's scope: they tell another length from not offered. */
  run?: SessionsRun | undefined
}) {
  const csvFile = useCsvFilename()
  // Each season names its own sessions: two that would print the same use the next longer name
  const [ofNow, ofBefore] = (
    [
      [current, currentYear],
      [prior ?? [], compareYear ?? currentYear - 1],
    ] as const
  ).map(([season, year]) => {
    const names = seasonSessionNames(season.map(namedRow), 'short', year)
    return new Map(season.map((s, i) => [s.session_name, names[i]]))
  })
  const rowName = (row: SessionDetailRow) =>
    (row.retired ? ofBefore : ofNow)?.get(row.sessionName) ?? row.sessionName
  const seasons =
    lineages && compareYear != null ? { lineages, year: currentYear, priorYear: compareYear } : null
  const comparing = isComparing && prior != null && seasons != null
  const naturalRows = buildSessionDetailRows(
    currentYear,
    current,
    prior,
    isComparing,
    seasons,
    picked,
    pairs,
    run
  )
  const waiting = useWaiting()
  const sort = useTableSort<Field>('name')
  const rows = sort.apply(naturalRows, (row, field) => {
    switch (field) {
      case 'name':
        return rowName(row)
      case 'enrolled':
        return row.enrolled
      case 'capacity':
        return row.capacity
      case 'utilization':
        return row.utilization
      case 'prior':
        return row.priorEnrolled
      case 'delta':
        return row.delta
    }
  })
  const totals = sessionDetailTotals(naturalRows)
  const totalCompared = totals.compared === null ? null : `${formatCount(totals.compared)} compared`

  const headers = [
    'Session',
    'Enrolled',
    'Capacity',
    'Utilization %',
    ...(comparing ? [`${String(compareYear)} Enrolled`, 'Delta'] : []),
  ]
  const exportRows = [
    ...rows.map((row) => [
      rowName(row) +
        (row.retired ? ` (${unmatchedLabel(row.otherLength, currentYear)})` : '') +
        (row.together ? ` (${row.together})` : '') +
        (row.maxWith ? ` (capacity with ${row.maxWith})` : ''),
      row.enrolled,
      row.noMax ?? row.capacity,
      row.utilization === null ? null : Math.round(row.utilization * 10) / 10,
      ...(comparing ? [row.priorEnrolled, row.delta] : []),
    ]),
    [
      TOTAL_LABEL +
        (totalCompared ? ` (${totalCompared})` : '') +
        (totals.inMax === null ? '' : ` (capacity: ${formatCount(totals.inMax)} compared)`),
      totals.enrolled,
      totals.capacity ?? notSet(),
      totals.utilization === null ? null : Math.round(totals.utilization * 10) / 10,
      ...(comparing ? [totals.priorEnrolled, totals.delta] : []),
    ],
  ]

  return (
    <>
      <div className={LOOK.headBarSplit}>
        <h3 className="text-foreground text-base font-semibold">Session Details</h3>
        <TableExportButtons
          filename={csvFile(currentYear, 'Session Details')}
          headers={headers}
          rows={exportRows}
        />
      </div>
      <div className="overflow-x-auto">
        <table className={LOOK.table}>
          <thead>
            <tr className={LOOK.headRow}>
              <TableSortHeader
                label="Session"
                align="left"
                direction={sort.direction('name')}
                onSort={() => sort.toggle('name')}
              />
              <TableSortHeader
                label="Enrolled"
                direction={sort.direction('enrolled')}
                onSort={() => sort.toggle('enrolled')}
              />
              <TableSortHeader
                label="Capacity"
                direction={sort.direction('capacity')}
                onSort={() => sort.toggle('capacity')}
              />
              <TableSortHeader
                label="Utilization"
                direction={sort.direction('utilization')}
                onSort={() => sort.toggle('utilization')}
              />
              {comparing && (
                <>
                  <TableSortHeader
                    label={`${String(compareYear)} Enrolled`}
                    direction={sort.direction('prior')}
                    onSort={() => sort.toggle('prior')}
                  />
                  <TableSortHeader
                    label="Delta"
                    direction={sort.direction('delta')}
                    onSort={() => sort.toggle('delta')}
                  />
                </>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.key} className={LOOK.row}>
                <td className={LOOK.tdLabel}>
                  {rowName(row)}
                  {row.priorName && (
                    <span className="text-muted-foreground ml-1 text-xs">
                      (was: {row.priorName})
                    </span>
                  )}
                  {row.retired && (
                    <Chip shape="pill" tone="stone" className="ml-1.5">
                      {unmatchedLabel(row.otherLength, currentYear)}
                    </Chip>
                  )}
                </td>
                <td className={LOOK.tdNum}>{formatCount(row.enrolled)}</td>
                <td className={LOOK.tdNum}>
                  {row.noMax ? (
                    <span className={KIT_SMALL}>{row.noMax}</span>
                  ) : (
                    formatCount(row.capacity)
                  )}
                </td>
                <td className={LOOK.tdDelta}>
                  {row.utilization !== null ? (
                    <span className={utilizationClass(row.utilization)}>
                      {formatPercent(row.utilization)}
                    </span>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                  {row.maxWith && <span className={TOGETHER_LINE}>with {row.maxWith}</span>}
                </td>
                {comparing && (
                  <>
                    <td className={LOOK.tdNum}>
                      <FoldedFigure
                        parts={row.priorParts}
                        year={currentYear}
                        priorYear={compareYear ?? currentYear - 1}
                      >
                        {formatCount(row.priorEnrolled)}
                      </FoldedFigure>
                    </td>
                    <td className={`${LOOK.tdDelta} ${deltaClass(row.delta, waiting)}`}>
                      {row.delta !== null
                        ? formatSignedCount(row.delta)
                        : row.together === null && '—'}
                      {row.together && <span className={TOGETHER_LINE}>{row.together}</span>}
                    </td>
                  </>
                )}
              </tr>
            ))}
            <tr className={LOOK.totalRow}>
              <td className={LOOK.totalCell}>{TOTAL_LABEL}</td>
              <td className={LOOK.tdNum}>{formatCount(totals.enrolled)}</td>
              <td className={LOOK.tdNum}>
                {totals.capacity === null ? (
                  <span className={KIT_SMALL}>{notSet()}</span>
                ) : (
                  formatCount(totals.capacity)
                )}
              </td>
              <td className={LOOK.tdDelta}>
                {totals.utilization !== null ? (
                  <span className={utilizationClass(totals.utilization)}>
                    {formatPercent(totals.utilization)}
                  </span>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
                {totals.inMax !== null && (
                  <span className={TOGETHER_LINE}>{formatCount(totals.inMax)} compared</span>
                )}
              </td>
              {comparing && (
                <>
                  <td className={LOOK.tdNum}>{formatCount(totals.priorEnrolled)}</td>
                  <td className={`${LOOK.tdDelta} ${deltaClass(totals.delta, waiting)}`}>
                    {formatSignedCount(totals.delta)}
                    {totalCompared && <span className={TOGETHER_LINE}>{totalCompared}</span>}
                  </td>
                </>
              )}
            </tr>
          </tbody>
        </table>
      </div>
    </>
  )
}
