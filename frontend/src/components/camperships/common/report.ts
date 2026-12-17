import { formatLongDate } from '../../../kit/dates'
import {
  headerTexts,
  type ReportRow,
  type ReportColumn,
  reportCsv,
  reportText,
} from '../../../kit/report'

export interface ReportHeading {
  readonly title: string
  readonly season: number
  /** The day the figures are as of (the server's `figures_on`). */
  readonly figuresOn: string
  readonly live: boolean
  /** Basis words ("P (awarded = Posted)"), or null where each row carries its own. */
  readonly basis: string | null
  /** "requests received through Feb 1, 2027" (D138), when a reporting control is on. */
  readonly requestSet?: string | null | undefined
  /** Footnote lines after the others, each its own line in Copy and the CSV (the cap note, owner A3). */
  readonly notes?: readonly string[] | undefined
}

/** The basis badge's hover: what P or r means for the table it sits on (the kit's `.cf-pill.sky` title). */
export function basisTitle(table: string, basis: 'P' | 'r'): string {
  return basis === 'P'
    ? `${table}: awarded figures are Posted (P), from the dashboard's Posted amounts.`
    : `${table}: every figure is as reported (r), typed once.`
}

/** True when a report's figures span both bases: only then does a P or r badge tell the reader anything. */
export function isMixedBasis(bases: Iterable<'P' | 'r'>): boolean {
  const seen = new Set(bases)
  return seen.has('P') && seen.has('r')
}

/**
 * The one rule for the on-screen P / r badge: `basis` when the report's bases (`bases`, every figure's
 * on the report) are mixed, else undefined. A report that is all Posted (until the first season is
 * reported, about 2031) needs no badge. Copy and the CSV keep their "Basis:" line either way.
 */
export function basisBadgeFor(basis: 'P' | 'r', bases: Iterable<'P' | 'r'>): 'P' | 'r' | undefined {
  return isMixedBasis(bases) ? basis : undefined
}

export const BASIS_WORDS = {
  P: 'P (awarded = Posted)',
  r: 'r (as reported, typed once)',
  mixed: "P = the dashboard's Posted · r = as reported, typed once",
} as const

/** The lines above a copied or downloaded table (RPT-33): its name, season, as-of and basis. */
export function headingLines(heading: ReportHeading): string[] {
  const asOf = `As of ${formatLongDate(heading.figuresOn)}${heading.live ? ' (live)' : ''}`
  return [
    heading.title,
    `Season ${String(heading.season)} · ${asOf}`,
    ...(heading.basis === null ? [] : [`Basis: ${heading.basis}`]),
    ...(heading.requestSet ? [`Counts only ${heading.requestSet}`] : []),
    ...(heading.notes ?? []),
  ]
}

/** Copy (RPT-33): tab-separated, values exactly as displayed, ready to paste into a spreadsheet. */
export function copyText(
  heading: ReportHeading,
  columns: readonly ReportColumn[],
  rows: readonly ReportRow[]
): string {
  const lines = [
    ...headingLines(heading),
    '',
    headerTexts(columns.filter((c) => !c.csvOnly)).join('\t'),
    ...rows.map((row) =>
      row.cells
        .filter((_, i) => !columns[i]?.csvOnly)
        .map(reportText)
        .join('\t')
    ),
  ]
  return lines.join('\n')
}

/**
 * The CSV's lines (§11, RPT-33): the heading lines, a blank line, the header, the rows with plain
 * numbers, then the view's link (D15). The first line is `buildCsvContent`'s header argument.
 */
export function csvLines(
  heading: ReportHeading,
  columns: readonly ReportColumn[],
  rows: readonly ReportRow[],
  link: string
): string[][] {
  return [
    ...headingLines(heading).map((line) => [line]),
    [],
    headerTexts(columns),
    ...rows.map((row) => row.cells.map(reportCsv)),
    [],
    ['Link', link],
  ]
}
