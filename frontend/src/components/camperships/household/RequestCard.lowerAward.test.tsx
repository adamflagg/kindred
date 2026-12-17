import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { gridRow, roundOut } from '../requests/gridFixtures'
import { householdPage, householdRequest } from './householdFixtures'
import { RequestCard } from './RequestCard'

const VIEW = { year: 2027, asOf: { kind: 'live' } as const }
const MESSAGE =
  'The posted award and outside grants are $500 over the cost. Lower the award by $500 in CampMinder; this clears after the next sync.'

function renderCard(over: Parameters<typeof gridRow>[0]) {
  render(
    <MemoryRouter>
      <RequestCard request={householdRequest(gridRow(over))} page={householdPage()} view={VIEW} />
    </MemoryRouter>
  )
}

describe('a posted award a later grant takes above the cost (owner ruling 2026-12-16)', () => {
  it("says on the request's card how much to lower the award by, in the server's words", () => {
    renderCard({
      rounds: [roundOut(1, 'posted', { decided: 5000, posted: 5000 })],
      todos: [{ code: 'lower_award', message: MESSAGE, amount: 500 }],
    })
    expect(screen.getByTestId('lower-award')).toHaveTextContent(MESSAGE)
  })

  it('draws nothing on a card with no such to-do', () => {
    renderCard({ rounds: [roundOut(1, 'posted', { decided: 5000, posted: 5000 })] })
    expect(screen.queryByTestId('lower-award')).toBeNull()
  })
})
