// Kit capture 12c (date): SyncTab's end-time text (year card and global card) in two time zones (commit A).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { SyncTab } from '../../components/admin/SyncTab'
import { expectFixture } from './fixture'
import { useZone, ZONES } from './dateZones'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))

const done = (end_time: string) => ({
  status: 'success',
  end_time,
  summary: { created: 1, updated: 2, skipped: 0, errors: 0, duration: 4.2 },
})
const endTime = '2026-07-04T23:30:00Z'
vi.mock('../../hooks/useSyncCompletionToasts', () => ({
  useSyncCompletionToasts: () =>
    new Proxy(
      {},
      {
        get: (_target, key) =>
          key === 'persons' || key === 'staff_lookups'
            ? done(endTime)
            : String(key).startsWith('_')
              ? undefined
              : { status: 'idle' },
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

describe.each(ZONES)('SyncTab end time in %s', (zone, tag) => {
  useZone(zone)

  it('year card and global card', () => {
    const { container } = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <SyncTab />
      </QueryClientProvider>
    )
    fireEvent.click(screen.getByText('Global Definitions'))
    const lines = Array.from(container.querySelectorAll('div.truncate.text-xs')).filter((el) =>
      /\d{1,2}:\d{2}\s?[AP]M/.test(el.textContent ?? '')
    )
    if (lines.length < 2)
      throw new Error(`expected a year card and a global card, saw ${lines.length}`)
    expectFixture('date', `sync-tab-441-${tag}`, normalisedOuterHtml(lines[0]!))
    expectFixture('date', `sync-tab-1045-${tag}`, normalisedOuterHtml(lines[lines.length - 1]!))
  })
})
