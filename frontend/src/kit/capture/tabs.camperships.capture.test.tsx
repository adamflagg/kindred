// Commit A for plan 01, Camperships group: the aid tab nav, the household tabs and the receipt version switcher,
// pinned on the unmigrated code. Fixtures follow the call sites' own tests.
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { aidSection } from '../../config/aidNav'
import { AidTabNav } from '../../components/camperships/shell/AidTabNav'
import { TRACE_CAPPED_BY_ASK, traceStep } from '../../components/camperships/fixtures/aidFixtures'
import {
  householdRequest,
  receiptOut,
} from '../../components/camperships/household/householdFixtures'
import { HouseholdTabs } from '../../components/camperships/household/HouseholdTabs'
import {
  ReceiptDetailsButton,
  ReceiptVersions,
} from '../../components/camperships/household/ReceiptVersions'
import { PLAIN_PAGE } from '../../components/camperships/household/sectionsFixtures'
import { useReceiptDetails } from '../../components/camperships/household/useReceiptDetails'
import { LeadLine, type LeadState } from '../../components/camperships/season/rules/LeadLine'
import { ROW_EMMA } from '../../components/camperships/requests/gridFixtures'
import type { ApiAidHouseholdRequest } from '../../types/api-types'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../utils/csvExport', async (importActual) => ({
  ...(await importActual<typeof import('../../utils/csvExport')>()),
  downloadCsv: vi.fn(),
}))

const season = aidSection('season')

describe('plan 01 capture: Camperships tabs and switches', () => {
  it('page-tabs: AidTabNav live, then past with a right slot and a count', () => {
    const live = render(
      <MemoryRouter initialEntries={['/aid/season/rules']}>
        <AidTabNav
          section={season}
          tabs={season.tabs}
          view={{ year: 2027, asOf: { kind: 'live' } }}
        />
      </MemoryRouter>
    )
    expectFixture(
      'page-tabs',
      'aid-tab-nav-live',
      normalisedOuterHtml(live.container.querySelector('nav')!)
    )
    live.unmount()
    const past = render(
      <MemoryRouter initialEntries={['/aid/season/rules?year=2027&as_of=2026-04-01']}>
        <AidTabNav
          section={season}
          tabs={season.tabs}
          view={{ year: 2027, asOf: { kind: 'past', date: '2026-04-01', axis: 'campminder' } }}
          right={<button type="button">Approve…</button>}
          counts={{ [season.tabs[0]!.slug]: 2 }}
        />
      </MemoryRouter>
    )
    expectFixture(
      'page-tabs',
      'aid-tab-nav-past-right-counts',
      normalisedOuterHtml(past.container.querySelector('nav')!)
    )
  })

  it('page-tabs: HouseholdTabs closed, then Grants open', () => {
    const rowOf = () => document.querySelector('section#income > div')!
    const closed = render(<HouseholdTabs page={PLAIN_PAGE} programNames={{}} hash="" />)
    expectFixture('page-tabs', 'household-tabs-closed', normalisedOuterHtml(rowOf()))
    closed.unmount()
    const open = render(<HouseholdTabs page={PLAIN_PAGE} programNames={{}} hash="#grants" />)
    expectFixture('page-tabs', 'household-tabs-grants-open', normalisedOuterHtml(rowOf()))
    open.unmount()
  })

  it('switch: ReceiptVersions with three versions, opened', async () => {
    const R1 = receiptOut(1, {
      kind: 'locked',
      rules_version: 1,
      locked_on: '2027-03-09',
      lock_source: 'tick',
      ticked_by_name: 'Test User',
    })
    const R2 = {
      ...receiptOut(2, { kind: 'locked', rules_version: 2, locked_on: '2027-04-22' }),
      trace: TRACE_CAPPED_BY_ASK.map((s) =>
        s.key === 'adjusted_income' ? { ...s, value: '90000.00' } : s
      ),
    }
    const LIVE = {
      ...receiptOut(3, { rules_version: 3 }),
      trace: [
        ...R2.trace.filter((s) => s.key !== 'total'),
        traceStep('r2', 'Round 2 award', '600.00', { appeal: '600.00', cap: '900.00' }, 'appeal'),
        traceStep('total', 'Total award', '2100.00', { r1: '1500.00', r2: '600.00' }),
      ],
    }
    function Card({ request }: { request: ApiAidHouseholdRequest }) {
      const details = useReceiptDetails(request)
      return (
        <MemoryRouter>
          <ReceiptDetailsButton request={request} open={details.open} onToggle={details.toggle} />
          <ReceiptVersions
            request={request}
            view={{ year: 2027, asOf: { kind: 'live' } }}
            open={details.open}
          />
        </MemoryRouter>
      )
    }
    const request = householdRequest(ROW_EMMA, { receipts: [R1, R2, LIVE] })
    render(<Card request={request} />)
    await userEvent.click(screen.getByRole('button', { name: 'Show Details' }))
    const first = document.querySelector('button[aria-pressed]')!
    expect(first).not.toBeNull()
    expectFixture('switch', 'receipt-versions', normalisedOuterHtml(first.parentElement!))
  })

  it('switch: LeadLine finance switch (links), held (spans) and none in effect', () => {
    const finance = (hold: 'edit' | null): LeadState => ({
      kind: 'finance',
      show: 'draft',
      draftVersion: 4,
      approvedVersion: 3,
      hold,
      draftHref: '/d',
      approvedHref: '/a',
    })
    for (const [name, state] of [
      ['lead-switch-links', finance(null)],
      ['lead-switch-held', finance('edit')],
      ['lead-switch-none', { kind: 'none' } as LeadState],
    ] as const) {
      const view = render(
        <MemoryRouter>
          <LeadLine state={state} onAll={vi.fn()} />
        </MemoryRouter>
      )
      const well = screen.getByTestId('lead-switch')
      expectFixture('switch', `aid-${name}`, normalisedOuterHtml(well))
      view.unmount()
    }
  })
})
