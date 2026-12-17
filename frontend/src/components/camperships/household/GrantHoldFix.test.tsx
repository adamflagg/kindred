/** CS-30: the grant-before-offer hold's banner names where the grant is attached. */
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { GrantHoldFix } from './GrantHoldFix'
import { householdPage } from './householdFixtures'

const VIEW = { year: 2027, asOf: { kind: 'live' } as const }
const PAGE = householdPage()
const [PLACED] = PAGE.grants
const ON_NO_ONE = {
  ...PLACED!,
  person_cm_id: 0,
  camper_basis: 'none' as const,
  counts: false,
  requests: [],
}

function renderFix(grants: typeof PAGE.grants) {
  return render(
    <MemoryRouter>
      <GrantHoldFix page={{ ...PAGE, grants }} view={VIEW} />
    </MemoryRouter>
  )
}

describe('GrantHoldFix', () => {
  it('offers Place on a Camper on the Grants tab for an outside line on no one', () => {
    renderFix([PLACED!, ON_NO_ONE])
    expect(screen.getByRole('link', { name: 'Place on a Camper ↓' })).toHaveAttribute(
      'href',
      '#grants'
    )
    expect(screen.queryByRole('link', { name: /To Place/ })).toBeNull()
  })

  it("links the family's To place for the camp's match no request takes", () => {
    renderFix([PLACED!])
    const link = screen.getByRole('link', { name: 'Place It in Money › To Place ›' })
    expect(link.getAttribute('href')).toContain('/aid/money/to-place')
    expect(link.getAttribute('href')).toContain(`household=${String(PAGE.household_cm_id)}`)
  })
})
