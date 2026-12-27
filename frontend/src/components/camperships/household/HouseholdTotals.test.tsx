import { render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { HouseholdTotals } from './HouseholdTotals'

const NOTES: Record<string, number> = { cost: 1, decided: 2, grants: 3, family_share: 4, posted: 5 }
const numberOf = (key: string) => NOTES[key] ?? null

describe('HouseholdTotals (D77; household-totals.html B2)', () => {
  it("shows cost − aid, decided − grants = family's share, then Posted with its states", () => {
    render(
      <HouseholdTotals
        totals={{
          cost: 13520,
          decided: 3220,
          grants: 1000,
          family_share: 9300,
          posted: 1800,
          states: [{ status: 'short', count: 1, gap: -210 }],
        }}
        numberOf={numberOf}
      />
    )
    for (const figure of ['$13,520', '$3,220', '$1,000', '$9,300', '$1,800']) {
      expect(screen.getByText(figure)).toBeInTheDocument()
    }
    expect(screen.getByText("family's share").nextSibling).toHaveTextContent('4')
    expect(screen.getByText('posted · 1 short $210')).toBeInTheDocument()
    // The equation is drawn, to the cent: 13,520 - 3,220 - 1,000 = 9,300.
    expect(screen.getAllByText('−')).toHaveLength(2)
    expect(screen.getByText('=')).toBeInTheDocument()
    expect(screen.queryByText('·')).toBeNull()
  })

  it('reads "—" for a figure not there yet, never "$0" (D74; Review Focus 5)', () => {
    render(
      <HouseholdTotals
        totals={{
          cost: null,
          decided: 1420,
          grants: null,
          family_share: null,
          posted: null,
          states: [],
        }}
        numberOf={() => null}
      />
    )
    expect(screen.getAllByText('—')).toHaveLength(4)
    expect(screen.queryByText('$0')).toBeNull()
  })

  it("draws no equation the figures don't satisfy: the share is floored per request (⚠ Decision 38's interim)", () => {
    // $10,000 − $8,000 − $3,000 is not $500: one request's grants and aid passed its cost.
    render(
      <HouseholdTotals
        totals={{
          cost: 10000,
          decided: 8000,
          grants: 3000,
          family_share: 500,
          posted: null,
          states: [],
        }}
        numberOf={() => null}
      />
    )
    expect(screen.queryByText('−')).toBeNull()
    expect(screen.queryByText('=')).toBeNull()
    expect(screen.getAllByText('·')).toHaveLength(3)
  })

  it('draws "·" and no equation while the share is not there yet (regression guard)', () => {
    render(
      <HouseholdTotals
        totals={{
          cost: 10000,
          decided: 8000,
          grants: 1000,
          family_share: null,
          posted: null,
          states: [],
        }}
        numberOf={() => null}
      />
    )
    expect(screen.queryByText('−')).toBeNull()
    expect(screen.queryByText('=')).toBeNull()
    expect(screen.getAllByText('·')).toHaveLength(3)
  })

  describe('a drawn sum always adds up as it reads (owner 2026-12-26)', () => {
    const base = { posted: null, states: [], grants_beyond_owed: 0 }
    /** Every figure of the band and the operators between them, in reading order. */
    const line = (container: HTMLElement) =>
      [...container.querySelectorAll('.font-display, .text-lg')].map((el) => el.textContent)

    it('keeps the cents in every figure when the whole dollars do not add up to the whole-dollar share', () => {
      // 4,800 - 3,490 - 0 would read "= $1,311": 3,489.50 and 1,310.50 both round up.
      const { container } = render(
        <HouseholdTotals
          totals={{
            ...base,
            cost: 4800,
            decided: 3489.5,
            grants: 0,
            family_share: 1310.5,
            posted: 1200.25,
          }}
          numberOf={() => null}
        />
      )
      expect(line(container)).toEqual([
        '$4,800',
        '−',
        '$3,489.50',
        '−',
        '$0',
        '=',
        '$1,310.50',
        '$1,200.25',
      ])
    })

    it('stays in whole dollars when they add up, whatever cents are underneath', () => {
      // 4,800 - 864.72 - 0 = 3,935.28 reads 4,800 - 865 - 0 = 3,935.
      const { container } = render(
        <HouseholdTotals
          totals={{
            ...base,
            cost: 4800,
            decided: 864.72,
            grants: 0,
            family_share: 3935.28,
            posted: 864.72,
          }}
          numberOf={() => null}
        />
      )
      expect(line(container)).toEqual(['$4,800', '−', '$865', '−', '$0', '=', '$3,935', '$865'])
    })

    it('counts the excess its note names, and gives that note its cents too', () => {
      // 100 - 101 + "less than $1" would not read as $0; 100.20 - 100.60 + 0.40 does.
      const { container } = render(
        <HouseholdTotals
          totals={{
            ...base,
            cost: 100.2,
            decided: 100.6,
            grants: 0,
            aid_over_cost: 0.4,
            grants_beyond_owed: 0.3,
            family_share: 0,
          }}
          numberOf={() => null}
        />
      )
      expect(line(container)).toEqual(['$100.20', '−', '$100.60', '−', '$0', '=', '$0', '—'])
      expect(
        screen.getByText('aid is $0.40 over cost, so the share is shown as $0')
      ).toBeInTheDocument()
      expect(screen.getByText('+$0.30 in grants beyond what was owed')).toBeInTheDocument()
    })

    it('stays in whole dollars when the excess in its note makes them add up', () => {
      // 800 - 901 + 101 = 0.
      const { container } = render(
        <HouseholdTotals
          totals={{
            ...base,
            cost: 800,
            decided: 900.6,
            grants: 0,
            aid_over_cost: 100.6,
            family_share: 0,
          }}
          numberOf={() => null}
        />
      )
      expect(line(container)).toEqual(['$800', '−', '$901', '−', '$0', '=', '$0', '—'])
      expect(
        screen.getByText('aid is $101 over cost, so the share is shown as $0')
      ).toBeInTheDocument()
    })

    it('stays in whole dollars side by side, where no sum is drawn', () => {
      const { container } = render(
        <HouseholdTotals
          totals={{ ...base, cost: 4800, decided: 3489.5, grants: 0, family_share: null }}
          numberOf={() => null}
        />
      )
      expect(line(container)).toEqual(['$4,800', '·', '$3,490', '·', '$0', '·', '—', '—'])
    })
  })

  describe('grants applied (Decision 38(b), #2941)', () => {
    const base = { posted: null, states: [] }

    it('labels the third figure "grants applied" and draws the equation when it adds up to the cent (a floored share)', () => {
      // 10,000 - 8,000 - 2,000 = 0: grants beyond what was owed are not in grants_applied.
      render(
        <HouseholdTotals
          totals={{
            ...base,
            cost: 10000,
            decided: 8000,
            grants: 3000,
            grants_applied: 2000,
            grants_beyond_owed: 1000,
            family_share: 0,
          }}
          numberOf={numberOf}
        />
      )
      expect(screen.getByText('grants applied')).toBeInTheDocument()
      expect(screen.queryByText('grants')).toBeNull()
      expect(screen.getByText('$2,000')).toBeInTheDocument()
      expect(screen.queryByText('$3,000')).toBeNull()
      expect(screen.getAllByText('−')).toHaveLength(2)
      expect(screen.getByText('=')).toBeInTheDocument()
      expect(screen.queryByText('·')).toBeNull()
      expect(screen.getByText('grants applied').nextSibling).toHaveTextContent('3')
    })

    it('keeps "·" when grants_applied is present but the figures do not add up (one request aid alone passes its cost)', () => {
      // A shape the server makes: request A costs 5,000 with 6,000 aid (its share floors at 0);
      // request B costs 5,000 with 2,000 aid and 2,000 grants. 10,000 − 8,000 − 2,000 is 0, not 1,000.
      render(
        <HouseholdTotals
          totals={{
            ...base,
            cost: 10000,
            decided: 8000,
            grants: 2000,
            grants_applied: 2000,
            grants_beyond_owed: 0,
            family_share: 1000,
          }}
          numberOf={numberOf}
        />
      )
      expect(screen.getByText('grants applied')).toBeInTheDocument()
      expect(screen.queryByText('−')).toBeNull()
      expect(screen.queryByText('=')).toBeNull()
      expect(screen.getAllByText('·')).toHaveLength(3)
    })

    it('OD-36 = B: names the excess and keeps the equation when aid alone passes cost, and the share stays $0', () => {
      // cost 800 - aid 900 - grants applied 0 = -100, floored to 0: the note carries the 100.
      render(
        <HouseholdTotals
          totals={{
            ...base,
            cost: 800,
            decided: 900,
            grants: 0,
            grants_applied: 0,
            grants_beyond_owed: 0,
            aid_over_cost: 100,
            family_share: 0,
          }}
          numberOf={numberOf}
        />
      )
      expect(
        screen.getByText('aid is $100 over cost, so the share is shown as $0')
      ).toBeInTheDocument()
      expect(screen.getAllByText('−')).toHaveLength(2)
      expect(screen.getByText('=')).toBeInTheDocument()
      expect(screen.queryByText('·')).toBeNull()
    })

    it('says "on a request" when the household still owes a share from its other requests', () => {
      render(
        <HouseholdTotals
          totals={{
            ...base,
            cost: 4000,
            decided: 3100,
            grants: 0,
            grants_applied: 0,
            aid_over_cost: 300,
            family_share: 1200,
          }}
          numberOf={numberOf}
        />
      )
      expect(
        screen.getByText(
          "aid is $300 over cost where it passes a request's cost, so those shares are shown as $0"
        )
      ).toBeInTheDocument()
      expect(screen.getAllByText('−')).toHaveLength(2)
    })

    it('shows no over-cost note at zero or null', () => {
      const t = {
        ...base,
        cost: 800,
        decided: 300,
        grants: 0,
        grants_applied: 0,
        family_share: 500,
      }
      const { rerender } = render(
        <HouseholdTotals totals={{ ...t, aid_over_cost: 0 }} numberOf={numberOf} />
      )
      expect(screen.queryByText(/over cost/)).toBeNull()
      rerender(<HouseholdTotals totals={{ ...t, aid_over_cost: null }} numberOf={numberOf} />)
      expect(screen.queryByText(/over cost/)).toBeNull()
    })

    it('adds no line to the band for a full-cost type’s extra, and keeps the side-by-side figures (CS-5)', () => {
      // The extra shows in the request card's own breakdown; the band stays main's height and separators.
      render(
        <HouseholdTotals
          totals={{
            ...base,
            cost: 6800,
            decided: 1575,
            grants: 5300,
            grants_applied: 5300,
            grants_beyond_owed: 0,
            family_share: 0,
            award_extra: 75,
            award_extra_label: 'Full-cost type',
          }}
          numberOf={numberOf}
        />
      )
      expect(screen.queryByText(/extra in the/)).toBeNull()
      expect(screen.queryByText(/beyond what was owed/)).toBeNull()
      expect(screen.queryByText('=')).toBeNull()
      expect(screen.getAllByText('·')).toHaveLength(3)
    })

    it('never says a gap of "$0": one under 50 cents reads "less than $1"', () => {
      const totals = { ...base, cost: 864.72, decided: 865, grants: 0, grants_applied: 0 }
      render(
        <HouseholdTotals
          totals={{ ...totals, family_share: 0, aid_over_cost: 0.28, grants_beyond_owed: 0.28 }}
          numberOf={numberOf}
        />
      )
      expect(
        screen.getByText('aid is less than $1 over cost, so the share is shown as $0')
      ).toBeInTheDocument()
      expect(screen.getByText('less than $1 in grants beyond what was owed')).toBeInTheDocument()
    })

    it('says "+$X in grants beyond what was owed" only when it is above zero', () => {
      const totals = {
        ...base,
        cost: 10000,
        decided: 8000,
        grants: 3000,
        grants_applied: 2000,
        family_share: 0,
      }
      const { rerender } = render(
        <HouseholdTotals totals={{ ...totals, grants_beyond_owed: 1000 }} numberOf={numberOf} />
      )
      expect(screen.getByText('+$1,000 in grants beyond what was owed')).toBeInTheDocument()
      rerender(
        <HouseholdTotals totals={{ ...totals, grants_beyond_owed: 0 }} numberOf={numberOf} />
      )
      expect(screen.queryByText(/beyond what was owed/)).toBeNull()
      rerender(
        <HouseholdTotals totals={{ ...totals, grants_beyond_owed: null }} numberOf={numberOf} />
      )
      expect(screen.queryByText(/beyond what was owed/)).toBeNull()
    })

    it('reads "aid, decided so far" while some request is undecided, else "aid, decided"', () => {
      const totals = {
        ...base,
        cost: 10000,
        decided: 4000,
        grants: 1000,
        grants_applied: 1000,
        family_share: 5000,
      }
      const { rerender } = render(
        <HouseholdTotals totals={{ ...totals, decided_partial: true }} numberOf={numberOf} />
      )
      expect(screen.getByText('aid, decided so far')).toBeInTheDocument()
      rerender(
        <HouseholdTotals totals={{ ...totals, decided_partial: false }} numberOf={numberOf} />
      )
      expect(screen.getByText('aid, decided')).toBeInTheDocument()
      expect(screen.queryByText('aid, decided so far')).toBeNull()
    })

    it('leaves the interim untouched when the fields are absent or null (older server)', () => {
      render(
        <HouseholdTotals
          totals={{
            ...base,
            cost: 10000,
            decided: 8000,
            grants: 3000,
            grants_applied: null,
            family_share: 500,
          }}
          numberOf={numberOf}
        />
      )
      expect(screen.getByText('grants')).toBeInTheDocument()
      expect(screen.queryByText('grants applied')).toBeNull()
      expect(screen.getByText('$3,000')).toBeInTheDocument()
      expect(screen.getAllByText('·')).toHaveLength(3)
    })
  })
})
