/** The Requests tab says, before a click saves it, that the nightly sync will decline a pair over an all-gender cabin. */
import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '../test/testUtils'

import RequestReviewPanel from './RequestReviewPanel'

const { collection, fetchWithAuth } = vi.hoisted(() => ({
  collection: vi.fn(),
  fetchWithAuth: vi.fn(),
}))
vi.mock('../lib/pocketbase', () => ({ pb: { collection } }))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'test-user' }, isLoading: false }),
}))
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => ({ fetchWithAuth }) }))

const PAGE_SESSION = 1000001
const ALL_GENDER_SESSION = 1000003
const words =
  'The nightly sync will decline this: Shiloh is in an all-gender cabin and Vikram is not.'
const camper = (cm_id: number, first_name: string, session: number) => ({
  id: `a${cm_id}`,
  expand: {
    person: { id: `p${cm_id}`, cm_id, first_name, last_name: 'Igwe', preferred_name: '' },
    session: { cm_id: session },
  },
})
const update = vi.fn()

function open(request_type: string) {
  const request = {
    id: 'r1',
    requester_id: 3,
    requestee_id: 2,
    session_id: ALL_GENDER_SESSION,
    year: 2026,
    status: 'pending',
    request_type,
    source_field: 'bunking_notes',
    confidence_score: 0.5,
    metadata: {},
  }
  collection.mockImplementation((name: string) => ({
    getFullList: async () => {
      if (name === 'bunk_requests') return [request]
      if (name !== 'attendees') return []
      return [camper(2, 'Vikram', PAGE_SESSION), camper(3, 'Shiloh', ALL_GENDER_SESSION)]
    },
    update,
  }))
  render(<RequestReviewPanel sessionId={PAGE_SESSION} year={2026} />)
}

beforeEach(() => {
  update.mockReset().mockResolvedValue({})
  fetchWithAuth
    .mockReset()
    .mockImplementation(async () => new Response(JSON.stringify({ declines: { 2: words } })))
})

it('above Approve, which still approves', async () => {
  open('bunk_with')
  fireEvent.click(await screen.findByTitle('Approve'))
  expect(await screen.findByText(words)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))
  await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
})

it('in the camper picker, asked about the session the request is filed in and not the page', async () => {
  open('bunk_with')
  fireEvent.click(await screen.findByRole('button', { name: 'Person 2' }))
  expect((await screen.findByText('Vikram Igwe')).closest('button')).toHaveTextContent(
    'The nightly sync will decline this'
  )
  expect(fetchWithAuth).toHaveBeenCalledWith(
    `/api/requests/nightly-declines?requester_id=3&session_id=${ALL_GENDER_SESSION}&year=2026`
  )
})

it('in the kind picker, when Not Bunk With may become Bunk With', async () => {
  open('not_bunk_with')
  await screen.findByTitle('Approve')
  // The tab's filter has one of that name too, above the list.
  fireEvent.click(screen.getAllByRole('button', { name: 'Not Bunk With' }).at(-1)!)
  expect(await screen.findByText(words)).toBeInTheDocument()
  expect(update).not.toHaveBeenCalled()
})

it('not at all for a Not Bunk With that stays one', async () => {
  open('not_bunk_with')
  fireEvent.click(await screen.findByTitle('Approve'))
  fireEvent.click(await screen.findByRole('button', { name: 'Person 2' }))
  await screen.findByText('Vikram Igwe')
  expect(fetchWithAuth).not.toHaveBeenCalled()
  expect(screen.queryByText(/The nightly sync/)).toBeNull()
})
