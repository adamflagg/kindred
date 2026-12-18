// Commit A for plan 01, SyncTab: the Full/Phase mode switch, pinned on the unmigrated code.
// Mocks follow admin/SyncTab.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { SyncTab } from '../../components/admin/SyncTab'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))

vi.mock('../../hooks/useSyncCompletionToasts', () => ({
  useSyncCompletionToasts: () =>
    new Proxy(
      {},
      {
        get: (_target, key) => (String(key).startsWith('_') ? undefined : { status: 'idle' }),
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

describe('plan 01 capture: SyncTab', () => {
  it('switch: the Full and Phase mode toggle', () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <SyncTab />
      </QueryClientProvider>
    )
    const full = screen.getByRole('button', { name: 'Full' })
    expectFixture('switch', 'sync-mode', normalisedOuterHtml(full.parentElement!))
  })
})
