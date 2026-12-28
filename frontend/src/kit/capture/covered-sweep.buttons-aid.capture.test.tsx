// Kit capture 12d1, commit A (aid): the button faces Camperships draws with raw classes today, pinned on the
// UNMIGRATED code. The same fixtures must still pass after the call sites move onto BUTTON_LOOK keys.
// Data follows the fixtures each component's own test uses; fictional throughout.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi, type MockInstance } from 'vitest'

import { FUNDS_2027, LINES } from '../../components/camperships/money/fundsFixtures'
import { RULES_2027 } from '../../components/camperships/money/ledgerFixtures'
import { FundersTab } from '../../components/camperships/money/FundersTab'
import { FUNDING_SOURCES_2027 } from '../../components/camperships/money/registryFixtures'
import { StatusSlot } from '../../components/camperships/requests/StatusSlot'
import { RULES_DOCUMENT } from '../../components/camperships/season/rules/rulesFixtures'
import {
  type RulesNames,
  type StatusWords,
} from '../../components/camperships/season/rules/rulesModel'
import { SectionCardHead } from '../../components/camperships/season/rules/SectionCard'
import { TierGridCard } from '../../components/camperships/season/rules/TierGridCard'
import { bandsOf } from '../../components/camperships/season/rules/tierGrid'
import { results } from '../../components/camperships/season/scenarios/scenarioFixtures'
import { SpendTable } from '../../components/camperships/season/scenarios/SpendTable'
import type { ApiAidRulesDocument, ApiAidValidationIssue } from '../../types/api-types'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: (p: string) =>
      [
        'financial_aid.view',
        'financial_aid.casework',
        'financial_aid.rules',
        'financial_aid.grantors',
      ].includes(p),
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2027,
  useConfiguredYear: () => 2027,
}))
vi.mock('../../config/branding', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../config/branding')>()),
  getCampNameShort: () => 'Camp Alder',
}))
vi.mock('../../components/camperships/shell/AidDefinitionNotes', () => ({
  AidDefinitionNotes: ({ surface }: { surface: string }) => <p>{`Notes for ${surface}`}</p>,
}))

const BASE = '/api/financial-aid'
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
let fetchSpy: MockInstance<typeof fetch>

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((url) => {
    const path = String(url)
    if (path.startsWith(`${BASE}/funds`)) return Promise.resolve(json(FUNDS_2027))
    if (path.includes('/funding-sources')) return Promise.resolve(json(FUNDING_SOURCES_2027))
    if (path.includes('/definitions'))
      return Promise.resolve(json({ surface: 'money-sources', notes: [] }))
    if (path.includes('/rules/')) return Promise.resolve(json(RULES_2027))
    return Promise.resolve(json({ year: 2027, sources: [...LINES] }))
  })
})
afterEach(() => fetchSpy.mockRestore())

describe('button faces, aid (12d1, unmigrated)', () => {
  it('funders-tab:620 and :633 render as captured', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={['/aid/money/funders']}>
          <FundersTab view={{ year: 2027, asOf: { kind: 'live' } }} />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await screen.findByText('Community Fund A', undefined, CAPTURE_WAIT)
    const more = screen.getByText(/\+ 2 more line names/).closest('button') as HTMLElement
    expectFixture('button', 'funders-tab-620', normalisedOuterHtml(more))
    const notAid = within(document.querySelector('tr[data-row-key="not-aid"]') as HTMLElement)
      .getByText('Not aid')
      .closest('button') as HTMLElement
    expectFixture('button', 'funders-tab-633', normalisedOuterHtml(notAid))
  })

  it('status-slot:27 renders as captured', () => {
    render(
      <StatusSlot
        status={{ text: '✓ Added', title: '✓ Added', tone: 'ok', dismiss: 'result' }}
        onDismiss={vi.fn()}
      />
    )
    expectFixture(
      'button',
      'status-slot-27',
      normalisedOuterHtml(screen.getByRole('button', { name: 'Dismiss' }))
    )
  })

  describe('section-card:81', () => {
    const status = {
      pill: 'Locked',
      tone: 'stone',
      meta: 'in use since Mar 9, 2027 · finance@example.com',
      note: 'Finance, Jan 20 meeting',
    } as const
    function head() {
      render(
        <MemoryRouter>
          <SectionCardHead
            section="round3"
            title="Who can ask, and how much"
            status={status}
            issues={[]}
            canEdit
            onEdit={vi.fn()}
          />
        </MemoryRouter>
      )
      return screen.getByTestId('card-meta-round3')
    }

    it('renders cut as captured', () => {
      expectFixture('button', 'section-card-81-cut', normalisedOuterHtml(head()))
    })

    it('renders full as captured', async () => {
      const meta = head()
      await userEvent.click(meta)
      expectFixture('button', 'section-card-81-full', normalisedOuterHtml(meta))
    })
  })

  it('tier-grid-card:83 and :93 render as captured', () => {
    const doc: ApiAidRulesDocument = {
      ...RULES_DOCUMENT,
      tiers: { ...RULES_DOCUMENT.tiers, bands: bandsOf(0, 35000, 3), income_ceiling: null },
      award_tables: {
        summer: {
          inherits: null,
          tiers: { '1': { r1_pct: '90' }, '2': { r1_pct: '75' }, '3': { r1_pct: '55' } },
          overrides: {},
        },
        teen: { inherits: 'summer', tiers: {}, overrides: { '2': { r1_pct: '70' } } },
        family: { inherits: 'summer', tiers: {}, overrides: {} },
      },
      round2: {
        ...RULES_DOCUMENT.round2,
        tables: {
          summer: {
            inherits: null,
            tiers: { '1': { total_pct: '95' }, '2': { total_pct: '85' }, '3': { total_pct: '65' } },
            overrides: {},
          },
          teen: { inherits: 'summer', tiers: {}, overrides: {} },
          family: { inherits: 'summer', tiers: {}, overrides: {} },
        },
      },
      programs: {
        summer: {
          ...(RULES_DOCUMENT.programs['summer'] as Record<string, unknown>),
          equity_class: 'summer',
        },
        weekend: {
          ...(RULES_DOCUMENT.programs['weekend'] as Record<string, unknown>),
          equity_class: 'family',
        },
      },
    }
    const names: RulesNames = {
      section: 'award_tables',
      pools: {},
      programs: {},
      decisionTypes: {},
      criteria: {},
    }
    const locked: StatusWords = {
      pill: 'Locked',
      tone: 'stone',
      meta: 'in use since Mar 9, 2027 · Test User',
      note: null,
    }
    const warning: ApiAidValidationIssue = {
      section: 'award_tables',
      code: 'value_cannot_bind',
      severity: 'warning',
      path: 'award_tables.summer.tiers.3',
      message: 'Tier 3 gives 3300, below the 3500 minimum, so the minimum decides every award here',
    }
    const noted: ApiAidValidationIssue = {
      ...warning,
      severity: 'note',
      path: 'award_tables.summer.tiers.3',
      message: 'summer table, tier 3: Program A at $600 gets $52.50, so the $75 minimum applies',
    }
    render(
      <TierGridCard
        document={doc}
        approved={null}
        approvedVersion={3}
        names={names}
        statuses={
          new Map([
            ['tiers', locked],
            ['award_tables', locked],
            ['round2', locked],
          ] as const)
        }
        changesBySection={{}}
        issuesBySection={{ award_tables: [warning, noted] }}
        canEdit
        onEdit={vi.fn()}
        editing={null}
      />
    )
    expectFixture(
      'button',
      'tier-grid-card-83',
      normalisedOuterHtml(screen.getByRole('button', { name: "Show this table's warnings" }))
    )
    expectFixture(
      'button',
      'tier-grid-card-93',
      normalisedOuterHtml(screen.getByRole('button', { name: 'Show where the minimum decides' }))
    )
  })

  it('spend-table:157 renders as captured', () => {
    const base: ComponentProps<typeof SpendTable> = {
      draft: results(735000, { allocated: 1000000 }),
      from: results(735552, { allocated: 1000000 }),
      stale: false,
      error: null,
      fromName: 'Rules v4',
      locked: false,
      postedStands: false,
      pricedOn: '420 applications held',
      held: true,
    }
    render(
      <MemoryRouter>
        <SpendTable {...base} />
      </MemoryRouter>
    )
    expectFixture(
      'button',
      'spend-table-157',
      normalisedOuterHtml(screen.getByRole('button', { name: /By tier/ }))
    )
  })
})
