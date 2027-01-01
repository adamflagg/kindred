/**
 * CampMinder joins a weekend's identity and its description with a colon, and splitting on it is lossless.
 *
 * `weekendSlug` is an ADDRESS for a URL and is never rendered: what a page prints is `sessionName`.
 */
import { describe, expect, it } from 'vitest'

import {
  weekendSubtitle,
  resolveWeekendRef,
  splitWeekendName,
  weekendRef,
  weekendSlug,
} from './weekendNames'

describe('splitWeekendName', () => {
  it('splits identity from description at the colon', () => {
    expect(splitWeekendName('Family Camp 1: Memorial Day Weekend')).toEqual({
      short: 'Family Camp 1',
      qualifier: 'Memorial Day Weekend',
    })
  })

  it('keeps a parenthetical qualifier with the description, not the identity', () => {
    expect(splitWeekendName('Family Camp 5: JFAM Weekend (w/ kids 10 and under)')).toEqual({
      short: 'Family Camp 5',
      qualifier: 'JFAM Weekend (w/ kids 10 and under)',
    })
  })

  it('passes through a name that is already short', () => {
    expect(splitWeekendName("Women's Weekend")).toEqual({
      short: "Women's Weekend",
      qualifier: '',
    })
    expect(splitWeekendName('Ready, Set, Camp')).toEqual({
      short: 'Ready, Set, Camp',
      qualifier: '',
    })
  })

  it('does not mistake a comma for a separator', () => {
    // "Ready, Set, Camp" must not become "Ready".
    expect(splitWeekendName('Ready, Set, Camp').short).toBe('Ready, Set, Camp')
  })

  it('keeps the whole name when the colon would leave nothing in front', () => {
    expect(splitWeekendName(': Memorial Day')).toEqual({
      short: ': Memorial Day',
      qualifier: '',
    })
  })

  it('trims the surrounding whitespace CampMinder sometimes carries', () => {
    expect(splitWeekendName('  Family Camp 2 :  Keshet LGBTQ Weekend ')).toEqual({
      short: 'Family Camp 2',
      qualifier: 'Keshet LGBTQ Weekend',
    })
  })
})

describe('weekendSlug', () => {
  it('abbreviates to initials and keeps a trailing number', () => {
    expect(weekendSlug('Family Camp 1: Memorial Day Weekend')).toBe('fc1')
    expect(weekendSlug('Family Camp 10')).toBe('fc10')
  })

  it('ignores the punctuation CampMinder names carry', () => {
    expect(weekendSlug("Women's Weekend")).toBe('ww')
    expect(weekendSlug('Ready, Set, Camp')).toBe('rsc')
  })

  it('drops a program token that many weekends share', () => {
    // A token on half the lineup tells you nothing about WHICH weekend, so it
    // is noise in an address. Winter Family Camp, not JFAM Winter Family Camp.
    expect(weekendSlug('JFAM Winter Family Camp')).toBe('wfc')
  })

  it('reads only the identity, never the description after the colon', () => {
    // Otherwise every JFAM weekend would slug identically.
    expect(weekendSlug('Family Camp 3: JFAM Weekend (w/ kids 10 and under)')).toBe('fc3')
    expect(weekendSlug('Family Camp 5: JFAM Weekend (w/ kids 10 and under)')).toBe('fc5')
  })

  it('gives back nothing for a name with no letters or digits to abbreviate', () => {
    expect(weekendSlug('   ')).toBe('')
  })

  it('keeps a shared token rather than slugging to bare digits', () => {
    // Dropping the token from "JFAM 10" leaves `10`, and `resolveWeekendRef`
    // reads a run of digits as a CampMinder id — so that URL would not resolve
    // back to the weekend that produced it. The token earns its place here for
    // the same reason it is dropped everywhere else: it is what makes the
    // address an address.
    expect(weekendSlug('JFAM 10')).toBe('j10')
  })

  it('gives back nothing for a name that abbreviates to digits alone', () => {
    // The numeric space belongs to CampMinder ids. A slug that cannot be told
    // apart from one is not an address, and '' is how a caller is told so.
    expect(weekendSlug('2026')).toBe('')
  })
})

const FC1 = { session_cm_id: 1000001, name: 'Family Camp 1: Memorial Day Weekend' }
const WOMENS = { session_cm_id: 1000002, name: "Women's Weekend" }
/** Same slug as WOMENS ('ww'). Hypothetical, and the point of the guard. */
const WINTER = { session_cm_id: 1000003, name: 'Winter Weekend' }
/** Slugs to bare digits once the shared token is dropped — see `weekendSlug`. */
const JFAM_10 = { session_cm_id: 1000004, name: 'JFAM 10' }
/** Nothing to abbreviate but digits, so it has no slug at all. */
const YEAR_ONLY = { session_cm_id: 1000005, name: '2026' }

describe('weekendRef', () => {
  it('addresses a weekend by its slug when that slug is unique', () => {
    expect(weekendRef(FC1, [FC1, WOMENS])).toBe('fc1')
  })

  it('falls back to the CampMinder id when two weekends share a slug', () => {
    // An ambiguous slug that resolved to whichever row sorted first would open
    // the wrong weekend, which is worse than an ugly URL.
    expect(weekendRef(WOMENS, [FC1, WOMENS, WINTER])).toBe('1000002')
    expect(weekendRef(WINTER, [FC1, WOMENS, WINTER])).toBe('1000003')
  })

  it('falls back to the CampMinder id when a name has no slug to give', () => {
    expect(weekendRef(YEAR_ONLY, [FC1, YEAR_ONLY])).toBe('1000005')
  })

  it('emits nothing a run of digits could be mistaken for', () => {
    // THE ROUND TRIP IS THE TEST: whatever `weekendRef` emits, the URL hands
    // straight back to `resolveWeekendRef`, and a slug of `10` came back as a
    // CampMinder-id lookup that matched nothing.
    for (const session of [JFAM_10, YEAR_ONLY]) {
      const ref = weekendRef(session, [FC1, JFAM_10, YEAR_ONLY])
      expect(resolveWeekendRef([FC1, JFAM_10, YEAR_ONLY], ref)).toEqual(session)
    }
  })
})

describe('resolveWeekendRef', () => {
  it('finds the weekend a slug names', () => {
    expect(resolveWeekendRef([FC1, WOMENS], 'fc1')).toEqual(FC1)
  })

  it('finds one by CampMinder id, which is what an ambiguous slug falls back to', () => {
    // Not for old links — there is no back-compat obligation here. This is the
    // other half of `weekendRef`'s collision guard: what it emits, this reads.
    expect(resolveWeekendRef([FC1, WOMENS], '1000002')).toEqual(WOMENS)
  })

  it('refuses to guess when a slug is ambiguous', () => {
    expect(resolveWeekendRef([FC1, WOMENS, WINTER], 'ww')).toBeUndefined()
  })

  it('finds nothing for a reference that names no weekend', () => {
    expect(resolveWeekendRef([FC1, WOMENS], 'zz')).toBeUndefined()
    expect(resolveWeekendRef([FC1, WOMENS], undefined)).toBeUndefined()
  })
})

describe('weekendSubtitle', () => {
  /*
   * Owner ruling, 2026-08-18, for the camper journey:
   *   > "then a subtitle (if any) of Keshet, JFAM, JFoC, etc."
   */
  const CASES: ReadonlyArray<readonly [string, string]> = [
    ['Family Camp 1: Memorial Day Weekend', 'Memorial Day'],
    ['Family Camp 2: Keshet LGBTQ Weekend', 'Keshet'],
    ['Family Camp 7: Jewish Families of Color Weekend', 'JFoC'],
    ['Family Camp 5: JFAM Weekend (w/ kids 10 and under)', 'JFAM'],
    ['Family Camp 8: JFAM Weekend w/ SFJCC (w/ kids 10 and under)', 'JFAM'],
    ['Family Camp 7: JFAM Sukkot Weekend with the JCCSF (w/ kids 8 and under)', 'JFAM Sukkot'],
    ['Family Camp 8: JFAM Chanukah Program (w/ kids 8 and under)', 'JFAM Chanukah'],
    ['Family Camp 7: Sukkot', 'Sukkot'],
    ['Family Camp 6', ''],
    // Un-numbered weekends carry no subtitle.
    ['Ready, Set, Camp', ''],
    ['Winter Family Camp', ''],
    ['JFAM Winter Family Camp', ''],
    // Legacy: the original name, which is the part a reader of a 2018 row
    // actually recognises.
    ['Spring Family Camp', 'Spring'],
    ['Keshet LGBTQ Family Camp', 'Keshet'],
    ['Summer Family Camp', 'Summer'],
    ['Fall Family Camp II', 'Fall II'],
  ]

  it.each(CASES)('%s carries "%s"', (name, subtitle) => {
    expect(weekendSubtitle(name)).toBe(subtitle)
  })

  it('tests JFAM Sukkot and JFAM Chanukah BEFORE the bare JFAM', () => {
    // Order in `SUBTITLE_RULES` is load-bearing: a bare-JFAM-first list
    // collapses both onto "JFAM" and loses the holiday, which is the only
    // thing telling those weekends apart.
    expect(weekendSubtitle('Family Camp 7: JFAM Sukkot Weekend with the JCCSF')).not.toBe('JFAM')
    expect(weekendSubtitle('Family Camp 8: JFAM Chanukah Program')).not.toBe('JFAM')
  })

  it('keeps an unrecognised suffix rather than dropping it', () => {
    expect(weekendSubtitle('Family Camp 9: Harvest Weekend')).toBe('Harvest Weekend')
  })
})
