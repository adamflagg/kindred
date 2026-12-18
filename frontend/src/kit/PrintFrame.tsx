import { useEffect, useRef, type ReactNode } from 'react'

/**
 * Print frame for a page that prints cleanly on Ctrl+P. The rules live in index.css under
 * [data-print-analytics]: the app chrome (data-app-chrome) is hidden, the page prints landscape
 * with "Page n of N", table headers repeat, rows never split.
 *
 * This supplies the two things CSS cannot: the header line (the page, season, what it counts, and
 * when it was printed), which sits in a table-header-group so it repeats on every sheet, and the
 * light colours. The theme is a class on <html>: it comes off for the print and goes back after.
 * The module passes its own stamp formatter (Analytics: camp time).
 */
export function PrintFrame({
  path,
  season,
  scope,
  stamp,
  children,
}: {
  readonly path: string
  readonly season: number
  readonly scope: string
  /** The module's stamp formatter. */
  readonly stamp: (at: Date) => string
  readonly children: ReactNode
}) {
  const stampRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    let wasDark = false
    const before = () => {
      const root = document.documentElement
      wasDark = root.classList.contains('dark')
      root.classList.remove('dark')
      if (stampRef.current) stampRef.current.textContent = stamp(new Date())
    }
    const after = () => {
      if (wasDark) document.documentElement.classList.add('dark')
      wasDark = false
    }
    window.addEventListener('beforeprint', before)
    window.addEventListener('afterprint', after)
    return () => {
      window.removeEventListener('beforeprint', before)
      window.removeEventListener('afterprint', after)
      after()
    }
  }, [stamp])

  return (
    <div data-print-analytics className="analytics-sheet">
      <div className="analytics-sheet-head">
        <div data-print-head className="analytics-print-head">
          <strong>Kindred</strong> · {path}
          <br />
          Season {season} · {scope} · Printed <span ref={stampRef}>{stamp(new Date())}</span>
        </div>
      </div>
      <div className="analytics-sheet-body">{children}</div>
    </div>
  )
}
