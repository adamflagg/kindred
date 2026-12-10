import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { gridRow, roundOut } from '../requests/gridFixtures'
import { householdPage, householdRequest } from './householdFixtures'
import { RequestCard } from './RequestCard'

const VIEW = { year: 2027, asOf: { kind: 'live' } as const }

function renderCard(over: Parameters<typeof gridRow>[0]) {
  render(
    <MemoryRouter>
      <RequestCard request={householdRequest(gridRow(over))} page={householdPage()} view={VIEW} />
    </MemoryRouter>
  )
}

describe('a camper with an outside grant and the match', () => {
  it('flags the household card, and says which one is priced', () => {
    renderCard({ ohc_both: true })
    expect(screen.getByTestId('ohc-both')).toHaveTextContent(
      'An outside grant and the match are both on this camper. The match is priced; the grant is not taken off this award.'
    )
  })

  it('draws nothing on a card with only one', () => {
    renderCard({ ohc_both: false })
    expect(screen.queryByTestId('ohc-both')).toBeNull()
  })
})

describe('a match recorded on a held Round 1', () => {
  it('says it is recorded and waits for the hold, since a held round prices none', () => {
    renderCard({
      rounds: [
        roundOut(1, 'held', { match_recorded: 500, match_recorded_fund_name: 'Riverbend Match' }),
      ],
    })
    expect(screen.getByTestId('match-held')).toHaveTextContent(
      'A match of $500 from Riverbend Match is recorded. It is offered with Round 1, once the hold is lifted.'
    )
  })

  it('draws nothing on a held Round 1 with no match', () => {
    renderCard({ rounds: [roundOut(1, 'held')] })
    expect(screen.queryByTestId('match-held')).toBeNull()
  })
})

describe('a late match beside an outside grant Round 1 already took off', () => {
  it('says the grant is in Round 1’s lock, so staff check which to reverse', () => {
    renderCard({ ohc_both: true, ohc_grant_in_lock: true })
    expect(screen.getByTestId('ohc-both')).toHaveTextContent(
      'An outside grant and the match are both on this camper. Round 1 was posted with the grant taken off, before the match was recorded: reverse one of the two.'
    )
  })
})
