// Capture proof for family `chip` (03c, commit A): raw Camperships household chips (round pills, receipt line tags).
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, it } from 'vitest'

import { DecisionPanel } from '../../components/camperships/household/DecisionPanel'
import {
  householdRequest,
  receiptOut,
} from '../../components/camperships/household/householdFixtures'
import { roundLines } from '../../components/camperships/household/householdModel'
import {
  ReceiptDetailsButton,
  ReceiptVersions,
} from '../../components/camperships/household/ReceiptVersions'
import { useReceiptDetails } from '../../components/camperships/household/useReceiptDetails'
import { TRACE_CAPPED_BY_ASK, traceStep } from '../../components/camperships/fixtures/aidFixtures'
import { gridRow, roundOut, ROW_EMMA } from '../../components/camperships/requests/gridFixtures'
import type { ApiAidHouseholdRequest } from '../../types/api-types'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

const VIEW = { year: 2027, asOf: { kind: 'live' } as const }

const R2 = {
  ...receiptOut(1, { kind: 'locked', rules_version: 1, locked_on: '2027-04-22' }),
  trace: [...TRACE_CAPPED_BY_ASK],
}
const WITH_ROUND_2 = [
  ...TRACE_CAPPED_BY_ASK.filter((s) => s.key !== 'total'),
  traceStep('r2', 'Round 2 award', '600.00', { appeal: '600.00', cap: '900.00' }, 'appeal'),
  traceStep('total', 'Total award', '2100.00', { r1: '1500.00', r2: '600.00' }),
]

function Card({ request }: { request: ApiAidHouseholdRequest }) {
  const details = useReceiptDetails(request)
  return (
    <MemoryRouter>
      <ReceiptDetailsButton request={request} open={details.open} onToggle={details.toggle} />
      <ReceiptVersions request={request} view={VIEW} open={details.open} />
    </MemoryRouter>
  )
}

describe('chip capture 03c: Camperships household', () => {
  it('components/camperships/household/DecisionPanel.tsx:128 every round state tone', () => {
    const lines = roundLines(
      householdRequest(
        gridRow({
          rounds: [
            roundOut(1, 'posted', { decided: 1420, posted: 1420, posted_on: '2027-03-09' }),
            roundOut(2, 'needs_offer', { decided: 780 }),
            roundOut(3, 'pending_approval', { pending_approval: 450 }),
          ],
        })
      )
    )
    const held = roundLines(
      householdRequest(gridRow({ rounds: [roundOut(1, 'held'), roundOut(2, 'not_decided')] }))
    )
    const { container } = render(
      <div>
        <DecisionPanel lines={lines} total={800} />
        <DecisionPanel lines={held} total={800} />
      </div>
    )
    expectFixture('chip', 'decision-panel-round-tones', normalisedHtml(container))
  })

  it('components/camperships/household/ReceiptVersions.tsx:99 new line tag', async () => {
    const live = {
      ...receiptOut(2, { rules_version: 2 }),
      trace: WITH_ROUND_2,
    }
    const { container } = render(
      <Card request={householdRequest(ROW_EMMA, { receipts: [R2, live] })} />
    )
    await userEvent.click(screen.getByRole('button', { name: 'Show Details' }))
    expectFixture('chip', 'receipt-versions-new-tag', normalisedHtml(container))
  })

  it('components/camperships/household/ReceiptVersions.tsx:102 gone line tag', async () => {
    const earlier = {
      ...receiptOut(1, { kind: 'locked', rules_version: 1, locked_on: '2027-04-22' }),
      trace: WITH_ROUND_2,
    }
    const live = { ...receiptOut(2, { rules_version: 2 }), trace: [...TRACE_CAPPED_BY_ASK] }
    const { container } = render(
      <Card request={householdRequest(ROW_EMMA, { receipts: [earlier, live] })} />
    )
    await userEvent.click(screen.getByRole('button', { name: 'Show Details' }))
    expectFixture('chip', 'receipt-versions-gone-tag', normalisedHtml(container))
  })
})
