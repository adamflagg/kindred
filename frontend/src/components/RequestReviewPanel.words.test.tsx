/** What staff type to find a request, and what the help under the list tells them. */
import { beforeEach, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '../test/testUtils'

import RequestReviewPanel from './RequestReviewPanel'

const { collection } = vi.hoisted(() => ({ collection: vi.fn() }))
vi.mock('../lib/pocketbase', () => ({ pb: { collection } }))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'test-user' }, isLoading: false }),
}))

const PEOPLE = [
  { cm_id: 1, first_name: 'Theodore', preferred_name: '"Teddy"', last_name: 'Winterbourne' },
  { cm_id: 2, first_name: 'Vikram', preferred_name: '', last_name: 'Igwe' },
  { cm_id: 3, first_name: 'Shiloh', preferred_name: '', last_name: 'Achterberg' },
]
const REQUESTS = [
  { id: 'a', requester_id: 1, requestee_id: 2 },
  { id: 'b', requester_id: 3, requestee_id: 2 },
].map((r) => ({
  ...r,
  session_id: 1001,
  year: 2025,
  status: 'pending',
  request_type: 'bunk_with',
  source_field: 'bunk_request_form',
  confidence_score: 0.5,
  metadata: {},
}))

beforeEach(() => {
  collection.mockImplementation((name: string) => ({
    getFullList: async () => (name === 'bunk_requests' ? REQUESTS : PEOPLE),
  }))
  render(<RequestReviewPanel sessionId={1001} year={2025} />)
})

it.each([
  ['Theodore Winterbourne', ['Theodore Winterbourne']],
  ['teddy winterbourne', ['Theodore Winterbourne']],
  ['winterbourne theodore', ['Theodore Winterbourne']],
  ['igwe', ['Theodore Winterbourne', 'Shiloh Achterberg']],
  // One person's name, not a first name here and a last name there.
  ['shiloh igwe', []],
])('finds a request by "%s"', async (typed, requesters) => {
  await screen.findByText('Theodore Winterbourne')
  fireEvent.change(screen.getByPlaceholderText('Search...'), { target: { value: typed } })
  await waitFor(() =>
    expect(
      ['Theodore Winterbourne', 'Shiloh Achterberg'].filter((name) =>
        screen.queryByRole('button', { name })
      )
    ).toEqual(requesters)
  )
})

it('says what an approved request is safe from, and never that it is protected', () => {
  expect(document.body).not.toHaveTextContent(/protect/i)
  expect(screen.getByText('Approve (✓):').closest('li')).toHaveTextContent(
    'Confirms the match. An upload or the nightly sync can still decline or replace it, if the ' +
      'answer changes or either camper cancels or switches session'
  )
})
