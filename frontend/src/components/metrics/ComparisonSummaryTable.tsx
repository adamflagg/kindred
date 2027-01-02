/**
 * ComparisonSummaryTable - A year-over-year comparison table for
 * common patterns. Accepts two arrays of {name, value} and merges them
 * into comparison rows with delta calculation.
 *
 * A row only one year has reads NEW or GONE. With `matchKey` that means a row with no match, so a session both
 * years ran keeps its change when it is at 0 in one; categories matched by name (grade, gender) read a 0 as absent.
 * A row whose item has `unmatched` words reads those instead: a session the other year ran at another length.
 */

import type { ReactNode } from 'react'
import { TrendingUp, TrendingDown, Minus } from 'lucide-react'
import { mergeDataForComparison, type ComparisonMergedItem } from '../../utils/comparisonUtils'
import { formatCount, formatSignedCount, formatSignedPercent } from '../../utils/numberFormat'
import { deltaInk } from '../../utils/deltaTokens'
import { useTableSort } from '../../hooks/useTableSort'
import { TableSortHeader } from '../../kit/TableSortHeader'
import { Chip } from '../../kit/Chip'
import { TableExportButtons } from './TableExportButtons'
import { useCsvFilename } from '../../hooks/useCsvFilename'
import { TABLE_LOOK, inCard } from '../../kit/tableLooks'
import { Card } from '../../kit/CardSurface'
import { useWaiting } from '../../kit/waiting'
import { EmptyPanel } from '../../kit/States'
import { FoldedFigure } from './FoldedFigure'

const LOOK = inCard(TABLE_LOOK.figures)

/** Name, this season, the other, change: the same places in every comparison, so a page of them reads down. */
const WIDTHS = ['38%', '16%', '24%', '22%'] as const

/** The sessions a row counts, small and muted under its name or figure. */
function SessionsCounted({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground block text-xs font-normal">{children}</span>
}

interface DataItem {
  name: string
  value: number
  [key: string]: unknown
}

interface ComparisonSummaryTableProps {
  title: string
  primaryYear: number
  compareYear: number
  primaryData: DataItem[]
  compareData: DataItem[]
  className?: string
  /** Key to use for display name lookup (default: 'name') */
  nameKey?: string
  /** Separate key for matching items between datasets (default: nameKey) */
  matchKey?: string
  /** Color semantics for change direction */
  sentiment?: 'default' | 'inverse' | 'neutral' | undefined
  /** Label for the first column header (default: 'Category') */
  categoryLabel?: string
  /** Sort by any column, with Copy and Download CSV in the heading (#3207 PR 10: the long per-session lists). */
  sortable?: boolean
  /** A swatch before each row's name, keyed by name (gender identity, #2898). */
  colorMap?: Record<string, string>
  /** Under the table: visible note lines (#2898's Gender field count). */
  footer?: ReactNode
  /**
   * A row only one season has reads these words in place of NEW and GONE, with no gain or loss (the length
   * table: a program kind with nothing to compare is not a gain or a loss).
   */
  unmatchedWords?: { primaryOnly: string; compareOnly: string }
  /** A last row, named so, adding the rows up. */
  totalLabel?: string
}

export function ComparisonSummaryTable({
  title,
  primaryYear,
  compareYear,
  primaryData,
  compareData,
  className = '',
  nameKey = 'name',
  matchKey,
  sentiment,
  categoryLabel = 'Category',
  sortable = false,
  colorMap,
  footer,
  unmatchedWords,
  totalLabel,
}: ComparisonSummaryTableProps) {
  const csvFile = useCsvFilename()
  const waiting = useWaiting()
  const onlyInOf = (row: ComparisonMergedItem): 'primary' | 'compare' | undefined => {
    if (row.skipChange) return undefined
    if (matchKey !== undefined) return row.onlyIn
    if (row.compareValue === 0 && row.primaryValue > 0) return 'primary'
    if (row.primaryValue === 0 && row.compareValue > 0) return 'compare'
    return undefined
  }
  const unmatchedOf = (row: ComparisonMergedItem): string | null => {
    const onlyIn = onlyInOf(row)
    if (!unmatchedWords || !onlyIn) return null
    return onlyIn === 'primary' ? unmatchedWords.primaryOnly : unmatchedWords.compareOnly
  }
  const mergedNatural = mergeDataForComparison(primaryData, compareData, nameKey, matchKey)
  const sort = useTableSort<'name' | 'primary' | 'compare' | 'change'>('name')
  const merged = sortable
    ? sort.apply(mergedNatural, (row, field) =>
        field === 'name'
          ? row.name
          : field === 'primary'
            ? row.primaryValue
            : field === 'compare'
              ? row.compareValue
              : unmatchedOf(row)
                ? null
                : row.change
      )
    : mergedNatural

  const counted = mergedNatural.filter((r) => !r.skipChange)
  const totals = {
    primary: counted.reduce((n, r) => n + r.primaryValue, 0),
    compare: counted.reduce((n, r) => n + r.compareValue, 0),
  }
  const totalChange = totals.primary - totals.compare
  const totalPercent =
    totals.compare !== 0
      ? Math.round((totalChange / totals.compare) * 1000) / 10
      : totalChange === 0
        ? 0
        : null
  const withSessions = merged.some((r) => (r.primarySessions ?? r.compareSessions) !== undefined)

  if (merged.length === 0) {
    return (
      <Card className={`overflow-hidden ${className}`}>
        <div className={LOOK.titleBar}>
          <h3 className="text-foreground text-base font-semibold">{title}</h3>
        </div>
        <EmptyPanel frame={false} title="No data to compare" />
      </Card>
    )
  }

  return (
    <Card className={`overflow-hidden ${className}`}>
      <div className={LOOK.titleBar}>
        <h3 className="text-foreground text-base font-semibold">{title}</h3>
        {sortable && (
          <TableExportButtons
            filename={csvFile(primaryYear, title)}
            headers={[
              categoryLabel,
              String(primaryYear),
              String(compareYear),
              'Change',
              'Change %',
              ...(withSessions
                ? [`${String(primaryYear)} sessions`, `${String(compareYear)} sessions`]
                : []),
            ]}
            rows={[
              ...merged.map((row) => {
                const unmatched = unmatchedWords ? unmatchedOf(row) : null
                const sessions = withSessions
                  ? [row.primarySessions ?? '', row.compareSessions ?? '']
                  : []
                return row.skipChange
                  ? [
                      row.note ? `${row.name} (${row.note})` : row.name,
                      row.primaryValue,
                      null,
                      null,
                      null,
                      ...sessions,
                    ]
                  : [
                      row.note ? `${row.name} (${row.note})` : row.name,
                      row.primaryValue,
                      row.compareValue,
                      unmatched ?? row.change,
                      unmatched ? null : row.changePercent,
                      ...sessions,
                    ]
              }),
              ...(totalLabel
                ? [
                    [
                      totalLabel,
                      totals.primary,
                      totals.compare,
                      totalChange,
                      totalPercent,
                      ...(withSessions ? ['', ''] : []),
                    ],
                  ]
                : []),
            ]}
          />
        )}
      </div>
      <div className="overflow-x-auto">
        <table className={LOOK.table}>
          <colgroup>
            {WIDTHS.map((width) => (
              <col key={width} style={{ width }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {sortable ? (
                <>
                  <TableSortHeader
                    look={LOOK}
                    label={categoryLabel}
                    align="left"
                    direction={sort.direction('name')}
                    onSort={() => sort.toggle('name')}
                  />
                  <TableSortHeader
                    look={LOOK}
                    label={String(primaryYear)}
                    direction={sort.direction('primary')}
                    onSort={() => sort.toggle('primary')}
                  />
                  <TableSortHeader
                    look={LOOK}
                    label={String(compareYear)}
                    direction={sort.direction('compare')}
                    onSort={() => sort.toggle('compare')}
                  />
                  <TableSortHeader
                    look={LOOK}
                    label="Change"
                    direction={sort.direction('change')}
                    onSort={() => sort.toggle('change')}
                  />
                </>
              ) : (
                <>
                  <th className={LOOK.th}>{categoryLabel}</th>
                  <th className={LOOK.thNum}>{primaryYear}</th>
                  <th className={LOOK.thNum}>{compareYear}</th>
                  <th className={LOOK.thNum}>Change</th>
                </>
              )}
            </tr>
          </thead>
          <tbody className={totalLabel ? undefined : LOOK.bodyEnd}>
            {merged.map((row) => {
              const unmatched = row.unmatched ?? unmatchedOf(row)
              const isNew = onlyInOf(row) === 'primary'
              const isGone = onlyInOf(row) === 'compare'

              // The app-wide delta tokens (#3207 PR 8): 'neutral' is grey either way (ruling #17).
              const changeClass = deltaInk(
                row.change,
                sentiment === 'neutral'
                  ? 'neutral'
                  : sentiment === 'inverse'
                    ? 'up-bad'
                    : 'up-good',
                waiting
              )
              const Icon = row.change > 0 ? TrendingUp : row.change < 0 ? TrendingDown : Minus

              return (
                <tr key={`${row.name}:${isGone ? 'gone' : 'here'}`} className={LOOK.rowMid}>
                  <td className={`${LOOK.tdWrap} font-medium`}>
                    {colorMap?.[row.name] && (
                      <span
                        className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm align-[-1px]"
                        style={{ backgroundColor: colorMap[row.name] }}
                      />
                    )}
                    {row.name}
                    {row.compareName && (
                      <span className="text-muted-foreground ml-1 text-xs">
                        (was: {row.compareName})
                      </span>
                    )}
                    {row.primarySessions && (
                      <SessionsCounted>{row.primarySessions}</SessionsCounted>
                    )}
                  </td>
                  <td className={LOOK.tdNum}>{formatCount(row.primaryValue)}</td>
                  <td className={`${LOOK.tdWrap} text-right`}>
                    {row.skipChange ? (
                      '—'
                    ) : (
                      <FoldedFigure
                        parts={row.compareParts}
                        year={primaryYear}
                        priorYear={compareYear}
                      >
                        {formatCount(row.compareValue)}
                      </FoldedFigure>
                    )}
                    {row.compareSessions && (
                      <SessionsCounted>{row.compareSessions}</SessionsCounted>
                    )}
                  </td>
                  <td className={`${LOOK.tdWrap} text-right ${changeClass}`}>
                    {row.skipChange ? (
                      !row.note && '—'
                    ) : (
                      <span className="flex items-center justify-end gap-1">
                        {unmatched ? (
                          <Chip shape="pill" tone="stone">
                            {unmatched}
                          </Chip>
                        ) : isNew ? (
                          <Chip shape="pill" tone="ok">
                            NEW
                          </Chip>
                        ) : isGone ? (
                          <Chip shape="pill" tone="red">
                            GONE
                          </Chip>
                        ) : (
                          <>
                            <Icon className="h-4 w-4" />
                            {formatSignedCount(row.change)}
                            {row.changePercent !== null && (
                              <span className="text-muted-foreground ml-0.5 text-xs">
                                ({formatSignedPercent(row.changePercent)})
                              </span>
                            )}
                          </>
                        )}
                      </span>
                    )}
                    {row.note && (
                      <span className="text-muted-foreground block text-right text-xs font-normal">
                        {row.note}
                      </span>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
          {totalLabel && (
            <tfoot>
              <tr>
                <td className={LOOK.totalCell}>{totalLabel}</td>
                <td className={LOOK.totalNum}>{formatCount(totals.primary)}</td>
                <td className={LOOK.totalNum}>{formatCount(totals.compare)}</td>
                <td
                  className={`${LOOK.totalNum} ${deltaInk(totalChange, sentiment === 'neutral' ? 'neutral' : sentiment === 'inverse' ? 'up-bad' : 'up-good', waiting)}`}
                >
                  <span className="flex items-center justify-end gap-1">
                    {totalChange > 0 ? (
                      <TrendingUp className="h-4 w-4" />
                    ) : totalChange < 0 ? (
                      <TrendingDown className="h-4 w-4" />
                    ) : (
                      <Minus className="h-4 w-4" />
                    )}
                    {formatSignedCount(totalChange)}
                    {totalPercent !== null && (
                      <span className="text-muted-foreground ml-0.5 text-xs">
                        ({formatSignedPercent(totalPercent)})
                      </span>
                    )}
                  </span>
                </td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {footer && <div className={LOOK.notes}>{footer}</div>}
    </Card>
  )
}
