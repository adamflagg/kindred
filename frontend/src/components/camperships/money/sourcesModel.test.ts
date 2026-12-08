/** Money's shared words for CampMinder lines (§8.1; D100, D105; P-12): families, programs, the last change, pools. */
import { describe, expect, it } from 'vitest'

import { FUNDING_SOURCES_2027, REG_GRANTOR_A_GRANT, SOURCES_2027 } from './registryFixtures'
import {
  familyChoices,
  familyWordsOf,
  lastChangeWords,
  poolsOfGroups,
  programWords,
} from './sourcesModel'

describe('the registry in words', () => {
  it("names programs in the rules' words, a key the rules don't name spelled out", () => {
    expect(programWords(['summer', 'family_camp'], { summer: 'Summer Sessions' })).toBe(
      'Summer Sessions, Family camp'
    )
  })

  it('says the last change as who · when · "why", and nothing when none is logged (D105)', () => {
    expect(lastChangeWords(REG_GRANTOR_A_GRANT.last_change)).toBe(
      'finance@example.com · Sep 30 · "funds weekend families too"'
    )
    expect(lastChangeWords({ by: 'dev@example.com', at: '2026-10-02T09:00:00Z', note: ' ' })).toBe(
      'dev@example.com · Oct 2'
    )
    // R3-11: 8 pm on Oct 2 in camp time is 03:00 UTC on Oct 3; staff read the camp's day.
    expect(lastChangeWords({ by: 'dev@example.com', at: '2026-10-03T03:00:00Z', note: '' })).toBe(
      'dev@example.com · Oct 2'
    )
    expect(lastChangeWords(null)).toBe('')
  })
})

describe('source family words (server label first)', () => {
  it('reads source_family_label, falling back to the key in words only when it is empty', () => {
    expect(
      familyWordsOf({ source_family: 'camp_fa', source_family_label: 'Camp financial aid' })
    ).toBe('Camp financial aid')
    expect(familyWordsOf({ source_family: 'camp_fa', source_family_label: '' })).toBe('camp fa')
    expect(familyWordsOf({ source_family: 'camp_fa' })).toBe('camp fa')
  })

  it('offers the registry families as value + label, sorted by key, labelled by the server', () => {
    const [base] = SOURCES_2027.sources
    if (base === undefined) throw new Error('fixture')
    const rows = [
      {
        ...base,
        source_family: 'other_outside',
        source_family_label: 'Outside grants',
      },
      { ...base, source_family: 'camp_fa', source_family_label: 'Camp aid' },
      { ...base, source_family: 'camp_fa', source_family_label: 'Camp aid' },
    ]
    expect(familyChoices(rows)).toEqual([
      { value: 'camp_fa', label: 'Camp aid' },
      { value: 'other_outside', label: 'Outside grants' },
    ])
  })
})

describe('reporting groups as pools', () => {
  it('reads a pool as its group with the families the season sends to it', () => {
    const pools = poolsOfGroups(FUNDING_SOURCES_2027.groups)
    expect(pools.map((p) => [p.key, p.label, p.families])).toEqual([
      ['pool_a', 'Pool A', ['quest', 'summer', 'teen']],
      ['pool_b', 'Pool B', ['family_camp']],
    ])
    // A server that sent no families (an older build) leaves a pool with none, never undefined.
    expect(poolsOfGroups([{ key: 'p', label: 'P', kind: 'summer' }])[0]?.families).toEqual([])
  })
})
