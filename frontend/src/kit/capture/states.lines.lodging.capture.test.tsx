// Capture proof for family `state` (07b, commit A): lodging admin queues and panels.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, it, vi } from 'vitest'

import { CurrentYearContext, type CurrentYearContextType } from '../../hooks/useCurrentYear'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const crud = vi.hoisted(
  (): {
    issues: unknown[]
    units: 'ok' | 'never' | 'error'
    aliases: 'ok' | 'error'
    conflicts: unknown[]
  } => ({ issues: [], units: 'ok', aliases: 'ok', conflicts: [] })
)
vi.mock('../../services/lodgingCrud', () => ({
  listUnresolvedAliasIssues: () => Promise.resolve(crud.issues),
  listLodgingUnits: () =>
    crud.units === 'never'
      ? new Promise(() => {})
      : crud.units === 'error'
        ? Promise.reject(new Error('Boom'))
        : Promise.resolve([]),
  listLodgingAliases: () =>
    crud.aliases === 'error' ? Promise.reject(new Error('Boom')) : Promise.resolve([]),
  listCabinConflicts: () => Promise.resolve(crud.conflicts),
  dismissCabinConflict: vi.fn(),
  mapUnresolvedAlias: vi.fn(),
  extendAliasForIssue: vi.fn(),
  ignoreIngestIssue: vi.fn(),
  createLodgingAlias: vi.fn(),
  updateLodgingAlias: vi.fn(),
  deleteLodgingAlias: vi.fn(),
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: vi.fn(),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

interface Query {
  data: unknown
  isLoading: boolean
  error: Error | null
}
const jot = vi.hoisted((): { queue: Query; forms: Query } => ({
  queue: { data: undefined, isLoading: false, error: null },
  forms: { data: undefined, isLoading: false, error: null },
}))
vi.mock('../../hooks/useJotformAdmin', () => ({
  useJotformWeekendQueue: () => jot.queue,
  useJotformQueue: () => jot.queue,
  useJotformForms: () => jot.forms,
  useSaveJotformForm: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useJotformSubmissionAction: () => ({ mutate: vi.fn(), isPending: false }),
  useJotformPull: () => ({ pull: vi.fn(), isPulling: false }),
}))
Element.prototype.scrollIntoView = vi.fn()

import { CabinConflictQueue } from '../../components/admin/lodging/CabinConflictQueue'
import { JotformPanel } from '../../components/admin/lodging/JotformPanel'
import { JotformQueue } from '../../components/admin/lodging/JotformQueue'
import { LodgingAliasesPanel } from '../../components/admin/lodging/LodgingAliasesPanel'
import { SeasonRollForwardPanel } from '../../components/admin/lodging/SeasonRollForwardPanel'
import { UnresolvedAliasQueue } from '../../components/admin/lodging/UnresolvedAliasQueue'
import { CAPTURE_WAIT } from './wait'

let client: QueryClient
function ctx(year: number): CurrentYearContextType {
  return {
    currentYear: year,
    setCurrentYear: () => {},
    availableYears: [2026, 2025],
    isTransitioning: false,
    isYearReady: year > 0,
  }
}
function withYear(year: number, route = '/') {
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <CurrentYearContext.Provider value={ctx(year)}>
          <MemoryRouter initialEntries={[route]}>{children}</MemoryRouter>
        </CurrentYearContext.Provider>
      </QueryClientProvider>
    )
  }
}

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  crud.issues = []
  crud.units = 'ok'
  crud.aliases = 'ok'
  crud.conflicts = []
  jot.queue = { data: undefined, isLoading: false, error: null }
  jot.forms = { data: undefined, isLoading: false, error: null }
})

const QUEUE_ROW = {
  id: 'q1',
  kind: 'unresolved_alias' as const,
  raw_value: 'North Lodge - 1and2',
  source_field: 'Family Camp Cabin',
  year: 2026,
  household_cm_id: 0,
  occurrences: 2,
}

describe('state capture: lodging admin lines', () => {
  it('UnresolvedAliasQueue empty', async () => {
    render(<UnresolvedAliasQueue />, { wrapper: withYear(2026) })
    const el = await screen.findByText(
      /No unresolved cabin names\. Other kinds/,
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('state', 'unresolved-alias-queue-empty', normalisedOuterHtml(el))
  })
  it('UnresolvedAliasQueue units loading', async () => {
    crud.issues = [QUEUE_ROW]
    crud.units = 'never'
    render(<UnresolvedAliasQueue />, { wrapper: withYear(2026) })
    const el = await screen.findByText('Loading units…', undefined, CAPTURE_WAIT)
    expectFixture('state', 'unresolved-alias-queue-units-loading', normalisedOuterHtml(el))
  })
  it('UnresolvedAliasQueue units failed', async () => {
    crud.issues = [QUEUE_ROW]
    crud.units = 'error'
    render(<UnresolvedAliasQueue />, { wrapper: withYear(2026) })
    const el = await screen.findByText(/The units could not be loaded/, undefined, CAPTURE_WAIT)
    expectFixture('state', 'unresolved-alias-queue-units-failed', normalisedOuterHtml(el))
  })
  it('UnresolvedAliasQueue aliases failed', async () => {
    crud.issues = [QUEUE_ROW]
    crud.aliases = 'error'
    render(<UnresolvedAliasQueue />, { wrapper: withYear(2026) })
    const el = await screen.findByText(
      /The cabin-name aliases could not be loaded/,
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('state', 'unresolved-alias-queue-aliases-failed', normalisedOuterHtml(el))
  })
  it('LodgingAliasesPanel empty', async () => {
    render(<LodgingAliasesPanel />, { wrapper: withYear(2026) })
    const el = await screen.findByText('No aliases yet.', undefined, CAPTURE_WAIT)
    expectFixture('state', 'lodging-aliases-panel-empty', normalisedOuterHtml(el))
  })
  it('LodgingAliasesPanel units loading', async () => {
    crud.units = 'never'
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper: withYear(2026) })
    await user.click(await screen.findByRole('button', { name: /new alias/i }, CAPTURE_WAIT))
    const el = await screen.findByText(/Loading units/, undefined, CAPTURE_WAIT)
    expectFixture('state', 'lodging-aliases-panel-units-loading', normalisedOuterHtml(el))
  })
  it('LodgingAliasesPanel units failed', async () => {
    crud.units = 'error'
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper: withYear(2026) })
    await user.click(await screen.findByRole('button', { name: /new alias/i }, CAPTURE_WAIT))
    const el = await screen.findByText(/units could not be loaded/i, undefined, CAPTURE_WAIT)
    expectFixture('state', 'lodging-aliases-panel-units-failed', normalisedOuterHtml(el))
  })
  it('LodgingAliasesPanel aliases failed', async () => {
    crud.aliases = 'error'
    const user = userEvent.setup()
    render(<LodgingAliasesPanel />, { wrapper: withYear(2026) })
    await user.click(await screen.findByRole('button', { name: /new alias/i }, CAPTURE_WAIT))
    const el = await screen.findByText(/aliases could not be loaded/i, undefined, CAPTURE_WAIT)
    expectFixture('state', 'lodging-aliases-panel-aliases-failed', normalisedOuterHtml(el))
  })
  it('CabinConflictQueue empty', async () => {
    render(<CabinConflictQueue />, { wrapper: withYear(2026) })
    await waitFor(() => {
      if (!document.querySelector('p.py-12')) throw new Error('not empty yet')
    }, CAPTURE_WAIT)
    expectFixture(
      'state',
      'cabin-conflict-queue-empty',
      normalisedOuterHtml(document.querySelector('p.py-12') as Element)
    )
  })
  it('SeasonRollForwardPanel season loading', () => {
    render(<SeasonRollForwardPanel />, { wrapper: withYear(0) })
    expectFixture(
      'state',
      'season-roll-forward-panel-loading',
      normalisedOuterHtml(screen.getByText('Loading the season…'))
    )
  })
  it('JotformPanel filings loading', () => {
    jot.forms = {
      data: {
        year: 2027,
        rows: [
          {
            session_cm_id: 1000010,
            session_name: 'Adult Reg: Family Camp 1',
            session_type: 'family_adult',
            questions: [],
          },
        ],
      },
      isLoading: false,
      error: null,
    }
    render(<JotformPanel />, {
      wrapper: withYear(2027, '/manage/lodging/jotform?session=1000010'),
    })
    expectFixture(
      'state',
      'jotform-panel-filings-loading',
      normalisedOuterHtml(screen.getByText('Loading filings…'))
    )
  })
  // Scan follow-up (#3582): fixture generated on the unmigrated base tree, asserted at head.
  it('JotformPanel no weekends', () => {
    jot.forms = { data: { year: 2027, rows: [] }, isLoading: false, error: null }
    render(<JotformPanel />, { wrapper: withYear(2027, '/manage/lodging/jotform') })
    expectFixture(
      'state',
      'jotform-panel-no-weekends',
      normalisedOuterHtml(screen.getByText(/No adult weekends or Adult Reg sessions in 2027/))
    )
  })
  it('JotformQueue nothing to show', () => {
    jot.queue = {
      data: { year: 2026, unmatched: [], resolved: [], duplicates: [], unmapped: [], guests: [] },
      isLoading: false,
      error: null,
    }
    render(<JotformQueue year={2026} sessionCmId={1000002} scenario="" />, {
      wrapper: withYear(2026),
    })
    expectFixture(
      'state',
      'jotform-queue-none-yet',
      screen
        .getAllByText('None yet')
        .map((e) => normalisedOuterHtml(e))
        .join('\n')
    )
    expectFixture(
      'state',
      'jotform-queue-all-matched',
      normalisedOuterHtml(screen.getByText('Every submission is matched to a guest.'))
    )
    expectFixture(
      'state',
      'jotform-queue-nobody-twice',
      normalisedOuterHtml(screen.getByText('Nobody has filed twice.'))
    )
  })
})
