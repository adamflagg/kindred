import type { ReactNode } from 'react'
import { PrintFrame } from '../../kit/PrintFrame'
import { formatPrintStamp } from '../../kit/dateFormats'

/**
 * Wraps an Analytics page so Ctrl+P prints cleanly (#3207 PR 10, rulings #68-#69; there is no Print
 * button). The rules live in index.css under [data-print-analytics]: the app chrome (data-app-chrome)
 * is hidden, the page prints landscape with "Page n of N", table headers repeat, rows never split.
 *
 * This component supplies the two things CSS cannot: the header line (the page, season, what it
 * counts, and when it was printed), which sits in a table-header-group so it repeats on every sheet,
 * and the light colours. Staff on the dark theme get a light page, because the theme is a class on
 * <html>: it comes off for the print and goes back after.
 */
export function AnalyticsPrintFrame({
  path,
  season,
  scope,
  children,
}: {
  path: string
  season: number
  scope: string
  children: ReactNode
}) {
  return (
    <PrintFrame path={path} season={season} scope={scope} stamp={formatPrintStamp}>
      {children}
    </PrintFrame>
  )
}
