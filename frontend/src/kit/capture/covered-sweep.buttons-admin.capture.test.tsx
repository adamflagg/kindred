// Kit capture 12d3, commit A (admin): the button faces admin/Manage draws with raw classes today, pinned on the
// UNMIGRATED code. Data follows the components' own tests; fictional throughout.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router'
import { describe, it, vi } from 'vitest'

import { AddCoordsPanel } from '../../components/admin/geo/AddCoordsPanel'
import { CanonicalReferenceList } from '../../components/admin/geo/CanonicalReferenceList'
import { NonCanonicalsPanel } from '../../components/admin/geo/NonCanonicalsPanel'
import { LodgingAliasForm } from '../../components/admin/lodging/LodgingAliasForm'
import { UnitAreaGroup } from '../../components/admin/lodging/UnitAreaGroup'
import { makeProps } from '../../components/admin/users/testFixtures'
import { PermissionsTab } from '../../components/admin/users/PermissionsTab'
import { RoleDrawer } from '../../components/admin/users/RoleDrawer'
import { SummerSetupPage } from '../../components/admin/SummerSetupPage'
import ProcessRequestOptions from '../../components/admin/ProcessRequestOptions'
import { SyncTab } from '../../components/admin/SyncTab'
import { useAllCanonicals, useCanonicalSources } from '../../hooks/useGeoData'
import type { CanonicalEntry, GapItem, SourcesResponse } from '../../services/geoService'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

const idle = { status: 'idle' } as const

vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))
vi.mock('../../hooks/useSyncCompletionToasts', () => ({
  useSyncCompletionToasts: () => ({
    family_camp_derived: idle,
    lodging_assignments: idle,
    staff_skills: idle,
    financial_aid_applications: idle,
    aid_postings: idle,
    household_demographics: idle,
    camper_dietary: idle,
    quest_registrations: idle,
    staff_applications: idle,
    staff_vehicle_info: idle,
    stranded_assignment_cleanup: idle,
    persons: idle,
    staff_lookups: idle,
    staff: idle,
    camper_transportation: idle,
  }),
}))
vi.mock('../../components/admin/SessionLineageAuditLine', () => ({
  SessionLineageAuditLine: () => <div />,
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

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: vi.fn(),
    hasAnyPermission: vi.fn(),
    isAdmin: true,
    permissions: [],
  }),
}))
vi.mock('../../hooks/usePermissionDescriptions', () => ({
  usePermissionDescriptions: () => ({ data: [], isError: false }),
  useSaveDescription: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u-admin' } }),
}))
vi.mock('../../components/admin/users/UserDrawer', () => ({
  UserDrawer: () => <div />,
}))
vi.mock('../../hooks/useGeoData', () => ({
  useAllCanonicals: vi.fn(),
  useCanonicalSources: vi.fn(),
}))

vi.mock('../../hooks/useSolverConfig', () => ({
  useSolverConfig: () => ({
    data: {
      sections: [
        {
          id: 'test-section',
          name: 'Test Section',
          description: 'Test',
          configs: [
            {
              id: 'cfg_test_key',
              config_key: 'test_key',
              value: '10',
              description: 'A test config',
              metadata: {
                friendly_name: 'Test Setting',
                business_category: 'solver',
                component_type: 'number',
              },
            },
          ],
        },
      ],
    },
    isLoading: false,
    error: null,
  }),
}))
vi.mock('../../hooks/useSolverConfigMutation', () => ({
  useUpdateSolverConfig: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useResetSolverConfig: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    files: { getURL: vi.fn() },
    collection: () => ({
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn(),
      getFullList: vi.fn().mockResolvedValue([
        {
          id: 'pb1',
          cm_id: 1000001,
          name: 'Session 2',
          session_type: 'main',
          year: 2025,
          start_date: '2025-06-01',
        },
      ]),
    }),
  },
}))

const wrap = (ui: React.ReactElement) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    {ui}
  </QueryClientProvider>
)

const gap = (name: string, count: number): GapItem => ({
  name,
  count,
  percentage: 5,
  source_count: 2,
  state_distribution: { CA: 3 },
})

const entry: CanonicalEntry = {
  canonical_name: 'Riverside Elementary',
  city: 'Oakland',
  state: 'CA',
  country: '',
  source: 'nces',
  has_coords: true,
  camper_count: 12,
}
const sources: SourcesResponse = {
  canonical_name: 'Riverside Elementary',
  city: 'Oakland',
  state: 'CA',
  country: '',
  sources: [
    { original_value: 'Riverside Elem', count: 3, confidence: 0.8, state_distribution: { CA: 3 } },
  ],
}

describe('button faces, admin (12d3, unmigrated)', () => {
  it('config-tab:180 renders as captured', () => {
    render(
      wrap(
        <MemoryRouter initialEntries={['/summer/setup/optimizer']}>
          <Routes>
            <Route path="/summer/setup/:tab" element={<SummerSetupPage />} />
          </Routes>
        </MemoryRouter>
      )
    )
    expectFixture(
      'button',
      'config-tab-180',
      normalisedOuterHtml(screen.getByRole('button', { name: /Reset to Defaults/ }))
    )
  })

  it('process-request-options:332 renders as captured', () => {
    render(
      wrap(
        <ProcessRequestOptions isOpen onClose={vi.fn()} onSubmit={vi.fn()} isProcessing={false} />
      )
    )
    expectFixture(
      'button',
      'process-request-options-332',
      normalisedOuterHtml(screen.getByRole('button', { name: 'Cancel' }))
    )
  })

  describe('sync-tab', () => {
    it(':462, :485 and :1055 render as captured', async () => {
      const { container } = render(wrap(<SyncTab />))
      const advanced = screen.getByTitle('Advanced options')
      expectFixture(
        'button',
        'sync-tab-462',
        normalisedOuterHtml(advanced.previousElementSibling as HTMLElement)
      )
      const runs = () =>
        Array.from(container.querySelectorAll('button')).filter(
          (b) => b.className.includes('mt-3') && b.className.includes('w-full')
        )
      expectFixture('button', 'sync-tab-485', normalisedOuterHtml(runs()[0] as HTMLElement))
      await userEvent.click(screen.getByText('Global Definitions').closest('button')!)
      const all = runs()
      expectFixture(
        'button',
        'sync-tab-1055',
        normalisedOuterHtml(all[all.length - 1] as HTMLElement)
      )
    })
  })

  describe('geo', () => {
    it('add-coords-panel:37 and :65 render as captured', () => {
      render(
        <AddCoordsPanel
          gaps={[gap('Riverside Elementary', 14)]}
          onAdd={vi.fn()}
          onBatchResolve={vi.fn()}
          isBatchResolving={false}
          isOpen
          onToggle={vi.fn()}
        />
      )
      expectFixture(
        'button',
        'add-coords-panel-37',
        normalisedOuterHtml(screen.getByRole('button', { name: /Auto-fill All/ }))
      )
      expectFixture(
        'button',
        'add-coords-panel-65',
        normalisedOuterHtml(screen.getByRole('button', { name: 'Add' }))
      )
    })

    it('non-canonicals-panel:79 renders as captured', () => {
      render(
        <NonCanonicalsPanel
          grouped={[gap('Riverside Elem', 4)]}
          ungrouped={[]}
          onResolve={vi.fn()}
          isOpen
          onToggle={vi.fn()}
        />
      )
      expectFixture(
        'button',
        'non-canonicals-panel-79',
        normalisedOuterHtml(screen.getByRole('button', { name: /^Resolve$/ }))
      )
    })

    it('canonical-reference-list:265 and :352 render as captured', async () => {
      vi.mocked(useAllCanonicals).mockReturnValue({
        data: { results: [entry] },
        isLoading: false,
      } as never)
      vi.mocked(useCanonicalSources).mockReturnValue({ data: sources, isLoading: false } as never)
      render(
        <CanonicalReferenceList
          category="school"
          year={2025}
          onReassignSource={vi.fn()}
          onMerge={vi.fn()}
        />
      )
      expectFixture(
        'button',
        'canonical-reference-list-265',
        normalisedOuterHtml(screen.getByRole('button', { name: 'Merge canonical' }))
      )
      await userEvent.click(screen.getByText('Riverside Elementary'))
      expectFixture(
        'button',
        'canonical-reference-list-352',
        normalisedOuterHtml(await screen.findByRole('button', { name: /Fix/ }, CAPTURE_WAIT))
      )
    })
  })

  describe('lodging', () => {
    it('lodging-alias-form:183 renders as captured', () => {
      render(<LodgingAliasForm units={[]} aliases={[]} onSaved={vi.fn()} onCancel={vi.fn()} />)
      expectFixture(
        'button',
        'lodging-alias-form-183',
        normalisedOuterHtml(screen.getByRole('button', { name: /Set a year window/ }))
      )
    })

    it('unit-area-group:61 renders as captured', () => {
      render(
        <table>
          <UnitAreaGroup
            group={{ areaId: 'area_1', areaName: 'North Hill', sortOrder: 1, units: [] }}
            sort={{ field: 'name', desc: false }}
            isCollapsed={false}
            selected={new Set()}
            onToggleCollapse={vi.fn()}
            onToggleSelect={vi.fn()}
            onEdit={vi.fn()}
            onConfirm={vi.fn()}
            onDeactivate={vi.fn()}
          />
        </table>
      )
      expectFixture(
        'button',
        'unit-area-group-61',
        normalisedOuterHtml(screen.getByRole('button', { name: /North Hill/ }))
      )
    })
  })

  describe('users', () => {
    it('permissions-tab:315 renders as captured', () => {
      render(
        <MemoryRouter>
          <PermissionsTab {...makeProps()} />
        </MemoryRouter>
      )
      const holders = within(screen.getByTestId('perm-bunking.manage')).getByRole('button', {
        name: /^2 people$/,
      })
      expectFixture('button', 'permissions-tab-315', normalisedOuterHtml(holders))
    })

    it('role-drawer:508 renders as captured', async () => {
      const props = makeProps()
      render(
        wrap(
          <MemoryRouter>
            <RoleDrawer
              roleId="r-fin"
              data={props.data}
              registry={props.registry}
              url={props.url}
              onClose={vi.fn()}
              onCreated={vi.fn()}
            />
          </MemoryRouter>
        )
      )
      await userEvent.click(screen.getByRole('button', { name: 'Edit role' }))
      expectFixture(
        'button',
        'role-drawer-508',
        normalisedOuterHtml(
          await screen.findByRole('button', { name: /Delete this role/ }, CAPTURE_WAIT)
        )
      )
    })
  })
})
