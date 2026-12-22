import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { gridRow, roundOut } from '../requests/gridFixtures'
import { householdPage, householdRequest } from './householdFixtures'
import { RequestCard } from './RequestCard'

const VIEW = { year: 2027, asOf: { kind: 'live' } as const }
const MESSAGE =
  'Refund Full-cost program by Oct 30, 2027: Emma Johnson is cancelled or withdrawn from Session 2 in CampMinder, and Full-cost program paid $1,500 for it. Once it is refunded, reverse that line in CampMinder; this clears after the next sync.'

function renderCard(over: Parameters<typeof gridRow>[0]) {
  render(
    <MemoryRouter>
      <RequestCard request={householdRequest(gridRow(over))} page={householdPage()} view={VIEW} />
    </MemoryRouter>
  )
}

describe("a full-cost partner's grant on a camper who cancelled (owner ruling 2026-12-21)", () => {
  it("says on the request's card to refund the partner, in the server's words", () => {
    renderCard({
      rounds: [roundOut(1, 'posted', { decided: 575, posted: 575 })],
      todos: [{ code: 'refund_grant', message: MESSAGE, amount: 1500 }],
    })
    expect(screen.getByTestId('refund-grant')).toHaveTextContent(MESSAGE)
  })

  it('draws no note for a to-do it does not know, whatever its code', () => {
    renderCard({ todos: [{ code: 'constructor', message: 'Check the new thing', amount: null }] })
    expect(screen.queryByText('Check the new thing')).toBeNull()
  })

  it('draws nothing on a card with no such to-do', () => {
    renderCard({ rounds: [roundOut(1, 'posted', { decided: 575, posted: 575 })] })
    expect(screen.queryByTestId('refund-grant')).toBeNull()
  })
})
