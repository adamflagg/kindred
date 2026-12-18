// Commit A for plan 13 (admin group): rendered DOM of the avatar, disclosure, pager and layout
// looks, pinned on the unmigrated code. Later commits migrate and these must still pass.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import type { RecordModel } from 'pocketbase'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { makeProps } from '../../components/admin/users/testFixtures'
import { normalisedHtml, normalisedOuterHtml } from './renderSnapshot'
import { expectFixture } from './fixture'

let mockIsAdmin = false
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: vi.fn(),
    hasAnyPermission: () => false,
    isAdmin: mockIsAdmin,
    permissions: [],
  }),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({
    user: { id: 'u-emma' },
    isLoading: false,
    isAuthenticated: true,
    logout: vi.fn(),
  }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: { files: { getURL: () => '/api/files/users/u1/olivia.png' } },
}))
vi.mock('../../components/admin/users/UserDrawer', () => ({
  UserDrawer: () => <div />,
}))

// SyncTab mocks (copied from SyncTab.test.tsx, reduced to what the render needs).
const idleStatus = { status: 'idle' } as const
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))
vi.mock('../../hooks/useSyncCompletionToasts', () => ({
  useSyncCompletionToasts: () =>
    new Proxy({}, { get: (_t, key) => (String(key).startsWith('_') ? undefined : idleStatus) }),
}))
vi.mock('../../components/admin/SessionLineageAuditLine', () => ({
  SessionLineageAuditLine: () => <div>lineage audit lines</div>,
}))
const notPending = { mutate: vi.fn(), isPending: false }
for (const hook of [
  'useRunIndividualSync',
  'useRunOnDemandSync',
  'useUnifiedSync',
  'useProcessRequests',
  'useFamilyCampDerivedSync',
  'useLodgingAssignmentsSync',
  'useStaffSkillsSync',
  'useFinancialAidApplicationsSync',
  'useAidPostingsSync',
  'useHouseholdDemographicsSync',
  'useCamperDietarySync',
  'useCamperTransportationSync',
  'useQuestRegistrationsSync',
  'useStaffApplicationsSync',
  'useStaffVehicleInfoSync',
  'useCancelQueuedSync',
  'useCancelRunningSync',
  'useRunPhaseSync',
]) {
  vi.doMock(`../../hooks/${hook}`, () => ({ [hook]: () => notPending }))
}
vi.mock('../../hooks/useSyncPhasesAPI', () => ({ useSyncPhasesAPI: () => ({ data: undefined }) }))

// GeoManagementPage mocks (copied from GeoManagementPage.test.tsx).
vi.mock('../../hooks/useGeoData', () => ({
  useGeoGaps: vi.fn(() => ({
    data: {
      canonical_no_coords: [{ name: 'Nowhere City', count: 2, percentage: 5, source_count: 1 }],
      non_canonical_grouped: [
        { name: 'Test', count: 5, percentage: 10, source_count: 1, state_distribution: {} },
      ],
      non_canonical_ungrouped: [
        { name: 'Other', count: 3, percentage: 6, source_count: 1, state_distribution: {} },
      ],
      total_gaps: 4,
    },
    isLoading: false,
  })),
  useAllCanonicals: vi.fn(() => ({
    data: {
      results: [
        {
          canonical_name: 'Riverside Elementary',
          city: 'Riverside',
          state: 'CA',
          country: 'US',
          source: 'confirmed',
          camper_count: 10,
        },
      ],
    },
    isLoading: false,
  })),
  useGeoOverrides: vi.fn(() => ({ data: [], isLoading: false })),
  useCreateOverride: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useDeleteOverride: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useCanonicalSearch: vi.fn(() => ({ data: null, isLoading: false })),
  useCanonicalSources: vi.fn(() => ({ data: null, isLoading: false })),
  useBatchResolveCoords: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useMergeCanonical: vi.fn(() => ({ mutateAsync: vi.fn(), isPending: false })),
  useApproveSuggested: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useRejectSuggested: vi.fn(() => ({ mutate: vi.fn(), isPending: false })),
  useGeoPagePrefetch: vi.fn(),
}))

const { UserAvatar } = await import('../../components/admin/users/UserAvatar')
const { UsersTable } = await import('../../components/admin/users/UsersTable')
const { SyncTab } = await import('../../components/admin/SyncTab')
const { GeoManagementPage } = await import('../../components/admin/geo/GeoManagementPage')

function user(avatar: string): RecordModel {
  return {
    id: 'u1',
    collectionId: 'users',
    collectionName: 'users',
    name: 'Olivia Chen',
    email: 'test@example.com',
    avatar,
  }
}

function qc(ui: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{ui}</QueryClientProvider>
}

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-07-01T12:00:00Z'), toFake: ['Date'] })
})
afterAll(() => {
  vi.useRealTimers()
})

describe('plan 13 capture: admin', () => {
  it('avatar: user avatar at 28 and 22 (initial) and 40 (photo)', () => {
    const a = render(<UserAvatar user={user('')} size={28} />)
    expectFixture('avatar', 'user-avatar-28', normalisedHtml(a.container))
    a.unmount()
    const b = render(<UserAvatar user={user('')} size={22} />)
    expectFixture('avatar', 'user-avatar-22', normalisedHtml(b.container))
    b.unmount()
    const c = render(<UserAvatar user={user('olivia.png')} size={40} />)
    expectFixture('avatar', 'user-avatar-photo-40', normalisedHtml(c.container))
  })

  it('disclosure: sync phase toggle (collapsed) and globals toggle (open)', async () => {
    const view = render(qc(<SyncTab />))
    const phase = screen.getAllByText(/\(\d+ jobs\)/)[0]!.closest('button')!
    await userEvent.click(phase)
    expectFixture('disclosure', 'sync-phase', normalisedOuterHtml(phase))
    const globals = screen.getByText('Global Definitions').closest('button')!
    await userEvent.click(globals)
    expectFixture('disclosure', 'sync-globals', normalisedOuterHtml(globals))
    view.unmount()
  })

  it('pager: the users pager, ruled (admin) and unruled (viewer)', () => {
    mockIsAdmin = true
    const a = render(
      <MemoryRouter>
        <UsersTable {...makeProps()} />
      </MemoryRouter>
    )
    const ruled = screen.getByTestId('users-pager')
    expect(ruled).toHaveClass('border-l')
    expectFixture('pager', 'users-pager-ruled', normalisedOuterHtml(ruled))
    a.unmount()
    mockIsAdmin = false
    const b = render(
      <MemoryRouter>
        <UsersTable {...makeProps()} />
      </MemoryRouter>
    )
    const plain = screen.getByTestId('users-pager')
    expect(plain).toHaveClass('ml-auto')
    expectFixture('pager', 'users-pager', normalisedOuterHtml(plain))
    b.unmount()
  })

  it('layout: the geo management split', () => {
    const view = render(
      qc(
        <MemoryRouter initialEntries={['/manage/geo/cities']}>
          <GeoManagementPage />
        </MemoryRouter>
      )
    )
    const split = view.container.querySelector('div.grid.min-h-0.flex-1.grid-cols-2')
    expect(split).not.toBeNull()
    expectFixture('layout', 'geo-management-split', normalisedOuterHtml(split!))
  })
})
