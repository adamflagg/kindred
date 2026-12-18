// Kit capture 02b (cards): SyncTab's card surfaces (mode box, job cards, global-definition cards).
// Mocks follow tabs.sync.capture.test.tsx and admin/SyncTab.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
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

function renderTab() {
  return render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <SyncTab />
    </QueryClientProvider>
  )
}

describe('card surfaces: SyncTab', () => {
  it('card-sync-tab', async () => {
    const { container } = renderTab()
    const box = container.querySelector('div.bg-card.shadow-lodge-sm.overflow-hidden.rounded-xl')
    if (!box) throw new Error('mode box not found')
    expectFixture('card', 'sync-tab-513', normalisedOuterHtml(box))
    const jobCards = Array.from(container.querySelectorAll('div.hover\\:border-primary\\/30'))
    if (jobCards.length === 0) throw new Error('no job cards')
    expectFixture('card', 'sync-tab-336', normalisedOuterHtml(jobCards[0]!))
    await userEvent.click(screen.getByText('Global Definitions').closest('button')!)
    const all = Array.from(container.querySelectorAll('div.hover\\:border-primary\\/30'))
    const globalCard = all.at(-1)
    if (all.length <= jobCards.length || !globalCard) throw new Error('no global card')
    expectFixture('card', 'sync-tab-979', normalisedOuterHtml(globalCard))
  })
})
