/**
 * The March file (spec §8.3; D73; S3-7, ruled 2026-10-02; owner ruling E, 10-06): a CSV in the
 * registrar's 2025 layout, sent to CampMinder's staff. Five of the registrar's headers, then Fund (the camp's match row is named
 * by its fund, the regular row's blank); one row per payer share of
 * each Round 1 offer, its Total Award that share's Round 1 decided amount, as the server sends it (it
 * owns the row rule, D21: no $0 row, no Round 1 CampMinder already holds, a Family Camp row naming the
 * oldest child attending). It changes nothing. No link line after the rows: the layout is exact.
 */
import type { ApiAidMarchFile } from '../../../types/api-types'
import { aidCsvFilename } from '../kit/csv'
import { moneyCsv } from '../kit/money'
import { matchFundWords } from './matchWords'

/** The registrar's 2025 layout, header for header, then Fund: blank on a regular row, the fund's name on a match row. */
export const MARCH_HEADERS = [
  'Camper: (First)',
  'Camper: (Last)',
  'Total Award',
  'Primary Childhood ID',
  'Personal Id',
  'Fund',
] as const

/**
 * ⚠ number meaning (S3-7): each row is one payer share's Round 1 amount, as the server sends it. A
 * Family Camp row with no qualifying child has no Personal Id (`null`): a blank cell, never "null".
 */
export function marchFileRows(file: ApiAidMarchFile): string[][] {
  return file.rows.map((row) => [
    row.camper_first,
    row.camper_last,
    moneyCsv(row.total_award),
    String(row.primary_childhood_id),
    row.personal_id === null ? '' : String(row.personal_id),
    // A regular row has no fund (null); a match row whose fund has no name reads "match", never blank.
    row.fund_name === null || row.fund_name === undefined ? '' : matchFundWords(row.fund_name),
  ])
}

export function marchFileName(year: number): string {
  return aidCsvFilename({ surface: 'march file', season: year })
}

const counted = (n: number, one: string, many: string) => `${String(n)} ${n === 1 ? one : many}`

/** "412 rows · 398 requests" after a download, so the person can check it against the screen. */
export function marchFileWords(file: ApiAidMarchFile): string {
  const requests = new Set(file.rows.map((r) => r.request_id)).size
  return `${counted(file.rows.length, 'row', 'rows')} · ${counted(requests, 'request', 'requests')}`
}

/**
 * Ruling E's count in words, and where those offers stay: "3 Round 1 offers of $0 aren't in the
 * file; they stay in Needs an offer, for a letter and Mark Posted by hand." (one: "…isn't in the
 * file; it stays…", R5-13); null when none was left out.
 */
export function zeroLeftOutWords(file: ApiAidMarchFile): string | null {
  const n = file.zero_left_out ?? 0
  if (n <= 0) return null
  return n === 1
    ? "1 Round 1 offer of $0 isn't in the file; it stays in Needs an offer, for a letter and Mark Posted by hand."
    : `${String(n)} Round 1 offers of $0 aren't in the file; they stay in Needs an offer, for a letter and Mark Posted by hand.`
}

/**
 * UB-3097-4 (G-O1; owner bulk ruling 2026-12-06): the Family Camp requests whose rows are blank for want of an
 * attending child to name, which CampMinder's staff cannot match on. The rows stay in the file; this says so
 * before it is sent. Null when none, or on an answer from before the count existed.
 */
export function noChildWords(file: ApiAidMarchFile): string | null {
  const n = file.no_child_requests ?? 0
  if (n <= 0) return null
  return n === 1
    ? '⚠ 1 Family Camp request has no child attending to name, so its row has no name or Personal Id. Check it before you send the file.'
    : `⚠ ${String(n)} Family Camp requests have no child attending to name, so their rows have no name or Personal Id. Check them before you send the file.`
}

/** The menu item's hint (P-21): what the file covers, and the one warning. The rest lives in the spec. */
export const MARCH_FILE_HINT =
  'Every Round 1 offer, not only this list · send it once; twice double-posts'

/**
 * The result line after a download (owner, 10-08: the count shows when clicked): the $0 count and where
 * those offers stay when some were left out; otherwise what the file holds, for checking against the screen.
 * A blank-row warning (`noChildWords`) LEADS either: the status slot shows one truncated line (the full
 * words in its title), and a warning after the rows or the $0 count would be cut off unseen.
 */
export function marchFileResultLine(file: ApiAidMarchFile): string {
  const zero = zeroLeftOutWords(file)
  const lead =
    zero === null
      ? `✓ March File downloaded: ${marchFileWords(file)}.`
      : `✓ March File downloaded. ${zero}`
  const blank = noChildWords(file)
  return blank === null ? lead : `${blank} ${lead}`
}
