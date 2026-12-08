/**
 * Money's shared words for CampMinder lines (who-pays spec §5): a source family in staff words, the program words,
 * a line's last change, and the season's reporting groups as pools. Pure. Program words are the shared family words
 * the approved read sends (`requests/programLabel`'s `programWords`, shown through `programLabel`); a source family
 * shows as the server's label, else its key in words (`keyWords`), never spelled out here (P-12). Who pays a line,
 * and each fund's terms, are `fundersModel`'s.
 */
import type {
  ApiAidDevelopmentGroup,
  ApiAidSourceChange,
  ApiAidSourceRow,
} from '../../../types/api-types'
import { campToday, formatShortDate } from '../kit/dates'
import { programLabel } from '../requests/programLabel'

/** "other_outside" → "other outside": a server key in words, never a hardcoded name. */
export const keyWords = (key: string) => key.replaceAll('_', ' ')

/**
 * A source family in staff words: the server's `source_family_label`, and the key in words only
 * when the label is empty or missing. Every Money surface that shows a family goes through this.
 */
export function familyWordsOf(row: {
  readonly source_family: string
  readonly source_family_label?: string | null
}): string {
  const label = row.source_family_label
  return typeof label === 'string' && label !== '' ? label : keyWords(row.source_family)
}

/** The registry's source families as select choices: the key is the value, the server's label the words. */
export function familyChoices(
  rows: readonly ApiAidSourceRow[]
): Array<{ value: string; label: string }> {
  const byKey = new Map<string, string>()
  for (const r of rows) {
    if (r.source_family !== '' && !byKey.has(r.source_family)) {
      byKey.set(r.source_family, familyWordsOf(r))
    }
  }
  return [...byKey.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([value, label]) => ({ value, label }))
}

/** "At Camp, Family Camp" in the shared program words (`names`), or "" when it names none. */
export function programWords(
  programs: readonly string[],
  names: Readonly<Record<string, string>>
): string {
  return programs.map((p) => programLabel(names, p)).join(', ')
}

/**
 * The last logged change (D105), who, when and why: `finance@example.com · Sep 30 · "funds weekend
 * families too"`. "Who" is the server's (an editor's email, ruling B3). Nothing logged yet: "".
 */
export function lastChangeWords(change: ApiAidSourceChange | null | undefined): string {
  if (change === null || change === undefined) return ''
  // `at` is UTC: an evening edit in camp time is still that day (R3-11).
  const day = Number.isNaN(Date.parse(change.at)) ? change.at : campToday(new Date(change.at))
  const head = `${change.by} · ${formatShortDate(day)}`
  return change.note.trim() === '' ? head : `${head} · "${change.note.trim()}"`
}

/**
 * A season's reporting group as the fund editor picks it (who-pays spec §5): the pool, and the program families
 * the season's rules send to it, which is what the fund's terms store (`coversWords` says them).
 */
export interface Pool {
  readonly key: string
  readonly label: string
  readonly families: readonly string[]
}

/** The server's groups as pools, in the rules' order. A server that sent no families leaves none. */
export const poolsOfGroups = (groups: readonly ApiAidDevelopmentGroup[]): Pool[] =>
  groups.map((g) => ({ key: g.key, label: g.label, families: g.families ?? [] }))
