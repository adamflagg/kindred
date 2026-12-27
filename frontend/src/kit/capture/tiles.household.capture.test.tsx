// Kit capture 02a (tiles): the household band figures and their operators, drawn (figures add up) and
// side by side (they do not). Fixtures generated on the unmigrated code (commit A).
import { render } from '@testing-library/react'
import { describe, it } from 'vitest'

import { HouseholdTotals } from '../../components/camperships/household/HouseholdTotals'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const NOTES: Record<string, number> = { cost: 1, decided: 2, grants: 3, family_share: 4, posted: 5 }
const numberOf = (key: string) => NOTES[key] ?? null

function band(totals: Parameters<typeof HouseholdTotals>[0]['totals']): string {
  const { container } = render(<HouseholdTotals totals={totals} numberOf={numberOf} />)
  const root = container.firstElementChild
  if (!root) throw new Error('household totals not rendered')
  return normalisedOuterHtml(root)
}

describe('household totals band capture', () => {
  it('band-household', () => {
    expectFixture(
      'tile',
      'band-household',
      band({
        cost: 13520,
        decided: 3220,
        grants: 1000,
        family_share: 9300,
        posted: 1800,
        states: [{ status: 'short', count: 1, gap: -210 }],
      })
    )
  })

  it('band-household-side-by-side', () => {
    expectFixture(
      'tile',
      'band-household-side-by-side',
      band({
        cost: 13520,
        decided: null,
        grants: 1000,
        family_share: null,
        posted: 0,
        states: [],
      })
    )
  })
})
