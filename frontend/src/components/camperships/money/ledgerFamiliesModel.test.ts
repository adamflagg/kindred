/** The family footer's words and the Ledger's pickers (final UX: ★11 total row, §3 pickers, §5 one row). */
import { describe, expect, it } from 'vitest'

import {
  familiesWords,
  footNoteWords,
  householdCampersWords,
  linesHeading,
  fundPickerOptions,
  totalOpenTitle,
  TOTALS_TIP,
  unclassifiedNote,
  withAllAndSent,
} from './ledgerFamiliesModel'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

describe('unclassifiedNote', () => {
  // Final UX (mock money-ledger.html `unclWords`): the note now starts "Outside grants" because it
  // sits in the total row's last cell, not after a sentence.
  it('names the summary figure when no filter is on', () => {
    expect(unclassifiedNote(300, false)).toBe('Outside grants incl. $300 needing a decision')
    expect(unclassifiedNote(300.5, false)).toBe('Outside grants incl. $300.50 needing a decision')
  })

  it('gives no amount when any filter is on, as the summary is season-wide', () => {
    expect(unclassifiedNote(300, true)).toBe('Outside grants may include money needing a decision')
  })

  it('says nothing when there is no unclassified money or no summary yet', () => {
    expect(unclassifiedNote(0, false)).toBeNull()
    expect(unclassifiedNote(0, true)).toBeNull()
    expect(unclassifiedNote(undefined, false)).toBeNull()
    expect(unclassifiedNote(null, true)).toBeNull()
  })
})

describe('the total row (★11)', () => {
  it('counts the families, singular for one', () => {
    expect(familiesWords(4)).toBe('4 families')
    expect(familiesWords(1)).toBe('1 family')
  })

  it("titles each opening total with its name; the totals' tip is the label's", () => {
    expect(totalOpenTitle('in_campminder_net')).toBe(
      'In CampMinder (net): open the lines behind it'
    )
    expect(totalOpenTitle('outside_grants')).toBe('Outside grants: open the lines behind it')
    expect(TOTALS_TIP).toBe(
      'Each total opens its lines. The totals follow the filters, not the search.'
    )
  })

  it('puts the unclassified note in the last cell, else the muted hint', () => {
    expect(footNoteWords(300, false)).toEqual({
      words: 'Outside grants incl. $300 needing a decision',
      title: `Outside grants incl. $300 needing a decision. ${TOTALS_TIP}`,
    })
    expect(footNoteWords(0, false)).toEqual({
      words: 'each total opens its lines',
      title: TOTALS_TIP,
    })
  })
})

describe('the lines card heading (★13)', () => {
  it('names the total and its amount, then the lines behind it', () => {
    expect(linesHeading('in_campminder_net', 6400, 5, 2)).toEqual({
      title: 'In CampMinder (net) $6,400',
      desc: 'the 5 lines behind it, 2 reversed (struck, not counted)',
    })
    expect(linesHeading('outside_grants', 250, 1, 0)).toEqual({
      title: 'Outside grants $250',
      desc: 'the 1 line behind it',
    })
  })
})

describe('the Source picker (§3, item 2; who-pays spec §6: by fund)', () => {
  const funds = [
    { key: 'community_fund_b', name: 'Community Fund B', side: 'outside' as const },
    { key: 'own_aid', name: "Camp's own aid", side: 'camp' as const },
    { key: 'community_fund_a', name: 'Community Fund A', side: 'outside' as const },
    { key: 'match_program', name: 'Match Program', side: 'camp' as const },
  ]

  it("groups: All, the camp's own funds, Every outside grant then each outside fund A to Z, Needs a decision last", () => {
    expect(fundPickerOptions(funds, null, true)).toEqual([
      { value: '', label: 'All' },
      { value: 'own_aid', label: "Camp's own aid", group: "The camp's own" },
      { value: 'match_program', label: 'Match Program', group: "The camp's own" },
      { value: 'outside', label: 'Every outside grant', group: 'Outside grants' },
      { value: 'community_fund_a', label: 'Community Fund A', group: 'Outside grants' },
      { value: 'community_fund_b', label: 'Community Fund B', group: 'Outside grants' },
      { value: 'undecided', label: 'Needs a decision', group: 'Not decided' },
    ])
  })

  it('leaves Needs a decision out while the season has none, unless it is the value sent', () => {
    const values = fundPickerOptions(funds, null, false).map((o) => o.value)
    expect(values).not.toContain('undecided')
    expect(values).toContain('outside')
    expect(fundPickerOptions(funds, 'undecided', false).map((o) => o.value)).toContain('undecided')
  })

  it('offers Every outside grant even before the summary has loaded', () => {
    expect(fundPickerOptions([], null, false).map((o) => o.value)).toEqual(['', 'outside'])
  })

  it('never offers a source family', () => {
    const values = fundPickerOptions(funds, null, true).map((o) => o.value)
    for (const family of ['camp_fa', 'named_fund', 'other_outside', 'unclassified']) {
      expect(values).not.toContain(family)
    }
  })
})

describe('withAllAndSent', () => {
  const options = [
    { value: '', label: 'All' },
    { value: 'summer', label: 'Session 2' },
  ]
  it('adds a stale sent value right after All, in its own words', () => {
    expect(withAllAndSent(options, 'old', () => 'Old words')).toEqual([
      { value: '', label: 'All' },
      { value: 'old', label: 'Old words' },
      { value: 'summer', label: 'Session 2' },
    ])
  })
  it('adds nothing for a value on the list or none sent', () => {
    expect(withAllAndSent(options, 'summer', () => 'x')).toEqual(options)
    expect(withAllAndSent(options, null, () => 'x')).toEqual(options)
  })
})

describe('householdCampersWords', () => {
  const family = (name: string) => ({ name, session_type: 'family' })

  it('names each weekend once, in the tiny form', () => {
    expect(
      householdCampersWords([], [family('Family Camp 4'), family('Family Camp 4')], 2027)
    ).toBe('FC4 · household')
  })

  it('writes out a weekend nobody named beside one staff did', () => {
    expect(
      householdCampersWords([], [family('2021 Family Camp 6'), family('Family Camp 6')], 2027)
    ).toBe('2021 Family Camp 6, FC6 · household')
  })
})
