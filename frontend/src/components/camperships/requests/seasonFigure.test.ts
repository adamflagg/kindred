import { describe, expect, it } from 'vitest'

import { gridRow, roundOut } from './gridFixtures'
import {
  figureCsvWords,
  figureLink,
  figureParam,
  figureWords,
  matchesFigure,
  movedOnWords,
  parseSeasonFigure,
  type SeasonFigure,
} from './seasonFigure'

const parse = (query: string) => parseSeasonFigure(new URLSearchParams(query))

describe('parseSeasonFigure (owner 10-06, option a)', () => {
  it('reads posted= and accepted= as a round or all', () => {
    expect(parse('posted=1')).toEqual({ measure: 'posted', round: 1 })
    expect(parse('posted=3')).toEqual({ measure: 'posted', round: 3 })
    expect(parse('accepted=2')).toEqual({ measure: 'accepted', round: 2 })
    expect(parse('accepted=all')).toEqual({ measure: 'accepted', round: 'all' })
  })

  it('reads nothing from no param or a value that is no round', () => {
    expect(parse('')).toBeNull()
    expect(parse('posted=4')).toBeNull()
    expect(parse('posted=')).toBeNull()
    expect(parse('accepted=yes')).toBeNull()
  })

  it('writes the param back as it read it, and a producer as a round or all', () => {
    expect(figureParam({ measure: 'posted', round: 1 })).toEqual({ posted: '1' })
    expect(figureParam({ measure: 'accepted', round: 'all' })).toEqual({ accepted: 'all' })
    expect(figureLink('posted', 2)).toEqual({ posted: '2' })
    expect(figureLink('accepted', null)).toEqual({ accepted: 'all' })
  })
})

describe('matchesFigure: the budget strip counts these rows (budget.py)', () => {
  // Posted in Round 1 (accepted), and now in Round 2: still Round 1's posted figure.
  const moved = gridRow({
    request_id: 'reqmovedon00001',
    rounds: [
      roundOut(1, 'posted', { posted: 900, accepted: true }),
      roundOut(2, 'needs_offer', { ask: 400 }),
    ],
    stage: { round: 2, code: 'needs_offer', label: 'R2 · Needs an offer' },
  })
  // Posted in Round 1, then reversed in CampMinder: counts nowhere (D54).
  const clawed = gridRow({
    request_id: 'reqclawed000001',
    rounds: [roundOut(1, 'posted', { posted: 900, accepted: true, clawed_back: true })],
  })
  // Posted in Round 1, not accepted.
  const unaccepted = gridRow({
    request_id: 'requnaccept0001',
    rounds: [roundOut(1, 'posted', { posted: 700 })],
  })
  // Posted in Round 1 and accepted, but its type does not count toward the budget.
  const outside = gridRow({
    request_id: 'reqoutside00001',
    rounds: [roundOut(1, 'posted', { posted: 500, accepted: true, counts_toward_budget: false })],
  })
  // Posted in Round 2 only (Round 1 needed no money).
  const round2 = gridRow({
    request_id: 'reqroundtwo0001',
    rounds: [roundOut(2, 'posted', { posted: 300, accepted: true })],
  })
  // Needs an offer, nothing posted.
  const needs = gridRow({ request_id: 'reqneedsoffer01' })
  const rows = [moved, clawed, unaccepted, outside, round2, needs]
  const ids = (figure: SeasonFigure) =>
    rows.filter((r) => matchesFigure(r, figure)).map((r) => r.request_id)

  it('opens a round posted in Round 1 though the request has moved on to Round 2', () => {
    expect(ids({ measure: 'posted', round: 1 })).toEqual([
      'reqmovedon00001',
      'requnaccept0001',
      'reqoutside00001',
    ])
  })

  // Owner 12-09 (CSTATE-CSS-G9, A): the list matches the figure, movers included, and each mover is tagged.
  it("tags a request that has moved on past the figure's round with the round it is in now", () => {
    expect(movedOnWords(moved, { measure: 'posted', round: 1 })).toBe('now in Round 2')
    const inRound3 = gridRow({
      rounds: moved.rounds,
      stage: { round: 3, code: 'needs_offer', label: 'R3 · Needs an offer' },
    })
    expect(movedOnWords(inRound3, { measure: 'accepted', round: 1 })).toBe('now in Round 3')
    expect(movedOnWords(inRound3, { measure: 'posted', round: 2 })).toBe('now in Round 3')
  })

  it("tags nothing still in the figure's round, under any round, or with no figure", () => {
    expect(movedOnWords(unaccepted, { measure: 'posted', round: 1 })).toBeNull() // no Stage round: still Round 1
    expect(movedOnWords(moved, { measure: 'posted', round: 2 })).toBeNull()
    expect(movedOnWords(moved, { measure: 'posted', round: 'all' })).toBeNull()
    expect(movedOnWords(moved, null)).toBeNull()
  })

  // Review 12-09: a cancelled request is in no round now; its Cancelled pill says where it is, never "now in Round 2".
  it('tags no cancelled request, whatever round it reached', () => {
    const cancelled = gridRow({
      rounds: moved.rounds,
      stage: { round: null, code: 'cancelled', label: 'Cancelled' },
    })
    expect(movedOnWords(cancelled, { measure: 'posted', round: 1 })).toBeNull()
  })

  it('leaves out a clawed-back posted round', () => {
    expect(ids({ measure: 'posted', round: 1 })).not.toContain('reqclawed000001')
    expect(ids({ measure: 'accepted', round: 'all' })).not.toContain('reqclawed000001')
  })

  it('opens accepted only where the posted round is accepted', () => {
    expect(ids({ measure: 'accepted', round: 1 })).toEqual(['reqmovedon00001', 'reqoutside00001'])
  })

  it('reads all as any round', () => {
    expect(ids({ measure: 'posted', round: 'all' })).toEqual([
      'reqmovedon00001',
      'requnaccept0001',
      'reqoutside00001',
      'reqroundtwo0001',
    ])
    expect(ids({ measure: 'accepted', round: 'all' })).toEqual([
      'reqmovedon00001',
      'reqoutside00001',
      'reqroundtwo0001',
    ])
    expect(ids({ measure: 'posted', round: 2 })).toEqual(['reqroundtwo0001'])
    expect(ids({ measure: 'posted', round: 3 })).toEqual([])
  })

  it('lets every row through with no figure', () => {
    expect(rows.filter((r) => matchesFigure(r, null))).toHaveLength(rows.length)
  })
})

describe('a figure opens the whole round (R10, owner 10-07)', () => {
  it('a figure opens every round posted in that round, outside money included', () => {
    const outside = gridRow({
      rounds: [roundOut(1, 'posted', { posted: 3600, counts_toward_budget: false })],
    })
    expect(matchesFigure(outside, { measure: 'posted', round: 1 })).toBe(true)
    expect(figureWords({ measure: 'posted', round: 1 })).toBe('Posted in Round 1')
  })

  it('"Posted in Round 1" stays cumulative: a request whose Round 2 now needs an offer is still in it', () => {
    // A pin (owner 10-07 asked; it is cumulative, seasonFigure.ts:55-69): passes before and after F1, and A8's
    // strip counts the same request (Task 8.1's pin), so the count and the list agree.
    const moved = gridRow({
      rounds: [
        roundOut(1, 'posted', { posted: 1800 }),
        roundOut(2, 'needs_offer', { decided: 400 }),
      ],
    })
    expect(matchesFigure(moved, { measure: 'posted', round: 1 })).toBe(true)
  })
})

describe('figureWords: the grid line that says what the list is', () => {
  it('names the measure and the round, with no budget part (R10)', () => {
    expect(figureWords({ measure: 'posted', round: 1 })).toBe('Posted in Round 1')
    expect(figureWords({ measure: 'accepted', round: 2 })).toBe('Accepted in Round 2')
    expect(figureWords({ measure: 'posted', round: 'all' })).toBe('Posted in any round')
    expect(figureWords({ measure: 'posted', round: 3 })).toBe('Posted in Round 3')
    expect(figureWords({ measure: 'accepted', round: 'all' })).toBe('Accepted in any round')
  })

  it('names the CSV after the figure', () => {
    expect(figureCsvWords({ measure: 'posted', round: 1 })).toBe('posted round 1')
    expect(figureCsvWords({ measure: 'accepted', round: 'all' })).toBe('accepted any round')
  })
})
