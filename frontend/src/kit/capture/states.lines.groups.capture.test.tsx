// Capture proof for family `state` (07b, commit A): lock-group panel and scenario modal.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
import { render, screen } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { stateOuterHtml } from './renderSnapshot'

let mockGroups: unknown[] = []
let mockMembers: unknown[] = []
let mockGroupsState: { isLoading?: boolean; isError?: boolean } = {}
let mockMembersError = false
let mockGroupsError = false
vi.mock('@tanstack/react-query', async () => {
  const actual =
    await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query')
  return {
    ...actual,
    useQuery: ({ queryKey }: { queryKey: unknown[] }) => {
      const key = String(queryKey[0] ?? '')
      if (key === 'locked-groups-panel') {
        return {
          data: mockGroups,
          isLoading: mockGroupsState.isLoading ?? false,
          isError: mockGroupsError,
          isLoadingError: mockGroupsError,
          error: null,
        }
      }
      if (key === 'locked-group-members-panel') {
        return {
          data: mockMembers,
          isLoading: false,
          isError: mockMembersError,
          isLoadingError: mockMembersError,
          error: null,
        }
      }
      return { data: [], isLoading: false, isError: false, error: null }
    },
    useMutation: () => ({
      mutate: () => {},
      mutateAsync: () => Promise.resolve(),
      isPending: false,
    }),
    useQueryClient: () => ({ invalidateQueries: () => {} }),
  }
})
vi.mock('../../lib/pocketbase', () => ({
  pb: { collection: () => ({ getList: () => Promise.resolve({ items: [] }) }) },
}))
vi.mock('../../hooks/useCurrentYear', async () => ({
  ...(await vi.importActual<object>('../../hooks/useCurrentYear')),
  useYear: () => 2026,
}))
vi.mock('../../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    isActionBarVisible: false,
    isLockPanelOpen: true,
    groups: [],
    membersByGroup: {},
    selectedGroupId: null,
    setSelectedGroupId: vi.fn(),
    setIsLockPanelOpen: vi.fn(),
    scenarioId: 'scn-1',
    sessionPbId: 'sess-1',
    isDraftMode: true,
    getCamperLockGroup: () => null,
    addCamperToGroup: vi.fn(),
  }),
}))
vi.mock('../../hooks/useSyncStatusAPI', () => ({ useSyncStatusAPI: () => ({ data: undefined }) }))
vi.mock('../../components/ScenarioEditModal', () => ({ default: () => null }))
vi.mock('../../components/NewScenarioModal', () => ({ default: () => null }))

import LockGroupPanel from '../../components/LockGroupPanel'
import ScenarioManagementModal from '../../components/ScenarioManagementModal'
import { ScenarioContext } from '../../hooks/useScenario'
import type { ScenarioContextType } from '../../hooks/useScenario'

beforeEach(() => {
  mockGroups = []
  mockMembers = []
  mockGroupsState = {}
  mockMembersError = false
  mockGroupsError = false
})

function panel(selectedGroupId: string | null = null) {
  return render(
    <LockGroupPanel
      isOpen
      onClose={() => {}}
      sessionPbId="sess-1"
      scenarioId="scn-1"
      selectedGroupId={selectedGroupId}
    />
  )
}

function scenarioCtx(overrides: Partial<ScenarioContextType>): ScenarioContextType {
  return {
    currentScenario: null,
    isProductionMode: true,
    scenarios: [],
    isLoading: false,
    isMutating: false,
    error: null,
    loadScenarios: vi.fn().mockResolvedValue(undefined),
    createScenario: vi.fn(),
    selectScenario: vi.fn(),
    updateScenario: vi.fn().mockResolvedValue(undefined),
    deleteScenario: vi.fn().mockResolvedValue(undefined),
    clearScenario: vi.fn().mockResolvedValue(''),
    ...overrides,
  }
}

function modal(ctx: ScenarioContextType) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <ScenarioContext value={ctx}>
        <ScenarioManagementModal sessionId={1000001} onClose={vi.fn()} />
      </ScenarioContext>
    </QueryClientProvider>
  )
}

describe('state capture: groups and scenarios', () => {
  it('LockGroupPanel loading', () => {
    mockGroupsState = { isLoading: true }
    panel()
    expectFixture(
      'state',
      'lock-group-panel-loading',
      stateOuterHtml(screen.getByText('Loading groups...'))
    )
  })
  it('LockGroupPanel failed', () => {
    mockGroupsError = true
    const { container } = panel()
    expectFixture(
      'state',
      'lock-group-panel-failed',
      stateOuterHtml(container.ownerDocument.querySelector('[data-panel-error]') as Element)
    )
  })
  it('LockGroupPanel failed both', () => {
    mockGroupsError = true
    mockMembersError = true
    const { container } = panel()
    expectFixture(
      'state',
      'lock-group-panel-failed-both',
      stateOuterHtml(container.ownerDocument.querySelector('[data-panel-error]') as Element)
    )
  })
  it('LockGroupPanel empty', () => {
    panel()
    expectFixture(
      'state',
      'lock-group-panel-empty',
      stateOuterHtml(screen.getByText('No friend groups yet').parentElement as Element)
    )
  })
  it('LockGroupPanel empty in this area', () => {
    mockGroups = [{ id: 'group-abc', name: 'The Lovins', color: '#ec4899' }]
    // the group's one member is not among the area's campers, so the filter hides it
    mockMembers = [{ id: 'm1', group: 'group-abc', expand: { attendee: { person_id: 1000001 } } }]
    render(
      <LockGroupPanel
        isOpen
        onClose={() => {}}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        selectedArea="boys"
        campers={[]}
      />
    )
    const line = screen.queryByText('No friend groups in this area')
    if (line) {
      expectFixture(
        'state',
        'lock-group-panel-empty-in-area',
        stateOuterHtml(line.parentElement as Element)
      )
    } else {
      throw new Error('area-empty state not reached')
    }
  })
  it('LockGroupPanel no members', () => {
    mockGroups = [{ id: 'group-abc', name: 'The Lovins', color: '#ec4899' }]
    panel('group-abc')
    expectFixture(
      'state',
      'lock-group-panel-no-members',
      stateOuterHtml(screen.getByText(/No members yet/))
    )
  })
  it('ScenarioManagementModal loading', () => {
    modal(scenarioCtx({ isLoading: true }))
    expectFixture(
      'state',
      'scenario-management-modal-loading',
      stateOuterHtml(screen.getByText('Loading scenarios...'))
    )
  })
  it('ScenarioManagementModal empty', () => {
    modal(scenarioCtx({}))
    expectFixture(
      'state',
      'scenario-management-modal-empty',
      stateOuterHtml(screen.getByText('No draft scenarios yet').parentElement as Element)
    )
  })
})
