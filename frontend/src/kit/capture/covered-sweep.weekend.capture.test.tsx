// Capture proof for family `button` (12a, commit A): Family Camp / weekend buttons that draw a named
// vocabulary (push write-ins, compare, roster export, refresh housing, scenario picker gear).
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { PushWriteInsEntry } from '../../components/weekend/PushWriteInsEntry'
import { PushWriteInsModal } from '../../components/weekend/PushWriteInsModal'
import { RefreshHousingButton } from '../../components/weekend/RefreshHousingButton'
import { RosterExportButton } from '../../components/weekend/RosterExportButton'
import { ScenarioCompareEntry } from '../../components/weekend/ScenarioCompareEntry'
import { WeekendScenarioPicker } from '../../components/weekend/WeekendScenarioPicker'
import { ScenarioContext, type ScenarioContextType } from '../../hooks/useScenario'
import type { SyncStatusResponse } from '../../hooks/useSyncStatusAPI'
import type { PushPreview, PushRowPayload } from '../../services/lodgingApi'
import { queryKeys } from '../../utils/queryKeys'
import { expectFixture } from './fixture'
import { snip } from './snip'
import { CAPTURE_WAIT } from './wait'

const mockFetchWithAuth = vi.fn()
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: mockFetchWithAuth,
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: true,
    permissions: [],
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))
vi.mock('../../hooks/useWeekendRoster', () => ({
  useHouseholdMedical: () => ({ data: undefined, isLoading: false, error: null }),
  usePersonNeedNarrative: () => ({ data: undefined, isLoading: false, error: null }),
}))
vi.mock('../../hooks/useLodgingPlacement', () => ({
  useLodgingPlacement: () => ({ move: vi.fn(), isMoving: false }),
}))
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../components/weekend/ScenarioCompareModal', () => ({
  ScenarioCompareModal: () => null,
}))
vi.mock('../../components/ScenarioEditModal', () => ({ default: () => null }))
vi.mock('../../components/NewScenarioModal', () => ({ default: () => null }))
vi.mock('../../services/sync', () => ({
  syncService: { refreshFamilyCamp: vi.fn(() => Promise.resolve({ status: 'started' })) },
}))
const status = {
  attendees: { status: 'success', end_time: '2026-04-22T09:00:00.000Z' },
  lodging_assignments: { status: 'success', end_time: '2026-04-22T09:13:08.000Z' },
  _configured_year: 2026,
} as unknown as SyncStatusResponse
vi.mock('../../hooks/useSyncStatusAPI', async (importActual) => ({
  ...(await importActual<typeof import('../../hooks/useSyncStatusAPI')>()),
  useSyncStatusAPI: (opts?: { enabled?: boolean }) =>
    useQuery({
      queryKey: queryKeys.syncStatus(),
      queryFn: () => Promise.resolve(status),
      enabled: opts?.enabled ?? true,
    }),
}))

const q = (sel: string) => Array.from(document.body.querySelectorAll(sel))
const byText = (text: string | RegExp, sel = 'button') =>
  q(sel).filter((el) =>
    typeof text === 'string' ? el.textContent.trim() === text : text.test(el.textContent)
  )
const client = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 30 * 60 * 1000 } } })
const ok = (body: unknown) => ({ ok: true, status: 200, json: () => Promise.resolve(body) })

const row = (unitCode: string, occupantName: string): PushRowPayload => ({
  unit_id: `u-${unitCode}`,
  unit_code: unitCode,
  unit_name: unitCode,
  occupant_name: occupantName,
  note: '',
  party_size: null,
  sleeps: null,
})
const PREVIEW: PushPreview = {
  year: 2026,
  session_cm_id: 1309001,
  scenario: 'scn_1',
  digest: 'd'.repeat(64),
  buildings: [
    {
      key: 'yurt-5',
      label: 'Yurt 5',
      cls: 'add',
      live: [],
      draft: [row('yurt-5', 'Kitchen crew')],
    },
    {
      key: 'cedar-9',
      label: 'Cedar 9',
      cls: 'conflict',
      live: [row('cedar-9', 'G. Whitfield')],
      draft: [row('cedar-9', 'H. Osei')],
    },
    {
      key: 'aspen-5',
      label: 'Aspen 5',
      cls: 'remove',
      live: [row('aspen-5', 'F. Moreau')],
      draft: [],
    },
  ],
}
const ADD_ONLY: PushPreview = {
  ...PREVIEW,
  buildings: PREVIEW.buildings.filter((b) => b.cls === 'add'),
}

const renderModal = (preview: PushPreview) => {
  mockFetchWithAuth.mockResolvedValue(ok(preview))
  return render(
    <QueryClientProvider client={client()}>
      <PushWriteInsModal
        year={2026}
        sessionCmId={1309001}
        scenario="scn_1"
        isOpen
        onClose={() => undefined}
      />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  mockFetchWithAuth.mockReset()
})

describe('button capture 12a: weekend', () => {
  it('weekend/PushWriteInsModal.tsx:250 review and weekend/PushDecisionDeck.tsx:731 push', async () => {
    const user = userEvent.setup()
    renderModal(PREVIEW)
    const review = await screen.findByRole('button', { name: /review 2 decisions/i }, CAPTURE_WAIT)
    expectFixture('button', 'push-write-ins-modal-250', snip([review]))
    await user.click(review)
    const push = await screen.findByRole('button', { name: 'Push' }, CAPTURE_WAIT)
    expectFixture('button', 'push-decision-deck-731', snip([push]))
  })

  it('weekend/PushWriteInsModal.tsx:256 push, :361 unpush, :385 back to report', async () => {
    const user = userEvent.setup()
    // The push and unpush POSTs answer through fetchWithAuth too.
    mockFetchWithAuth.mockImplementation((url: string) =>
      Promise.resolve(
        ok(
          String(url).includes('unpush')
            ? { push_id: 'push_123', restored: 1, deleted: 0 }
            : String(url).includes('execute')
              ? {
                  push_id: 'push_123',
                  added: 1,
                  removed: 0,
                  replaced: 0,
                  kept: 0,
                  matched: 0,
                  no_op: false,
                }
              : ADD_ONLY
        )
      )
    )
    render(
      <QueryClientProvider client={client()}>
        <PushWriteInsModal
          year={2026}
          sessionCmId={1309001}
          scenario="scn_1"
          isOpen
          onClose={() => undefined}
        />
      </QueryClientProvider>
    )
    const push = await screen.findByRole('button', { name: /push 1 write-in/i }, CAPTURE_WAIT)
    expectFixture('button', 'push-write-ins-modal-256', snip([push]))
    await user.click(push)
    const unpush = await screen.findByRole('button', { name: /unpush/i }, CAPTURE_WAIT)
    expectFixture('button', 'push-write-ins-modal-361', snip([unpush]))
    await user.click(unpush)
    await waitFor(() => expect(byText('Back to report').length).toBe(1), CAPTURE_WAIT)
    expectFixture('button', 'push-write-ins-modal-385', snip(byText('Back to report')))
  })

  it('weekend/PushWriteInsEntry.tsx:100 push button, with and without work to push', async () => {
    mockFetchWithAuth.mockResolvedValue(ok(PREVIEW))
    const { unmount } = render(
      <QueryClientProvider client={client()}>
        <MemoryRouter>
          <PushWriteInsEntry year={2026} sessionCmId={1000001} scenario="scn_1" canManage />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(byText(/Push write-ins\s*\d/).length).toBe(1), CAPTURE_WAIT)
    const withWork = snip(byText(/Push write-ins/))
    unmount()
    mockFetchWithAuth.mockResolvedValue(
      ok({ ...PREVIEW, buildings: [{ ...PREVIEW.buildings[0]!, cls: 'match' }] })
    )
    render(
      <QueryClientProvider client={client()}>
        <MemoryRouter>
          <PushWriteInsEntry year={2026} sessionCmId={1000001} scenario="scn_1" canManage />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(byText(/Push write-ins\s*0/).length).toBe(1), CAPTURE_WAIT)
    expectFixture(
      'button',
      'push-write-ins-entry-100',
      `${withWork}\n${snip(byText(/Push write-ins/))}`
    )
  })

  it('weekend/ScenarioCompareEntry.tsx:67 compare with CampMinder', () => {
    render(<ScenarioCompareEntry year={2026} sessionCmId={1309001} scenario="scn_1" canManage />)
    expectFixture('button', 'scenario-compare-entry-67', snip(byText('Compare with CampMinder')))
  })

  it('weekend/RosterExportButton.tsx:175 export roster', () => {
    render(
      <QueryClientProvider client={client()}>
        <RosterExportButton year={2026} sessionCmId={1000001} sessionType="family" />
      </QueryClientProvider>
    )
    expectFixture('button', 'roster-export-button-175', snip(byText('Export Roster')))
  })

  it('weekend/RefreshHousingButton.tsx:155,:172,:182 trigger, not now, start', async () => {
    const user = userEvent.setup()
    render(
      <QueryClientProvider client={client()}>
        <RefreshHousingButton
          session={{
            session_cm_id: 900,
            name: 'Family Camp 5: Extended Program Weekend (all ages)',
            housing_synced_at: '2026-04-22T09:13:00.000Z',
          }}
        />
      </QueryClientProvider>
    )
    const trigger = q('button[title="Refresh family camp housing from CampMinder"]')
    expectFixture('button', 'refresh-housing-button-155', snip(trigger))
    await user.click(trigger[0]!)
    expectFixture(
      'button',
      'refresh-housing-button-172',
      snip([...byText('Not now'), ...byText('Start refresh')])
    )
  })

  it('weekend/WeekendScenarioPicker.tsx:113 manage scenarios gear', () => {
    const ctx = {
      currentScenario: null,
      isProductionMode: true,
      scenarios: [],
      isLoading: false,
      isMutating: false,
      error: null,
      loadScenarios: vi.fn().mockResolvedValue(undefined),
      createScenario: vi.fn(),
      selectScenario: vi.fn(),
      updateScenario: vi.fn(),
      deleteScenario: vi.fn(),
      clearScenario: vi.fn(),
    } as unknown as ScenarioContextType
    render(
      <QueryClientProvider client={client()}>
        <ScenarioContext value={ctx}>
          <WeekendScenarioPicker sessionCmId={1309001} canManage scenario="" />
        </ScenarioContext>
      </QueryClientProvider>
    )
    expectFixture(
      'button',
      'weekend-scenario-picker-113',
      snip(q('button[title="Manage Scenarios"]'))
    )
  })
})
