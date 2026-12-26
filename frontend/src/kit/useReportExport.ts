import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'

import { buildCsvContent, downloadCsv } from '../utils/csvExport'
import { copyText, csvLines, type ReportColumn, type ReportHeading, type ReportRow } from './report'

const COPY_FAILED = "Couldn't copy here: use Download CSV."

/**
 * Copy and Download CSV for one Reports table, as hooks, so the buttons can sit anywhere: on the
 * table's own heading row, or on a page's controls row (Statistics' first table has no heading row of
 * its own). Both take exactly the rows given: what the table shows, in its order (RPT-33).
 * Success is `copied` (the Copy button itself reads "✓ Copied" in place); a failure is `failed`, the words
 * for the status slot, because it has to say why.
 * `waiting`: the rows are the last choice's, standing in while the new one's load. A click then is held and takes the
 * rows that arrive, never the old figures under the new choice's link. `refused`, or no table arriving (no columns),
 * drops it: a table still up then shows another read's rows.
 */
export function useReportExport({
  heading,
  columns,
  rows,
  csvFilename,
  link,
  waiting = false,
  refused = false,
}: {
  readonly heading: ReportHeading
  readonly columns: readonly ReportColumn[]
  readonly rows: readonly ReportRow[]
  readonly csvFilename: string
  /** The view's link, for the CSV's last line (D15). */
  readonly link: string
  readonly waiting?: boolean | undefined
  readonly refused?: boolean | undefined
}) {
  // The status belongs to the table it copied: a new choice (new rows or heading) clears it, so "✓ Copied"
  // never sits beside a table nobody copied and never hides the status that table would show.
  const text = useMemo(() => copyText(heading, columns, rows), [heading, columns, rows])
  const [status, setStatus] = useState<{
    readonly failed: string | null
    readonly text: string
  } | null>(null)
  const held = useRef(new Set<'copy' | 'download'>())
  const copy = useCallback(async () => {
    if (waiting) {
      held.current.add('copy')
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      setStatus({ failed: null, text })
    } catch {
      setStatus({ failed: COPY_FAILED, text })
    }
  }, [text, waiting])
  const current = status?.text === text ? status : null
  // Not while waiting: the stand-in rows still match the last copy, and the new choice's are not copied yet.
  const copied = !waiting && current?.failed === null
  const failed = current?.failed ?? null
  const download = useCallback(() => {
    if (waiting) {
      held.current.add('download')
      return
    }
    // absolute, like every other CSV's Link line: a relative path goes nowhere once the file leaves the app
    const absolute = new URL(link, window.location.origin).href
    const [first = [], ...rest] = csvLines(heading, columns, rows, absolute)
    downloadCsv(buildCsvContent(first, rest), csvFilename)
  }, [heading, columns, rows, link, csvFilename, waiting])
  const release = useEffectEvent(() => {
    const clicks = new Set(held.current)
    held.current.clear()
    if (refused || columns.length === 0) return
    if (clicks.has('download')) download()
    if (clicks.has('copy')) void copy()
  })
  useEffect(() => {
    if (!waiting) release()
  }, [waiting])
  return { copy, download, copied, failed }
}
