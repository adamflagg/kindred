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
  holds_offer: true,
}

function renderFix(grants: typeof PAGE.grants, causes: ReadonlyArray<'outside' | 'match'>) {
  return render(
    <MemoryRouter>
      <GrantHoldFix page={{ ...PAGE, grants }} causes={causes} view={VIEW} />
    </MemoryRouter>
  )
}

describe('GrantHoldFix', () => {
  it('offers Place on a Camper on the Grants tab for an outside line on no one', () => {
    renderFix([PLACED!, ON_NO_ONE], ['outside'])
    expect(screen.getByRole('link', { name: 'Place on a Camper ↓' })).toHaveAttribute(
      'href',
      '#grants'
    )
    expect(screen.queryByRole('link', { name: /To Place/ })).toBeNull()
  })

  it("links the family's To place for the camp's match no request takes", () => {
    renderFix([PLACED!], ['match'])
    const link = screen.getByRole('link', { name: 'Place It in Money › To Place ›' })
    expect(link.getAttribute('href')).toContain('/aid/money/to-place')
    expect(link.getAttribute('href')).toContain(`household=${String(PAGE.household_cm_id)}`)
  })

  it('names the match line even when an outside line on the page also needs a camper', () => {
    renderFix([ON_NO_ONE], ['match'])
    expect(screen.queryByRole('link', { name: 'Place on a Camper ↓' })).toBeNull()
    expect(screen.getByRole('link', { name: 'Place It in Money › To Place ›' })).toBeInTheDocument()
  })

  it("sends an outside line this page can't show to To place for every family, never this family's", () => {
    renderFix([PLACED!], ['outside'])
    const link = screen.getByRole('link', { name: 'Place It in Money › To Place ›' })
    expect(link.getAttribute('href')).toContain('/aid/money/to-place')
    expect(link.getAttribute('href')).not.toContain('household=')
  })
})
