/**
 * The filters a link carries (?live, ?op, ?report, ?today, ?figure) as removable toolbar chips (design-language
 * §6; answers 1a R3–R6): the old sentence is each chip's title, a failed read is an amber chip with
 * its Try Again, and nothing sits as a row above the grid.
 */
import { describe, expect, it } from 'vitest'

import { linkChips } from './linkChips'
import type { SeasonFigure } from './seasonFigure'

const base = {
  live: false,
  figure: null,
  op: { on: false, state: 'ready', count: 0 },
  report: { on: false, state: 'ready', kind: 'statistics', count: 0, missing: 0 },
  today: null,
} as const

describe('linkChips', () => {
  it('draws nothing with no link filter', () => {
    expect(linkChips(base)).toEqual([])
  })

  it('draws Live only, its sentence in the title', () => {
    expect(linkChips({ ...base, live: true })).toEqual([
      {
        key: 'live',
        label: 'Live only',
        title:
          'Live requests only, as the budget counts them (from Season › Rounds & budget). ✕ shows all.',
        warn: false,
        retry: false,
      },
    ])
  })

  it('draws a History operation with its count, and says while it reads', () => {
    const op = (state: 'ready' | 'reading' | 'missing' | 'failed', count = 3) => ({
      ...base,
      op: { on: true, state, count },
    })
    expect(linkChips(op('ready'))[0]).toMatchObject({
      key: 'op',
      label: 'History · 3',
      title: 'The 3 requests in one History operation (from Season › History). ✕ shows all.',
      warn: false,
    })
    expect(linkChips(op('reading'))[0]?.label).toBe('Reading…')
    expect(linkChips(op('missing'))[0]?.label).toBe('Not found')
    expect(linkChips(op('missing'))[0]?.title).toBe(
      "That History operation isn't in the log you can read. ✕ shows all."
    )
  })

  it('draws a failed operation read as an amber chip that can Try Again', () => {
    const [chip] = linkChips({ ...base, op: { on: true, state: 'failed', count: 0 } })
    expect(chip).toEqual({
      key: 'op',
      label: "Couldn't read · Try Again",
      title: "Couldn't read that History operation. Try Again, or ✕ to show all.",
      warn: true,
      retry: true,
    })
  })

  it('draws a Reports count, naming the ones this list does not hold in the title', () => {
    const [chip] = linkChips({
      ...base,
      report: { on: true, state: 'ready', kind: 'statistics', count: 8, missing: 2 },
    })
    expect(chip).toMatchObject({
      key: 'report',
      label: 'Statistics · 8',
      title:
        "The 8 requests behind one Statistics count · 2 of them aren't in this list. ✕ shows all.",
    })
    const [by] = linkChips({
      ...base,
      report: { on: true, state: 'ready', kind: 'programs', count: 1, missing: 0 },
    })
    expect(by?.label).toBe('By session · 1')
    expect(by?.title).toBe('The 1 request behind one Statistics by session count. ✕ shows all.')
  })

  it('draws a failed Reports read amber with Try Again', () => {
    const [chip] = linkChips({
      ...base,
      report: { on: true, state: 'failed', kind: 'statistics', count: 0, missing: 0 },
    })
    expect(chip).toMatchObject({ warn: true, retry: true, label: "Couldn't read · Try Again" })
  })

  it('draws a Season figure', () => {
    const [chip] = linkChips({ ...base, figure: { measure: 'posted', round: 1 } })
    expect(chip).toEqual({
      key: 'figure',
      label: 'Posted R1',
      title: 'Posted in Round 1: the requests behind one Season figure. ✕ shows all.',
      warn: false,
      retry: false,
    })
  })

  it('names each Season figure in a word and its round', () => {
    const label = (figure: SeasonFigure) => linkChips({ ...base, figure })[0]?.label
    expect(label({ measure: 'accepted', round: 2 })).toBe('Accepted R2')
    expect(label({ measure: 'posted', round: 'all' })).toBe('Posted')
    expect(label({ measure: 'accepted', round: 'all' })).toBe('Accepted')
  })

  it('keeps them in order when several are on', () => {
    const keys = linkChips({
      ...base,
      live: true,
      figure: { measure: 'accepted', round: 'all' },
    }).map((c) => c.key)
    expect(keys).toEqual(['live', 'figure'])
  })

  describe("a Today line's requests", () => {
    const line = {
      chip: 'Over cost',
      label: 'Over the cost: lower the award',
      count: 3,
      missing: 0,
    }

    it('names the line and how many it counted', () => {
      expect(linkChips({ ...base, today: { ...line, state: 'ready' } })).toEqual([
        {
          key: 'today',
          label: 'Over cost · 3',
          title: 'The 3 requests Today counts under “Over the cost: lower the award”. ✕ shows all.',
          warn: false,
          retry: false,
        },
      ])
      const [one] = linkChips({ ...base, today: { ...line, count: 1, state: 'ready' } })
      expect(one?.title).toMatch(/^The 1 request Today counts/)
    })

    it('says how many of them this list does not hold (a past date), as a Reports count does', () => {
      const [chip] = linkChips({ ...base, today: { ...line, missing: 1, state: 'ready' } })
      expect(chip?.label).toBe('Over cost · 3')
      expect(chip?.title).toBe(
        "The 3 requests Today counts under “Over the cost: lower the award” · 1 of them isn't in this list. ✕ shows all."
      )
    })

    it('says it is reading, that the read failed (Try Again), or that this Today has no such line', () => {
      const chipIn = (state: 'reading' | 'failed' | 'missing') =>
        linkChips({ ...base, today: { ...line, count: 0, state } })[0]
      expect(chipIn('reading')).toMatchObject({ label: 'Reading…', warn: false })
      expect(chipIn('failed')).toMatchObject({
        label: "Couldn't read · Try Again",
        warn: true,
        retry: true,
      })
      expect(chipIn('missing')).toMatchObject({ label: 'Not on Today', warn: false })
    })
  })
})
