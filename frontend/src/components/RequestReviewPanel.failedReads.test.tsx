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
  names: vi.fn<() => Promise<unknown[]>>(),
}))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: () =>
        name === 'bunk_requests'
          ? reads.requests()
          : name === 'bunk_request_sources'
            ? reads.sources()
            : reads.names(),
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
const PILAR = { cm_id: 42, first_name: 'Pilar', last_name: 'Birdsong', year: 2026 }
const NO_NAMES = "Couldn't load the campers' names."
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
  reads.names.mockReset().mockResolvedValue([PILAR])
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

  it("says the campers' names could not be read, until Try again has read them", async () => {
    reads.names.mockImplementationOnce(failing)
    renderPanel()

    expect(await screen.findByText(NO_NAMES)).toBeInTheDocument()
    expect(screen.getByText('1 total')).toBeInTheDocument()
    expect(screen.queryByText('Pilar Birdsong')).not.toBeInTheDocument()

    let answer = (_: unknown[]) => {}
    reads.names.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(reads.names).toHaveBeenCalledTimes(2))
    expect(reads.requests).toHaveBeenCalledTimes(1)
    expect(screen.getByText(NO_NAMES)).toBeInTheDocument()

    answer([PILAR])
    expect(await screen.findByText('Pilar Birdsong')).toBeInTheDocument()
    expect(screen.queryByText(NO_NAMES)).not.toBeInTheDocument()
  })

  it("says both when the names were never read and the list's own refresh fails too", async () => {
    reads.names.mockImplementation(failing)
    renderPanel()
    await screen.findByText(NO_NAMES)

    reads.requests.mockImplementationOnce(failing)
    await act(() => client.invalidateQueries({ queryKey: ['bunk-requests'] }))
    expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
    expect(screen.getByText(/Couldn't load the campers' names\./)).toBeInTheDocument()

    reads.names.mockResolvedValue([PILAR])
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Pilar Birdsong')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
  })

  it("keeps the campers' names on screen when only a later refresh of them fails", async () => {
    renderPanel()
    await screen.findByText('Pilar Birdsong')

    reads.names.mockImplementationOnce(failing)
    await act(() => client.invalidateQueries({ queryKey: ['persons-for-requests'] }))
    expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
    expect(screen.getByText('Pilar Birdsong')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
  })

  it("says a merged request's sources could not be read, not that there are none", async () => {
    reads.sources.mockImplementationOnce(failing)
    renderPanel()
    await screen.findByText('1 total')
    fireEvent.click(screen.getByTestId('request-row-expand-button'))

    expect(await screen.findByText("Couldn't load the source details.")).toBeInTheDocument()
    expect(screen.queryByText('Source details not available')).not.toBeInTheDocument()

    reads.sources.mockResolvedValue([
      { original_request: 'o1', source_field: 'share_bunk_with', parse_notes: 'Asked for Tariq' },
    ])
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Asked for Tariq')).toBeInTheDocument()
    expect(screen.queryByText("Couldn't load the source details.")).not.toBeInTheDocument()
  })

  describe("a merged request's sources, read before", () => {
    const openRow = async () => {
      reads.sources.mockResolvedValue([
        { original_request: 'o1', source_field: 'share_bunk_with', parse_notes: 'Asked for Tariq' },
      ])
      renderPanel()
      await screen.findByText('1 total')
      fireEvent.click(screen.getByTestId('request-row-expand-button'))
      await screen.findByText('Asked for Tariq')
    }

    it('stay under one line when a later refresh of them fails, until Try again works', async () => {
      await openRow()
      reads.sources.mockImplementationOnce(failing)
      await act(() => client.invalidateQueries({ queryKey: queryKeys.expandedSourceLinksPrefix() }))
      expect(await screen.findAllByText(/The last refresh failed/)).toHaveLength(1)
      expect(screen.getByText('Asked for Tariq')).toBeInTheDocument()

      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
    })

    it("share one line with the camper's other requests when both failed, and Try again asks for both", async () => {
      await openRow()
      reads.requests.mockImplementation(failing)
      reads.sources.mockImplementation(failing)
      await act(() =>
        Promise.all([
          client.invalidateQueries({ queryKey: queryKeys.expandedSourceLinksPrefix() }),
          client.invalidateQueries({ queryKey: queryKeys.camperRequestSummary(42, 2026) }),
        ])
      )
      await waitFor(() =>
        expect(client.getQueryState(queryKeys.camperRequestSummary(42, 2026))?.status).toBe('error')
      )
      expect(await screen.findAllByText(/The last refresh failed/)).toHaveLength(1)

      reads.requests.mockResolvedValue([REQUEST])
      reads.sources.mockResolvedValue([])
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
    })

    it("join the page's own line when both failed", async () => {
      await openRow()
      reads.requests.mockImplementation(failing)
      reads.sources.mockImplementation(failing)
      await act(() => client.invalidateQueries())
      await waitFor(() =>
        expect(client.getQueryState([...queryKeys.expandedSourceLinksPrefix(), 'r1'])?.status).toBe(
          'error'
        )
      )
      expect(await screen.findAllByText(/The last refresh failed/)).toHaveLength(1)

      reads.requests.mockResolvedValue([REQUEST])
      reads.sources.mockResolvedValue([])
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      await waitFor(() => expect(screen.queryByText(/The last refresh failed/)).toBeNull())
      expect(screen.getByText('Source details not available')).toBeInTheDocument()
    })
  })
})
