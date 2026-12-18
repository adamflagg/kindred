import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { gridRow, roundOut } from '../requests/gridFixtures'
import { householdPage, householdRequest } from './householdFixtures'
import { RequestCard } from './RequestCard'

const VIEW = { year: 2027, asOf: { kind: 'live' } as const }
const TYPED = {
  key: 'full_cost_type',
  label: 'Full-cost type',
  kind: 'full_cost',
  extra_amount: 75,
  marked_by: 'registrar@example.com',
  marked_at: '2027-03-09T17:00:00Z',
  note: 'On the partner’s list',
  outside_grants: 5300,
  extra_in_award: 75,
  family_pays: 0,
} as const

function renderCard(over: Parameters<typeof gridRow>[0]) {
  render(
    <MemoryRouter>
      <RequestCard request={householdRequest(gridRow(over))} page={householdPage()} view={VIEW} />
    </MemoryRouter>
  )
}

describe('a request marked with an award type', () => {
  it('shows a chip with the type’s label, from data', () => {
    renderCard({ award_type: TYPED, cost: 6800 })
    expect(screen.getByTestId('award-type-chip')).toHaveTextContent('Full-cost type')
  })

  it('shows who marked it, when, and the note', () => {
    renderCard({ award_type: TYPED, cost: 6800 })
    expect(screen.getByTestId('award-type-receipt')).toHaveTextContent(
      'Marked Full-cost type by Registrar, Mar 9: “On the partner’s list”'
    )
  })

  it('breaks the money down: cost, the outside share, the extra, Round 1, and what the family pays', () => {
    renderCard({ award_type: TYPED, cost: 6800 })
    const lines = within(screen.getByTestId('award-type-breakdown'))
    expect(lines.getByText('Cost (Session 2)')).toBeInTheDocument()
    expect(lines.getByText('−$5,300')).toBeInTheDocument()
    expect(lines.getByText('+$75')).toBeInTheDocument()
    expect(lines.getByText(/The partner’s share/)).toBeInTheDocument()
    expect(lines.getByText(/Extra in the Full-cost type award/)).toBeInTheDocument()
    expect(lines.getByText('Family pays')).toBeInTheDocument()
    expect(lines.getByText('$0')).toBeInTheDocument()
  })

  it('says the partner’s share is not on file when held for it, and still shows the type’s real extra', () => {
    renderCard({
      award_type: { ...TYPED, outside_grants: 0, extra_in_award: 0, family_pays: null },
      cost: 6800,
      holds: [
        { code: 'full_cost_share_missing', severity: 'hold', message: 'The share is not on file' },
      ],
      rounds: [roundOut(1, 'held', { ask: 1800 })],
    })
    const lines = within(screen.getByTestId('award-type-breakdown'))
    expect(lines.getByText('not on file')).toBeInTheDocument()
    expect(lines.queryByText('−$0')).toBeNull()
    expect(lines.getByText('+$75')).toBeInTheDocument()
    expect(lines.getAllByText('—')).toHaveLength(2)
  })

  it('draws nothing on a request with no type', () => {
    renderCard({})
    expect(screen.queryByTestId('award-type-chip')).toBeNull()
    expect(screen.queryByTestId('award-type-breakdown')).toBeNull()
  })
})
