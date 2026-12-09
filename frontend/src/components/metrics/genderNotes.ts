/**
 * The words and counts behind Analytics' gender identity notes (#2898); the lines that render them are in
 * genderIdentityNotes.tsx. Owner ruling 58 (b): a camper with no identity answer counts by the Gender field.
 */

import type { DefinitionNote } from '../camperships/kit/DefinitionNotes'
import {
  ANOTHER_IDENTITY,
  NO_ANSWER,
  genderDisplayName,
  identityGroup,
  sortByIdentityOrder,
} from '../camperships/kit/genderIdentity'
import { formatCount } from '../../utils/numberFormat'

export const WHAT = 'with no gender identity answer'

/** A visible note line under a chart or table, and its bold run. */
export const LINE = 'text-muted-foreground border-border mt-3 border-t pt-2 text-xs leading-[17px]'
export const STRONG = 'text-foreground font-semibold'

export function campers(n: number): string {
  return n === 1 ? 'camper' : 'campers'
}

/** Every label's count folded into the five groups (#75 a). */
export function groupCounts(by: Readonly<Record<string, number>>): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [label, count] of Object.entries(by)) {
    const group = identityGroup(label)
    out[group] = (out[group] ?? 0) + count
  }
  return out
}

export interface SeasonFallback {
  readonly season: number
  readonly count: number
  /** The season's campers, for "798 of 1,139". */
  readonly of?: number
}

/** The page's season, and the compare season when Compare is on, with each one's Gender field count. */
export function shownFallbackSeasons(
  currentYear: number,
  data: { gender_fallback_count?: number } | null | undefined,
  compareYear: number | null,
  compData: { gender_fallback_count?: number } | null | undefined
): SeasonFallback[] {
  return [
    { season: currentYear, count: data?.gender_fallback_count ?? 0 },
    ...(compareYear !== null && compData
      ? [{ season: compareYear, count: compData.gender_fallback_count ?? 0 }]
      : []),
  ]
}

export function seasonsText(seasons: readonly SeasonFallback[]): SeasonFallback[] {
  return seasons.filter((s) => s.count > 0)
}

const GENDER_DEFINITION =
  'Gender: gender identity from CampMinder; a write-in counts as Self-described.'

/** The page-foot note defining Gender, with each season's Gender field count above 0. */
export function genderNote(
  n: number,
  seasons: readonly SeasonFallback[],
  after = ''
): DefinitionNote {
  const shown = seasonsText(seasons)
  if (shown.length === 0) return { n, term: 'Gender', text: GENDER_DEFINITION + after }
  const parts = shown.map((s, i) =>
    i === 0
      ? `${formatCount(s.count)} ${campers(s.count)} in ${s.season}`
      : `${formatCount(s.count)} in ${s.season}`
  )
  const total = shown.reduce((sum, s) => sum + s.count, 0)
  return {
    n,
    term: 'Gender',
    text:
      `${GENDER_DEFINITION} ${parts.join(' and ')} ${WHAT} ${total === 1 ? 'is' : 'are'} counted by the ` +
      `Gender field (F as Girl/woman, M as Boy/man).${after}`,
  }
}

// #82 (a), ruled by the owner: Retention says "Read with care" when more than a quarter of the base season has no
// identity answer, because CampMinder holds answers mostly for campers who came back later (survivorship).
export const READ_WITH_CARE_ON = true as boolean
export const READ_WITH_CARE_SHARE = 0.25

export function needsReadWithCare(fallback: number, base: number): boolean {
  return READ_WITH_CARE_ON && base > 0 && fallback / base > READ_WITH_CARE_SHARE
}

/** What Another identity holds, with counts: "Non-binary 3, Agender 1". Empty when nobody is in it. */
/** What the No answer group holds, said once for every note and line that defines it. */
export const NO_ANSWER_HOLDS = 'Prefer not to answer + Not given'

export function anotherIdentityList(
  counts: ReadonlyArray<Readonly<Record<string, number>>>
): string {
  const totals: Record<string, number> = {}
  for (const by of counts) {
    for (const [label, count] of Object.entries(by)) {
      if (identityGroup(label) === ANOTHER_IDENTITY) totals[label] = (totals[label] ?? 0) + count
    }
  }
  return sortByIdentityOrder(
    Object.keys(totals).filter((label) => (totals[label] ?? 0) > 0),
    (label) => label
  )
    .map((label) => `${genderDisplayName(label)} ${formatCount(totals[label])}`)
    .join(', ')
}

/**
 * The page-foot words for a Gender by Grade chart's two grouped bars (PM-6 = A: short on the card, long at the foot).
 * One entry per season shown; a season with nobody in Another identity says so only when it is the only one.
 */
export function groupedGenderNote(
  seasons: ReadonlyArray<{
    season: number
    counts: ReadonlyArray<Readonly<Record<string, number>>>
  }>
): string {
  const lists = seasons.map((s) => ({ season: s.season, list: anotherIdentityList(s.counts) }))
  const shown = lists.filter((l) => l.list)
  const another =
    shown.length === 0
      ? lists.length > 1
        ? 'none in either season'
        : 'none this season'
      : shown.length === 1 && lists.length === 1
        ? shown[0]?.list
        : shown.map((l) => `${l.season}: ${l.list}`).join('; ')
  return (
    ` ${ANOTHER_IDENTITY}: ${another}. ${NO_ANSWER}: ${NO_ANSWER_HOLDS}. ` +
    'Every label stays separate in the drill-down and the CSV.'
  )
}
