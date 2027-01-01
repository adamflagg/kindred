/**
 * A bulk Approve or Reject that ends after staff opened another session. The tab stays on the page while the session
 * under it changes, so what the save leaves ticked, and which requests it passes over, must be its own session's.
 */
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import toast from '../kit/toast'
import RequestReviewPanel from './RequestReviewPanel'

const { collection } = vi.hoisted(() => ({ collection: vi.fn() }))
vi.mock('../lib/pocketbase', () => ({ pb: { collection } }))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'test-user' }, isLoading: false }),
}))
vi.mock('../kit/toast', () => {
  const toast = { error: vi.fn(), success: vi.fn() }
  return { default: toast, toast }
})

/** The open merge window's own "it is saved", which can come after staff opened another session. */
const merge = vi.hoisted(() => ({ done: () => {} }))
vi.mock('./MergeRequestsModal', () => ({
  default: ({ onMergeComplete }: { onMergeComplete: () => void }) => {
    merge.done = onMergeComplete
    return null
  },
}))

const HERE = 1000002
const THERE = 1000003
const PEOPLE = [
  { cm_id: 610, first_name: 'Pilar', last_name: 'Birdsong', year: 2026 },
  { cm_id: 710, first_name: 'Quiana', last_name: 'Voss', year: 2026 },
]
const request = (id: string, session_id: number, requester_id: number, more = {}) => ({
  id,
  session_id,
  requester_id,
  requestee_id: requester_id + 1,
  year: 2026,
  status: 'pending',
  request_type: 'bunk_with',
  source_field: 'bunk_request_form',
  confidence_score: 0.8,
  metadata: {},
  ...more,
})
/** Age requests that say neither older nor younger: a bulk Approve leaves them out. */
const unclear = { request_type: 'age_preference', age_preference_target: '' }
/** Turned down because its camper changed session: a bulk Reject has to reach its note. */
const setAside = {
  status: 'declined',
  metadata: { before_session_move: { status: 'resolved', disposition_reason: 'exact_match' } },
}

const update = vi.fn()
let finish: (error?: Error) => void

function open(here: unknown[]) {
  const there = [request('there', THERE, 710)]
  collection.mockImplementation((name: string) => ({
    getFullList: ({ filter }: { filter: string }) => {
      if (name === 'persons') return Promise.resolve(PEOPLE)
      return Promise.resolve(filter.includes(String(THERE)) ? there : here)
    },
    update,
  }))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const page = (sessionId: number) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RequestReviewPanel sessionId={sessionId} year={2026} />
      </MemoryRouter>
    </QueryClientProvider>
  )
  const { rerender } = render(page(HERE))
  return (sessionId: number) => rerender(page(sessionId))
}

const bar = () => screen.getByRole('toolbar', { name: /bulk actions/i })
const tickAll = () => fireEvent.click(screen.getAllByRole('checkbox')[0]!)
async function press(button: RegExp, confirm: string) {
  await screen.findAllByText(/Pilar/)
  tickAll()
  fireEvent.click(within(bar()).getByRole('button', { name: button }))
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: confirm }))
}
/** The other session, its one request on screen and ticked. */
async function goAndTick(show: (sessionId: number) => void) {
  show(THERE)
  await screen.findAllByText(/Quiana/)
  tickAll()
  expect(within(bar()).getByText('1 selected')).toBeInTheDocument()
}

beforeEach(() => {
  vi.clearAllMocks()
  update.mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        finish = (error) => {
          if (error) reject(error)
          else resolve({})
        }
      })
  )
  vi.mocked(localStorage.getItem).mockImplementation(() =>
    JSON.stringify({ filters: { requestTypes: [], statuses: [], searchQuery: '' } })
  )
})
afterEach(() => {
  onlineManager.setOnline(true)
  vi.mocked(localStorage.getItem).mockReset()
})

it('a Reject that fails ticks nothing in the session opened since, and keeps what is ticked there', async () => {
  const show = open([request('here', HERE, 610)])
  await press(/reject/i, 'Decline')
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
  await goAndTick(show)
  await act(async () => finish(new Error('down')))

  await waitFor(() => expect(toast.error).toHaveBeenCalled())
  expect(screen.getAllByRole('checkbox').at(-1)).toBeChecked()
  // Whose request it was, and no word of it being selected: it is not.
  expect(vi.mocked(toast.error).mock.calls).toEqual([
    ['1 of 1 requests not updated: Pilar Birdsong.'],
  ])
  fireEvent.click(screen.getAllByRole('checkbox').at(-1)!)
  expect(screen.queryByText(/[1-9] selected/)).toBeNull()
})

it('an Approve ticks the requests it left out only in their own session', async () => {
  const show = open([request('here', HERE, 610), request('unclear', HERE, 610, unclear)])
  await press(/approve/i, 'Approve')
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
  await goAndTick(show)
  await act(async () => finish())

  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Requests updated'))
  fireEvent.click(screen.getAllByRole('checkbox').at(-1)!)
  expect(screen.queryByText(/[1-9] selected/)).toBeNull()
  // Undo still takes the approval back.
  expect(screen.getByRole('button', { name: /undo/i })).toBeInTheDocument()
})

it('a Reject pressed without a connection still passes over a request staff already turned down', async () => {
  const show = open([
    request('here', HERE, 610),
    request('rejected', HERE, 610, { status: 'declined' }),
    request('set-aside', HERE, 610, setAside),
  ])
  await screen.findAllByText(/Pilar/)
  onlineManager.setOnline(false)
  await press(/reject/i, 'Decline')
  show(THERE)
  update.mockResolvedValue({})
  await act(async () => onlineManager.setOnline(true))

  await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Requests updated'))
  expect(update.mock.calls.map(([id]) => id as string).toSorted()).toEqual(['here', 'set-aside'])
})

it('a second bulk action started before the first ends leaves both to undo', async () => {
  const show = open([request('here', HERE, 610)])
  await press(/approve/i, 'Approve')
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
  const finishFirst = finish
  await goAndTick(show)
  fireEvent.click(within(bar()).getByRole('button', { name: /reject/i }))
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: 'Decline' })
  )
  await waitFor(() => expect(update).toHaveBeenCalledTimes(2))
  await act(async () => {
    finishFirst()
    finish()
  })

  expect(await screen.findByRole('button', { name: 'Undo (2)' })).toBeInTheDocument()
})

it('a merge that ends later keeps what is ticked in the session opened since', async () => {
  const pair = [request('one', HERE, 610), request('two', HERE, 610, { requestee_id: 612 })]
  const show = open(pair)
  await screen.findAllByText(/Pilar/)
  tickAll()
  fireEvent.click(within(bar()).getByRole('button', { name: /merge/i }))
  await goAndTick(show)
  act(() => merge.done())

  expect(within(bar()).getByText('1 selected')).toBeInTheDocument()
})
