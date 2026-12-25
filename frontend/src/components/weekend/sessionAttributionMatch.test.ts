/**
 * Cabin-weekend attribution's own matching and staleness rules.
 *
 * `resolveCabinAlias` mirrors `pocketbase/sync/lodging_alias_resolver.go`'s
 * `aliasLookupKey` exactly: trim + lowercase, then a table lookup. Naive
 * string equality is measurably wrong here — it drops two of the eight
 * currently-open households from "matches a known unit" to "not recognized",
 * because their raw CampMinder value carries an area prefix the alias table
 * strips ("North Area - Larkspur Lodge" vs "Larkspur Lodge").
 */
import { describe, expect, it } from 'vitest'

import type {
  LodgingAliasRecord,
  LodgingIngestIssueRecord,
  LodgingUnitRecord,
} from '../../types/lodging'
import { computeStaleQueueIds, resolveCabinAlias } from './sessionAttributionMatch'

function unit(id: string, name: string, over: Partial<LodgingUnitRecord> = {}): LodgingUnitRecord {
  return { id, name, code: id, is_container: false, ...over } as LodgingUnitRecord
}

function alias(
  aliasString: string,
  members: LodgingUnitRecord[],
  over: Partial<LodgingAliasRecord> = {}
): LodgingAliasRecord {
  return {
    id: `alias_${aliasString}`,
    alias_string: aliasString,
    member_units: members.map((m) => m.id),
    valid_from_year: 0,
    valid_to_year: 0,
    expand: { member_units: members },
    ...over,
  } as LodgingAliasRecord
}

const YEAR = 2026

describe('resolveCabinAlias', () => {
  it('resolves an exact (trim + lowercase) alias_string match to its member unit names', () => {
    const units = [unit('u1', 'Willow 1')]
    const aliases = [alias('Willow 1', units)]
    expect(resolveCabinAlias('Willow 1', aliases, units, YEAR)).toEqual(['Willow 1'])
  })

  it('is case- and whitespace-insensitive, mirroring aliasLookupKey', () => {
    const units = [unit('u1', 'Willow 1')]
    const aliases = [alias('willow 1', units)]
    expect(resolveCabinAlias('  Willow 1  ', aliases, units, YEAR)).toEqual(['Willow 1'])
  })

  // The measured case naive string equality gets wrong: the alias string is
  // an area-prefixed CampMinder value, unrelated by literal comparison to the
  // real unit name it maps to.
  it('resolves an alias-only match a naive string comparison would miss', () => {
    const units = [unit('u9', 'Larkspur Lodge')]
    const aliases = [alias('North Area - Larkspur Lodge', units)]
    expect(resolveCabinAlias('North Area - Larkspur Lodge', aliases, units, YEAR)).toEqual([
      'Larkspur Lodge',
    ])
    // The naive check this guards against:
    expect('North Area - Larkspur Lodge'.trim().toLowerCase()).not.toBe(
      'clouds rest'.trim().toLowerCase()
    )
  })

  it('returns every member for a merge alias, in member order', () => {
    const units = [unit('u1', 'Willow 2'), unit('u2', 'Willow 3')]
    const aliases = [alias('North Area - Willow 2and3', units)]
    expect(resolveCabinAlias('North Area - Willow 2and3', aliases, units, YEAR)).toEqual([
      'Willow 2',
      'Willow 3',
    ])
  })

  it('returns an empty array for a raw value with no alias row', () => {
    expect(resolveCabinAlias('Not A Real Cabin', [], [], YEAR)).toEqual([])
  })

  // An alias keeps the record ids of the season it was written in; `code` carries a unit across seasons.
  describe("an alias written in an earlier season (the sync's stored id -> code -> this season's unit)", () => {
    const last = [
      unit('old1', 'Willow 1', { code: 'WIL-1' }),
      unit('old2', 'Willow 2', { code: 'WIL-2' }),
    ]
    const aliases = [alias('North Area - Willow 1and2', last)]

    it("gives each cabin this season's name", () => {
      const units = [
        unit('new2', 'Willow 2', { code: 'WIL-2' }),
        unit('new1', 'Willow East', { code: 'WIL-1' }),
      ]
      expect(resolveCabinAlias('North Area - Willow 1and2', aliases, units, YEAR)).toEqual([
        'Willow East',
        'Willow 2',
      ])
    })

    it('names no cabin when one of them has no unit this season', () => {
      const units = [unit('new1', 'Willow East', { code: 'WIL-1' })]
      expect(resolveCabinAlias('North Area - Willow 1and2', aliases, units, YEAR)).toEqual([])
    })

    it("keeps the alias's stored names while this season's cabins are not loaded", () => {
      expect(resolveCabinAlias('North Area - Willow 1and2', aliases, undefined, YEAR)).toEqual([
        'Willow 1',
        'Willow 2',
      ])
    })
  })

  it('names no cabin when two aliases cover the season, as the sync places nobody', () => {
    const units = [unit('u1', 'Willow 1'), unit('u9', 'Larkspur Lodge')]
    const aliases = [
      alias('North Area - Willow 1', [unit('u1', 'Willow 1')]),
      alias('north area - willow 1', [unit('u9', 'Larkspur Lodge')], { valid_from_year: 2026 }),
    ]
    expect(resolveCabinAlias('North Area - Willow 1', aliases, units, YEAR)).toEqual([])
  })

  describe("a cabin typed by its own name, with no alias (the sync's direct-name rule)", () => {
    it('resolves to the cabin, ignoring case and outer spaces', () => {
      const units = [unit('u1', 'Willow 1'), unit('u2', 'Willow 2')]
      expect(resolveCabinAlias('Willow 2', [], units, YEAR)).toEqual(['Willow 2'])
      expect(resolveCabinAlias('  willow 2 ', [], units, YEAR)).toEqual(['Willow 2'])
    })

    it("resolves a cabin's code to its name", () => {
      const units = [unit('u1', 'Willow 1', { code: 'WIL-1' })]
      expect(resolveCabinAlias('wil-1', [], units, YEAR)).toEqual(['Willow 1'])
    })

    it('lets an alias win over a cabin that carries the same name', () => {
      const aliases = [alias('Willow 1', [unit('u9', 'Larkspur Lodge')])]
      const units = [unit('u1', 'Willow 1'), unit('u9', 'Larkspur Lodge')]
      expect(resolveCabinAlias('Willow 1', aliases, units, YEAR)).toEqual(['Larkspur Lodge'])
    })

    it('is not blocked by an alias whose years do not cover this season', () => {
      const old = unit('u9', 'Larkspur Lodge')
      const units = [unit('u1', 'Willow 1'), old]
      expect(
        resolveCabinAlias(
          'Willow 1',
          [alias('Willow 1', [old], { valid_to_year: 2025 })],
          units,
          YEAR
        )
      ).toEqual(['Willow 1'])
      expect(
        resolveCabinAlias(
          'Willow 1',
          [alias('Willow 1', [old], { valid_from_year: 2027 })],
          units,
          YEAR
        )
      ).toEqual(['Willow 1'])
    })

    it('stays unrecognized when two cabins share the name', () => {
      const units = [unit('u1', 'Willow 1'), unit('u2', 'Willow 1')]
      expect(resolveCabinAlias('Willow 1', [], units, YEAR)).toEqual([])
    })

    it('never resolves to a whole building, nor to a room that shares its name', () => {
      const building = unit('b1', 'Larkspur Lodge', { is_container: true })
      expect(resolveCabinAlias('Larkspur Lodge', [], [building], YEAR)).toEqual([])
      expect(
        resolveCabinAlias('Larkspur Lodge', [], [building, unit('u1', 'Larkspur Lodge')], YEAR)
      ).toEqual([])
    })
  })
})

function issue(id: string, lastSeen: string): LodgingIngestIssueRecord {
  return { id, last_seen: lastSeen } as LodgingIngestIssueRecord
}

describe('computeStaleQueueIds', () => {
  it('returns an empty set for an empty queue', () => {
    expect(computeStaleQueueIds([])).toEqual(new Set())
  })

  it('flags nothing when there is only one row', () => {
    expect(computeStaleQueueIds([issue('q1', '2026-08-18 00:00:00.000Z')])).toEqual(new Set())
  })

  // The proxy for "the most recent CampMinder sync": a row not touched by
  // whichever sync run touched the freshest row in this batch. This is what
  // catches BOTH real cases in production — a household re-keyed to a new
  // cabin string (a newer sibling row exists) and a household CampMinder no
  // longer shows a cabin for at all (no sibling, but every OTHER open row is
  // fresher).
  it('flags every row strictly older than the freshest last_seen in the batch', () => {
    const rows = [
      issue('q9', '2026-08-18 00:00:00.000Z'), // superseded by a same-household re-key
      issue('q6', '2026-08-23 00:00:00.000Z'), // the current sync's freshest row
      issue('q10', '2026-08-20 00:00:00.000Z'), // CampMinder no longer shows a cabin
    ]
    expect(computeStaleQueueIds(rows)).toEqual(new Set(['q9', 'q10']))
  })

  it('does not flag ties at the freshest last_seen', () => {
    const rows = [issue('q1', '2026-08-23 00:00:00.000Z'), issue('q2', '2026-08-23 00:00:00.000Z')]
    expect(computeStaleQueueIds(rows)).toEqual(new Set())
  })

  // last_seen is `required: false` on lodging_ingest_issues (migration
  // 1500000122) -- PocketBase's zero value for an unset date field is ''.
  // An empty string sorts BELOW every real timestamp lexicographically, so
  // without a guard a row with no last_seen at all would be silently
  // misclassified as stale (dropped from the board chip AND hidden behind
  // the admin toggle) rather than surfaced as unknown -- and if EVERY row's
  // last_seen were empty, maxLastSeen would stay '' and nothing would ever
  // flag. Treated as "cannot judge freshness", not "definitely stale":
  // hiding a row nobody can vouch for is worse than showing an unflagged one.
  it('does not flag a row with no last_seen at all as stale', () => {
    const rows = [issue('q1', '2026-08-23 00:00:00.000Z'), issue('q2', '')]
    expect(computeStaleQueueIds(rows)).toEqual(new Set())
  })

  it('flags nothing when every row in the batch has no last_seen', () => {
    const rows = [issue('q1', ''), issue('q2', '')]
    expect(computeStaleQueueIds(rows)).toEqual(new Set())
  })
})
