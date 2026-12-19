// Kit capture 12c (date): Family Camp / print date text (printed board, refresh dialog, compare footer,
// print frame) in two time zones (commit A).
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { AnalyticsPrintFrame } from '../../components/metrics/AnalyticsPrintFrame'
import { PrintableLodgingBoard } from '../../components/weekend/PrintableLodgingBoard'
import { RefreshHousingButton } from '../../components/weekend/RefreshHousingButton'
import { ScenarioCompareModal } from '../../components/weekend/ScenarioCompareModal'
import type { SyncStatusResponse } from '../../hooks/useSyncStatusAPI'
import type { LodgingUnitRow, RosterPartyRow, ScenarioCompare } from '../../types/lodging'
import { queryKeys } from '../../utils/queryKeys'
import { useZone, ZONES } from './dateZones'
import { expectFixture } from './fixture'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

let currentStatus: SyncStatusResponse
const mockFetchWithAuth = vi.fn()
vi.mock('../../hooks/useSyncStatusAPI', async (importActual) => ({
  ...(await importActual<typeof import('../../hooks/useSyncStatusAPI')>()),
  useSyncStatusAPI: (opts?: { enabled?: boolean }) =>
    useQuery({
      queryKey: queryKeys.syncStatus(),
      queryFn: () => Promise.resolve(currentStatus),
      enabled: opts?.enabled ?? true,
    }),
}))
vi.mock('../../services/sync', () => ({ syncService: { refreshFamilyCamp: vi.fn() } }))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: mockFetchWithAuth,
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendRoster: () => ({ data: undefined }),
}))

const UNIT = {
  unit_id: 'u-c3',
  code: 'cabin-3',
  name: 'Cabin 3',
  area_code: 'HC',
  area_name: 'Hillside Cabins',
  area_sort_order: 1,
  sleeps: 6,
  bathroom: 'shared',
  bathroom_group: '',
  near_bathhouse: false,
  has_power: false,
  has_ac: false,
  has_fridge: false,
  is_accessible: false,
  is_confirmed: true,
  is_active: true,
  is_container: false,
  inventory_class: 'family_pool',
  family_available_override: null,
  reason: '',
  is_family_available: true,
  map_x: 0.5,
  map_y: 0.5,
} as LodgingUnitRow

const JOHNSON = {
  grain: 'household',
  household_cm_id: 1000001,
  display_name: 'Johnson',
  sort_name: 'Johnson',
  adults: [{ adult_number: 1, display_name: 'Samuel Johnson', relationship: 'Father' }],
  children: [{ person_cm_id: 1000101, display_name: 'Emma Johnson', age: 9.03 }],
  party_size: 2,
  unit_code: 'cabin-3',
  unit_name: 'Cabin 3',
  is_merged_slot: false,
  arrival_eta: '',
  is_returning: false,
} as RosterPartyRow

const COMPARE: ScenarioCompare = {
  year: 2026,
  session_cm_id: 1309001,
  scenario: 'scn_1',
  session_name: 'Family Weekend One',
  counts: { match: 2, both_unassigned: 1, conflict: 3, add: 4, remove: 5 },
  parties: [],
  write_ins: [],
  mirror_synced_at: '2026-07-02T10:00:00.000Z',
}

const client = () =>
  new QueryClient({ defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } } })

describe.each(ZONES)('weekend and print dates in %s', (zone, tag) => {
  useZone(zone)

  it('PrintableLodgingBoard print date', () => {
    render(
      <PrintableLodgingBoard
        parties={[JOHNSON]}
        units={[UNIT]}
        weekendName="Family Camp 2"
        year={2027}
      />
    )
    expectFixture(
      'date',
      `printable-lodging-board-46-${tag}`,
      normalisedOuterHtml(screen.getByText(/^Printed /))
    )
  })

  it('AnalyticsPrintFrame head', () => {
    render(
      <AnalyticsPrintFrame
        path="Analytics › Registration › Overview"
        season={2026}
        scope="Summer only"
      >
        <p>content</p>
      </AnalyticsPrintFrame>
    )
    expectFixture(
      'date',
      `analytics-print-frame-27-${tag}`,
      normalisedOuterHtml(document.querySelector('[data-print-head]')!)
    )
  })

  it('RefreshHousingButton dialog', () => {
    const status = {
      attendees: { status: 'success', end_time: '2026-07-04T18:00:00.000Z' },
      lodging_assignments: { status: 'success', end_time: '2026-07-04T18:13:08.000Z' },
      _configured_year: 2026,
    } as unknown as SyncStatusResponse
    currentStatus = status
    const c = client()
    c.setQueryData(queryKeys.syncStatus(), status)
    render(
      <QueryClientProvider client={c}>
        <RefreshHousingButton
          session={{
            session_cm_id: 900,
            name: 'Family Camp 5',
            housing_synced_at: '2026-07-01T09:13:00.000Z',
          }}
        />
      </QueryClientProvider>
    )
    fireEvent.click(screen.getByRole('button', { name: /Refresh Housing/i }))
    const dialog = screen.getByRole('dialog')
    expectFixture('date', `refresh-housing-button-204-${tag}`, normalisedHtml(dialog))
  })

  it('ScenarioCompareModal footer', async () => {
    mockFetchWithAuth.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(COMPARE),
    })
    currentStatus = {
      lodging_assignments: { status: 'success', end_time: '2026-07-02T10:00:00.000Z' },
    } as unknown as SyncStatusResponse
    const c = client()
    c.setQueryData(queryKeys.syncStatus(), currentStatus)
    render(
      <QueryClientProvider client={c}>
        <ScenarioCompareModal
          year={2026}
          sessionCmId={1309001}
          scenario="scn_1"
          isOpen
          onClose={vi.fn()}
        />
      </QueryClientProvider>
    )
    const footer = await screen.findByTestId('compare-footer', undefined, CAPTURE_WAIT)
    expectFixture('date', `scenario-compare-modal-556-${tag}`, normalisedOuterHtml(footer))
  })
})
