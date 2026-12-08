import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import type { Camper } from '../../types/app-types'
import { RETIRED_PILL_DARK } from '../camperships/kit/kitStyles'
import { HeroHeader } from './HeroHeader'

const camper = {
  id: '3000002:s1',
  name: 'Olivia Chen',
  first_name: 'Olivia',
  last_name: 'Chen',
  person_cm_id: 3000002,
  gender: 'F',
  grade: 5,
  age: 10.5,
  years_at_camp: 0,
} as unknown as Camper

function renderHero(retiredAt?: string) {
  return render(
    <MemoryRouter>
      <HeroHeader
        camper={camper}
        currentYear={2026}
        location={null}
        sessionShortName="S2"
        pronouns="she/her"
        journeyCounts={{ summers: 3, familyWeekends: 0, adultWeekends: 0 }}
        retiredAt={retiredAt}
      />
    </MemoryRouter>
  )
}

// PERSON-RETIRE (owner ruling OD-08 = a, "the mix"; mock retire-looks, camper detail B): the camper page marks a person
// CampMinder no longer returns under the name, and the CampMinder button, whose page no longer exists, becomes a plain
// "Not in CampMinder" label.
describe('HeroHeader for a person CampMinder no longer returns (OD-08)', () => {
  it('marks the person under the name, in the dark variant for the dark hero', () => {
    renderHero('2026-11-03 18:00:00.000Z')
    const mark = screen.getByTestId('retired-mark')
    expect(mark).toHaveTextContent('No longer in CampMinder since Nov 3, 2026')
    expect(mark.className).toBe(RETIRED_PILL_DARK)
  })

  it('replaces the CampMinder link with a plain "Not in CampMinder" label', () => {
    renderHero('2026-11-03 18:00:00.000Z')
    expect(screen.queryByRole('link', { name: /CampMinder/i })).toBeNull()
    expect(screen.getByText('Not in CampMinder').closest('a')).toBeNull()
  })

  it('leaves a live person as before: no mark, and the CampMinder link', () => {
    renderHero('')
    expect(screen.queryByTestId('retired-mark')).toBeNull()
    expect(screen.queryByText('Not in CampMinder')).toBeNull()
    expect(screen.getByRole('link', { name: /CampMinder/i })).toHaveAttribute(
      'href',
      expect.stringContaining('3000002')
    )
  })
})
