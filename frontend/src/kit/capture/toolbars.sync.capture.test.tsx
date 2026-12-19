// Commit A for plan 06 (toolbars): SyncTab's controls card and its season line row, pinned on the unmigrated
// code. Mocks follow admin/SyncTab.test.tsx and tabs.sync.capture.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { SyncTab } from '../../components/admin/SyncTab'
import { expectFixture } from './fixture'
import { need, outer } from './toolbars.shared'
import { CAPTURE_WAIT } from './wait'

vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))

vi.mock('../../hooks/useSyncCompletionToasts', () => ({
  useSyncCompletionToasts: () =>
    new Proxy(
      {},
      {
        get: (_target, key) => {
          if (key === '_configured_year') return 2027
          if (key === '_season_source') return 'rule'
          if (key === '_synced_years') return [2027, 2026]
          return String(key).startsWith('_') ? undefined : { status: 'idle' }
        },
      }
    ) as Record<string, unknown>,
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

describe('plan 06 capture: SyncTab toolbars', () => {
  it('sync-controls and sync-pipeline', async () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <SyncTab />
      </QueryClientProvider>
    )
    const full = screen.getByRole('button', { name: 'Full' })
    expectFixture(
      'toolbar',
      'sync-controls',
      outer(need(full.closest('[class~="shadow-lodge-sm"]'), 'sync controls card'))
    )
    const season = await screen.findByText(
      /Season 2027 · rolls over each Oct 15/,
      undefined,
      CAPTURE_WAIT
    )
    expectFixture(
      'toolbar',
      'sync-pipeline',
      outer(need(season.parentElement, 'sync pipeline row'))
    )
  })
})
