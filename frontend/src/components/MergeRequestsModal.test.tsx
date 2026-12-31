/**
 * TDD Tests for MergeRequestsModal
 *
 * Tests the modal for merging multiple bunk_requests into one.
 * Following TDD: These tests are written FIRST to define expected behavior.
 */

import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { KIT_NOTE_SCROLL } from '../kit/tokens'
import MergeRequestsModal from './MergeRequestsModal'
import { pb } from '../lib/pocketbase'
import type { BunkRequestsResponse } from '../types/pocketbase-types'
import { BunkRequestsRequestTypeOptions } from '../types/pocketbase-types'
import { queryKeys } from '../utils/queryKeys'
import { aidPicked, aidPicker, chooseAid } from '../test/aidPicker'

// Mock the useApiWithAuth hook
const mockFetchWithAuth = vi.fn()
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: mockFetchWithAuth,
  }),
}))

// Mock pocketbase with all required exports
const personsGetFullList = vi.fn(() => Promise.resolve([]))

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn(() => ({
      getFullList: (...args: unknown[]) => personsGetFullList(...(args as [])),
    })),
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

// Helper to create mock request objects
function createMockRequest(overrides: Partial<BunkRequestsResponse> = {}): BunkRequestsResponse {
  return {
    id: 'req_1',
    collectionId: 'bunk_requests',
    collectionName: 'bunk_requests',
    created: '2025-01-01T00:00:00Z',
    updated: '2025-01-01T00:00:00Z',
    requester_id: 12345,
    requestee_id: 67890,
    request_type: BunkRequestsRequestTypeOptions.bunk_with,
    session_id: 1000001,
    confidence_score: 0.95,
    source_field: 'share_bunk_with',
    status: 'pending',
    year: 2025,
    metadata: {},
    ...overrides,
  } as BunkRequestsResponse
}

function renderWithQueryClient(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  return render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>)
}

// Render with a pre-seeded QueryClient so tests can verify invalidation.
function renderWithSeededClient(ui: React.ReactElement, requesterId = 12345, year = 2025) {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  })
  // Seed every request-derived React Query key so we can assert invalidation.
  queryClient.setQueryData(queryKeys.bunkRequestsPrefix(), [])
  queryClient.setQueryData([...queryKeys.allBunkRequestsPrefix(), 1000001, year], [])
  queryClient.setQueryData([...queryKeys.personBunkRequestsPrefix(), requesterId, year], [])
  queryClient.setQueryData([...queryKeys.personAllBunkRequestsPrefix(), requesterId, year], [])
  queryClient.setQueryData([...queryKeys.requestSatisfactionPrefix(), requesterId], {})
  queryClient.setQueryData(queryKeys.cohortRequestRelationsPrefix(), [])
  return {
    queryClient,
    ...render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>),
  }
}

describe('MergeRequestsModal', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  describe('rendering', () => {
    it('renders nothing when not open', () => {
      const { container } = renderWithQueryClient(
        <MergeRequestsModal
          isOpen={false}
          onClose={() => {}}
          requests={[]}
          onMergeComplete={() => {}}
        />
      )

      expect(container).toBeEmptyDOMElement()
    })

    it('renders modal with title when open', () => {
      const requests = [createMockRequest({ id: 'req_1' }), createMockRequest({ id: 'req_2' })]

      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )

      // Title appears in the modal header
      expect(screen.getByRole('heading', { name: /merge requests/i })).toBeTruthy()
    })

    it('shows both requests in side-by-side comparison', () => {
      const requests = [
        createMockRequest({ id: 'req_1', source_field: 'share_bunk_with' }),
        createMockRequest({ id: 'req_2', source_field: 'bunking_notes' }),
      ]

      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )

      // Use getAllByText since source fields may appear in multiple places
      expect(screen.getAllByText('Bunk Request Form').length).toBeGreaterThan(0)
      expect(screen.getAllByText('Bunking Notes').length).toBeGreaterThan(0)
    })
  })

  describe('a long note', () => {
    it('scrolls between the title and the buttons, and an error stands by the buttons', async () => {
      mockFetchWithAuth.mockResolvedValueOnce({
        ok: false,
        json: async () => ({ detail: 'Merge refused' }),
      })
      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={[
            createMockRequest({ id: 'req_1', original_text: 'A very long note. '.repeat(200) }),
            createMockRequest({ id: 'req_2' }),
          ]}
          onMergeComplete={() => {}}
        />
      )

      const middle = screen.getByTestId('modal-body')
      expect(middle).toContainElement(screen.getByText(/A very long note/))
      expect(middle).toContainElement(aidPicker('Final request type'))
      expect(middle).not.toContainElement(screen.getByRole('heading', { name: 'Merge Requests' }))
      expect(middle).not.toContainElement(screen.getByRole('button', { name: 'Cancel' }))
      const merge = screen.getByRole('button', { name: 'Merge Requests' })
      expect(middle).not.toContainElement(merge)

      fireEvent.click(merge)
      expect(middle).not.toContainElement(await screen.findByText('Error: Merge refused'))
      expect(middle).toHaveClass('max-h-[calc(90vh-200px)]')
    })

    it('scrolls in a small box of its own, and so does the note beside it', () => {
      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={[
            createMockRequest({ id: 'req_1', original_text: 'First long note. '.repeat(200) }),
            createMockRequest({ id: 'req_2', original_text: 'Second long note. '.repeat(200) }),
          ]}
          onMergeComplete={() => {}}
        />
      )

      const boxes = [/First long note/, /Second long note/].map((text) =>
        screen.getByText(text).closest('.overflow-y-auto')
      )
      expect(boxes[0]).not.toBe(boxes[1])
      for (const box of boxes) {
        expect(box).toHaveClass(...KIT_NOTE_SCROLL.split(' '))
        expect(box).toHaveTextContent(/^Original:/)
        expect(box).not.toHaveTextContent('Confidence:')
      }
    })
  })

  describe('age preferences', () => {
    const age = (id: string, target: string) =>
      createMockRequest({
        id,
        request_type: BunkRequestsRequestTypeOptions.age_preference,
        requestee_id: 0,
        requested_person_name: '',
        age_preference_target: target,
      })
    const targets = (requests: BunkRequestsResponse[]) => {
      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )
      return screen.getAllByText('Target:').map((label) => label.parentElement?.textContent)
    }

    it('says which one asks for older and which for younger', () => {
      expect(targets([age('req_1', 'older'), age('req_2', 'younger')])).toEqual([
        'Target: Prefers older',
        'Target: Prefers younger',
      ])
    })

    it('says so where nobody chose', () => {
      expect(targets([age('req_1', 'older'), age('req_2', '')])).toEqual([
        'Target: Prefers older',
        'Target: Older or younger not chosen',
      ])
    })
  })

  describe('target selection', () => {
    it('provides radio buttons to select which target to keep', () => {
      const requests = [createMockRequest({ id: 'req_1' }), createMockRequest({ id: 'req_2' })]

      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )

      const radios = screen.getAllByRole('radio')
      expect(radios.length).toBeGreaterThanOrEqual(2)
    })

    it('first request is selected by default', () => {
      const requests = [createMockRequest({ id: 'req_1' }), createMockRequest({ id: 'req_2' })]

      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )

      const radios = screen.getAllByRole('radio')
      expect(radios[0]).toBeChecked()
    })
  })

  describe('request type selection', () => {
    it('shows request type dropdown', () => {
      const requests = [
        createMockRequest({
          id: 'req_1',
          request_type: BunkRequestsRequestTypeOptions.bunk_with,
        }),
        createMockRequest({
          id: 'req_2',
          request_type: BunkRequestsRequestTypeOptions.not_bunk_with,
        }),
      ]

      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )

      // Should have a way to select final type
      expect(aidPicker('Final request type')).toBeInTheDocument()
    })

    describe('starts as the type of the request being kept', () => {
      const requests = [
        createMockRequest({
          id: 'req_1',
          request_type: BunkRequestsRequestTypeOptions.bunk_with,
        }),
        createMockRequest({
          id: 'req_2',
          request_type: BunkRequestsRequestTypeOptions.not_bunk_with,
        }),
      ]
      const open = () =>
        renderWithQueryClient(
          <MergeRequestsModal
            isOpen={true}
            onClose={() => {}}
            requests={requests}
            onMergeComplete={() => {}}
          />
        )

      // The merge saves this type, so keeping the "not bunk with" one must not quietly turn it around.
      it('follows the kept request when staff pick the other one', () => {
        open()
        fireEvent.click(screen.getByDisplayValue('req_2'))
        expect(aidPicked('Final request type')).toBe('Not Bunk With')
      })

      it('still follows it after staff picked the type it already had', async () => {
        open()
        await chooseAid('Final request type', 'Bunk With')
        fireEvent.click(screen.getByDisplayValue('req_2'))
        expect(aidPicked('Final request type')).toBe('Not Bunk With')
      })

      it('stays on the type staff picked themselves', async () => {
        open()
        await chooseAid('Final request type', 'Age Preference')
        fireEvent.click(screen.getByDisplayValue('req_2'))
        expect(aidPicked('Final request type')).toBe('Age Preference')
      })
    })
  })

  describe('merge preview', () => {
    it('shows preview of combined source_fields', () => {
      const requests = [
        createMockRequest({ id: 'req_1', source_field: 'share_bunk_with' }),
        createMockRequest({ id: 'req_2', source_field: 'bunking_notes' }),
      ]

      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )

      // Should show merged source fields preview
      expect(screen.getByText(/source.*fields/i)).toBeInTheDocument()
    })

    it('names the types and the sources the way the Requests tab does', () => {
      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={[
            createMockRequest({
              id: 'req_1',
              source_field: 'staff_not_bunk_with',
              request_type: BunkRequestsRequestTypeOptions.not_bunk_with,
            }),
            createMockRequest({ id: 'req_2', source_field: 'bunk_request_form' }),
          ]}
          onMergeComplete={() => {}}
        />
      )

      const text = screen.getByRole('dialog').textContent
      expect(text).toContain('Type: Not Bunk With')
      expect(text).toContain('Combined Source Fields:Do NOT Share Bunk WithBunk Request Form')
      expect(text).not.toMatch(/[a-z]_[a-z]/)
    })
  })

  describe('merge action', () => {
    it('has a merge button', () => {
      const requests = [createMockRequest({ id: 'req_1' }), createMockRequest({ id: 'req_2' })]

      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )

      expect(screen.getByRole('button', { name: /merge/i })).toBeInTheDocument()
    })

    it('calls merge API with correct payload on confirm', async () => {
      const requests = [
        createMockRequest({
          id: 'req_1',
          request_type: BunkRequestsRequestTypeOptions.bunk_with,
        }),
        createMockRequest({
          id: 'req_2',
          request_type: BunkRequestsRequestTypeOptions.bunk_with,
        }),
      ]

      mockFetchWithAuth.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          merged_request_id: 'req_1',
          deleted_request_ids: ['req_2'],
          source_fields: ['share_bunk_with', 'bunking_notes'],
          confidence_score: 0.95,
        }),
      })

      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )

      const mergeButton = screen.getByRole('button', { name: /merge/i })
      fireEvent.click(mergeButton)

      await waitFor(() => {
        expect(mockFetchWithAuth).toHaveBeenCalledWith(
          expect.stringContaining('/api/requests/merge'),
          expect.objectContaining({
            method: 'POST',
            body: expect.stringContaining('"request_ids"'),
          })
        )
      })
    })

    it('calls onMergeComplete after successful merge', async () => {
      const requests = [createMockRequest({ id: 'req_1' }), createMockRequest({ id: 'req_2' })]

      const onMergeComplete = vi.fn()

      mockFetchWithAuth.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          merged_request_id: 'req_1',
          deleted_request_ids: ['req_2'],
          source_fields: [],
          confidence_score: 0.95,
        }),
      })

      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={onMergeComplete}
        />
      )

      const mergeButton = screen.getByRole('button', { name: /merge/i })
      fireEvent.click(mergeButton)

      await waitFor(() => {
        expect(onMergeComplete).toHaveBeenCalled()
      })
    })

    it('shows error message on merge failure', async () => {
      const requests = [createMockRequest({ id: 'req_1' }), createMockRequest({ id: 'req_2' })]

      mockFetchWithAuth.mockResolvedValueOnce({
        ok: false,
        json: async () => ({ detail: 'Merge failed' }),
      })

      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )

      const mergeButton = screen.getByRole('button', { name: /merge/i })
      fireEvent.click(mergeButton)

      await waitFor(() => {
        expect(screen.getByText(/error|failed/i)).toBeInTheDocument()
      })
    })
  })

  describe('cancel action', () => {
    it('has a cancel button', () => {
      const requests = [createMockRequest({ id: 'req_1' }), createMockRequest({ id: 'req_2' })]

      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )

      expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument()
    })

    it('calls onClose when cancel is clicked', () => {
      const requests = [createMockRequest({ id: 'req_1' }), createMockRequest({ id: 'req_2' })]

      const onClose = vi.fn()

      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={onClose}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )

      const cancelButton = screen.getByRole('button', { name: /cancel/i })
      fireEvent.click(cancelButton)

      expect(onClose).toHaveBeenCalled()
    })
  })

  // Earlier iterations of Merge invalidated only 5 of the 7 request keys —
  // the 4 per-camper keys (person-bunk-requests, person-all-bunk-requests,
  // bunk_requests_tooltip, request-satisfaction) plus cohort-request-relations
  // went stale on the sidebar, full-page CamperDetail, tooltip, and
  // satisfaction badges after a merge. The tooltip key went with
  // `CamperTooltip` itself (owner ruling 2026-09-22: unused, deleted).
  describe('cache invalidation contract', () => {
    function isStale(qc: QueryClient, key: readonly unknown[]) {
      return qc.getQueryState(key)?.isInvalidated === true
    }

    it('invalidates all 7 request-derived React Query keys after a successful merge', async () => {
      const requests = [
        createMockRequest({ id: 'req_1', requester_id: 12345, year: 2025 }),
        createMockRequest({ id: 'req_2', requester_id: 12345, year: 2025 }),
      ]

      mockFetchWithAuth.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          merged_request_id: 'req_1',
          deleted_request_ids: ['req_2'],
          source_fields: [],
          confidence_score: 0.95,
        }),
      })

      const { queryClient } = renderWithSeededClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )

      const mergeButton = screen.getByRole('button', { name: /merge/i })
      fireEvent.click(mergeButton)

      await waitFor(() => {
        expect(isStale(queryClient, ['bunk-requests'])).toBe(true)
      })

      expect(isStale(queryClient, [...queryKeys.allBunkRequestsPrefix(), 1000001, 2025])).toBe(true)
      expect(isStale(queryClient, [...queryKeys.personBunkRequestsPrefix(), 12345, 2025])).toBe(
        true
      )
      expect(isStale(queryClient, [...queryKeys.personAllBunkRequestsPrefix(), 12345, 2025])).toBe(
        true
      )
      expect(isStale(queryClient, [...queryKeys.requestSatisfactionPrefix(), 12345])).toBe(true)
      expect(isStale(queryClient, queryKeys.cohortRequestRelationsPrefix())).toBe(true)
    })
  })

  describe('loading state', () => {
    it('disables merge button while submitting', async () => {
      const requests = [createMockRequest({ id: 'req_1' }), createMockRequest({ id: 'req_2' })]

      // Never resolve to keep it in loading state
      mockFetchWithAuth.mockReturnValue(new Promise(() => {}))

      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )

      const mergeButton = screen.getByRole('button', { name: /merge/i })
      fireEvent.click(mergeButton)

      await waitFor(() => {
        expect(mergeButton).toBeDisabled()
      })
    })
  })

  describe('always-mounted conversion (kindred#2538)', () => {
    beforeEach(() => {
      // Re-arm the collection mock. The file-level `vi.resetAllMocks()` blanks
      // `pb.collection` so it returns undefined, which makes the persons query
      // throw before it ever reaches the spy -- and a "was not called"
      // assertion would then pass whether or not the query is gated. Found by
      // mutation-checking: ungating the query left these tests green.
      personsGetFullList.mockClear()
      personsGetFullList.mockResolvedValue([])
      vi.mocked(pb.collection).mockReturnValue({
        getFullList: personsGetFullList,
      } as unknown as ReturnType<typeof pb.collection>)
    })

    it('re-seeds the kept target from the CURRENT requests when reopened on a different pair', () => {
      const first = [
        createMockRequest({ id: 'req_1' }),
        createMockRequest({ id: 'req_2', requestee_id: 22222 }),
      ]
      const { rerender } = renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          nonce={1}
          onClose={() => {}}
          requests={first}
          onMergeComplete={() => {}}
        />
      )
      // The first request of the pair is the default kept target.
      expect(screen.getByDisplayValue('req_1')).toBeChecked()

      // Staff picks the OTHER one, then closes.
      fireEvent.click(screen.getByDisplayValue('req_2'))
      expect(screen.getByDisplayValue('req_2')).toBeChecked()

      const second = [
        createMockRequest({ id: 'req_9' }),
        createMockRequest({ id: 'req_10', requestee_id: 33333 }),
      ]
      rerender(
        <QueryClientProvider client={new QueryClient()}>
          <MergeRequestsModal
            isOpen={false}
            nonce={1}
            onClose={() => {}}
            requests={first}
            onMergeComplete={() => {}}
          />
        </QueryClientProvider>
      )
      rerender(
        <QueryClientProvider client={new QueryClient()}>
          <MergeRequestsModal
            isOpen={true}
            nonce={2}
            onClose={() => {}}
            requests={second}
            onMergeComplete={() => {}}
          />
        </QueryClientProvider>
      )

      // Always-mounted, `useState(requests[0]?.id)` runs ONCE at mount and
      // never re-derives -- so without a per-open remount this still holds
      // `req_2`, and Merge would POST a keep_target_from belonging to a pair
      // that is no longer on screen. This is the issue's correctness bug, not
      // a cosmetic one.
      expect(screen.getByDisplayValue('req_9')).toBeChecked()
    })

    it('clears a failed merge error when reopened', async () => {
      mockFetchWithAuth.mockResolvedValue({
        ok: false,
        json: () => Promise.resolve({ detail: 'Merge exploded' }),
      })
      const requests = [createMockRequest({ id: 'req_1' }), createMockRequest({ id: 'req_2' })]

      const { rerender } = renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          nonce={1}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )

      fireEvent.click(screen.getByRole('button', { name: /merge/i }))
      expect(await screen.findByText(/Merge exploded/i)).toBeInTheDocument()

      rerender(
        <QueryClientProvider client={new QueryClient()}>
          <MergeRequestsModal
            isOpen={false}
            nonce={1}
            onClose={() => {}}
            requests={requests}
            onMergeComplete={() => {}}
          />
        </QueryClientProvider>
      )
      rerender(
        <QueryClientProvider client={new QueryClient()}>
          <MergeRequestsModal
            isOpen={true}
            nonce={2}
            onClose={() => {}}
            requests={requests}
            onMergeComplete={() => {}}
          />
        </QueryClientProvider>
      )

      // The banner is set on failure and nothing clears it, so always-mounted
      // it greets the next open.
      expect(screen.queryByText(/Merge exploded/i)).not.toBeInTheDocument()
    })

    it("does not look up the merge targets' persons while it is closed", async () => {
      const requests = [
        createMockRequest({ id: 'req_1', requestee_id: 67890 }),
        createMockRequest({ id: 'req_2', requestee_id: 22222 }),
      ]

      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={false}
          nonce={0}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )

      // `mergeEligibility.requests` goes non-empty on SELECTION alone, so a
      // closed dialog that fetched would look persons up every time staff tick
      // a second merge-eligible row, with a fresh queryKey per selection.
      //
      // TWO mechanisms keep this true and either alone is sufficient, so
      // mutating one leaves this green: (1) `<Modal isOpen={false}>` renders
      // no children, so the form body — and its useQuery — is not mounted at
      // all while closed; (2) the query's own `enabled: isOpen && …`, which is
      // what covers the exit-fade window, when the body IS mounted with
      // isOpen already false. Verified by mutation: removing both together is
      // what reds this.
      await Promise.resolve()
      expect(personsGetFullList).not.toHaveBeenCalled()
    })

    it('looks the persons up once it is opened', async () => {
      const requests = [
        createMockRequest({ id: 'req_1', requestee_id: 67890 }),
        createMockRequest({ id: 'req_2', requestee_id: 22222 }),
      ]

      const { rerender } = renderWithQueryClient(
        <MergeRequestsModal
          isOpen={false}
          nonce={0}
          onClose={() => {}}
          requests={requests}
          onMergeComplete={() => {}}
        />
      )
      expect(personsGetFullList).not.toHaveBeenCalled()

      rerender(
        <QueryClientProvider client={new QueryClient()}>
          <MergeRequestsModal
            isOpen={true}
            nonce={1}
            onClose={() => {}}
            requests={requests}
            onMergeComplete={() => {}}
          />
        </QueryClientProvider>
      )

      await waitFor(() => expect(personsGetFullList).toHaveBeenCalled())
    })
  })

  // Picking a camper approves a request; when the pick led here, the window says so before staff merge.
  describe('opened by picking a camper', () => {
    const edited = createMockRequest({ id: 'edited', requestee_id: 67891 })
    const picked = createMockRequest({
      id: 'picked',
      requestee_id: 67890,
      status: 'declined' as BunkRequestsResponse['status'],
    })
    const open = (approve: boolean) =>
      renderWithQueryClient(
        <MergeRequestsModal
          isOpen={true}
          onClose={() => {}}
          requests={[edited, picked]}
          offer={{ targetId: 'picked', type: BunkRequestsRequestTypeOptions.bunk_with, approve }}
          onMergeComplete={() => {}}
        />
      )
    const posted = async () => {
      mockFetchWithAuth.mockResolvedValueOnce({ ok: true, json: async () => ({}) })
      fireEvent.click(screen.getByRole('button', { name: /merge requests/i }))
      await waitFor(() => expect(mockFetchWithAuth).toHaveBeenCalledTimes(1))
      const [, { body }] = mockFetchWithAuth.mock.calls[0] as [string, { body: string }]
      return JSON.parse(body) as Record<string, unknown>
    }
    beforeEach(() => mockFetchWithAuth.mockReset())

    it('says the merged request will be approved, and asks for that', async () => {
      open(true)
      expect(
        screen.getByText(
          'The merged request will be approved, because you just picked this camper.'
        )
      ).toBeInTheDocument()
      expect(await posted()).toMatchObject({ keep_target_from: 'picked', status: 'resolved' })
    })

    it("does not approve the other request's camper, and says what the result will be", async () => {
      open(true)
      fireEvent.click(screen.getAllByRole('radio')[0]!)
      expect(
        screen.getByText('The merged request will be pending, as the request you selected is now.')
      ).toBeInTheDocument()
      expect(await posted()).not.toHaveProperty('status')
    })

    it('says and sends nothing about it when no camper was picked', async () => {
      open(false)
      expect(screen.queryByText(/The merged request will be/)).toBeNull()
      expect(await posted()).not.toHaveProperty('status')
    })
  })
})
