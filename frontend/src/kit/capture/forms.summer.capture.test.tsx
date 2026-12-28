// Kit capture 09a (checkbox): Summer surfaces. Harnesses follow each component's own test.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, vi } from 'vitest'

import BunkSwapModal from '../../components/BunkSwapModal'
import GraphDisplayMenu from '../../components/graph/GraphDisplayMenu'
import GraphFilterTree from '../../components/graph/filter/GraphFilterTree'
import MergeRequestsModal from '../../components/MergeRequestsModal'
import NewScenarioModal from '../../components/NewScenarioModal'
import OptimizeBunksButton from '../../components/OptimizeBunksButton'
import SplitRequestModal from '../../components/SplitRequestModal'
import { ViewAsPermissionPicker } from '../../components/ViewAsPermissionPicker'
import { permissionGroups } from '../../utils/permissionNames'
import { SolverFiltersBar } from '../../pages/summer/SolverDebugPage/SolverFiltersBar'
import { DEFAULT_VISIBLE_COLUMNS } from '../../pages/summer/SolverDebugPage/solverColumns'
import type { BunkWithCampers } from '../../types/app-types'
import type { BunkRequestsResponse } from '../../types/pocketbase-types'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'

vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn(() => ({ getFullList: vi.fn(() => Promise.resolve([])) })),
    authStore: {
      isValid: true,
      model: { id: 'test-user' },
      onChange: vi.fn(),
      record: { id: 'test-user', email: 'test@example.com' },
    },
  },
  isAuthenticated: vi.fn(() => true),
  getCurrentUser: vi.fn(() => ({ id: 'test-user', email: 'test@example.com' })),
}))
vi.mock('../../hooks/useScenario', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useScenario')>()
  return {
    ...actual,
    useScenario: () => ({
      currentScenario: null,
      isProductionMode: true,
      scenarios: [
        { id: 'scn7x2k9qw3mnbv', name: 'Option A', session_cm_id: 1000001, is_active: true },
      ],
      isLoading: false,
      isMutating: false,
      error: null,
      loadScenarios: vi.fn(),
      createScenario: vi.fn(),
      selectScenario: vi.fn(),
      updateScenario: vi.fn(),
      deleteScenario: vi.fn(),
      clearScenario: vi.fn(),
    }),
  }
})
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2026,
  useCurrentYear: () => ({ currentYear: 2026, setCurrentYear: vi.fn() }),
}))

function withQuery(ui: React.ReactElement) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {ui}
    </QueryClientProvider>
  )
}

function bunk(id: string, name: string, gender: 'M' | 'F'): BunkWithCampers {
  return {
    id,
    cm_id: 1001,
    name,
    gender,
    is_active: true,
    sort_order: 0,
    year: 2026,
    created: '2026-01-01T00:00:00Z',
    updated: '2026-01-01T00:00:00Z',
    collectionId: 'bunks',
    collectionName: 'bunks',
    campers: [],
    occupancy: 0,
    utilization: 0,
  } as unknown as BunkWithCampers
}

function request(id: string): BunkRequestsResponse {
  return {
    id,
    collectionId: 'bunk_requests',
    collectionName: 'bunk_requests',
    created: '2025-01-01T00:00:00Z',
    updated: '2025-01-01T00:00:00Z',
    requester_id: 12345,
    requestee_id: 67890,
    request_type: 'bunk_with',
    session_id: 1000001,
    confidence_score: 0.95,
    source_field: 'share_bunk_with',
    source_fields: ['share_bunk_with', 'bunking_notes'],
    status: 'pending',
    year: 2025,
    metadata: { merged_from: ['req_original_1', 'req_original_2'] },
  } as unknown as BunkRequestsResponse
}

describe('checkbox capture: summer', () => {
  it('SolverFiltersBar.default', async () => {
    const { container } = render(
      <SolverFiltersBar
        filters={{}}
        onFiltersChange={vi.fn()}
        visibleColumns={DEFAULT_VISIBLE_COLUMNS}
        onColumnsChange={vi.fn()}
        sessions={[{ cm_id: 1000001, name: 'Session 1', year: 2026 }]}
        onExport={vi.fn()}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: /columns/i }))
    expectFixture('checkbox', 'solver-filters-bar-default', boxSites(container))
  })

  it('BunkSwapModal.open', () => {
    const source = bunk('g9', 'G-9', 'F')
    render(
      <BunkSwapModal
        source={source}
        allBunks={[source, bunk('g3', 'G-3', 'F'), bunk('g5', 'G-5', 'F')]}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />
    )
    expectFixture('checkbox', 'bunk-swap-modal-open', boxSites(document.body))
  })

  it('ViewAsPermissionPicker.some', () => {
    const { container } = render(
      <ViewAsPermissionPicker
        groups={permissionGroups(
          ['bunking.manage', 'financial_aid.casework', 'financial_aid.rules', 'financial_aid.view'],
          undefined
        )}
        selected={['financial_aid.rules']}
        onChange={vi.fn()}
      />
    )
    expectFixture('checkbox', 'view-as-permission-picker-some', boxSites(container))
  })

  it('NewScenarioModal.open', () => {
    render(<NewScenarioModal sessionId={1000001} onClose={vi.fn()} onScenarioCreated={vi.fn()} />)
    expectFixture('checkbox', 'new-scenario-modal-open', boxSites(document.body))
  })

  it('MergeRequestsModal.open', () => {
    render(
      withQuery(
        <MergeRequestsModal
          isOpen
          onClose={() => {}}
          requests={[request('req_1'), request('req_2')]}
          onMergeComplete={() => {}}
        />
      )
    )
    expectFixture('checkbox', 'merge-requests-modal-open', boxSites(document.body))
  })

  it('SplitRequestModal.mixed', () => {
    render(
      withQuery(
        <SplitRequestModal
          isOpen
          onClose={() => {}}
          request={request('req_merged')}
          sourceLinks={[
            { original_request_id: 'orig_1', source_field: 'share_bunk_with', is_primary: true },
            { original_request_id: 'orig_2', source_field: 'bunking_notes' },
          ]}
          onSplitComplete={() => {}}
        />
      )
    )
    expectFixture('checkbox', 'split-request-modal-mixed', boxSites(document.body))
  })

  it('OptimizeBunksButton.menu', () => {
    render(
      <OptimizeBunksButton
        isSolving={false}
        isApplyingResults={false}
        onRunSolver={vi.fn()}
        respectLocks
        onRespectLocksChange={vi.fn()}
        lockedCount={3}
        unlockedCount={5}
      />
    )
    fireEvent.click(screen.getByLabelText('Select optimization level'))
    expectFixture('checkbox', 'optimize-bunks-button-menu', boxSites(document.body))
  })

  it('GraphDisplayMenu.open', async () => {
    const { container } = render(
      <GraphDisplayMenu
        showBubbles
        onToggleBubbles={vi.fn()}
        showUnits
        onToggleUnits={vi.fn()}
        crossScope={false}
        onToggleCrossScope={vi.fn()}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: /display/i }))
    expectFixture('checkbox', 'graph-display-menu-open', boxSites(container))
  })

  it('GraphFilterTree.expanded', () => {
    const { container } = render(
      <GraphFilterTree
        selectedUnits={[]}
        selectedBunks={[]}
        allBunks={[
          { cmId: 1, name: 'B-3' },
          { cmId: 2, name: 'G-3' },
          { cmId: 5, name: 'B-5' },
        ]}
        onAddUnit={vi.fn()}
        onRemoveUnit={vi.fn()}
        onAddBunk={vi.fn()}
        onRemoveBunk={vi.fn()}
        onClear={vi.fn()}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: /expand galil/i }))
    expectFixture('checkbox', 'graph-filter-tree-expanded', boxSites(container))
  })
})
