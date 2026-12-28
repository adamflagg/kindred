// Capture proof for family `button` (12a, commit A): admin Sync, geo dialogs and user/role screens.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { MergeDialog } from '../../components/admin/geo/MergeDialog'
import { ResolveDialog } from '../../components/admin/geo/ResolveDialog'
import { makeProps } from '../../components/admin/users/testFixtures'
import { SyncTab } from '../../components/admin/SyncTab'
import { useAllCanonicals, useCreateOverride, useMergeCanonical } from '../../hooks/useGeoData'
import { expectFixture } from './fixture'
import { snip } from './snip'

const idle = { status: 'idle' } as const

vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))
vi.mock('../../hooks/useSyncCompletionToasts', () => ({
  useSyncCompletionToasts: () => ({
    _daily_sync_running: true,
    _cancelable: true,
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

vi.mock('../../hooks/useGeoData', () => ({
  useAllCanonicals: vi.fn(),
  useCreateOverride: vi.fn(),
  useApproveSuggested: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useMergeCanonical: vi.fn(),
}))

const mockIsAdmin = true
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: vi.fn(),
    hasAnyPermission: vi.fn(),
    isAdmin: mockIsAdmin,
    permissions: [],
  }),
}))
vi.mock('../../hooks/usePermissionDescriptions', () => ({
  usePermissionDescriptions: () => ({ data: undefined }),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-admin' },
    isLoading: false,
    isAuthenticated: true,
    logout: vi.fn(),
  }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: () => ({ create: vi.fn(), update: vi.fn(), delete: vi.fn() }),
  },
}))

const q = (sel: string) => Array.from(document.body.querySelectorAll(sel))
const byText = (text: string | RegExp, sel = 'button') =>
  q(sel).filter((el) =>
    typeof text === 'string' ? el.textContent.trim() === text : text.test(el.textContent)
  )

const canonicals = {
  data: {
    results: [
      {
        canonical_name: 'Oak Valley Middle',
        city: 'Oakland',
        state: 'CA',
        country: '',
        source: 'nces',
        has_coords: true,
        camper_count: 10,
      },
    ],
  },
  isLoading: false,
}
const asHook = <T,>(v: unknown) => v as T

describe('button capture 12a: admin', () => {
  it('admin/SyncTab.tsx:639,:666,:688,:878 cancel, run sync, run phase, refresh cache', () => {
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <SyncTab />
      </QueryClientProvider>
    )
    const full = snip([
      ...q('button[title="Cancel the currently running sync"]'),
      ...byText(/Run Sync/).filter((b) => b.classList.contains('bg-forest-700')),
      ...q('button[title="Clear cached data and force refresh from server"]'),
    ])
    fireEvent.click(byText('Phase')[0]!)
    expectFixture(
      'button',
      'sync-tab-639',
      `${full}\n${snip(byText(/Run Phase/).filter((b) => b.classList.contains('bg-forest-700')))}`
    )
  })

  it('admin/geo/MergeDialog.tsx:178,:182 cancel and merge', () => {
    vi.mocked(useAllCanonicals).mockReturnValue(asHook(canonicals))
    vi.mocked(useMergeCanonical).mockReturnValue(asHook({ mutateAsync: vi.fn(), isPending: false }))
    render(
      <MergeDialog
        open
        onClose={vi.fn()}
        sourceCanonical="Riverside Elementary"
        category="school"
        year={2025}
      />
    )
    expectFixture(
      'button',
      'merge-dialog-178',
      snip(q('button').filter((b) => /bg-(card|forest-700)( |$)/.test(b.className)))
    )
  })

  it('admin/geo/ResolveDialog.tsx:205,:317,:377,:383 save, save, back, save', async () => {
    vi.mocked(useAllCanonicals).mockReturnValue(asHook(canonicals))
    vi.mocked(useCreateOverride).mockReturnValue(asHook({ mutateAsync: vi.fn(), isPending: false }))
    const user = userEvent.setup()
    const modeB = render(
      <ResolveDialog
        open
        onClose={vi.fn()}
        gapName="Hillcrest High"
        gapType="canonical_no_coords"
        category="school"
        year={2025}
      />
    )
    const coords = snip(q('button.bg-forest-700'))
    modeB.unmount()
    render(
      <ResolveDialog
        open
        onClose={vi.fn()}
        gapName="Hillcrest High"
        gapType="non_canonical_grouped"
        category="school"
        year={2025}
      />
    )
    const mapping = snip(q('button.bg-forest-700'))
    await user.click(screen.getByRole('button', { name: /create new/i }))
    const create = snip(q('button.bg-card, button.bg-forest-700'))
    expectFixture('button', 'resolve-dialog-205', `${coords}\n${mapping}\n${create}`)
  })

  it('admin/users/RolesMatrix.tsx:81 new role', async () => {
    const { RolesMatrix } = await import('../../components/admin/users/RolesMatrix')
    render(
      <MemoryRouter>
        <RolesMatrix {...makeProps()} />
      </MemoryRouter>
    )
    expectFixture('button', 'roles-matrix-81', snip(byText('New role')))
  })

  it('admin/users/RoleDrawer.tsx:220,:251,:493 show in users, edit role, delete confirm', async () => {
    const { RoleDrawer } = await import('../../components/admin/users/RoleDrawer')
    const props = makeProps()
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <MemoryRouter>
          <RoleDrawer
            roleId="r-exec"
            data={props.data}
            registry={props.registry}
            url={props.url}
            onClose={vi.fn()}
            onCreated={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    )
    const view = snip([...byText('Show in Users'), ...byText('Edit role')])
    await userEvent.click(byText('Edit role')[0]!)
    await userEvent.click(byText('Delete this role')[0]!)
    expectFixture(
      'button',
      'role-drawer-220',
      `${view}\n${snip([...byText('Delete role'), ...byText('Keep it')])}`
    )
  })
})
