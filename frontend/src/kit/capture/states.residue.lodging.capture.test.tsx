// Capture proof for family `state` (07b fix wave, commit A2): lodging admin lines the first
// re-inventory missed (cabin weekends queue and modal, units panel, weekend status). Written on the
// unmigrated code. Mocks follow toolbars.lodging.capture.test.tsx and CabinWeekendModal.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, it, vi } from 'vitest'

import { CurrentYearContext } from '../../hooks/useCurrentYear'
import { YEAR_CONTEXT } from '../../test/captureStateHarness'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

const state = vi.hoisted(() => ({
  queue: [] as unknown[],
  sessions: [] as unknown[],
  areas: 'ok',
}))
vi.mock('../../hooks/useSessionAttributionQueue', () => ({
  useSessionAttributionQueue: () => ({
    isLoading: false,
    error: null,
    data: state.queue,
    confirm: vi.fn(),
    isConfirming: false,
  }),
}))
vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendSessions: () => ({
    data: { year: 2026, sessions: state.sessions },
    isLoading: false,
    error: null,
  }),
}))
vi.mock('../../services/lodgingCrud', () => ({
  listLodgingUnits: () => Promise.resolve([]),
  listLodgingAreas: () =>
    state.areas === 'never'
      ? new Promise(() => {})
      : state.areas === 'error'
        ? Promise.reject(new Error('Boom'))
        : Promise.resolve([]),
  deactivateLodgingUnit: vi.fn(),
  confirmLodgingUnits: vi.fn(),
  createLodgingUnit: vi.fn(),
  updateLodgingUnit: vi.fn(),
  setWeekendSessionStatus: vi.fn(),
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../components/admin/lodging/LodgingAreasDrawer', () => ({
  LodgingAreasDrawer: () => null,
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))

import { CabinWeekendsQueue } from '../../components/admin/lodging/CabinWeekendsQueue'
import { LodgingUnitsPanel } from '../../components/admin/lodging/LodgingUnitsPanel'
import { WeekendStatusPanel } from '../../components/admin/lodging/WeekendStatusPanel'
import { CabinWeekendModal } from '../../components/weekend/CabinWeekendModal'
import { CAPTURE_WAIT } from './wait'

let client: QueryClient
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  state.queue = []
  state.sessions = []
  state.areas = 'ok'
})
function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <CurrentYearContext.Provider value={YEAR_CONTEXT}>
        <MemoryRouter>{children}</MemoryRouter>
      </CurrentYearContext.Provider>
    </QueryClientProvider>
  )
}

const STALE_ITEM = {
  id: 'q1',
  rawValue: 'Ridge I',
  sourceField: 'Family Camp Cabin',
  householdCmId: 2000001,
  personCmId: 0,
  occurrences: 3,
  firstSeen: '2026-08-18 00:00:00.000Z',
  lastSeen: '2026-08-23 00:00:00.000Z',
  resolvedUnitNames: [],
  candidates: [{ sessionCmId: 9309515, short: 'FC2', dateRange: '', isSuggested: true }],
  isStale: true,
  familyName: 'The Johnson Family',
}

describe('state capture (07b residue): lodging admin lines', () => {
  it('CabinWeekendsQueue nothing waiting is unchanged', () => {
    render(<CabinWeekendsQueue />, { wrapper })
    expectFixture(
      'state',
      'cabin-weekends-queue-nothing-waiting',
      normalisedOuterHtml(screen.getByText('No cabins are waiting on a weekend.'))
    )
  })

  it('CabinWeekendsQueue only outdated is unchanged', () => {
    state.queue = [STALE_ITEM]
    render(<CabinWeekendsQueue />, { wrapper })
    screen.getByRole('button', { name: 'Show 1 outdated' })
    expectFixture(
      'state',
      'cabin-weekends-queue-only-outdated',
      normalisedOuterHtml(screen.getByText('No cabins are waiting on a weekend.'))
    )
  })

  it('CabinWeekendModal nothing waiting is unchanged', () => {
    render(
      <CabinWeekendModal isOpen onClose={vi.fn()} weekendCmId={9309515} weekendLabel="FC2" />,
      { wrapper }
    )
    expectFixture(
      'state',
      'cabin-weekend-modal-nothing-waiting',
      normalisedOuterHtml(screen.getByText('Nothing waiting on this weekend.'))
    )
  })

  it('LodgingUnitsPanel no units this season is unchanged', async () => {
    render(<LodgingUnitsPanel />, { wrapper })
    const el = await screen.findByText(
      /No lodging units for this season yet/,
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('state', 'lodging-units-panel-no-units', normalisedOuterHtml(el))
  })

  it('WeekendStatusPanel no weekends is unchanged', () => {
    render(<WeekendStatusPanel />, { wrapper })
    expectFixture(
      'state',
      'weekend-status-panel-no-weekends',
      normalisedOuterHtml(screen.getByText(/No family or adult weekends in 2026 yet/))
    )
  })

  it('LodgingUnitsPanel editor areas loading is unchanged', async () => {
    state.areas = 'never'
    render(<LodgingUnitsPanel />, { wrapper })
    await userEvent.click(await screen.findByRole('button', { name: /New unit/ }, CAPTURE_WAIT))
    const el = await screen.findByText('Loading areas…', undefined, CAPTURE_WAIT)
    expectFixture('state', 'lodging-units-panel-areas-loading', normalisedOuterHtml(el))
  })

  it('LodgingUnitsPanel editor areas failed is unchanged', async () => {
    state.areas = 'error'
    render(<LodgingUnitsPanel />, { wrapper })
    await userEvent.click(await screen.findByRole('button', { name: /New unit/ }, CAPTURE_WAIT))
    const el = await screen.findByText(
      'The areas could not be loaded, so a unit cannot be edited right now.',
      undefined,
      CAPTURE_WAIT
    )
    expectFixture('state', 'lodging-units-panel-areas-failed', normalisedOuterHtml(el))
  })
})
