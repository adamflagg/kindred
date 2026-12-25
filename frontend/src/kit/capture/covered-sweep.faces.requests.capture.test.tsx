// Capture proof for family `button` (12b, commit A): the filled faces inside the request review
// panel (conflict dialog, bulk bar, bulk confirm) and its sibling modals, drawn from the UNMIGRATED
// code. Mocks follow toolbars.requests.capture.test.tsx.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import BunkSwapModal from '../../components/BunkSwapModal'
import MergeRequestsModal from '../../components/MergeRequestsModal'
import NewScenarioModal from '../../components/NewScenarioModal'
import RequestReviewPanel from '../../components/RequestReviewPanel'
import ScenarioEditModal from '../../components/ScenarioEditModal'
import SplitRequestModal from '../../components/SplitRequestModal'
import type { BunkWithCampers } from '../../types/app-types'
import type { BunkRequestsResponse, PersonsResponse } from '../../types/pocketbase-types'
import { expectFixture } from './fixture'
import { snip } from './snip'
import { CAPTURE_WAIT } from './wait'

const requests = [
  {
    id: 'req-1',
    requester_id: 9100,
    requestee_id: 9101,
    session_id: 1001,
    year: 2025,
    status: 'pending',
    request_type: 'bunk_with',
    confidence_score: 0.9,
  },
  {
    id: 'req-2',
    requester_id: 9100,
    requestee_id: 9102,
    session_id: 1001,
    year: 2025,
    status: 'pending',
    request_type: 'bunk_with',
    confidence_score: 0.6,
  },
]

const state = vi.hoisted(() => ({ conflicts: [] as unknown[] }))

vi.mock('../../hooks/useOptimisticValidation', () => ({
  useOptimisticValidation: () => ({
    conflicts: state.conflicts,
    hasConflicts: state.conflicts.length > 0,
    canSubmit: true,
    validateChange: () => state.conflicts,
    clearConflicts: () => {},
  }),
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn((name: string) => ({
      getFullList: vi.fn().mockResolvedValue(name === 'bunk_requests' ? requests : []),
      getList: vi.fn().mockResolvedValue({ items: [], totalItems: 0 }),
      update: vi.fn().mockResolvedValue({}),
    })),
    authStore: {
      isValid: true,
      token: 'mock-token',
      model: { id: 'admin' },
      onChange: vi.fn(),
      record: { id: 'admin', email: 'test@example.com' },
    },
  },
  isAuthenticated: vi.fn(() => true),
  getCurrentUser: vi.fn(() => ({ id: 'admin', email: 'test@example.com' })),
}))
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'test-user', email: 'test@example.com' }, isLoading: false }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../hooks/useScenario', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../hooks/useScenario')>()
  return {
    ...actual,
    useScenario: () => ({
      currentScenario: null,
      isProductionMode: true,
      scenarios: [],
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

const seedPersons = [
  { cm_id: 9100, first_name: 'Emma', last_name: 'Johnson', year: 2025 },
  { cm_id: 9101, first_name: 'Liam', last_name: 'Garcia', year: 2025 },
  { cm_id: 9102, first_name: 'Olivia', last_name: 'Chen', year: 2025 },
] as unknown as PersonsResponse[]

function withQuery(ui: React.ReactElement) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  )
}

async function renderPanel(): Promise<void> {
  render(withQuery(<RequestReviewPanel sessionId={1001} year={2025} seedPersons={seedPersons} />))
  await waitFor(() => {
    if (document.querySelectorAll('[data-request-row-id]').length !== 2) throw new Error('rows')
  }, CAPTURE_WAIT)
}

function tickAll(): void {
  for (const row of Array.from(document.querySelectorAll<HTMLElement>('[data-request-row-id]'))) {
    fireEvent.click(row.querySelector<HTMLInputElement>('input[type="checkbox"]')!)
  }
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

function mergedRequest(id: string): BunkRequestsResponse {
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

describe('button capture 12b: request panel and sibling modals', () => {
  it('RequestReviewPanel.tsx:1636,:1644 bulk bar approve and merge (forestTouch / solidTouch)', async () => {
    await renderPanel()
    tickAll()
    await screen.findByText('2 selected', undefined, CAPTURE_WAIT)
    const bar = screen.getByRole('toolbar')
    expectFixture(
      'button',
      'request-review-panel-1636',
      snip([bar.querySelector('button.bg-forest-600')!])
    )
    expectFixture(
      'button',
      'request-review-panel-1644',
      snip([screen.getByTitle('Merge these two requests into one')])
    )
  })

  it('RequestReviewPanel.tsx:1709 bulk confirm approve and decline (approveMd / rejectMd)', async () => {
    await renderPanel()
    tickAll()
    await screen.findByText('2 selected', undefined, CAPTURE_WAIT)
    const bar = screen.getByRole('toolbar')
    fireEvent.click(bar.querySelector('button.bg-forest-600')!)
    const approve = await screen.findByRole('dialog', undefined, CAPTURE_WAIT)
    expectFixture(
      'button',
      'request-review-panel-1709-approve',
      snip([
        Array.from(approve.querySelectorAll('button')).find((b) => b.textContent === 'Approve')!,
      ])
    )
    fireEvent.click(screen.getByText('Cancel'))
    fireEvent.click(bar.querySelector('button.bg-destructive')!)
    const decline = await screen.findByRole('dialog', undefined, CAPTURE_WAIT)
    expectFixture(
      'button',
      'request-review-panel-1709-decline',
      snip([
        Array.from(decline.querySelectorAll('button')).find((b) => b.textContent === 'Decline')!,
      ])
    )
  })

  it('RequestReviewPanel.tsx:1597,:1604 conflict dialog merge and create anyway (solidMdIcon / amberMd)', async () => {
    state.conflicts = [
      {
        conflictingRequestId: 'req-2',
        conflictingRequest: { ...requests[1], source_field: 'share_bunk_with' },
        suggestedResolution: 'merge',
      },
    ]
    try {
      await renderPanel()
      const row = document.querySelector<HTMLElement>('[data-request-row-id]')!
      fireEvent.click(
        Array.from(row.querySelectorAll('button')).find((b) => b.textContent === 'Bunk With')!
      )
      fireEvent.click(await within(row).findByText('Not Bunk With', undefined, CAPTURE_WAIT))
      const merge = await screen.findByText('Merge Requests', undefined, CAPTURE_WAIT)
      expectFixture('button', 'request-review-panel-1597', snip([merge.closest('button')!]))
      expectFixture(
        'button',
        'request-review-panel-1604',
        snip([screen.getByText('Create Anyway')])
      )
    } finally {
      state.conflicts = []
    }
  })

  it('BunkSwapModal.tsx:106 confirm swap (solidMdShadow)', () => {
    const source = bunk('g9', 'G-9', 'F')
    render(
      <BunkSwapModal
        source={source}
        allBunks={[source, bunk('g3', 'G-3', 'F')]}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />
    )
    expectFixture('button', 'bunk-swap-modal-106', snip([screen.getByText('Confirm swap')]))
  })

  it('NewScenarioModal.tsx:261 and ScenarioEditModal.tsx:152 submit (solidMdBase)', () => {
    const { unmount } = render(
      withQuery(
        <NewScenarioModal sessionId={1000001} onClose={vi.fn()} onScenarioCreated={vi.fn()} />
      )
    )
    expectFixture('button', 'new-scenario-modal-261', snip([screen.getByText('Create Scenario')]))
    unmount()
    render(
      withQuery(
        <ScenarioEditModal
          scenario={{ id: 'scenario-a', name: 'Plan A', description: 'first' }}
          onClose={vi.fn()}
          onSave={vi.fn()}
          isOpen
          nonce={1}
        />
      )
    )
    expectFixture('button', 'scenario-edit-modal-152', snip([screen.getByText('Save Changes')]))
  })

  it('MergeRequestsModal.tsx:351 and SplitRequestModal.tsx:474 primary (solidMdIconDim)', () => {
    const { unmount } = render(
      withQuery(
        <MergeRequestsModal
          isOpen
          onClose={() => {}}
          requests={[mergedRequest('req_1'), mergedRequest('req_2')]}
          onMergeComplete={() => {}}
        />
      )
    )
    expectFixture(
      'button',
      'merge-requests-modal-351',
      snip([
        screen
          .getAllByText('Merge Requests')
          .map((el) => el.closest('button'))
          .find(Boolean)!,
      ])
    )
    unmount()
    render(
      withQuery(
        <SplitRequestModal
          isOpen
          onClose={() => {}}
          request={mergedRequest('req_merged')}
          sourceLinks={[
            { original_request_id: 'orig_1', source_field: 'share_bunk_with', is_primary: true },
            { original_request_id: 'orig_2', source_field: 'bunking_notes' },
          ]}
          onSplitComplete={() => {}}
        />
      )
    )
    expectFixture(
      'button',
      'split-request-modal-474',
      snip([
        screen
          .getAllByText('Split Request')
          .map((el) => el.closest('button'))
          .find(Boolean)!,
      ])
    )
  })
})
