import { describe, expect, it } from 'vitest'

import { gridRow, roundOut } from './gridFixtures'
import {
  figureCsvWords,
  figureLink,
  figureParam,
  figureWords,
  matchesFigure,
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
  // Posted in Round 1 (accepted), and now in Round 2: in Round 1's list no more (owner 12-08, that round only).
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
    stage: { round: 2, code: 'accepted', label: 'R2 · Accepted' },
  })
  // Needs an offer, nothing posted.
  const needs = gridRow({ request_id: 'reqneedsoffer01' })
  const rows = [moved, clawed, unaccepted, outside, round2, needs]
  const ids = (figure: SeasonFigure) =>
    rows.filter((r) => matchesFigure(r, figure)).map((r) => r.request_id)

  // CSTATE-CSS-G9 (owner 12-08, A): a round's link lists that round only, so a request that has moved on to
  // Round 2 leaves Round 1's list; "any round" still holds it.
  it('leaves out a round posted in Round 1 once the request has moved on to Round 2', () => {
    expect(ids({ measure: 'posted', round: 1 })).toEqual(['requnaccept0001', 'reqoutside00001'])
  })

  it('leaves out a clawed-back posted round', () => {
    expect(ids({ measure: 'posted', round: 1 })).not.toContain('reqclawed000001')
    expect(ids({ measure: 'accepted', round: 'all' })).not.toContain('reqclawed000001')
  })

  it('opens accepted only where the posted round is accepted', () => {
    expect(ids({ measure: 'accepted', round: 1 })).toEqual(['reqoutside00001'])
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

  it('"Posted in Round 1" is that round only: a request whose Round 2 now needs an offer is not in it', () => {
    // CSTATE-CSS-G9 (owner 12-08, A) replaces the cumulative interim (owner 10-06/10-07): the owner asked "if someone
    // is in eg: r2 ask or appeal or accept would they also show up in the r1 links?" and ruled they don't.
    const moved = gridRow({
      rounds: [
        roundOut(1, 'posted', { posted: 1800 }),
        roundOut(2, 'needs_offer', { decided: 400 }),
      ],
      stage: { round: 2, code: 'needs_offer', label: 'R2 · Needs an offer' },
    })
    expect(matchesFigure(moved, { measure: 'posted', round: 1 })).toBe(false)
    expect(matchesFigure(moved, { measure: 'posted', round: 'all' })).toBe(true)
    // Still in Round 1 (accepted, no appeal): in Round 1's list.
    const stayed = gridRow({
      rounds: [roundOut(1, 'posted', { posted: 1800, accepted: true })],
      stage: { round: 1, code: 'accepted', label: 'R1 · Accepted' },
    })
    expect(matchesFigure(stayed, { measure: 'accepted', round: 1 })).toBe(true)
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
