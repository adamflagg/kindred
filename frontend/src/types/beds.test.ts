/**
 * Beds are inventory; `sleeps` stays the number consumers read.
 *
 * The arithmetic here only ever produces a SUGGESTION. Capacity depends on bed
 * size and on who can share a bed, which is a judgement staff make — so nothing
 * in this module writes `sleeps`.
 */
import { describe, expect, it } from 'vitest'

import { BED_TYPES, bedWords, normaliseBeds, suggestedSleeps, totalBedCount } from './beds'

describe('BED_TYPES', () => {
  it('gives every type a label and a positive sleeps-per-bed', () => {
    expect(BED_TYPES.length).toBeGreaterThan(0)
    for (const entry of BED_TYPES) {
      expect(entry.label).not.toBe('')
      expect(entry.sleeps).toBeGreaterThan(0)
    }
  })

  it('has unique ids', () => {
    const ids = BED_TYPES.map((b) => b.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})

describe('suggestedSleeps', () => {
  it('is zero for no beds, which reads as UNKNOWN not as zero capacity', () => {
    expect(suggestedSleeps([])).toBe(0)
  })

  it('counts a twin as one person and a queen as two', () => {
    expect(suggestedSleeps([{ type: 'twin', count: 1 }])).toBe(1)
    expect(suggestedSleeps([{ type: 'queen', count: 1 }])).toBe(2)
  })

  it('counts a bunk as two people, not one bed', () => {
    expect(suggestedSleeps([{ type: 'twin_bunk', count: 1 }])).toBe(2)
  })

  // Twin on top, full underneath. Staff-confirmed as a real and distinct piece
  // of furniture, found only in family/guest housing (a small set of named
  // units, not camper cabins) and never in a camper cabin. Splitting it into
  // a full plus a twin would total the same three people but describe two
  // separate beds that could sit in different rooms.
  it('counts a full-over-twin bunk as three people', () => {
    expect(suggestedSleeps([{ type: 'full_twin_bunk', count: 1 }])).toBe(3)
  })

  it('sums across mixed types', () => {
    expect(
      suggestedSleeps([
        { type: 'twin', count: 4 },
        { type: 'queen', count: 1 },
      ])
    ).toBe(6)
  })

  it('ignores an unknown type rather than throwing on stale data', () => {
    expect(suggestedSleeps([{ type: 'waterbed' as never, count: 3 }])).toBe(0)
  })
})

describe('totalBedCount', () => {
  it('counts beds, not sleepers', () => {
    expect(
      totalBedCount([
        { type: 'twin_bunk', count: 2 },
        { type: 'queen', count: 1 },
      ])
    ).toBe(3)
  })
})

describe('normaliseBeds', () => {
  it('turns null from a pre-migration row into an empty inventory', () => {
    expect(normaliseBeds(null)).toEqual([])
    expect(normaliseBeds(undefined)).toEqual([])
  })

  it('drops entries that are not a known type or have a non-positive count', () => {
    expect(
      normaliseBeds([
        { type: 'twin', count: 2 },
        { type: 'twin', count: 0 },
        { type: 'nope', count: 2 },
        'garbage',
      ])
    ).toEqual([{ type: 'twin', count: 2 }])
  })

  it('parses a JSON string, because PocketBase may return the column as text', () => {
    expect(normaliseBeds('[{"type":"queen","count":1}]')).toEqual([{ type: 'queen', count: 1 }])
  })

  it('returns an empty inventory for unparseable text rather than throwing', () => {
    expect(normaliseBeds('{oh no')).toEqual([])
  })
})

describe('bedWords (kindred#2858)', () => {
  it('says each kind of bed with its count, in recorded order', () => {
    expect(
      bedWords([
        { type: 'twin_bunk', count: 6 },
        { type: 'twin', count: 3 },
      ])
    ).toBe('6 bunks · 3 twins')
  })

  it('says one of anything in the singular', () => {
    expect(
      bedWords([
        { type: 'queen', count: 1 },
        { type: 'twin_bunk', count: 1 },
      ])
    ).toBe('1 queen · 1 bunk')
  })

  it.each([
    ['twin', '1 twin', '2 twins'],
    ['twin_bunk', '1 bunk', '2 bunks'],
    ['full_twin_bunk', '1 twin-over-full bunk', '2 twin-over-full bunks'],
    ['full', '1 full', '2 fulls'],
    ['queen', '1 queen', '2 queens'],
    ['king', '1 king', '2 kings'],
    ['futon', '1 futon', '2 futons'],
    ['cot', '1 cot', '2 cots'],
    ['trundle', '1 trundle', '2 trundles'],
  ] as const)('has both forms for %s', (type, one, two) => {
    expect(bedWords([{ type, count: 1 }])).toBe(one)
    expect(bedWords([{ type, count: 2 }])).toBe(two)
  })

  it('covers every bed type', () => {
    for (const { id } of BED_TYPES) expect(bedWords([{ type: id, count: 2 }])).toMatch(/^2 \S/)
  })

  it('adds up two entries of the same kind', () => {
    expect(
      bedWords([
        { type: 'queen', count: 1 },
        { type: 'twin', count: 2 },
        { type: 'queen', count: 1 },
      ])
    ).toBe('2 queens · 2 twins')
  })

  it('takes a separator, for a line that already uses the dot', () => {
    expect(
      bedWords(
        [
          { type: 'queen', count: 1 },
          { type: 'twin_bunk', count: 1 },
        ],
        ', '
      )
    ).toBe('1 queen, 1 bunk')
  })

  it('is empty when no beds are recorded', () => {
    expect(bedWords([])).toBe('')
  })
})
