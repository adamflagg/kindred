// Commit A for plan 05, SyncTab's three controls (year, service, phase). Mocks follow SyncTab.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, vi } from 'vitest'

import { SyncTab } from '../../components/admin/SyncTab'
import { around, capture, must } from './pickerHelpers'

vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))

const idle = { status: 'idle' } as const
// Job statuses are all idle; the season fields (`_configured_year` and friends) stay absent, like an older backend.
vi.mock('../../hooks/useSyncCompletionToasts', () => ({
  useSyncCompletionToasts: () =>
    new Proxy({}, { get: (_t, key) => (String(key).startsWith('_') ? undefined : idle) }),
}))
vi.mock('../../components/admin/SessionLineageAuditLine', () => ({
  SessionLineageAuditLine: () => <div>lineage audit lines</div>,
}))

const notPending = { mutate: vi.fn(), isPending: false }
vi.mock('../../hooks/useRunIndividualSync', () => ({ useRunIndividualSync: () => notPending }))
vi.mock('../../hooks/useRunOnDemandSync', () => ({ useRunOnDemandSync: () => notPending }))
vi.mock('../../hooks/useUnifiedSync', () => ({ useUnifiedSync: () => notPending }))
vi.mock('../../hooks/useProcessRequests', () => ({ useProcessRequests: () => notPending }))
vi.mock('../../hooks/useFamilyCampDerivedSync', () => ({
  useFamilyCampDerivedSync: () => notPending,
}))
vi.mock('../../hooks/useLodgingAssignmentsSync', () => ({
  useLodgingAssignmentsSync: () => notPending,
}))
vi.mock('../../hooks/useStaffSkillsSync', () => ({ useStaffSkillsSync: () => notPending }))
vi.mock('../../hooks/useFinancialAidApplicationsSync', () => ({
  useFinancialAidApplicationsSync: () => notPending,
}))
vi.mock('../../hooks/useAidPostingsSync', () => ({ useAidPostingsSync: () => notPending }))
vi.mock('../../hooks/useHouseholdDemographicsSync', () => ({
  useHouseholdDemographicsSync: () => notPending,
}))
vi.mock('../../hooks/useCamperDietarySync', () => ({ useCamperDietarySync: () => notPending }))
vi.mock('../../hooks/useCamperTransportationSync', () => ({
  useCamperTransportationSync: () => notPending,
}))
vi.mock('../../hooks/useQuestRegistrationsSync', () => ({
  useQuestRegistrationsSync: () => notPending,
}))
vi.mock('../../hooks/useStaffApplicationsSync', () => ({
  useStaffApplicationsSync: () => notPending,
}))
vi.mock('../../hooks/useStaffVehicleInfoSync', () => ({
  useStaffVehicleInfoSync: () => notPending,
}))
vi.mock('../../hooks/useCancelQueuedSync', () => ({ useCancelQueuedSync: () => notPending }))
vi.mock('../../hooks/useCancelRunningSync', () => ({ useCancelRunningSync: () => notPending }))
vi.mock('../../hooks/useRunPhaseSync', () => ({ useRunPhaseSync: () => notPending }))
vi.mock('../../hooks/useSyncPhasesAPI', () => ({ useSyncPhasesAPI: () => ({ data: undefined }) }))

function renderTab() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SyncTab />
    </QueryClientProvider>
  )
}

/** The selects of the run bar: the year select and whichever of service/phase is drawn. */
function runBarSelects() {
  const year = must(
    screen.getAllByRole<HTMLSelectElement>('combobox').find((s) => s.value === '2027'),
    'year select'
  )
  const other = must(
    screen
      .getAllByRole<HTMLSelectElement>('combobox')
      .find((s) => s !== year && year.parentElement === s.parentElement),
    'service or phase select'
  )
  return [year, other] as const
}

describe('plan 05 capture: SyncTab selects', () => {
  it('captures sync-tab-selects', async () => {
    renderTab()
    const [year, other] = runBarSelects()
    await capture('sync-tab-selects', around(year, other))
  })

  it('captures sync-tab-phase-select', async () => {
    renderTab()
    await userEvent.click(screen.getByRole('button', { name: 'Phase' }))
    const [year, other] = runBarSelects()
    await capture('sync-tab-phase-select', around(year, other))
  })
})
