/**
 * "Download CSV" on every Camperships table (§11; D70; Decision 7, RULED 2026-10-01): D70's file
 * name, numbers plain and signed (utils/csvExport.ts writes them as numbers since PR 0), and the
 * view's link after the rows (D15). Built on utils/csvExport.ts.
 */
import type { CellValue } from './table'

/** A cell's CSV text. Money columns pass `moneyCsv` instead, for its cents rule. */
export function csvCell(value: CellValue): string {
  if (value === null) return ''
  return typeof value === 'number' ? String(value) : value
}

export function withLinkLine(rows: readonly string[][], link: string): string[][] {
  return [...rows, [], ['Link', link]]
}
