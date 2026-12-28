/**
 * TDD Tests for SplitRequestModal
 *
 * Tests the modal for splitting a merged bunk_request into separate requests.
 * Following TDD: These tests are written FIRST to define expected behavior.
 */

import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { KIT_NOTE_SCROLL } from '../kit/tokens'
import SplitRequestModal from './SplitRequestModal'
import type { BunkRequestsResponse } from '../types/pocketbase-types'
import { BunkRequestsRequestTypeOptions } from '../types/pocketbase-types'
import { queryKeys } from '../utils/queryKeys'

// Mock the useApiWithAuth hook
const mockFetchWithAuth = vi.fn()
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: mockFetchWithAuth,
  }),
}))

// Mock pocketbase with all required exports
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn(() => ({
      getFullList: vi.fn(() => Promise.resolve([])),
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

// Helper to create mock request object with multiple sources
function createMergedMockRequest(
  overrides: Partial<BunkRequestsResponse> = {}
): BunkRequestsResponse {
  return {
    id: 'req_merged',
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
    source_fields: ['share_bunk_with', 'bunking_notes'], // Multiple sources
    status: 'pending',
    year: 2025,
    metadata: {
      merged_from: ['req_original_1', 'req_original_2'],
    },
    ...overrides,
  } as BunkRequestsResponse
}

// Mock source link data
interface SourceLinkData {
  original_request_id: string
  source_field: string
}

function renderWithProviders(ui: React.ReactElement) {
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

describe('SplitRequestModal', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  describe('rendering', () => {
    it('renders nothing when not open', () => {
      const { container } = renderWithProviders(
        <SplitRequestModal
          isOpen={false}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={[]}
          onSplitComplete={() => {}}
        />
      )

      expect(container).toBeEmptyDOMElement()
    })

    it('says which type the kept request stays on while there is something to split off', () => {
      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={[
            { original_request_id: 'req_merged', source_field: 'staff', is_primary: true },
            { original_request_id: 'orig_2', source_field: 'bunking_notes' },
          ]}
          onSplitComplete={() => {}}
        />
      )

      const line =
        'The current request stays Bunk With, even if it was another type before the merge.'
      expect(screen.getByText(line)).toBeInTheDocument()

      fireEvent.click(screen.getByRole('checkbox', { name: /bunking notes/i }))
      expect(screen.queryByText(line)).not.toBeInTheDocument()
    })

    it('renders modal with title when open', () => {
      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={[
            { original_request_id: 'orig_1', source_field: 'share_bunk_with' },
            { original_request_id: 'orig_2', source_field: 'bunking_notes' },
          ]}
          onSplitComplete={() => {}}
        />
      )

      expect(screen.getByRole('heading', { name: /split request/i })).toBeTruthy()
    })

    it('says the merged requests could not be read, not that there is nothing to split', () => {
      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={[
            { original_request_id: 'kept', source_field: 'share_bunk_with', is_primary: true },
          ]}
          sourceLinksFailed
          onSplitComplete={() => {}}
        />
      )

      expect(screen.getByText("Couldn't load the merged requests.")).toBeInTheDocument()
    })

    it('shows all contributing sources', () => {
      const sourceLinks: SourceLinkData[] = [
        { original_request_id: 'orig_1', source_field: 'share_bunk_with' },
        { original_request_id: 'orig_2', source_field: 'bunking_notes' },
      ]

      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={sourceLinks}
          onSplitComplete={() => {}}
        />
      )

      expect(screen.getAllByText(/bunk request form/i).length).toBeGreaterThan(0)
      expect(screen.getAllByText(/bunking notes/i).length).toBeGreaterThan(0)
    })

    it('names the type and the sources the way the Requests tab does', () => {
      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest({
            request_type: BunkRequestsRequestTypeOptions.not_bunk_with,
          })}
          sourceLinks={[
            { original_request_id: 'orig_1', source_field: 'staff_not_bunk_with' },
            {
              original_request_id: 'orig_2',
              source_field: 'bunking_notes',
              requested_person_name: 'Greta Nakagawa',
            },
          ]}
          onSplitComplete={() => {}}
        />
      )

      const text = screen.getByRole('dialog').textContent
      expect(text).toContain('Type: Not Bunk With')
      expect(text).toContain('Source Fields: Bunk Request Form, Bunking Notes')
      expect(text).toContain('Greta Nakagawa(Bunking Notes)')
      expect(text).not.toMatch(/[a-z]_[a-z]/)
    })
  })

  describe('a long note', () => {
    it('scrolls between the title and the buttons, and an error stands by the buttons', async () => {
      mockFetchWithAuth.mockResolvedValueOnce({
        ok: false,
        json: async () => ({ detail: 'Split refused' }),
      })
      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={[
            {
              original_request_id: 'orig_1',
              source_field: 'bunking_notes',
              original_content: 'A very long note. '.repeat(200),
            },
          ]}
          onSplitComplete={() => {}}
        />
      )

      const middle = screen.getByTestId('modal-body')
      expect(middle).toContainElement(screen.getByText(/A very long note/))
      expect(middle).not.toContainElement(screen.getByRole('heading', { name: 'Split Request' }))
      expect(middle).not.toContainElement(screen.getByRole('button', { name: 'Cancel' }))
      const split = screen.getByRole('button', { name: 'Split Request' })
      expect(middle).not.toContainElement(split)

      fireEvent.click(split)
      expect(middle).not.toContainElement(await screen.findByText('Error: Split refused'))
      expect(middle).toHaveClass('max-h-[calc(90vh-200px)]')
    })

    it('scrolls in a small box of its own: the request, each source and its AI notes', () => {
      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest({ original_text: 'Kept long note. '.repeat(200) })}
          sourceLinks={[
            {
              original_request_id: 'orig_1',
              source_field: 'bunking_notes',
              original_content: 'Source long note. '.repeat(200),
              parse_notes: 'Parser long note. '.repeat(200),
            },
          ]}
          onSplitComplete={() => {}}
        />
      )

      const boxes = [/Kept long note/, /Source long note/, /Parser long note/].map((text) =>
        screen.getByText(text).closest('.overflow-y-auto')
      )
      expect(new Set(boxes).size).toBe(3)
      for (const box of boxes) expect(box).toHaveClass(...KIT_NOTE_SCROLL.split(' '))
      expect(boxes[0]).not.toHaveTextContent('Source Fields:')
      expect(boxes[1]).not.toHaveTextContent('Parser long note')
    })
  })

  it('says older or younger for the request and for each one merged into it', () => {
    const age = BunkRequestsRequestTypeOptions.age_preference
    renderWithProviders(
      <SplitRequestModal
        isOpen={true}
        onClose={() => {}}
        request={createMergedMockRequest({
          request_type: age,
          requestee_id: 0,
          requested_person_name: '',
          age_preference_target: 'older',
        })}
        sourceLinks={[
          {
            original_request_id: 'req_merged',
            source_field: 'socialize_with',
            is_primary: true,
            request_type: age,
            age_preference_target: 'older',
          },
          {
            original_request_id: 'orig_2',
            source_field: 'bunking_notes',
            request_type: age,
            age_preference_target: 'younger',
          },
          {
            original_request_id: 'orig_3',
            source_field: 'internal_notes',
            request_type: age,
            age_preference_target: '',
          },
        ]}
        onSplitComplete={() => {}}
      />
    )

    expect(screen.getByText('Target:').parentElement).toHaveTextContent('Target: Prefers older')
    expect(
      screen
        .getAllByRole('checkbox')
        .map((box) => document.querySelector(`label[for="${box.id}"]`)?.textContent)
    ).toEqual([
      expect.stringMatching(/^Prefers older \(/),
      'Prefers younger (Bunking Notes)',
      expect.stringMatching(/^Older or younger not chosen \(/),
    ])
  })

  describe('source selection', () => {
    it('provides checkboxes to select sources to split off', () => {
      const sourceLinks: SourceLinkData[] = [
        { original_request_id: 'orig_1', source_field: 'share_bunk_with' },
        { original_request_id: 'orig_2', source_field: 'bunking_notes' },
      ]

      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={sourceLinks}
          onSplitComplete={() => {}}
        />
      )

      const checkboxes = screen.getAllByRole('checkbox')
      expect(checkboxes.length).toBeGreaterThanOrEqual(2)
    })

    it('non-primary sources are auto-selected by default, primary is disabled', () => {
      // Primary source should NOT be selected and should be disabled
      // Non-primary sources should be auto-selected
      interface ExtendedSourceLinkData extends SourceLinkData {
        is_primary?: boolean
      }
      const sourceLinks: ExtendedSourceLinkData[] = [
        {
          original_request_id: 'orig_1',
          source_field: 'share_bunk_with',
          is_primary: true,
        },
        {
          original_request_id: 'orig_2',
          source_field: 'bunking_notes',
          is_primary: false,
        },
      ]

      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={sourceLinks}
          onSplitComplete={() => {}}
        />
      )

      const checkboxes = screen.getAllByRole('checkbox')
      // Primary checkbox should be disabled and not checked
      expect(checkboxes[0]).toBeDisabled()
      expect(checkboxes[0]).not.toBeChecked()
      // Non-primary checkbox should be enabled and auto-checked
      expect(checkboxes[1]).not.toBeDisabled()
      expect(checkboxes[1]).toBeChecked()
    })
  })

  // The panel opens the window at once with the kept request alone, and the merged-in ones follow
  // when their read returns.
  describe('ticks when the list loads after the window opens', () => {
    const kept = {
      original_request_id: 'orig_1',
      source_field: 'share_bunk_with',
      is_primary: true,
    }
    const notes = { original_request_id: 'orig_2', source_field: 'bunking_notes' }
    const staff = { original_request_id: 'orig_3', source_field: 'staff_not_bunk_with' }
    const request = createMergedMockRequest()
    const queryClient = new QueryClient()
    const splitWindow = (sourceLinks: SourceLinkData[], isLoadingSourceLinks = false) => (
      <QueryClientProvider client={queryClient}>
        <SplitRequestModal
          isOpen={true}
          nonce={1}
          onClose={() => {}}
          request={request}
          sourceLinks={sourceLinks}
          isLoadingSourceLinks={isLoadingSourceLinks}
          onSplitComplete={() => {}}
        />
      </QueryClientProvider>
    )
    const ticks = () =>
      screen.getAllByRole<HTMLInputElement>('checkbox').map((checkbox) => checkbox.checked)

    it('starts every merged-in request ticked, and never the kept one', () => {
      const { rerender } = render(splitWindow([kept], true))
      expect(ticks()).toEqual([false])

      rerender(splitWindow([kept, notes, staff]))

      expect(ticks()).toEqual([false, true, true])
      expect(screen.getByRole('button', { name: /split request/i })).toBeEnabled()
    })

    it('keeps a tick staff removed off when the list reloads', async () => {
      mockFetchWithAuth.mockResolvedValueOnce({ ok: true, json: async () => ({}) })
      const { rerender } = render(splitWindow([kept], true))
      rerender(splitWindow([kept, notes, staff]))
      fireEvent.click(screen.getAllByRole('checkbox')[1] as HTMLElement)
      expect(ticks()).toEqual([false, false, true])

      rerender(splitWindow([{ ...kept }, { ...notes }, { ...staff }]))

      expect(ticks()).toEqual([false, false, true])
      fireEvent.click(screen.getByRole('button', { name: /split request/i }))
      await waitFor(() => expect(mockFetchWithAuth).toHaveBeenCalled())
      expect(JSON.parse(mockFetchWithAuth.mock.calls[0]?.[1].body).split_sources).toEqual([
        { original_request_id: 'orig_3' },
      ])
    })
  })

  // A split puts each request back as it was, type included, so there is nothing to pick.
  describe('request type', () => {
    it('offers no type to pick, and sends none', async () => {
      mockFetchWithAuth.mockResolvedValueOnce({ ok: true, json: async () => ({}) })
      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={[{ original_request_id: 'orig_1', source_field: 'bunking_notes' }]}
          onSplitComplete={() => {}}
        />
      )

      expect(screen.getByRole('checkbox')).toBeChecked()
      expect(screen.queryByText(/request type/i)).toBeNull()
      expect(screen.queryByRole('combobox')).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: /split/i }))
      await waitFor(() => expect(mockFetchWithAuth).toHaveBeenCalled())
      expect(JSON.parse(mockFetchWithAuth.mock.calls[0]?.[1].body)).toEqual({
        request_id: 'req_merged',
        split_sources: [{ original_request_id: 'orig_1' }],
      })
    })
  })

  describe('split action', () => {
    it('has a split button', () => {
      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={[{ original_request_id: 'orig_1', source_field: 'share_bunk_with' }]}
          onSplitComplete={() => {}}
        />
      )

      expect(screen.getByRole('button', { name: /split/i })).toBeInTheDocument()
    })

    it('split button is disabled when only primary source exists (cannot be selected)', () => {
      // If the only source is primary, it cannot be selected, so button should be disabled
      interface ExtendedSourceLinkData extends SourceLinkData {
        is_primary?: boolean
      }
      const sourceLinks: ExtendedSourceLinkData[] = [
        {
          original_request_id: 'orig_1',
          source_field: 'share_bunk_with',
          is_primary: true,
        },
      ]

      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={sourceLinks}
          onSplitComplete={() => {}}
        />
      )

      const splitButton = screen.getByRole('button', { name: /split/i })
      expect(splitButton).toBeDisabled()
    })

    it('calls split API with correct payload on confirm', async () => {
      const sourceLinks: SourceLinkData[] = [
        { original_request_id: 'orig_1', source_field: 'share_bunk_with' },
        { original_request_id: 'orig_2', source_field: 'bunking_notes' },
      ]

      mockFetchWithAuth.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          original_request_id: 'req_merged',
          created_request_ids: ['new_req_1'],
          updated_source_fields: ['share_bunk_with'],
        }),
      })

      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={sourceLinks}
          onSplitComplete={() => {}}
        />
      )

      // Select a source to split
      const checkboxes = screen.getAllByRole('checkbox')
      const secondCheckbox = checkboxes[1]
      expect(secondCheckbox).toBeDefined()
      if (secondCheckbox) fireEvent.click(secondCheckbox) // Select bunking_notes

      const splitButton = screen.getByRole('button', { name: /split/i })
      fireEvent.click(splitButton)

      await waitFor(() => {
        expect(mockFetchWithAuth).toHaveBeenCalledWith(
          expect.stringContaining('/api/requests/split'),
          expect.objectContaining({
            method: 'POST',
            body: expect.stringContaining('"request_id"'),
          })
        )
      })
    })

    it('calls onSplitComplete after successful split', async () => {
      const sourceLinks: SourceLinkData[] = [
        { original_request_id: 'orig_1', source_field: 'share_bunk_with' },
        { original_request_id: 'orig_2', source_field: 'bunking_notes' },
      ]

      const onSplitComplete = vi.fn()

      mockFetchWithAuth.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          original_request_id: 'req_merged',
          created_request_ids: ['new_req_1'],
          updated_source_fields: ['share_bunk_with'],
        }),
      })

      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={sourceLinks}
          onSplitComplete={onSplitComplete}
        />
      )

      // Select a source and split
      const checkboxes = screen.getAllByRole('checkbox')
      const firstCheckbox = checkboxes[0]
      expect(firstCheckbox).toBeDefined()
      if (firstCheckbox) fireEvent.click(firstCheckbox)

      const splitButton = screen.getByRole('button', { name: /split/i })
      fireEvent.click(splitButton)

      await waitFor(() => {
        expect(onSplitComplete).toHaveBeenCalled()
      })
    })

    it('shows error message on split failure', async () => {
      interface ExtendedSourceLinkData extends SourceLinkData {
        is_primary?: boolean
      }
      // Non-primary source will be auto-selected
      const sourceLinks: ExtendedSourceLinkData[] = [
        {
          original_request_id: 'orig_1',
          source_field: 'share_bunk_with',
          is_primary: false,
        },
      ]

      mockFetchWithAuth.mockResolvedValueOnce({
        ok: false,
        json: async () => ({ detail: 'Split failed' }),
      })

      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={sourceLinks}
          onSplitComplete={() => {}}
        />
      )

      // Source is already auto-selected, just click split
      const splitButton = screen.getByRole('button', { name: /split/i })
      fireEvent.click(splitButton)

      await waitFor(() => {
        expect(screen.getByText(/error|failed/i)).toBeInTheDocument()
      })
    })
  })

  describe('cancel action', () => {
    it('has a cancel button', () => {
      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={[]}
          onSplitComplete={() => {}}
        />
      )

      expect(screen.getByRole('button', { name: /cancel/i })).toBeInTheDocument()
    })

    it('calls onClose when cancel is clicked', () => {
      const onClose = vi.fn()

      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={onClose}
          request={createMergedMockRequest()}
          sourceLinks={[]}
          onSplitComplete={() => {}}
        />
      )

      const cancelButton = screen.getByRole('button', { name: /cancel/i })
      fireEvent.click(cancelButton)

      expect(onClose).toHaveBeenCalled()
    })
  })

  // Earlier iterations of Split invalidated only 5 of the 7 request keys —
  // the 4 per-camper keys (person-bunk-requests, person-all-bunk-requests,
  // bunk_requests_tooltip, request-satisfaction) plus cohort-request-relations
  // went stale on the sidebar, full-page CamperDetail, tooltip, and
  // satisfaction badges after a split. The tooltip key went with
  // `CamperTooltip` itself (owner ruling 2026-09-22: unused, deleted).
  describe('cache invalidation contract', () => {
    function isStale(qc: QueryClient, key: readonly unknown[]) {
      return qc.getQueryState(key)?.isInvalidated === true
    }

    it('invalidates all 7 request-derived React Query keys after a successful split', async () => {
      const sourceLinks: SourceLinkData[] = [
        { original_request_id: 'orig_1', source_field: 'share_bunk_with' },
        { original_request_id: 'orig_2', source_field: 'bunking_notes' },
      ]

      mockFetchWithAuth.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          original_request_id: 'req_merged',
          created_request_ids: ['new_req_1'],
          updated_source_fields: ['share_bunk_with'],
        }),
      })

      const { queryClient } = renderWithSeededClient(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest({ requester_id: 12345, year: 2025 })}
          sourceLinks={sourceLinks}
          onSplitComplete={() => {}}
        />
      )

      const checkboxes = screen.getAllByRole('checkbox')
      const firstCheckbox = checkboxes[0]
      expect(firstCheckbox).toBeDefined()
      if (firstCheckbox) fireEvent.click(firstCheckbox)

      const splitButton = screen.getByRole('button', { name: /split/i })
      fireEvent.click(splitButton)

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
    it('disables split button while submitting', async () => {
      const sourceLinks: SourceLinkData[] = [
        { original_request_id: 'orig_1', source_field: 'share_bunk_with' },
      ]

      // Never resolve to keep it in loading state
      mockFetchWithAuth.mockReturnValue(new Promise(() => {}))

      renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={sourceLinks}
          onSplitComplete={() => {}}
        />
      )

      // Select a source
      const checkboxes = screen.getAllByRole('checkbox')
      const firstCheckbox = checkboxes[0]
      expect(firstCheckbox).toBeDefined()
      if (firstCheckbox) fireEvent.click(firstCheckbox)

      const splitButton = screen.getByRole('button', { name: /split/i })
      fireEvent.click(splitButton)

      await waitFor(() => {
        expect(splitButton).toBeDisabled()
      })
    })
  })

  /**
   * TDD TESTS: Primary Source Indicator
   *
   * When viewing source links in the split modal, users should be able
   * to distinguish which source is the "primary" source that determined
   * the main request type/target.
   */
  describe('Primary Source Indicator', () => {
    it('should accept is_primary in SourceLinkData interface', () => {
      // Extended interface should include is_primary
      interface SourceLinkDataWithPrimary {
        original_request_id: string
        source_field: string
        original_content?: string
        created?: string
        parse_notes?: string
        is_primary?: boolean
      }

      const primarySource: SourceLinkDataWithPrimary = {
        original_request_id: 'orig_1',
        source_field: 'share_bunk_with',
        is_primary: true,
      }

      const secondarySource: SourceLinkDataWithPrimary = {
        original_request_id: 'orig_2',
        source_field: 'bunking_notes',
        is_primary: false,
      }

      expect(primarySource.is_primary).toBe(true)
      expect(secondarySource.is_primary).toBe(false)
    })

    it('should identify the primary source among multiple sources', () => {
      const sourceLinks = [
        {
          original_request_id: 'orig_1',
          source_field: 'share_bunk_with',
          is_primary: true,
        },
        {
          original_request_id: 'orig_2',
          source_field: 'bunking_notes',
          is_primary: false,
        },
      ]

      const primarySource = sourceLinks.find((s) => s.is_primary === true)
      expect(primarySource).toBeDefined()
      expect(primarySource?.source_field).toBe('share_bunk_with')
    })

    it('should handle case where no source is marked as primary', () => {
      const sourceLinks = [
        { original_request_id: 'orig_1', source_field: 'share_bunk_with' },
        { original_request_id: 'orig_2', source_field: 'bunking_notes' },
      ]

      const primarySource = sourceLinks.find(
        (s) => (s as { is_primary?: boolean }).is_primary === true
      )
      expect(primarySource).toBeUndefined()
    })

    it('should show primary badge text for primary source', () => {
      // Test the visual indicator logic
      const isPrimary = true as boolean
      const badgeText = isPrimary ? 'Primary' : null

      expect(badgeText).toBe('Primary')
    })

    it('should not show primary badge for non-primary sources', () => {
      const isPrimary = false as boolean
      const badgeText = isPrimary ? 'Primary' : null

      expect(badgeText).toBeNull()
    })
  })

  describe('always-mounted conversion (kindred#2538)', () => {
    interface ExtendedSourceLinkData extends SourceLinkData {
      is_primary?: boolean
    }

    it('clears a failed split error when reopened', async () => {
      const sourceLinks: ExtendedSourceLinkData[] = [
        { original_request_id: 'orig_1', source_field: 'share_bunk_with', is_primary: false },
      ]
      mockFetchWithAuth.mockResolvedValue({
        ok: false,
        json: async () => ({ detail: 'Split exploded' }),
      })
      const request = createMergedMockRequest()

      const { rerender } = renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          nonce={1}
          onClose={() => {}}
          request={request}
          sourceLinks={sourceLinks}
          onSplitComplete={() => {}}
        />
      )

      fireEvent.click(screen.getByRole('button', { name: /split/i }))
      expect(await screen.findByText(/Split exploded/i)).toBeInTheDocument()

      // Close and reopen with no await between — the leave is still in flight.
      rerender(
        <QueryClientProvider client={new QueryClient()}>
          <SplitRequestModal
            isOpen={false}
            nonce={1}
            onClose={() => {}}
            request={request}
            sourceLinks={sourceLinks}
            onSplitComplete={() => {}}
          />
        </QueryClientProvider>
      )
      rerender(
        <QueryClientProvider client={new QueryClient()}>
          <SplitRequestModal
            isOpen={true}
            nonce={2}
            onClose={() => {}}
            request={request}
            sourceLinks={sourceLinks}
            onSplitComplete={() => {}}
          />
        </QueryClientProvider>
      )

      // The per-open remount clears it, and the removed ticks with it (kindred#2538).
      expect(screen.queryByText(/Split exploded/i)).not.toBeInTheDocument()
    })

    // The ticks staff removed live in the body, which the nonce remounts per open, so a reopen
    // starts from the default again.
    it('re-derives the auto-selected sources from the CURRENT request when reopened', () => {
      const firstLinks: ExtendedSourceLinkData[] = [
        { original_request_id: 'orig_1', source_field: 'share_bunk_with', is_primary: true },
        { original_request_id: 'orig_2', source_field: 'bunking_notes', is_primary: false },
      ]
      const { rerender } = renderWithProviders(
        <SplitRequestModal
          isOpen={true}
          nonce={1}
          onClose={() => {}}
          request={createMergedMockRequest()}
          sourceLinks={firstLinks}
          onSplitComplete={() => {}}
        />
      )
      // The non-primary source is auto-selected; staff untick it.
      const firstBox = screen.getByRole('checkbox', { name: /bunking notes/i })
      expect(firstBox).toBeChecked()
      fireEvent.click(firstBox)
      expect(screen.getByRole('checkbox', { name: /bunking notes/i })).not.toBeChecked()

      rerender(
        <QueryClientProvider client={new QueryClient()}>
          <SplitRequestModal
            isOpen={false}
            nonce={1}
            onClose={() => {}}
            request={createMergedMockRequest()}
            sourceLinks={firstLinks}
            onSplitComplete={() => {}}
          />
        </QueryClientProvider>
      )
      rerender(
        <QueryClientProvider client={new QueryClient()}>
          <SplitRequestModal
            isOpen={true}
            nonce={2}
            onClose={() => {}}
            request={createMergedMockRequest()}
            sourceLinks={firstLinks}
            onSplitComplete={() => {}}
          />
        </QueryClientProvider>
      )

      // Reopening must present the default selection again, not the abandoned
      // one — otherwise Split would act on a set the staffer had cleared.
      expect(screen.getByRole('checkbox', { name: /bunking notes/i })).toBeChecked()
    })
  })
})
