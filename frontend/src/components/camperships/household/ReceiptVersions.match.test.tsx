import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it } from 'vitest'

import { TRACE_CAPPED_BY_ASK, traceStep } from '../fixtures/aidFixtures'
import { gridRow, roundOut } from '../requests/gridFixtures'
import { householdRequest, receiptOut } from './householdFixtures'
import { ReceiptDetailsButton, ReceiptVersions } from './ReceiptVersions'
import { useReceiptDetails } from './useReceiptDetails'
import type { ApiAidHouseholdRequest } from '../../../types/api-types'

const VIEW = { year: 2027, asOf: { kind: 'live' } as const }

const WITH_MATCH = {
  ...receiptOut(1),
  trace: [
    ...TRACE_CAPPED_BY_ASK.slice(0, -1),
    traceStep('r1_match', 'Match', '500.00'),
    traceStep('total', 'Total award', '2000.00', { r1: '1500.00', r1_match: '500.00' }),
  ],
}

function Card({ request }: { request: ApiAidHouseholdRequest }) {
  const details = useReceiptDetails(request)
  return (
    <MemoryRouter>
      <ReceiptDetailsButton request={request} open={details.open} onToggle={details.toggle} />
      <ReceiptVersions request={request} view={VIEW} open={details.open} />
    </MemoryRouter>
  )
}

describe('the receipt names the match fund', () => {
  it('says how the match line was worked out, with the fund the page names', async () => {
    const row = gridRow({
      rounds: [
        roundOut(1, 'needs_offer', {
          decided: 2000,
          match: 500,
          match_fund_name: 'Riverbend Match',
        }),
      ],
    })
    render(<Card request={householdRequest(row, { receipts: [WITH_MATCH] })} />)
    await userEvent.click(screen.getByRole('button', { name: 'Show Details' }))
    await userEvent.click(
      screen.getByText('Match', { selector: 'span' }).closest('button') as HTMLElement
    )
    expect(screen.getByText("the camp's match Riverbend Match")).toBeInTheDocument()
  })
})
