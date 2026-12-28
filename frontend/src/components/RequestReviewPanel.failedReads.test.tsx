/** A request list that could not be read says so and offers a retry: never "no requests match". */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { queryKeys } from '../utils/queryKeys'
import RequestReviewPanel from './RequestReviewPanel'

const reads = vi.hoisted(() => ({
  requests: vi.fn<() => Promise<unknown[]>>(),
  sources: vi.fn<() => Promise<unknown[]>>(),
}))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: () =>
        name === 'bunk_requests'
          ? reads.requests()
          : name === 'bunk_request_sources'
            ? reads.sources()
            : Promise.resolve([
                { cm_id: 42, first_name: 'Pilar', last_name: 'Birdsong', year: 2026 },
              ]),
    }),
  },
}))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'u1' } }) }))

const REQUEST = {
  id: 'r1',
  requester_id: 42,
  requestee_id: 0,
  requested_person_name: 'Tariq Castellanos',
  request_type: 'bunk_with',
  year: 2026,
  session_id: 1,
  status: 'pending',
  merged_into: '',
  confidence_score: 0.5,
  source_fields: ['share_bunk_with', 'bunking_notes_notes'],
}
const EMPTY = 'No requests match the current filters'
const FAILED = 'Failed to load request data: read timed out'
const failing = () => Promise.reject(new Error('read timed out'))

let client: QueryClient
function renderPanel() {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RequestReviewPanel sessionId={1} year={2026} />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

beforeEach(() => {
  localStorage.clear()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  reads.requests.mockReset().mockResolvedValue([REQUEST])
  reads.sources.mockReset().mockResolvedValue([])
})

describe('RequestReviewPanel when the list cannot be read', () => {
  it('says so, with no count, and shows the list once Try again works', async () => {
    reads.requests.mockImplementationOnce(failing)
    renderPanel()

    expect(await screen.findByText(FAILED)).toBeInTheDocument()
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument()
    expect(screen.queryByText('0 total')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('1 total')).toBeInTheDocument()
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument()
  })

  it('shows no total while the list loads, never "0 total"', async () => {
    let answer = (_: unknown[]) => {}
    reads.requests.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    renderPanel()
    expect(await screen.findByText('Loading requests...')).toBeInTheDocument()
    expect(screen.queryByText(/\d+ total/)).not.toBeInTheDocument()

    answer([REQUEST])
    expect(await screen.findByText('1 total')).toBeInTheDocument()
  })

  it('still says nothing matches when the read worked and brought nothing', async () => {
    reads.requests.mockResolvedValue([])
    renderPanel()

    expect(await screen.findByText(EMPTY)).toBeInTheDocument()
    expect(screen.getByText('0 total')).toBeInTheDocument()
  })

  it('keeps the list on screen when only a later refresh fails', async () => {
    renderPanel()
    await screen.findByText('1 total')

    reads.requests.mockImplementation(failing)
    await act(() => client.invalidateQueries({ queryKey: ['bunk-requests'] }))

    expect(reads.requests).toHaveBeenCalledTimes(2)
    expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
    expect(screen.getByText('1 total')).toBeInTheDocument()
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument()

    reads.requests.mockResolvedValue([REQUEST])
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
  })

  it("says it once when an open camper's list could not be refreshed either, and tries both again", async () => {
    renderPanel()
    await screen.findByText('1 total')
    fireEvent.click(screen.getByTestId('request-row-expand-button'))
    await screen.findByText('Requests from this camper')

    reads.requests.mockImplementation(failing)
    await act(() => client.invalidateQueries())
    await waitFor(() =>
      expect(client.getQueryState(queryKeys.camperRequestSummary(42, 2026))?.status).toBe('error')
    )
    expect(await screen.findAllByText(/The last refresh failed/)).toHaveLength(1)

    const asked = reads.requests.mock.calls.length
    reads.requests.mockResolvedValue([REQUEST])
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
    expect(reads.requests).toHaveBeenCalledTimes(asked + 2)
  })

  it("keeps the line of an open camper's list when only that list could not be refreshed", async () => {
    renderPanel()
    await screen.findByText('1 total')
    fireEvent.click(screen.getByTestId('request-row-expand-button'))
    await screen.findByText('Requests from this camper')

    reads.requests.mockImplementation(failing)
    await act(() =>
      client.invalidateQueries({ queryKey: queryKeys.camperRequestSummary(42, 2026) })
    )
    expect(await screen.findAllByText(/The last refresh failed/)).toHaveLength(1)
  })

  it("says a merged request's sources could not be read, not that there are none", async () => {
    reads.sources.mockImplementation(failing)
    renderPanel()
    await screen.findByText('1 total')
    fireEvent.click(screen.getByTestId('request-row-expand-button'))

    expect(await screen.findByText("Couldn't load the source details.")).toBeInTheDocument()
    expect(screen.queryByText('Source details not available')).not.toBeInTheDocument()
  })
})
