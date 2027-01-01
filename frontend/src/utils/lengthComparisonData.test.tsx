/**
 * Length Enrollment Comparison rows: every session counts under its OWN length, last year's included,
 * and a length one season never ran says so in words (no gain, no loss).
 */
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { SessionLengthBySessionBreakdown } from '../types/metrics'
import { mergeDataForComparison } from './comparisonUtils'
import { buildLengthComparisonData, lengthTotalNotes } from './lengthComparisonData'
import { storeSessionNames } from '../test/sessionNames'

storeSessionNames()

const len = (
  length_category: string,
  sessions: Array<[number, string, number] | [number, string, number, string]>
): SessionLengthBySessionBreakdown => ({
  length_category,
  total: sessions.reduce((n, [, , c]) => n + c, 0),
  sessions: sessions.map(([session_cm_id, session_name, count, session_type]) => ({
    session_cm_id,
    session_name,
    count,
    session_type: session_type ?? 'main',
  })),
})

const dates = {}
const types = {}

describe('buildLengthComparisonData', () => {
  it('takes each length total and names its sessions, this year and last', () => {
    const { primaryData, compareData } = buildLengthComparisonData(
      [
        len('2-week', [
          [1, 'Session 2', 68],
          [2, 'Session 3', 74],
        ]),
      ],
      [
        len('2-week', [
          [11, 'Session 2', 63],
          [12, 'Session 2a', 14],
          [13, 'Session 3', 70],
        ]),
      ],
      dates,
      types,
      { year: 2027, priorYear: 2026 }
    )
    expect(primaryData).toEqual([{ name: '2-week', value: 142, sessions: 'Session 2 · Session 3' }])
    expect(compareData).toEqual([
      { name: '2-week', value: 147, sessions: 'Session 2 · Session 2a · Session 3' },
    ])
  })

  it('counts a session that changed length under the length it ran at each season', () => {
    const { primaryData, compareData } = buildLengthComparisonData(
      [len('3-week', [[1, 'Session 4', 49]])],
      [len('2-week', [[11, 'Session 4', 52]])],
      dates,
      types,
      { year: 2027, priorYear: 2026 }
    )
    const merged = mergeDataForComparison(primaryData, compareData)
    expect(merged.map((r) => [r.name, r.primaryValue, r.compareValue])).toEqual([
      ['3-week', 49, 0],
      ['2-week', 0, 52],
    ])
  })

  it('keeps the full names of two sessions that share a short one, as the charts do', () => {
    const { primaryData } = buildLengthComparisonData(
      [
        len('2-week', [
          [1, 'Session 3 North', 42],
          [2, 'Session 3 South', 46],
        ]),
      ],
      [],
      dates,
      types,
      { year: 2027, priorYear: 2026 }
    )
    expect(primaryData[0]?.sessions).toBe('Session 3 North · Session 3 South')
  })

  it('counts camp sessions only: quests and teen programs are left out, and the totals with them', () => {
    const { primaryData, compareData } = buildLengthComparisonData(
      [
        len('2-week', [
          [1, 'Session 2', 70],
          [2, 'Quest A', 20, 'quest'],
          [3, 'Teen Program', 10, 'tli'],
        ]),
        len('3-week', [[4, 'Teen Two', 15, 'scit']]),
      ],
      [
        len('3-week', [
          [11, 'Embedded', 5, 'embedded'],
          [12, 'AG Session 2', 6, 'ag'],
          [13, 'Teen', 9, 'tli'],
        ]),
      ],
      dates,
      types,
      { year: 2027, priorYear: 2026 }
    )
    expect(primaryData).toEqual([{ name: '2-week', value: 70, sessions: 'Session 2' }])
    expect(compareData).toEqual([{ name: '3-week', value: 11, sessions: 'Embedded · AG 2' }])
  })

  it('leaves out a session whose type the response does not give, rather than guess', () => {
    const noType = len('2-week', [[1, 'Session 2', 70]])
    delete noType.sessions[0]?.session_type
    expect(
      buildLengthComparisonData([noType], [], dates, types, { year: 2027, priorYear: 2026 })
        .primaryData
    ).toEqual([])
  })

  it('is empty when a season has no lengths', () => {
    expect(
      buildLengthComparisonData(undefined, undefined, dates, types, { year: 2027, priorYear: 2026 })
    ).toEqual({
      primaryData: [],
      compareData: [],
    })
  })
})

describe('lengthTotalNotes', () => {
  const text = (node: ReturnType<typeof lengthTotalNotes>[number]['text']) =>
    render(<div>{node}</div>).container.textContent

  it('says nothing when every length has a match', () => {
    const merged = mergeDataForComparison(
      [{ name: '2-week', value: 10 }],
      [{ name: '2-week', value: 8 }]
    )
    expect(lengthTotalNotes({ merged, label: 'At Camp', year: 2027, priorYear: 2026 })).toEqual([])
  })

  it('makes the sum add up, in Forecast words, when a length has no match', () => {
    const merged = mergeDataForComparison(
      [
        { name: '1-week', value: 50 },
        { name: '2-week', value: 142 },
        { name: '2.5-week', value: 58 },
        { name: '3-week', value: 49 },
      ],
      [
        { name: '1-week', value: 60 },
        { name: '2-week', value: 118 },
        { name: '3-week', value: 122 },
      ]
    )
    const notes = lengthTotalNotes({ merged, label: 'At Camp', year: 2027, priorYear: 2026 })
    expect(notes).toHaveLength(1)
    expect(text(notes[0]?.text)).toBe(
      "At Camp: −10, +24 and −73, plus 2.5 weeks' 58 with no match, make −1."
    )
  })

  it('says a single week as "1 week\'s"', () => {
    const merged = mergeDataForComparison(
      [
        { name: '2-week', value: 10 },
        { name: '1-week', value: 12 },
      ],
      [{ name: '2-week', value: 10 }]
    )
    const notes = lengthTotalNotes({ merged, label: 'At Camp', year: 2027, priorYear: 2026 })
    expect(text(notes[0]?.text)).toBe("At Camp: 0, plus 1 week's 12 with no match, make +12.")
  })

  it("subtracts a length this year doesn't run", () => {
    const merged = mergeDataForComparison(
      [{ name: '2-week', value: 100 }],
      [
        { name: '2-week', value: 90 },
        { name: '4-week+', value: 30 },
      ]
    )
    const notes = lengthTotalNotes({ merged, label: 'All Summer', year: 2027, priorYear: 2026 })
    expect(text(notes[0]?.text)).toBe(
      "All Summer: +10, less 4+ weeks' 30 that 2027 doesn't run, make −20."
    )
  })

  it('says once that the totals count camper-sessions, with both seasons campers', () => {
    const merged = mergeDataForComparison(
      [{ name: '2-week', value: 120 }],
      [{ name: '2-week', value: 100 }]
    )
    const notes = lengthTotalNotes({
      merged,
      label: 'At Camp',
      year: 2027,
      priorYear: 2026,
      campers: { primary: 110, compare: 90 },
    })
    expect(notes).toHaveLength(1)
    expect(text(notes[0]?.text)).toBe(
      'Counts camper-sessions: a camper in two sessions counts in each, so the totals run higher than Total Enrolled (110 and 90).'
    )
  })

  it('has no camper-sessions line when the totals are the campers, or no campers are given (All Summer)', () => {
    const merged = mergeDataForComparison(
      [{ name: '2-week', value: 110 }],
      [{ name: '2-week', value: 90 }]
    )
    const args = { merged, label: 'At Camp', year: 2027, priorYear: 2026 }
    expect(lengthTotalNotes({ ...args, campers: { primary: 110, compare: 90 } })).toEqual([])
    expect(lengthTotalNotes(args)).toEqual([])
  })

  it('compares the compare column with the session table when they differ', () => {
    const merged = mergeDataForComparison(
      [{ name: '2-week', value: 120 }],
      [{ name: '2-week', value: 100 }]
    )
    const notes = lengthTotalNotes({
      merged,
      label: 'At Camp',
      year: 2027,
      priorYear: 2026,
      sessionTableCompare: 96,
    })
    expect(text(notes[0]?.text)).toBe(
      '2026: the Session Enrollment Comparison above adds up to 96, as it counts a camper once on a row a split or a merge links.'
    )
  })
})
