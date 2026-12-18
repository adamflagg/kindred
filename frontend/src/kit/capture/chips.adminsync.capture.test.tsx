// Capture proof for family `chip` (03c, commit A): admin Sync tab chips (dry run, queued job, queue position, pulse dot).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { SyncTab } from '../../components/admin/SyncTab'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

const idle = { status: 'idle' } as const

vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))
vi.mock('../../hooks/useSyncCompletionToasts', () => ({
  useSyncCompletionToasts: () => ({
    stranded_assignment_cleanup: {
      status: 'success',
      dry_run: true,
      summary: { created: 12, updated: 0, skipped: 0, errors: 0 },
    },
    _current_run: {
      type: 'daily',
      total_jobs: 6,
      completed_jobs: 2,
      remaining_jobs: ['sessions', 'persons', 'staff'],
    },
    _queue: [
      {
        id: 'q1',
        year: 2027,
        type: 'unified',
        service: 'all',
        position: 1,
        queued_at: '2027-03-01T10:00:00Z',
      },
      {
        id: 'q2',
        year: 2026,
        type: 'individual',
        service: 'persons',
        position: 2,
        queued_at: '2027-03-01T10:01:00Z',
      },
    ],
    family_camp_derived: idle,
    lodging_assignments: idle,
  }),
}))
vi.mock('./../../components/admin/SessionLineageAuditLine', () => ({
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

describe('chip capture 03c: admin Sync tab', () => {
  it('components/admin/SyncTab.tsx:355,:778,:805,:822 dry run, queued job, queue dot, queue position', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={client}>
        <SyncTab />
      </QueryClientProvider>
    )
    expectFixture('chip', 'sync-tab-dry-run-queue', normalisedHtml(container))
  })
})
