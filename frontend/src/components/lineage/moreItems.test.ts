import { describe, expect, it } from 'vitest'
import { session } from '../../test/explorerSession'
import { moreItems, startsInWinter } from './moreItems'

const kinds = (s: Parameters<typeof moreItems>[0]) => moreItems(s).map((i) => i.kind)
const me = { year: 2027, cm_id: 9100001 }

describe('moreItems', () => {
  it('offers both markers on an ordinary session, ready to send', () => {
    const items = moreItems(session(2027, 9100001))
    expect(items.map((i) => [i.label, i.request])).toEqual([
      ['Mark placeholder', { action: 'mark_placeholder', ...me }],
      ['Mark duplicate', { action: 'mark_duplicate', ...me }],
    ])
  })

  it('offers to clear a marker, or to make it the other one', () => {
    const marked = (marker: 'placeholder' | 'duplicate') =>
      session(2027, 9100001, { prev: [], state: 'marker', marker })
    expect(kinds(marked('placeholder'))).toEqual(['clear_marker', 'mark_duplicate'])
    expect(kinds(marked('duplicate'))).toEqual(['clear_marker', 'mark_placeholder'])
    expect(moreItems(marked('placeholder'))[0]?.detail).toBe(
      'It is a placeholder now. Clearing puts it back in its lineage.'
    )
  })

  it('offers the winter season only on a January or February start, or where one is set', () => {
    const starts = (start_date: string | null, over = {}) =>
      kinds(session(2027, 9100001, { start_date, ...over })).includes('winter')
    expect(starts('2027-01-15')).toBe(true)
    expect(starts('2027-02-28')).toBe(true)
    expect(starts('2027-03-01')).toBe(false)
    expect(starts('2027-12-31')).toBe(false)
    expect(starts(null)).toBe(false)
    // Filed in the season before the January it starts in: that is its winter already, so it is not late.
    expect(starts('2028-01-15')).toBe(false)
    expect(starts('2027-06-13', { season: 2026 })).toBe(true)
    // The page starts at that season: counting it toward the one before would take it off the page for good.
    expect(starts('2027-01-15', { state: 'first' })).toBe(false)
    expect(starts('2027-01-15', { state: 'first', season: 2026 })).toBe(true)
    expect(starts('2027-01-15', { marker: 'placeholder', state: 'marker' })).toBe(false)
  })

  it('says which season it counts toward now, and has nothing to send: its dialog does', () => {
    const plain = moreItems(session(2027, 9100001, { start_date: '2027-01-15' })).at(-1)
    expect(plain).toMatchObject({
      label: 'Filed a season late…',
      detail: 'Count it toward 2026, the winter it belongs to.',
      on: false,
      request: null,
    })
    const set = moreItems(session(2027, 9100001, { start_date: '2027-01-15', season: 2026 })).at(-1)
    expect(set).toMatchObject({ label: 'Filed a season late: counts toward 2026', on: true })
  })

  it('reads the month off the date, whatever follows it', () => {
    expect(startsInWinter(session(2027, 9100001, { start_date: '2027-01-15 00:00:00Z' }))).toBe(
      true
    )
  })
})
