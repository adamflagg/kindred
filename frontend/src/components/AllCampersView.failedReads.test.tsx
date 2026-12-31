/** The camper list says a failed read failed: never "No campers found", and no count of 0. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import AllCampersView from './AllCampersView'
import { aidPicker } from '../test/aidPicker'

const SESSION = {
  id: 'pb-1',
  year: 2026,
  cm_id: 1001,
  name: 'Session 2',
  session_type: 'main',
  parent_id: 0,
  start_date: '2026-07-01',
  end_date: '2026-07-14',
  retired_at: '',
}
const reads = vi.hoisted(() => ({
  sessions: vi.fn<() => Promise<unknown[]>>(),
  attendees: vi.fn<() => Promise<unknown[]>>(),
  bunks: vi.fn<() => Promise<unknown>>(),
}))
vi.mock('../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: 'loading', error: null, retry: vi.fn() }),
}))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../lib/pocketbase', () => ({
  pb: { collection: () => ({ getFullList: () => reads.sessions() }) },
}))
vi.mock('../utils/pocketbaseDataFetchers', () => ({
  fetchAttendeesWithPersons: () => reads.attendees(),
  fetchAssignmentsWithBunks: () => Promise.resolve([]),
  fetchBunksWithPlansForYear: () => reads.bunks(),
}))
vi.mock('../utils/transforms', () => ({
  buildCampersFromData: () => [
    {
      id: '1:1001',
      name: 'Pilar Birdsong',
      first_name: 'Pilar',
      last_name: 'Birdsong',
      gender: 'F',
      person_cm_id: 1,
      session_cm_id: 1001,
      assigned_bunk: '',
    },
  ],
  createLookupMaps: () => ({ assignments: new Map(), bunks: new Map() }),
}))

const EMPTY = 'No campers found'
const FAILED = 'Failed to load camper data: read timed out'
const NO_CABINS = /Couldn't load the cabins/
const failing = () => Promise.reject(new Error('read timed out'))

let client: QueryClient
const open = () =>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AllCampersView />
      </MemoryRouter>
    </QueryClientProvider>
  )

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  reads.sessions.mockReset().mockResolvedValue([SESSION])
  reads.attendees.mockReset().mockResolvedValue([{ id: 'att-1' }])
  reads.bunks
    .mockReset()
    .mockResolvedValue({ bunks: [], bunkPlans: [{ bunk: 'b1', session: 'pb-1' }] })
})

describe('AllCampersView when a read fails', () => {
  it('says the campers could not be read, with no counts, and lists them once Try again works', async () => {
    reads.attendees.mockImplementationOnce(failing)
    open()

    expect(await screen.findByText(FAILED)).toBeInTheDocument()
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument()
    expect(screen.queryByText('0 assigned')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('1 assigned')).toBeInTheDocument()
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument()
  })

  it('says so when the sessions could not be read: without them every camper is filtered out', async () => {
    reads.sessions.mockImplementation(failing)
    open()

    expect(await screen.findByText(FAILED)).toBeInTheDocument()
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument()

    reads.sessions.mockResolvedValue([SESSION])
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('1 assigned')).toBeInTheDocument()
  })

  it('says it is loading, not that nobody was found, while the sessions are read again', async () => {
    reads.sessions.mockImplementationOnce(failing) // the page's own read; the campers' read of them works
    open()
    expect(await screen.findByText(FAILED)).toBeInTheDocument()

    reads.sessions.mockImplementation(() => new Promise(() => undefined))
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('Loading campers...')).toBeInTheDocument()
    await act(() => new Promise((resolve) => setTimeout(resolve, 150))) // past the table's own 100 ms wait
    expect(reads.attendees).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Loading campers...')).toBeInTheDocument()
    expect(screen.queryByText(EMPTY)).not.toBeInTheDocument()
  })

  it('shows no figure until the campers are read, then the real one', async () => {
    const read = Promise.withResolvers<unknown[]>()
    reads.attendees.mockReturnValueOnce(read.promise)
    open()
    await waitFor(() => expect(reads.attendees).toHaveBeenCalled())
    expect(screen.getByText('Loading campers...')).toBeInTheDocument()
    expect(document.body.textContent).not.toMatch(/\d/)
    expect(screen.queryByText(/assigned/)).not.toBeInTheDocument()

    read.resolve([{ id: 'att-1' }])
    expect(await screen.findByText('1 assigned')).toBeInTheDocument()
  })

  it('waits for the cabins too, which say who needs one, and says so when they cannot be read', async () => {
    const read = Promise.withResolvers<unknown>()
    reads.bunks.mockReturnValueOnce(read.promise)
    open()
    await waitFor(() => expect(reads.bunks).toHaveBeenCalled())
    await act(() => new Promise((resolve) => setTimeout(resolve, 150))) // past the table's own 100 ms wait
    expect(screen.queryByText(/assigned/)).not.toBeInTheDocument()
    expect(screen.getByText('Loading campers...')).toBeInTheDocument()

    read.reject(new Error('read timed out'))
    expect(await screen.findByText(NO_CABINS)).toBeInTheDocument()
    expect(screen.getByText('1')).toBeInTheDocument() // the campers themselves are known
    expect(screen.queryByText(/\d (un)?assigned/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('1 assigned')).toBeInTheDocument()
    expect(screen.queryByText(NO_CABINS)).not.toBeInTheDocument()
  })

  it('gives no count of the unassigned while the cabins cannot be read, only the list', async () => {
    reads.bunks.mockImplementation(failing)
    open()
    await screen.findByText(NO_CABINS)
    expect(screen.getByText('1')).toBeInTheDocument()

    fireEvent.click(aidPicker('Bunk'))
    fireEvent.click(await screen.findByRole('option', { name: 'Unassigned' }))
    expect(screen.queryByText('1')).not.toBeInTheDocument()
    expect(screen.queryByText('0')).not.toBeInTheDocument()
  })

  it('keeps the figures when only a later refresh of the cabins fails', async () => {
    open()
    await screen.findByText('1 assigned')
    reads.bunks.mockImplementation(failing)
    await act(() => client.invalidateQueries({ queryKey: ['all-bunks-with-plans'] }))

    expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
    expect(screen.getByText('1 assigned')).toBeInTheDocument()
    expect(screen.queryByText(NO_CABINS)).not.toBeInTheDocument()
  })

  it('still says no campers were found when the read worked and brought none', async () => {
    reads.attendees.mockResolvedValue([])
    open()

    expect(await screen.findByText(EMPTY)).toBeInTheDocument()
    expect(screen.getByText('0 assigned')).toBeInTheDocument()
  })

  it('keeps the list when only a later refresh fails', async () => {
    open()
    await screen.findByText('1 assigned')
    reads.attendees.mockImplementation(failing)
    await act(() => client.invalidateQueries({ queryKey: ['all-campers'] }))

    expect(reads.attendees).toHaveBeenCalledTimes(2)
    expect(await screen.findByText(/The last refresh failed/)).toBeInTheDocument()
    expect(screen.getByText('1 assigned')).toBeInTheDocument()
    expect(screen.queryByText(FAILED)).not.toBeInTheDocument()
  })
})
