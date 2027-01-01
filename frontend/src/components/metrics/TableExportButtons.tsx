import { useContext, useState } from 'react'
import { buildCsvContent, downloadCsv } from '../../utils/csvExport'
import { CopyButton, CsvButton } from '../../kit/CsvButton'
import { FileNotes } from './fileNotes'

export type ExportCell = string | number | null | undefined

/** One cell as the file holds it: numbers stay numbers, an empty value is an empty cell. */
function cellText(cell: ExportCell): string {
  return cell === null || cell === undefined ? '' : String(cell)
}

/**
 * Copy beside Download CSV on an Analytics table (#3207 PR 10, rulings #63-#64; decision 8's pair).
 * `rows` are the rows in the order on screen, Total last. Copy is the same table tab-separated, for
 * pasting into a spreadsheet. Both are hidden on paper (data-app-chrome).
 */
export function TableExportButtons({
  filename,
  headers,
  rows,
  waitingFor,
}: {
  readonly filename: string
  readonly headers: readonly string[]
  readonly rows: ReadonlyArray<readonly ExportCell[]>
  /** Part of the table not loaded, or failed, in words: both wait for it, so no file is missing it. */
  readonly waitingFor?: string | null
}) {
  const [copied, setCopied] = useState(false)
  const waiting = waitingFor ? `Waiting for ${waitingFor}` : undefined
  const notes = useContext(FileNotes)
  const body = [...rows.map((row) => row.map(cellText)), ...notes.map((note) => [note])]

  const copy = async () => {
    const tsv = [headers, ...body]
      .map((row) => row.map((c) => c.replace(/[\t\r\n]+/g, ' ')).join('\t'))
      .join('\n')
    try {
      await navigator.clipboard.writeText(tsv)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div data-app-chrome className="flex flex-none items-center gap-2">
      <CopyButton
        copied={copied}
        onCopy={() => void copy()}
        title={waiting ?? 'Copy this table for a spreadsheet'}
        disabled={waiting !== undefined}
      />
      <CsvButton
        onDownload={() => downloadCsv(buildCsvContent([...headers], body), filename)}
        {...(waiting === undefined ? {} : { title: waiting, disabled: true })}
      />
    </div>
  )
}
