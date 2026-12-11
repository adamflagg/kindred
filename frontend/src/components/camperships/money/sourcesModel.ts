/**
 * Money's shared words for CampMinder lines (who-pays spec §5): a key in words, the program words, a line's last
 * change, and the season's reporting groups as pools. Pure. Program words are the shared family words the approved
 * read sends (`requests/programLabel`'s `programWords`, shown through `programLabel`). Who pays a line, and each
 * fund's terms, are `fundersModel`'s.
 */
import type { ApiAidDevelopmentGroup, ApiAidSourceChange } from '../../../types/api-types'
import { campToday, formatShortDate } from '../../../kit/dates'
import { programLabel } from '../requests/programLabel'

/** "other_outside" → "other outside": a server key in words, never a hardcoded name. */
export const keyWords = (key: string) => key.replaceAll('_', ' ')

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
