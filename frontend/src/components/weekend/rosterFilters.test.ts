/**
 * The Roster tab's filter chips (kindred#2251, kindred#2532): which ones a
 * weekend offers, what each matches, how a selection lives in the URL, and
 * which seasons a chip cannot answer for.
 */
import { describe, expect, it, vi } from 'vitest'

import type { RosterPartyRow } from '../../types/lodging'
import { NEED_GLYPHS } from './needGlyphs'
import {
  pickedRosterFilters,
  rosterFiltersFor,
  rosterGapNotes,
  toggleRosterFilter,
  withoutRosterFilters,
} from './rosterFilters'
import { unplacedFilterGroup } from './unplacedFilters'

/**
 * A need that exists only inside this file's module mock: a chip list that
 * hardcodes its four needs back cannot offer it. Its `flag` is
 * `accommodation_is_mandatory` because every other key on
 * `AccessibilityFlags` is already a real need's flag.
 */
vi.mock('./needGlyphs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./needGlyphs')>()
  const { CircleHelp } = await import('lucide-react')
  return {
    ...actual,
    NEED_GLYPHS: [
      ...actual.NEED_GLYPHS,
      {
        key: 'synthetic_probe',
        flag: 'accommodation_is_mandatory',
        label: 'Synthetic probe need',
        Icon: CircleHelp,
        hueClassName: 'text-sky-500 dark:text-sky-400',
        someIs: 'unmet',
        coverage: () => 'unknown',
      },
    ] as unknown as typeof actual.NEED_GLYPHS,
  }
})

const FAMILY = rosterFiltersFor(false)
const ADULT = rosterFiltersFor(true)

function family(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
  return { grain: 'household', household_cm_id: 1000001, display_name: 'Voss', ...overrides }
}

const keysOf = (filters: ReadonlyArray<{ key: string }>) => filters.map((filter) => filter.key)
const byKey = (key: string) => {
  const found = [...FAMILY, ...ADULT].find((filter) => filter.key === key)
  if (found === undefined) throw new Error(`no filter ${key}`)
  return found
}

describe('what a weekend offers', () => {
  it('leads a family weekend with Open to share and ends it with Child under 2', () => {
    expect(keysOf(FAMILY)).toEqual([
      'open_to_share',
      'accommodation',
      ...NEED_GLYPHS.map((glyph) => glyph.key),
      'under_two',
    ])
    expect(FAMILY.at(0)?.label).toBe('Open to share')
    expect(FAMILY.at(-1)?.label).toBe('Child under 2')
  })

  it('keeps an adult weekend on the list it has today', () => {
    expect(keysOf(ADULT)).toEqual([
      'accommodation',
      ...NEED_GLYPHS.map((glyph) => glyph.key),
      'infant',
    ])
    expect(ADULT.at(-1)?.label).toBe('Infant in party')
  })

  it('takes each graded need from its glyph: label, icon and flag', () => {
    for (const glyph of NEED_GLYPHS) {
      const filter = byKey(glyph.key)
      expect(filter.label).toBe(glyph.label)
      expect(filter.icon).toBe(glyph.Icon)
      expect(filter.matches(family({ flags: { [glyph.flag]: true } }))).toBe(true)
      expect(filter.matches(family())).toBe(false)
    }
  })
})

describe('what a chip matches', () => {
  const SHARES: ReadonlyArray<readonly [string, NonNullable<RosterPartyRow['share']>, boolean]> = [
    ['yes', { preference: 'yes_share' }, true],
    ['named a family', { preference: 'no_share', wants_with_named: true }, true],
    ['similar ages', { preference: 'unknown', proximity: ['similar_ages'] }, true],
    ['only if mutual', { preference: 'maybe_mutual' }, false],
    ['near only', { preference: 'no_share', proximity: ['near'] }, false],
    ['unanswered', { preference: 'unknown' }, false],
  ]

  it.each(SHARES)('Open to share: %s', (_name, share, expected) => {
    const party = family({ share })
    expect(byKey('open_to_share').matches(party)).toBe(expected)
    // The board's Unplaced popout must never disagree about the same family.
    expect(unplacedFilterGroup('sharing').matches(party)).toBe(expected)
  })

  it('Child under 2 reads the computed flag, never the form answer', () => {
    expect(byKey('under_two').matches(family({ flags: { has_child_under_two: true } }))).toBe(true)
    expect(byKey('under_two').matches(family({ flags: { has_infant: true } }))).toBe(false)
  })
})

describe('the selection in the URL', () => {
  it('reads the picked chips in the order they are drawn, whatever order the link has', () => {
    const params = new URLSearchParams('filter=power&filter=open_to_share')
    expect(keysOf(pickedRosterFilters(params, FAMILY))).toEqual(['open_to_share', 'power'])
  })

  it('ignores a chip this weekend does not offer', () => {
    const params = new URLSearchParams('filter=open_to_share&filter=nonsense')
    expect(pickedRosterFilters(params, ADULT)).toEqual([])
  })

  it('adds a chip without touching the rest of the query', () => {
    const next = toggleRosterFilter(new URLSearchParams('year=2027&filter=power'), 'fridge')
    expect(next.toString()).toBe('year=2027&filter=fridge&filter=power')
  })

  it('drops the parameter with the last chip', () => {
    const next = toggleRosterFilter(new URLSearchParams('year=2027&filter=power'), 'power')
    expect(next.toString()).toBe('year=2027')
  })

  it('strips only the chips from a search string, and leaves one without them alone', () => {
    expect(withoutRosterFilters('?filter=power&year=2027&filter=fridge')).toBe('?year=2027')
    expect(withoutRosterFilters('?filter=power')).toBe('')
    expect(withoutRosterFilters('?closed=GT%20A')).toBe('?closed=GT%20A')
  })
})

describe('seasons a chip cannot answer for', () => {
  const notes = (year: number, ...keys: string[]) => rosterGapNotes(year, keys.map(byKey))

  it('says bathroom and power start in 2026', () => {
    expect(notes(2025, 'power')).toHaveLength(1)
    expect(notes(2025, 'power')[0]).toMatch(/only recorded starting the 2026 season/)
    expect(notes(2026, 'power')).toEqual([])
  })

  it('says the sharing question starts in 2024', () => {
    expect(notes(2023, 'open_to_share')[0]).toMatch(/only recorded starting the 2024 season/)
    expect(notes(2024, 'open_to_share')).toEqual([])
  })

  it('says both when both are picked', () => {
    expect(notes(2023, 'open_to_share', 'bathroom')).toHaveLength(2)
  })

  it('says nothing of Child under 2, which is worked out from birthdates in every season', () => {
    expect(notes(2019, 'under_two')).toEqual([])
  })

  it('says nothing of accommodation, fridge or step-free, which earlier seasons did ask', () => {
    expect(notes(2019, 'accommodation', 'fridge', 'step_free')).toEqual([])
  })

  it('words the infant gap for infants, unless bathroom or power is picked too', () => {
    expect(notes(2024, 'infant')[0]).toMatch(/infant/i)
    expect(notes(2024, 'infant', 'power')).toHaveLength(1)
    expect(notes(2024, 'infant', 'power')[0]).toMatch(/Bathroom and power/)
  })

  it('says nothing of infants from 2025, the first season with answers', () => {
    expect(notes(2025, 'infant')).toEqual([])
  })
})
