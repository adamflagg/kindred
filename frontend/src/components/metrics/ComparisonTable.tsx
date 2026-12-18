/**
 * ComparisonTable - Display year-over-year comparison data in a table.
 */

import { TrendingUp, TrendingDown, Minus } from 'lucide-react'
import { formatCount, formatSignedCount, formatSignedPercent } from '../../utils/numberFormat'
import { DELTA_INK, deltaInk } from '../../utils/deltaTokens'
import { TABLE_LOOK } from '../../kit/tableLooks'
import { Card } from '../../kit/CardSurface'

const LOOK = TABLE_LOOK.report

interface ComparisonRow {
  label: string
  yearA: number
  yearB: number
  change?: number
  changePercent?: number
}

interface ComparisonTableProps {
  title: string
  yearALabel: string
  yearBLabel: string
  rows: ComparisonRow[]
  className?: string
}

export function ComparisonTable({
  title,
  yearALabel,
  yearBLabel,
  rows,
  className = '',
}: ComparisonTableProps) {
  const getTrendIcon = (change: number | undefined) => {
    if (change === undefined || change === 0) {
      return <Minus className="text-muted-foreground h-4 w-4" />
    }
    return change > 0 ? (
      <TrendingUp className={`h-4 w-4 ${DELTA_INK.good}`} />
    ) : (
      <TrendingDown className={`h-4 w-4 ${DELTA_INK.bad}`} />
    )
  }

  const formatChange = (change: number | undefined, percent?: number) => {
    if (change === undefined) return ''
    const changeStr = formatSignedCount(change)
    if (percent !== undefined) {
      return `${changeStr} (${formatSignedPercent(percent)})`
    }
    return changeStr
  }

  const getChangeClass = (change: number | undefined) => {
    return deltaInk(change ?? 0, 'up-good')
  }

  return (
    <Card className={`overflow-hidden ${className}`}>
      <div className={LOOK.headBar}>
        <h3 className="text-foreground text-base font-semibold">{title}</h3>
      </div>
      <div className="overflow-x-auto">
        <table className={LOOK.table}>
          <thead>
            <tr className={LOOK.headRow}>
              <th className={LOOK.thLeft}>Category</th>
              <th className={LOOK.thNum}>{yearALabel}</th>
              <th className={LOOK.thNum}>{yearBLabel}</th>
              <th className={LOOK.thNum}>Change</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index} className={LOOK.row}>
                <td className={LOOK.tdLabel}>{row.label}</td>
                <td className={LOOK.tdNum}>{formatCount(row.yearA)}</td>
                <td className={LOOK.tdNum}>{formatCount(row.yearB)}</td>
                <td className={`${LOOK.tdDelta} ${getChangeClass(row.change)}`}>
                  <span className="flex items-center justify-end gap-1">
                    {getTrendIcon(row.change)}
                    {formatChange(row.change, row.changePercent)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}
