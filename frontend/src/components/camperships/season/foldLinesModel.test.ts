import { describe, expect, it } from 'vitest'

import { BUDGET, pastBudget } from './budgetFixtures'
import {
  belowSummary,
  budgetDescription,
  demandSummary,
  HOW_SUMMARY,
  openKeys,
  parseOpenKeys,
  standsSummary,
  toggleOpenKey,
  typesSummary,
} from './foldLinesModel'

describe('fold state in the URL (spec §5.2 G)', () => {
  it('keeps pool keys and lines:* in ?open=', () => {
    expect([...parseOpenKeys('pool_a,lines:stands')]).toEqual(['pool_a', 'lines:stands'])
    expect([...parseOpenKeys('')]).toEqual([])
  })

  it('starts on the defaults (the pools and Where each round stands) until a toggle writes ?open=', () => {
    expect([...openKeys(null, ['pool_a', 'lines:stands'])]).toEqual(['pool_a', 'lines:stands'])
    // a present ?open= is the whole state, an empty one meaning "all closed"
    expect([...openKeys('', ['pool_a', 'lines:stands'])]).toEqual([])
    expect([...openKeys('lines:below', ['pool_a'])]).toEqual(['lines:below'])
  })

  it('writes the whole next state, "" when everything is closed', () => {
    expect(toggleOpenKey(new Set(['pool_a']), 'pool_a')).toBe('')
    expect(toggleOpenKey(new Set(['pool_a']), 'lines:below')).toBe('pool_a,lines:below')
  })
})

describe('the Budget heading and the fold lines (spec §5.2 F)', () => {
  it('puts the three phrases in the Budget heading description, after "rules vN" (rounds-5)', () => {
    expect(HOW_SUMMARY).toBe(
      'counts when offered · each pool keeps its own Remaining · only the total is a cap'
    )
    expect(budgetDescription(3)).toBe(`rules v3 · ${HOW_SUMMARY}`)
    expect(budgetDescription(null)).toBe(HOW_SUMMARY)
  })

  it('sums each round in the stands summary', () => {
    expect(standsSummary(BUDGET.strip)).toBe(
      'needs an offer 13 req · pending approval 1 req · held 11 req · posted Round 1 367, Round 2 23, Round 3 6 req'
    )
  })

  it('names outside grants, the outside fund generically, and the held requests in full words (mock)', () => {
    expect(belowSummary(BUDGET, null)).toBe(
      'outside grants $49,700 · a named outside fund $21,840 · 10 held requests'
    )
  })

  it('sums two or more outside funds into one phrase', () => {
    const outside = BUDGET.total.decision_types?.find((t) => !t.counts_toward_budget)
    if (outside === undefined) throw new Error('fixture has an outside type')
    const two = {
      ...BUDGET,
      total: {
        ...BUDGET.total,
        decision_types: [
          ...(BUDGET.total.decision_types ?? []),
          { ...outside, key: 'outside2', label: 'Second fund', amount: 1000 },
        ],
      },
    }
    expect(belowSummary(two, null)).toBe(
      'outside grants $49,700 · 2 named outside funds $22,840 · 10 held requests'
    )
  })

  it('says the demand still to come', () => {
    expect(demandSummary(BUDGET.total)).toBe(
      'Round 2 asks so far $34,700 (33 req) · Round 1 unmet ask $55,220 (47 req)'
    )
  })

  it('says demand in whole dollars, as every other figure on the page (rounds-17)', () => {
    const withCents = {
      ...BUDGET.total,
      demand: { ...BUDGET.total.demand, round2_asked: 9700.4, round1_unmet: 3500000.61 },
    }
    expect(demandSummary(withCents)).toBe(
      'Round 2 asks so far $9,700 (33 req) · Round 1 unmet ask $3,500,001 (47 req)'
    )
  })

  it('lists each counting type by its own money, then no named type', () => {
    expect(typesSummary(BUDGET.total)).toBe(
      'Standard award $14,400 · Appeal $4,200 · no named type $1,200'
    )
  })
})

describe('belowSummary: CampMinder aid on no request (D170)', () => {
  const withAid = (pool: string | null, amount: number) => {
    const out = structuredClone(BUDGET)
    const scope = pool === null ? out.total : out.pools.find((p) => p.pool === pool)
    if (scope === undefined) throw new Error('no such pool')
    scope.below.campminder_aid_off_requests = { amount, families: 1 }
    return out
  }

  it('names it last on the folded line, as the mock does', () => {
    expect(belowSummary(withAid(null, 3750), null)).toBe(
      'outside grants $49,700 · a named outside fund $21,840 · 10 held requests · CampMinder aid on no request $3,750'
    )
  })

  it("names a pool's own share on that pool's line", () => {
    expect(belowSummary(withAid('pool_b', 1100), 'pool_b')).toBe(
      'outside grants $3,100 · 1 held request · CampMinder aid on no request $1,100'
    )
  })

  it('leaves it out where the read sends none', () => {
    expect(belowSummary(BUDGET, null)).not.toContain('CampMinder')
  })
})

describe('belowSummary scope (mutation guard)', () => {
  it('a one-pool summary leaves the no-request outside grants out', () => {
    expect(belowSummary(BUDGET, 'pool_b')).toBe('outside grants $3,100 · 1 held request')
  })
})

describe('the fold lines on a past date read — for a figure the server left empty (never a real zero)', () => {
  it('needs an offer, pending approval and held; the posted counts it kept stay', () => {
    expect(standsSummary(pastBudget().strip)).toBe(
      'needs an offer — · pending approval — · held — · posted Round 1 367, Round 2 23, Round 3 6 req'
    )
    expect(standsSummary(pastBudget().strip, true)).toMatch(
      /^needs an offer —, not rebuilt for that date · /
    )
  })

  it('one unknown round makes the sum unknown, not smaller', () => {
    const strip = BUDGET.strip.map((r) => (r.round === 2 ? { ...r, held: null } : r))
    expect(standsSummary(strip)).toContain('· held — ·')
  })

  it('posted counts nobody can replay', () => {
    const strip = BUDGET.strip.map((r) => ({ ...r, posted: null }))
    expect(standsSummary(strip)).toMatch(/ · posted —$/)
    const one = BUDGET.strip.map((r) => (r.round === 3 ? { ...r, posted: null } : r))
    expect(standsSummary(one)).toMatch(/ · posted Round 1 367, Round 2 23, Round 3 — req$/)
  })

  it('outside grants, the outside fund and the held requests', () => {
    expect(belowSummary(pastBudget(), null)).toBe(
      'outside grants — · a named outside fund — · — held requests'
    )
    // with no outside fund at all there is nothing to leave unknown: nothing is said, as on a live read
    expect(belowSummary(pastBudget(), 'pool_b')).toBe('outside grants — · — held requests')
  })

  it("All pools' outside grants need both parts; a pool's own never waits on the grants on no request", () => {
    const offUnknown = { ...BUDGET, outside_grants_off_requests: null }
    expect(belowSummary(offUnknown, null)).toMatch(/^outside grants — · /)
    expect(belowSummary(offUnknown, 'pool_b')).toBe('outside grants $3,100 · 1 held request')
  })

  it('the demand counts beside the asks', () => {
    expect(demandSummary(pastBudget().total)).toBe(
      'Round 2 asks so far $34,700 (33 req) · Round 1 unmet ask — (—)'
    )
    const noAsks = {
      ...BUDGET.total,
      demand: { ...BUDGET.total.demand, round2_asks: null, round2_asked: null },
    }
    expect(demandSummary(noAsks)).toMatch(/^Round 2 asks so far — \(—\) · /)
  })
})
