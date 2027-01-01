/**
 * Plan 14a commit A: Camperships' shared looks as they render TODAY, before they move into the kit. Each case renders a
 * module component whose path does not change in 14a and compares its normalised DOM with a fixture written on the
 * unmigrated tree. The Today page cases live in `aid-unfold.today.capture.test.tsx` (its hook mocks are file-scoped).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi, type MockInstance } from 'vitest'

import type { AidView } from '../../components/camperships/view/asOf'
import { TRACE_CAPPED_BY_ASK, traceStep } from '../../components/camperships/fixtures/aidFixtures'
import type { EditorPreview } from '../../components/camperships/editor/RequestEditor'
import type { WalkEditorProps } from '../../components/camperships/editor/useEditorWalk'
import { CardEditor } from '../../components/camperships/household/CardEditor'
import { HouseholdCards } from '../../components/camperships/household/HouseholdCards'
import {
  householdCard,
  householdPage,
  householdRequest,
  receiptOut,
  SPLIT_PAGE,
  TIED_PAGE,
} from '../../components/camperships/household/householdFixtures'
import {
  GrantsPostingsPanel,
  IncomePanel,
} from '../../components/camperships/household/HouseholdSections'
import { ReceiptChipLine } from '../../components/camperships/household/ReceiptChipLine'
import {
  ReceiptDetailsButton,
  ReceiptVersions,
} from '../../components/camperships/household/ReceiptVersions'
import { RequestCard } from '../../components/camperships/household/RequestCard'
import { TWO_HOUSEHOLD_PAGE } from '../../components/camperships/household/sectionsFixtures'
import { useReceiptDetails } from '../../components/camperships/household/useReceiptDetails'
import { AidOnNoRequestPanel } from '../../components/camperships/intake/AidOnNoRequestPanel'
import { ADULT_SESSIONS, DANA } from '../../components/camperships/intake/adultFormFixtures'
import {
  aidOnNoRequestRead,
  formsRead,
  LUCAS,
  OKAFOR_HH,
  ROWS_2027,
  SESSIONS,
} from '../../components/camperships/intake/intakeFixtures'
import { LedgerFamilies } from '../../components/camperships/money/LedgerFamilies'
import {
  LEDGER,
  LEDGER_LINES,
  ledgerDefinitions,
  RULES_2027,
} from '../../components/camperships/money/ledgerFixtures'
import { SOURCES_2027 } from '../../components/camperships/money/registryFixtures'
import { COMMITTEE } from '../../components/camperships/reports/committeeFixtures'
import { PRICES } from '../../components/camperships/reports/pricesFixtures'
import { DevelopmentReport } from '../../components/camperships/reports/DevelopmentReport'
import {
  DEVELOPMENT,
  DEVELOPMENT_LIVE,
} from '../../components/camperships/reports/developmentFixtures'
import { PROGRAMS_TWO_POOLS } from '../../components/camperships/reports/programsFixtures'
import {
  STATISTICS_ALL_TABLES,
  STATISTICS_DECIDED,
} from '../../components/camperships/reports/statisticsFixtures'
import { StatisticsTab } from '../../components/camperships/reports/StatisticsTab'
import { YearOverYear } from '../../components/camperships/reports/YearOverYear'
import { ZIP } from '../../components/camperships/reports/zipFixtures'
import { ZipCodes } from '../../components/camperships/reports/ZipCodes'
import {
  gridRow,
  roundOut,
  ROW_EMMA,
  ROW_OLIVIA,
} from '../../components/camperships/requests/gridFixtures'
import { GridEditorRow } from '../../components/camperships/requests/GridEditorRow'
import { RequestViewNav } from '../../components/camperships/requests/RequestViewNav'
import type { RequestLens } from '../../components/camperships/requests/strip'
import type {
  RequestView,
  RequestViewKey,
  ViewCount,
} from '../../components/camperships/requests/views'
import { SeasonCard } from '../../components/camperships/season/BudgetCard'
import { poolCards } from '../../components/camperships/season/budgetCards'
import {
  BUDGET,
  overBudget,
  poolOverShare,
} from '../../components/camperships/season/budgetFixtures'
import { PoolCard } from '../../components/camperships/season/PoolCard'
import { contentOf, rulesDraft } from '../../components/camperships/season/rules/rulesFixtures'
import { SectionView } from '../../components/camperships/season/rules/SectionView'
import { results } from '../../components/camperships/season/scenarios/scenarioFixtures'
import { SpendTable } from '../../components/camperships/season/scenarios/SpendTable'
import AidFormIntakePage from '../../pages/camperships/AidFormIntakePage'
import type { ApiAidHouseholdRequest } from '../../types/api-types'
import type { KitFamily } from '../registry/families'
import { expectFixture } from './fixture'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'
import { storeSessionNames } from '../../test/sessionNames'

storeSessionNames()

const state = vi.hoisted(() => {
  // Annotated, not asserted: the cases below assign other preview shapes.
  const preview: Record<string, unknown> = { status: 'idle' }
  return {
    granted: [] as string[],
    year: 2027,
    ledgerNotes: false,
    preview,
  }
})

vi.mock('../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => state.granted.includes(p) }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => state.year,
  useConfiguredYear: () => 2027,
}))
vi.mock('../../hooks/camperships/useAidProgramNames', () => ({
  useAidProgramNames: () => ({ summer: 'At Camp', twr: 'Teen Programs', tbm: 'TBM' }),
  useAidProgramPool: () => (program: string) => (program === 'summer' ? 'Camp & Quest' : null),
}))
vi.mock('../../hooks/camperships/useAidDefinitions', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../hooks/camperships/useAidDefinitions')>()
  const { ledgerDefinitions: ledger } =
    await import('../../components/camperships/money/ledgerFixtures')
  return {
    ...original,
    useAidDefinitions: (surface: string) =>
      state.ledgerNotes ? ledger() : original.useAidDefinitions(surface),
  }
})
vi.mock('../../hooks/camperships/useAidEditorPreview', () => ({
  useAidEditorPreview: () => ({ preview: state.preview, onAmountChange: () => undefined }),
}))
vi.mock('../../hooks/camperships/useAidWrites', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/camperships/useAidWrites')>()),
  useAidKeyAsk: () => ({ isPending: false, error: null, mutate: () => undefined }),
  useAidRound3Amount: () => ({ isPending: false, error: null, mutate: () => undefined }),
}))

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
let fetchSpy: MockInstance<typeof fetch> | undefined
const fetchWith = (answer: (url: string) => Response | undefined) => {
  fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation((url) =>
      Promise.resolve(answer(String(url)) ?? json({ detail: 'not here' }, 404))
    )
}

function snap(family: KitFamily, callSite: string, ...parts: Element[]) {
  expectFixture(family, callSite, parts.map((p) => normalisedHtml(p)).join('\n<!-- next -->\n'))
}

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } })
const inRouter = (ui: ReactElement, path = '/') => (
  <QueryClientProvider client={client()}>
    <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
  </QueryClientProvider>
)

const LIVE: AidView = { year: 2027, asOf: { kind: 'live' } }
const VIEW = { year: 2027, asOf: { kind: 'live' } as const }
const N = (key: string) =>
  ({
    rounds_allocated: 1,
    rounds_committed: 2,
    rounds_posted: 3,
    rounds_needs_offer: 4,
    rounds_remaining: 5,
    rounds_below_the_line: 6,
  })[key] ?? null

beforeEach(() => {
  state.granted = []
  state.year = 2027
  state.ledgerNotes = false
  state.preview = { status: 'idle' }
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-03-15T18:00:00Z'))
})
afterEach(() => {
  fetchSpy?.mockRestore()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('Camperships: season cards (Meter, ShareBar)', () => {
  it('chart/aid-season-pool-card renders as captured', () => {
    const cards = poolCards(BUDGET, null)
    const over = poolCards(poolOverShare(), null)
    const props = (card: (typeof cards)[number], budget = BUDGET) => ({
      card,
      budget,
      view: LIVE,
      numberOf: N,
      preview: null,
    })
    const { container } = render(
      <MemoryRouter>
        {cards.map((c) => (
          <PoolCard key={c.key} {...props(c)} />
        ))}
        {over.map((c) => (
          <PoolCard key={`over-${c.key}`} {...props(c, poolOverShare())} />
        ))}
      </MemoryRouter>
    )
    snap('chart', 'aid-season-pool-card', container)
  })

  it('chart/aid-season-season-card-rules renders as captured', () => {
    const { container } = render(
      <MemoryRouter>
        <SeasonCard budget={BUDGET} view={LIVE} numberOf={N} preview={null} />
        <SeasonCard budget={overBudget()} view={LIVE} numberOf={N} preview={null} />
      </MemoryRouter>
    )
    snap('chart', 'aid-season-season-card-rules', container)
  })

  it('chart/aid-season-season-card-norules renders as captured', () => {
    const { container } = render(
      <MemoryRouter>
        <SeasonCard
          budget={{
            ...BUDGET,
            rules_version: null,
            total: {
              ...BUDGET.total,
              total: { ...BUDGET.total.total, allocated: null, remaining: null },
            },
          }}
          view={LIVE}
          numberOf={N}
          preview={null}
        />
      </MemoryRouter>
    )
    snap('chart', 'aid-season-season-card-norules', container)
  })
})

describe('Camperships: reports (ReportTable, useReportExport, DECIDED_INK)', () => {
  const NOTES = (surface: string) => ({
    surface,
    notes: [
      { key: 'zip_who_counts', n: 1, text: 'Every camper: households.' },
      { key: 'apps', n: 2, text: 'Apps: every received request.' },
      { key: 'awarded', n: 3, text: 'Awarded: Posted.' },
      { key: 'decided_not_offered', n: 4, text: 'Not yet offered: decided but not posted.' },
    ],
  })

  it('table/aid-reports-zip-codes renders as captured', async () => {
    state.granted = ['financial_aid.summary']
    fetchWith((url) =>
      url.includes('/definitions') ? json(NOTES('reports-development-zip')) : json(ZIP)
    )
    const { container } = render(inRouter(<ZipCodes view={VIEW} />, '/aid/reports/zip-codes'))
    await screen.findByRole('table', { name: 'Every camper · Pool A' }, CAPTURE_WAIT)
    snap('table', 'aid-reports-zip-codes', container)
  })

  it('table/aid-reports-year-over-year renders as captured', async () => {
    state.granted = ['financial_aid.view']
    fetchWith((url) => {
      if (url.includes('/definitions')) return json({ surface: 'reports-committee', notes: [] })
      return json(url.includes('/prices') ? PRICES : COMMITTEE)
    })
    const { container } = render(
      inRouter(<YearOverYear view={VIEW} />, '/aid/reports/year-over-year')
    )
    await screen.findByRole('table', { name: 'Round 1 phases, year over year' }, CAPTURE_WAIT)
    await screen.findByRole('table', { name: 'Prices beside aid, year over year' }, CAPTURE_WAIT)
    snap('table', 'aid-reports-year-over-year', container)
  })

  it('table/aid-reports-statistics-tab renders as captured', async () => {
    state.granted = ['financial_aid.view']
    vi.setSystemTime(new Date('2027-04-10T18:00:00Z'))
    fetchWith((url) => {
      if (url.includes('/definitions')) {
        return json(
          url.includes('reports-programs')
            ? {
                surface: 'reports-programs',
                notes: [{ key: 'apps', n: 1, text: 'Programs note.' }],
              }
            : NOTES('reports-statistics')
        )
      }
      if (url.includes('/programs')) return json(PROGRAMS_TWO_POOLS)
      return json(url.includes('decided') ? STATISTICS_DECIDED : STATISTICS_ALL_TABLES)
    })
    const plain = render(inRouter(<StatisticsTab view={VIEW} />, '/aid/reports/statistics'))
    await screen.findByRole('table', { name: 'By tier' }, CAPTURE_WAIT)
    const first = normalisedHtml(plain.container)
    plain.unmount()
    // The decided basis: the amber "Decided" ink on the checkbox and the decided-ink columns.
    const decided = render(
      inRouter(<StatisticsTab view={VIEW} />, '/aid/reports/statistics?decided=1')
    )
    await screen.findByRole('table', { name: 'By tier' }, CAPTURE_WAIT)
    expectFixture(
      'table',
      'aid-reports-statistics-tab',
      `${first}\n<!-- next -->\n${normalisedHtml(decided.container)}`
    )
  })

  it('table/aid-reports-development-report renders as captured', async () => {
    state.granted = ['financial_aid.summary']
    vi.setSystemTime(new Date('2027-06-03T18:00:00Z'))
    fetchWith((url) => {
      if (url.includes('/definitions')) {
        return json({
          surface: 'reports-development',
          notes: [
            { n: 1, key: 'dev_budget', text: 'Budget: the first board-passed.' },
            { n: 2, key: 'need', text: 'Need and Total Requests: the asks.' },
          ],
        })
      }
      return url.includes('column=') ? json(DEVELOPMENT) : json(DEVELOPMENT_LIVE)
    })
    const { container } = render(
      inRouter(<DevelopmentReport view={VIEW} />, '/aid/reports/development')
    )
    await screen.findByRole('table', { name: 'Development report' }, CAPTURE_WAIT)
    const first = normalisedHtml(container)
    // The on-demand as-of column: the "decided" header tone.
    await userEvent.click(screen.getByRole('button', { name: 'Show As Of a Date…' }))
    fireEvent.change(screen.getByLabelText('As of'), { target: { value: '2027-03-09' } })
    await userEvent.click(screen.getByRole('button', { name: 'Show' }))
    await screen.findByRole('columnheader', { name: /not saved/ }, CAPTURE_WAIT)
    expectFixture(
      'table',
      'aid-reports-development-report',
      `${first}\n<!-- next -->\n${normalisedHtml(container)}`
    )
  })

  it('table/aid-season-spend-table renders as captured', () => {
    const DRAFT = results(735000, { allocated: 1000000 })
    const FROM = results(735552, { allocated: 1000000 })
    const { container } = render(
      <MemoryRouter>
        <SpendTable
          draft={DRAFT}
          from={FROM}
          stale={false}
          error={null}
          fromName="Rules v4"
          locked={false}
          postedStands={false}
          pricedOn="420 applications held"
          held
        />
      </MemoryRouter>
    )
    snap('table', 'aid-season-spend-table', container)
  })
})

describe('Camperships: household (HouseholdChip, ReversedAmount)', () => {
  it('chip/aid-household-household-cards renders as captured', () => {
    const [a, b] = SPLIT_PAGE.households
    const four = [
      { ...a!, short_name: 'Johnsons' },
      { ...b!, short_name: '' },
      householdCard({ household_cm_id: 1000005, chip: 3, family_name: 'The Chen Family' }),
      householdCard({ household_cm_id: 1000007, chip: 4, family_name: 'The Okafor Family' }),
    ]
    const { container } = render(
      <>
        <HouseholdCards page={{ ...SPLIT_PAGE, households: four }} />
        <HouseholdCards page={TIED_PAGE} />
      </>
    )
    snap('chip', 'aid-household-household-cards', container)
  })

  it('chip/aid-household-request-card renders as captured', () => {
    const page = householdPage()
    const { container } = render(
      <MemoryRouter>
        {page.requests.map((r) => (
          <RequestCard key={r.row.request_id} request={r} page={page} view={VIEW} />
        ))}
        <RequestCard
          request={householdRequest(ROW_EMMA, { receipts: [] })}
          page={page}
          view={VIEW}
        />
      </MemoryRouter>
    )
    snap('chip', 'aid-household-request-card', container)
  })

  it('type/aid-household-household-sections renders as captured', () => {
    const page = householdPage()
    const reversed = {
      ...page,
      grants: page.grants.map((g, i) =>
        i === 0 ? { ...g, is_reversed: true, reversal_date: '2027-03-20' } : g
      ),
    }
    const { container } = render(
      <MemoryRouter>
        <IncomePanel page={TWO_HOUSEHOLD_PAGE} />
        <GrantsPostingsPanel page={page} programNames={{}} />
        <GrantsPostingsPanel page={reversed} programNames={{ summer: 'Summer Camp' }} />
      </MemoryRouter>
    )
    snap('type', 'aid-household-household-sections', container)
  })

  it('type/aid-household-receipt-versions renders as captured', async () => {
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
    const LIVE_R = {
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
          <ReceiptVersions request={request} view={VIEW} open={details.open} />
        </MemoryRouter>
      )
    }
    const { container } = render(
      <Card request={householdRequest(ROW_EMMA, { receipts: [R1, R2, LIVE_R] })} />
    )
    await userEvent.click(screen.getByRole('button', { name: 'Show Details' }))
    snap('type', 'aid-household-receipt-versions', container)
  })

  it('type/aid-household-receipt-chip-line renders as captured', () => {
    const { container } = render(<ReceiptChipLine trace={TRACE_CAPPED_BY_ASK} />)
    snap('type', 'aid-household-receipt-chip-line', container)
  })

  it('type/aid-household-card-editor renders as captured', () => {
    state.preview = {
      status: 'ready',
      award: 780,
      totalDecided: 2280,
      pendingApproval: false,
      trace: TRACE_CAPPED_BY_ASK,
      shares: [
        { householdCmId: 1000001, chip: 1, householdName: 'Johnson', pct: 60, amount: 1368 },
        { householdCmId: 1000003, chip: 2, householdName: 'Garcia', pct: 40, amount: 912 },
      ],
    } satisfies EditorPreview
    const request = householdRequest(ROW_OLIVIA)
    const { container } = render(
      <CardEditor
        request={request}
        page={householdPage({ requests: [request] })}
        kind="appeal"
        onClose={() => undefined}
      />
    )
    snap('type', 'aid-household-card-editor', container)
  })
})

describe('Camperships: intake (HouseholdLinkChip)', () => {
  it('chip/aid-intake-aid-on-no-request-panel renders as captured', async () => {
    state.year = 2026
    state.granted = ['financial_aid.view']
    fetchWith((url) => {
      if (url.includes('/intake/2026/aid-on-no-request')) return json(aidOnNoRequestRead())
      if (url.includes('/intake/2026/forms')) return json(formsRead([LUCAS, OKAFOR_HH], 2026))
      return undefined
    })
    const { container } = render(inRouter(<AidOnNoRequestPanel pool={null} />))
    await screen.findByText('Lucas Garcia', undefined, CAPTURE_WAIT)
    snap('chip', 'aid-intake-aid-on-no-request-panel', container)
  })

  it('chip/aid-intake-intake-table renders as captured', async () => {
    state.granted = ['financial_aid.view']
    const forms = {
      ...formsRead(ROWS_2027),
      sessions: [...SESSIONS, ...ADULT_SESSIONS],
      form_responses: [DANA],
    }
    fetchWith((url) => {
      if (url.includes('/intake/2027/forms')) return json(forms)
      if (url.includes('/intake/2027/unlisted'))
        return json({ year: 2027, rows: [], sessions: SESSIONS })
      if (url.includes('/definitions')) return json({ surface: 'requests-form-intake', notes: [] })
      return undefined
    })
    const all = render(inRouter(<AidFormIntakePage />, '/aid/requests/intake?year=2027&show=all'))
    await screen.findByText('Emma Johnson', undefined, CAPTURE_WAIT)
    const allHtml = all.container
    // The same page with the responses segment: the dashed "not linked" chip.
    const first = normalisedHtml(allHtml)
    all.unmount()
    const link = render(inRouter(<AidFormIntakePage />, '/aid/requests/intake?year=2027&show=link'))
    await screen.findByText('“Dana Okafor”', undefined, CAPTURE_WAIT)
    expectFixture(
      'chip',
      'aid-intake-intake-table',
      `${first}\n<!-- next -->\n${normalisedHtml(link.container)}`
    )
  })
})

describe('Camperships: requests strip (REQUEST_STRIP, ClosedChip)', () => {
  const count = (requests: number): ViewCount => ({ families: requests, requests })
  const COUNTS: ReadonlyMap<RequestViewKey, ViewCount> = new Map<RequestViewKey, ViewCount>([
    ['all', count(9)],
    ['pending_approval', count(3)],
    ['needs_offer', count(14)],
    ['not_reconciled', count(0)],
    ['waiting_on_family', count(5)],
    ['holds', count(2)],
    ['duplicates', count(3)],
    ['session_not_settled', count(1)],
    ['to_reverse', count(4)],
    ['appeals', count(6)],
    ['cancel_reason', count(2)],
  ])
  const LENS_COUNTS: ReadonlyMap<RequestLens, ViewCount> = new Map<RequestLens, ViewCount>([
    ['all', count(186)],
    ['appeals', count(24)],
  ])
  const nav = (
    over: { lens?: RequestLens; stage?: RequestViewKey | null; closed?: number } = {}
  ) => (
    <MemoryRouter>
      <RequestViewNav
        lens={over.lens ?? 'appeals'}
        stage={over.stage === undefined ? 'needs_offer' : over.stage}
        counts={COUNTS}
        lensCounts={LENS_COUNTS}
        hrefOf={(view: RequestView) => `/s/${view.slug}`}
        lensHrefOf={(lens: RequestLens) => `/l/${lens}`}
        {...(over.closed === undefined ? {} : { closed: over.closed })}
      />
    </MemoryRouter>
  )

  it('switch/aid-requests-request-view-nav-open renders as captured', () => {
    const { container } = render(nav())
    const picked = render(nav({ lens: 'all', stage: 'holds' }))
    snap('switch', 'aid-requests-request-view-nav-open', container, picked.container)
  })

  it('switch/aid-requests-request-view-nav-folded renders as captured', () => {
    let navWidth = 900
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (
      this: HTMLElement
    ) {
      return this.tagName === 'NAV' ? navWidth : 0
    })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement
    ) {
      const width =
        this.dataset['testid'] === 'strip-lenses'
          ? 150
          : this.dataset['testid'] === 'strip-pipeline'
            ? 500
            : this.dataset['measure'] === 'badge'
              ? 100
              : this.dataset['measure'] === 'chip'
                ? 40
                : 0
      return { x: 0, y: 0, top: 0, left: 0, bottom: 30, right: width, width, height: 30 } as DOMRect
    })
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    const { container } = render(nav())
    fireEvent.click(screen.getByRole('button', { name: /^\+\d+$/ }))
    navWidth = 900
    const first = `${normalisedHtml(container)}\n<!-- next -->\n${normalisedOuterHtml(screen.getByTestId('strip-folded'))}`
    cleanup()
    // A folded badge is the picked stage: the +N chip is ringed and the picked badge in the list carries the ring.
    const picked = render(nav({ stage: 'to_reverse' }))
    fireEvent.click(screen.getByRole('button', { name: /^\+\d+$/ }))
    expectFixture(
      'switch',
      'aid-requests-request-view-nav-folded',
      `${first}\n<!-- next -->\n${normalisedHtml(picked.container)}\n<!-- next -->\n${normalisedOuterHtml(screen.getByTestId('strip-folded'))}`
    )
  })

  it('chip/aid-requests-request-view-nav-closed renders as captured', () => {
    const { container } = render(nav({ closed: 3 }))
    snap('chip', 'aid-requests-request-view-nav-closed', container)
  })
})

describe('Camperships: money, rules and editor rows', () => {
  it('type/aid-money-ledger-lines renders as captured', async () => {
    state.granted = ['financial_aid.view']
    state.ledgerNotes = true
    vi.setSystemTime(new Date('2027-06-03T18:00:00Z'))
    fetchWith((url) =>
      json(
        url.includes('/rules/')
          ? RULES_2027
          : url.includes('/sources')
            ? SOURCES_2027
            : url.includes('/ledger/lines')
              ? LEDGER_LINES
              : LEDGER
      )
    )
    void ledgerDefinitions
    const { container } = render(
      inRouter(
        <LedgerFamilies
          view={LIVE}
          funds={[
            { key: 'own_aid', name: "Camp's own aid", side: 'camp' as const },
            { key: 'community_fund_a', name: 'Community Fund A', side: 'outside' as const },
          ]}
        />,
        '/aid/money/ledger?lines=in_campminder_net'
      )
    )
    const panel = await screen.findByTestId('ledger-lines', undefined, CAPTURE_WAIT)
    await within(panel).findByText('reversed Mar 9', undefined, CAPTURE_WAIT)
    snap('type', 'aid-money-ledger-lines', container)
  })

  it('type/aid-rules-section-view renders as captured', () => {
    const section = rulesDraft().sections.find((s) => s.section === 'award_tables')
    const { container } = render(
      <SectionView content={contentOf('award_tables')} changes={section?.changes ?? []} />
    )
    snap('type', 'aid-rules-section-view', container)
  })

  it('type/aid-requests-grid-editor-row renders as captured', () => {
    state.preview = {
      status: 'ready',
      award: 1000,
      trace: TRACE_CAPPED_BY_ASK,
      stageChange: 'Needs an offer',
      shares: [
        { householdCmId: 1000001, chip: null, householdName: 'Johnson', pct: 60, amount: 2700 },
        { householdCmId: 1000003, chip: null, householdName: null, pct: 40, amount: 1800 },
      ],
    } satisfies EditorPreview
    const walk: WalkEditorProps = {
      draft: undefined,
      saving: false,
      saveError: null,
      showProblem: false,
      onDraftChange: () => undefined,
      onSave: () => undefined,
      onMove: () => undefined,
      onCancel: () => undefined,
      onGone: () => undefined,
    }
    const { container } = render(
      <MemoryRouter>
        <GridEditorRow row={ROW_OLIVIA} walk={walk} />
        <GridEditorRow
          row={gridRow({ rounds: [roundOut(1, 'needs_offer', { decided: 1500 })] })}
          walk={walk}
        />
      </MemoryRouter>
    )
    snap('type', 'aid-requests-grid-editor-row', container)
  })
})

void act
void waitFor
