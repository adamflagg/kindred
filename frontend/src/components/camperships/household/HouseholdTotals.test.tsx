import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import type { ApiAidHouseholdTotals } from '../../../types/api-types'
import { HouseholdTotals } from './HouseholdTotals'

const NOTES: Record<string, number> = { cost: 1, decided: 2, grants: 3, family_share: 4, posted: 5 }
const numberOf = (key: string) => NOTES[key] ?? null

const NONE: ApiAidHouseholdTotals = {
  cost: null,
  decided: null,
  grants: null,
  family_share: null,
  posted: null,
  states: [],
}
/** 13,520 = 3,220 aid + 1,000 grants + 9,300 the family's; 1,800 of the aid is posted. */
const FULL: ApiAidHouseholdTotals = {
  cost: 13520,
  decided: 3220,
  grants: 1000,
  grants_applied: 1000,
  grants_beyond_owed: 0,
  aid_over_cost: 0,
  family_share: 9300,
  posted: 1800,
  states: [{ status: 'short', count: 1, gap: -210 }],
}

/** What one request leaves uncovered; a family with several gives its own (householdModel's `uncoveredCost`). */
const leftOf = (t: Partial<ApiAidHouseholdTotals>) =>
  Math.max((t.cost ?? 0) - (t.decided ?? 0) - (t.grants ?? 0), 0)

const draw = (
  totals: Partial<ApiAidHouseholdTotals>,
  notes: typeof numberOf = () => null,
  uncovered = leftOf(totals)
) =>
  render(<HouseholdTotals totals={{ ...NONE, ...totals }} uncovered={uncovered} numberOf={notes} />)

/** The words under the bar, in reading order, one string a figure. */
const words = () => screen.getAllByTestId('band-bar-figure').map((el) => el.textContent)
/** The bar's pieces and their sizes. */
const bar = () =>
  screen
    .queryAllByTestId('band-bar-part')
    .map((el) => [el.dataset['key'], Number(el.style.flexGrow)])
const posted = () => screen.queryByTestId('band-bar-done')?.style.width ?? null

describe('HouseholdTotals: one bar shows who pays the cost (kit round 4, 5g)', () => {
  it('splits the cost into aid, grants and the family, true to size, and says every figure under it', () => {
    draw(FULL)
    expect(bar()).toEqual([
      ['decided', 3220],
      ['grants', 1000],
      ['family_share', 9300],
    ])
    expect(words()).toEqual([
      '$3,220 aid, decided',
      '$1,800 posted · 1 short $210',
      '$1,000 grants applied',
      "$9,300 family's share",
      '$13,520 cost',
    ])
  })

  it('keeps each figure’s note number', () => {
    draw(FULL, numberOf)
    expect(words()).toEqual([
      '$3,220 aid, decided2',
      '$1,800 posted · 1 short $2105',
      '$1,000 grants applied3',
      "$9,300 family's share4",
      '$13,520 cost1',
    ])
  })

  it('fills the aid piece as far as it is posted', () => {
    draw({ ...FULL, decided: 4000, posted: 1000, family_share: 8520 })
    expect(posted()).toBe('25%')
  })

  it('says the aid once when all of it is posted, with its confirmation', () => {
    draw({ ...FULL, posted: 3220, states: [{ status: 'confirmed', count: 1, gap: 0 }] }, numberOf)
    expect(posted()).toBe('100%')
    expect(words()[0]).toBe('$3,220 aid, decided2, posted · ✓ confirmed5')
    expect(words()).toHaveLength(4)
  })

  it('says nothing is posted yet beside the aid, and fills nothing', () => {
    draw({ ...FULL, posted: null, states: [] }, numberOf)
    expect(posted()).toBeNull()
    expect(words()[0]).toBe('$3,220 aid, decided2, nothing posted5')
  })

  it('keeps a real $0 posted and its confirmation in sight', () => {
    draw({ ...FULL, posted: 0, states: [{ status: 'reversed', count: 1, gap: 0 }] })
    expect(words().slice(0, 2)).toEqual(['$3,220 aid, decided', '$0 posted · 1 reversed'])
    expect(posted()).toBeNull()
  })

  it('shows more posted than decided as it is, with the aid piece full', () => {
    draw({ ...FULL, posted: 5000, states: [] })
    expect(posted()).toBe('100%')
    expect(words()[1]).toBe('$5,000 posted')
  })

  it('nothing decided yet: the whole cost is an open piece, and each figure still has its place', () => {
    draw({ cost: 4800, grants: 0 }, numberOf)
    expect(bar()).toEqual([['family_share', 4800]])
    expect(screen.getByTestId('band-bar-part')).toHaveClass('border-dashed')
    expect(words()).toEqual([
      '— aid, decided2, nothing posted5',
      '$0 grants3',
      "— family's share4, not decided",
      '$4,800 cost1',
    ])
  })

  it('one request decided and one not: what is left is open, never called the family’s', () => {
    draw({ cost: 9600, decided: 2000, decided_partial: true, grants: 600, posted: null })
    expect(bar()).toEqual([
      ['decided', 2000],
      ['grants', 600],
      ['family_share', 7000],
    ])
    expect(words()).toEqual([
      '$2,000 aid, decided so far, nothing posted',
      '$600 grants',
      "— family's share, not decided",
      '$9,600 cost',
    ])
  })

  it('keeps the open piece in sight when grants already cover an undecided request', () => {
    draw({ cost: 4800, grants: 5000 })
    expect(bar()).toEqual([
      ['grants', 5000],
      ['family_share', 0],
    ])
  })

  it('sizes the open piece by what each request leaves, not by the family’s sums', () => {
    // One request's grants pass its cost by 2,000; the other's 2,000 still waits.
    draw({ cost: 3000, grants: 3000 }, numberOf, 2000)
    expect(bar()).toEqual([
      ['grants', 3000],
      ['family_share', 2000],
    ])
  })

  it('cost not known, as in a season with no prices: no bar, since nothing says how much of the cost each part is', () => {
    draw({ decided: 1420, grants: 0, posted: 1420 })
    expect(bar()).toEqual([])
    expect(screen.queryByTestId('band-bar')).toBeNull()
    expect(words()).toEqual([
      '$1,420 aid, decided, posted',
      '$0 grants',
      "— family's share",
      '— cost, not known',
    ])
  })

  it('no request that counts: every figure reads "—", never "$0" (D74)', () => {
    draw({})
    expect(bar()).toEqual([])
    expect(words()).toEqual([
      '— aid, decided, nothing posted',
      '— grants',
      "— family's share",
      '— cost',
    ])
  })

  it('a share of $0: no piece for it, and its words stay', () => {
    draw({ ...FULL, cost: 4220, family_share: 0 })
    expect(bar()).toEqual([
      ['decided', 3220],
      ['grants', 1000],
    ])
    expect(words()).toContain("$0 family's share")
  })

  it('aid only', () => {
    draw({ ...FULL, cost: 3220, grants: 0, grants_applied: 0, family_share: 0 })
    expect(bar()).toEqual([['decided', 3220]])
    expect(words()).toContain('$0 grants applied')
  })

  it('grants only', () => {
    draw({
      ...FULL,
      cost: 1000,
      decided: 0,
      posted: null,
      states: [],
      grants: 1000,
      family_share: 0,
    })
    expect(bar()).toEqual([['grants', 1000]])
    expect(words()[0]).toBe('$0 aid, decided, nothing posted')
  })

  it('very uneven parts: a thin one keeps its true amount and a smallest width', () => {
    draw({ ...FULL, cost: 9000, decided: 8970, grants: 20, grants_applied: 20, family_share: 10 })
    expect(bar()).toEqual([
      ['decided', 8970],
      ['grants', 20],
      ['family_share', 10],
    ])
    for (const piece of screen.getAllByTestId('band-bar-part')) {
      expect(piece).toHaveClass('min-w-1.5')
    }
  })

  it('an older server without grants applied: the figure is the counted grants, under that name', () => {
    draw({ cost: 10000, decided: 8000, grants: 3000, family_share: 500 })
    expect(words()).toContain('$3,000 grants')
  })

  it('no longer writes a sum: no minus, no equals', () => {
    const { container } = draw(FULL)
    expect(container).not.toHaveTextContent(/[−=]/)
  })

  describe('the figures add up as they read (owner 2026-12-26)', () => {
    const base = { posted: null, grants: 0, grants_applied: 0, grants_beyond_owed: 0 }

    it('keeps the cents in every figure when the whole dollars do not add up to the cost', () => {
      // 3,490 + 0 + 1,311 would read 4,801: 3,489.50 and 1,310.50 both round up.
      draw({ ...base, cost: 4800, decided: 3489.5, family_share: 1310.5, posted: 1200.25 })
      expect(words()).toEqual([
        '$3,489.50 aid, decided',
        '$1,200.25 posted',
        '$0 grants applied',
        "$1,310.50 family's share",
        '$4,800 cost',
      ])
    })

    it('stays in whole dollars when they add up, whatever cents are underneath', () => {
      draw({ ...base, cost: 4800, decided: 864.72, family_share: 3935.28 })
      expect(words()).toEqual([
        '$865 aid, decided, nothing posted',
        '$0 grants applied',
        "$3,935 family's share",
        '$4,800 cost',
      ])
    })

    it('counts the excess its note names, and gives that note its cents too', () => {
      draw({
        ...base,
        cost: 100.2,
        decided: 100.6,
        aid_over_cost: 0.4,
        grants_beyond_owed: 0.3,
        family_share: 0,
      })
      expect(words()[0]).toBe('$100.60 aid, decided, nothing posted')
      expect(
        screen.getByText('aid is $0.40 over cost, so the share is shown as $0')
      ).toBeInTheDocument()
      expect(screen.getByText('+$0.30 in grants beyond what was owed')).toBeInTheDocument()
    })

    it('stays in whole dollars when the excess in its note makes them add up', () => {
      draw({ ...base, cost: 800, decided: 900.6, aid_over_cost: 100.6, family_share: 0 })
      expect(words()[0]).toBe('$901 aid, decided, nothing posted')
      expect(
        screen.getByText('aid is $101 over cost, so the share is shown as $0')
      ).toBeInTheDocument()
    })

    it('stays in whole dollars while the share is not there yet', () => {
      draw({ cost: 4800, decided: 3489.5, grants: 0 })
      expect(words()[0]).toBe('$3,490 aid, decided, nothing posted')
    })
  })

  describe('grants applied, and what went past the cost (Decision 38(b), OD-36 = B)', () => {
    it('grants beyond what is owed: the bar holds only the part the family owed, and a line names the rest', () => {
      draw({
        cost: 10000,
        decided: 8000,
        grants: 3000,
        grants_applied: 2000,
        grants_beyond_owed: 1000,
        family_share: 0,
      })
      expect(bar()).toEqual([
        ['decided', 8000],
        ['grants', 2000],
      ])
      expect(words()).toContain('$2,000 grants applied')
      expect(screen.queryByText('$3,000')).toBeNull()
      expect(screen.getByText('+$1,000 in grants beyond what was owed')).toBeInTheDocument()
    })

    it('says no such line at zero or null', () => {
      const { rerender } = draw(FULL)
      expect(screen.queryByText(/beyond what was owed|over cost/)).toBeNull()
      rerender(
        <HouseholdTotals
          totals={{ ...FULL, grants_beyond_owed: null, aid_over_cost: null }}
          uncovered={0}
          numberOf={numberOf}
        />
      )
      expect(screen.queryByText(/beyond what was owed|over cost/)).toBeNull()
    })

    it('names the aid over cost, and says whose share it hides when the family still owes some', () => {
      draw({
        cost: 4000,
        decided: 3100,
        grants: 0,
        grants_applied: 0,
        aid_over_cost: 300,
        family_share: 1200,
      })
      expect(
        screen.getByText(
          "aid is $300 over cost where it passes a request's cost, so those shares are shown as $0"
        )
      ).toBeInTheDocument()
    })

    it('never says a gap of "$0": one under 50 cents reads "less than $1"', () => {
      draw({
        cost: 864.72,
        decided: 865,
        grants: 0,
        grants_applied: 0,
        family_share: 0,
        aid_over_cost: 0.28,
        grants_beyond_owed: 0.28,
      })
      expect(
        screen.getByText('aid is less than $1 over cost, so the share is shown as $0')
      ).toBeInTheDocument()
      expect(screen.getByText('less than $1 in grants beyond what was owed')).toBeInTheDocument()
    })

    it('adds no line for a full-cost type’s extra (CS-5)', () => {
      draw({
        cost: 6800,
        decided: 1575,
        grants: 5300,
        grants_applied: 5300,
        grants_beyond_owed: 0,
        family_share: 0,
        award_extra: 75,
        award_extra_label: 'Full-cost type',
      })
      expect(screen.queryByText(/extra in the|beyond what was owed|over cost/)).toBeNull()
    })
  })
})
