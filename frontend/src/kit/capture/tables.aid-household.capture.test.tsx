// Commit A for plan 04 (tables, Camperships household and money): the share table, the decision
// panel, the household sections' answer and grant tables, and the apart table.
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it } from 'vitest'

import { DecisionPanel } from '../../components/camperships/household/DecisionPanel'
import {
  householdPage,
  householdRequest,
  SPLIT_PAGE,
} from '../../components/camperships/household/householdFixtures'
import { roundLines } from '../../components/camperships/household/householdModel'
import {
  GrantsPostingsPanel,
  IncomePanel,
} from '../../components/camperships/household/HouseholdSections'
import { RequestCard } from '../../components/camperships/household/RequestCard'
import {
  FLAGGED_PAGE,
  GROSS_CONFLICT,
  income,
  plainAnswers,
} from '../../components/camperships/household/sectionsFixtures'
import { ApartTable } from '../../components/camperships/money/ApartTable'
import { gridRow, ROW_EMMA, roundOut } from '../../components/camperships/requests/gridFixtures'
import type { ApiAidAnswer } from '../../types/api-types'
import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'

const VIEW = { year: 2027, asOf: { kind: 'live' } as const }

const ownAnswer = (field: string, value: string): ApiAidAnswer => ({
  field,
  synced: value,
  effective: value,
  corrected: false,
  changed_since_correction: false,
  history: [],
})

const MIA = gridRow({
  request_id: 'reqmia000000001',
  person_cm_id: 1000003,
  camper_name: 'Mia Johnson',
  program_key: 'adult_weekend',
  session_name: "Women's Weekend",
})

const TWO_FORMS = householdPage({
  requests: [
    householdRequest(ROW_EMMA),
    householdRequest(MIA, {
      answers_source: 'google_form',
      own_answers: [
        ownAnswer('total_gross_income', '104000.00'),
        ownAnswer('expected_gross_income', '100000.00'),
        ownAnswer('total_medical_expenses', '3200.00'),
        ownAnswer('non_retirement_savings', '40000.00'),
        ownAnswer('total_rent', '26400.00'),
      ],
      form_submitted_at: '2026-11-05T17:00:00Z',
    }),
  ],
})

describe('Camperships household tables', () => {
  it('aid-request-card-share', () => {
    const { container } = render(
      <MemoryRouter>
        <RequestCard request={SPLIT_PAGE.requests[0]!} page={SPLIT_PAGE} view={VIEW} />
      </MemoryRouter>
    )
    expectFixture(
      'table',
      'aid-request-card-share',
      tablesOf(container, '[aria-label="Payer shares"]')
    )
  })

  it('aid-decision-panel', () => {
    const request = householdRequest(
      gridRow({
        total_decided: 800,
        total_posted: 800,
        rounds: [
          roundOut(1, 'posted', {
            decided: 800,
            posted: 800,
            posted_on: '2027-03-09',
            late_match: { amount: 500, status: 'needs_offer', fund_name: 'Riverbend Match' },
          }),
          roundOut(2, 'needs_offer', {
            decided: 300,
            match: 100,
            match_fund_name: 'Riverbend Match',
          }),
        ],
      })
    )
    const { container } = render(<DecisionPanel lines={roundLines(request)} total={1300} />)
    expectFixture('table', 'aid-decision-panel', tablesOf(container))
  })

  it('aid-household-sections', () => {
    const corrected = householdPage({
      incomes: [
        income({
          answers: plainAnswers().map((a) =>
            a.field === 'total_gross_income' ? { ...a, effective: '87000.00', corrected: true } : a
          ),
          flags: [
            {
              ...GROSS_CONFLICT,
              detail: { ...GROSS_CONFLICT.detail, resolved_by_correction: true },
            },
          ],
        }),
      ],
    })
    const flagged = render(<IncomePanel page={FLAGGED_PAGE} />)
    const flaggedHtml = tablesOf(flagged.container)
    flagged.unmount()
    const settled = render(<IncomePanel page={corrected} />)
    const settledHtml = tablesOf(settled.container)
    settled.unmount()
    const grants = render(<GrantsPostingsPanel page={householdPage()} programNames={{}} />)
    const grantsHtml = tablesOf(grants.container)
    expectFixture(
      'table',
      'aid-household-sections',
      [flaggedHtml, settledHtml, grantsHtml].join('\n\n')
    )
  })

  it('aid-household-sections-own', () => {
    const { container } = render(
      <IncomePanel
        page={TWO_FORMS}
        programs={{ summer: 'At Camp', adult_weekend: 'Adult Weekends' }}
      />
    )
    expectFixture('table', 'aid-household-sections-own', tablesOf(container))
  })

  it('aid-apart-table', () => {
    const { container } = render(
      <ApartTable
        rows={[
          { id: 'a', family: 'Johnson', amount: 450 },
          { id: 'b', family: 'Garcia', amount: 120 },
        ]}
        rowKey={(r) => r.id}
        columns={[
          { key: 'family', header: 'Family', width: 196, render: (r) => r.family },
          {
            key: 'amount',
            header: 'Amount',
            align: 'right',
            render: (r) => `$${String(r.amount)}`,
          },
        ]}
        detail={(r) => (r.id === 'b' ? 'Reopen editor' : null)}
      />
    )
    expectFixture('table', 'aid-apart-table', tablesOf(container, 'table', 1))
  })
})
