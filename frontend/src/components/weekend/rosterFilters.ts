/**
 * The Roster tab's filter chips: which ones a weekend offers, what each one
 * matches, where the selection lives, and which seasons it cannot answer for.
 *
 * The graded needs, their words and their icons all come from `NEED_GLYPHS`,
 * in its order, so a fifth entry there surfaces here with no edit to this
 * file. A second needs table beside that one is how `needs_fridge` and
 * `needs_step_free` once drew a glyph on the board and appeared on no roster
 * surface at all.
 */
import { Accessibility, Baby, Handshake, type LucideIcon } from 'lucide-react'

import type { AccessibilityFlags, RosterPartyRow } from '../../types/lodging'
import { NEED_GLYPHS, type NeedKey } from './needGlyphs'
import { unplacedFilterGroup } from './unplacedFilters'

export type RosterFilterKey = 'open_to_share' | 'accommodation' | NeedKey | 'infant' | 'under_two'

export interface RosterFilter {
  readonly key: RosterFilterKey
  readonly label: string
  readonly icon: LucideIcon
  readonly matches: (party: RosterPartyRow) => boolean
}

const flagged =
  (flag: keyof AccessibilityFlags) =>
  (party: RosterPartyRow): boolean =>
    party.flags?.[flag] === true

/**
 * Open to share and Child under 2 ask the board's Unplaced popout's own
 * question, so the two surfaces cannot disagree about a family. The popout
 * leaves `maybe_mutual` ("only with a family I already know") out by ruling.
 */
const OPEN_TO_SHARE: RosterFilter = {
  key: 'open_to_share',
  label: 'Open to share',
  icon: Handshake,
  matches: unplacedFilterGroup('sharing').matches,
}
const UNDER_TWO: RosterFilter = {
  key: 'under_two',
  label: unplacedFilterGroup('under_two').label,
  icon: unplacedFilterGroup('under_two').Icon,
  matches: unplacedFilterGroup('under_two').matches,
}

const NEEDS: readonly RosterFilter[] = [
  // Names no specific amenity, so no cabin field answers it and it is not one
  // of `NEED_GLYPHS`. Required and requested both match: the row's icon says which.
  {
    key: 'accommodation',
    label: 'Accommodation',
    icon: Accessibility,
    matches: flagged('needs_accommodation'),
  },
  ...NEED_GLYPHS.map((glyph) => ({
    key: glyph.key,
    label: glyph.label,
    icon: glyph.Icon,
    matches: flagged(glyph.flag),
  })),
]

/** The Adult-Infant FORM answer. Only adult sessions are asked it. */
const INFANT: RosterFilter = {
  key: 'infant',
  label: 'Infant in party',
  icon: Baby,
  matches: flagged('has_infant'),
}

const FAMILY_FILTERS: readonly RosterFilter[] = [OPEN_TO_SHARE, ...NEEDS, UNDER_TWO]
const ADULT_FILTERS: readonly RosterFilter[] = [...NEEDS, INFANT]

/**
 * A family weekend is asked about sharing and brings children, whose ages the
 * server works out from birthdates; an adult weekend is asked neither, and is
 * the only one asked about infants (owner, 2026-12-23).
 */
export function rosterFiltersFor(isAdultWeekend: boolean): readonly RosterFilter[] {
  return isAdultWeekend ? ADULT_FILTERS : FAMILY_FILTERS
}

/** One entry per picked chip, `?filter=power&filter=fridge`, as the board's `?closed=` does. */
const FILTER_PARAM = 'filter'

/** The picked chips, in the order drawn. One this weekend does not offer is ignored. */
export function pickedRosterFilters(
  params: URLSearchParams,
  offered: readonly RosterFilter[]
): RosterFilter[] {
  const picked = new Set(params.getAll(FILTER_PARAM))
  return offered.filter((filter) => picked.has(filter.key))
}

/** The query with one chip flipped. Sorted, so one selection is always one URL. */
export function toggleRosterFilter(params: URLSearchParams, key: RosterFilterKey): URLSearchParams {
  const next = new URLSearchParams(params)
  const picked = new Set(next.getAll(FILTER_PARAM))
  if (!picked.delete(key)) picked.add(key)
  next.delete(FILTER_PARAM)
  for (const each of [...picked].sort()) next.append(FILTER_PARAM, each)
  return next
}

/** A `location.search` with no chips picked. Returned as it came when there were none. */
export function withoutRosterFilters(search: string): string {
  const params = new URLSearchParams(search)
  if (!params.has(FILTER_PARAM)) return search
  params.delete(FILTER_PARAM)
  const rest = params.toString()
  return rest === '' ? '' : `?${rest}`
}

/**
 * First season `needs_private_bathroom`/`needs_power` carry real signal.
 * family-camp-grain-campaign.md Trap 1 / decision D2: these are 2 of eight
 * columns the sync only started populating in 2026 — every earlier row reads
 * `false`, not "unknown".
 *
 * `accommodation`, `fridge` and `step_free` have no gap: the first comes from a
 * field earlier seasons had too, and the other two are derived from its
 * narrative (`accommodationExplainFieldNames`, `family_camp_derived.go`).
 * `under_two` has none either: it is worked out from birthdates, which every
 * season carries.
 */
const NEEDS_DATA_FIRST_YEAR = 2026
/** First season with answers to the adult form's infant question. */
const INFANT_DATA_FIRST_YEAR = 2025
/** First season the registration form asked about sharing a cabin. */
const SHARING_DATA_FIRST_YEAR = 2024

/**
 * What to say when a picked chip asks about something the season never
 * recorded, so an empty or thin result does not read as "nobody needed it".
 * Said whenever such a chip is picked, even if another chip finds matches: the
 * gapped signal is missing from that result too.
 *
 * The infant question has its own first season. With bathroom or power picked
 * too, one sentence is enough and theirs is said.
 */
export function rosterGapNotes(year: number, picked: readonly RosterFilter[]): string[] {
  const has = (key: RosterFilterKey) => picked.some((filter) => filter.key === key)
  const notes: string[] = []
  if (year < SHARING_DATA_FIRST_YEAR && has('open_to_share')) {
    notes.push(
      `Answers about sharing a cabin are only recorded starting the ${String(SHARING_DATA_FIRST_YEAR)} season. A result for ${String(year)} reflects missing data, not that nobody was open to it.`
    )
  }
  if (year < NEEDS_DATA_FIRST_YEAR) {
    if (has('bathroom') || has('power')) {
      notes.push(
        `Bathroom and power needs are only recorded starting the ${String(NEEDS_DATA_FIRST_YEAR)} season. A result for ${String(year)} reflects missing data, not that nobody needed one.`
      )
    } else if (year < INFANT_DATA_FIRST_YEAR && has('infant')) {
      notes.push(
        `Infant in party is not recorded before the ${String(INFANT_DATA_FIRST_YEAR)} season. A result for ${String(year)} reflects missing data, not that nobody had an infant.`
      )
    }
  }
  return notes
}
