/**
 * An age request that says neither older nor younger can't be met, so Approve asks which first. Several approved
 * together leave such a request as it is.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '../test/testUtils'

import RequestReviewPanel from './RequestReviewPanel'

const { collection } = vi.hoisted(() => ({ collection: vi.fn() }))
vi.mock('../lib/pocketbase', () => ({ pb: { collection } }))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'test-user' }, isLoading: false }),
}))

const request = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  requester_id: 610,
  requestee_id: 0,
  session_id: 1001,
  year: 2025,
  status: 'pending',
  request_type: 'age_preference',
  age_preference_target: '',
  source_field: 'bunking_notes',
  confidence_score: 0.5,
  metadata: {},
  ...over,
})
const update = vi.fn()
let stored: Array<Record<string, unknown>>
function open(...rows: Array<Record<string, unknown>>) {
  stored = rows
  render(<RequestReviewPanel sessionId={1001} year={2025} />)
}
const pressApprove = async () => fireEvent.click(await screen.findByTitle('Approve'))

beforeEach(() => {
  update.mockReset().mockImplementation(async (id: string, updates: object) => {
    const row = stored.find((r) => r['id'] === id)
    Object.assign(row ?? {}, updates)
    return { ...row }
  })
  collection.mockImplementation((name: string) => ({
    getFullList: async () => (name === 'bunk_requests' ? stored.map((r) => ({ ...r })) : []),
    update,
  }))
})

describe('Approve on one age request', () => {
  it.each(['Older', 'Younger'])(
    'asks older or younger when it says neither, and saves %s',
    async (word) => {
      open(request('unclear'))
      await pressApprove()
      const box = screen.getByRole('dialog', { name: 'Approve as older or younger?' })
      expect(within(box).queryByRole('button', { name: 'Confirm' })).toBeNull()
      // Enter must not pick one of the two by itself.
      expect(within(box).getByRole('button', { name: 'Cancel' })).toHaveFocus()
      fireEvent.click(within(box).getByRole('button', { name: word }))
      await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
      expect(update).toHaveBeenCalledWith('unclear', {
        status: 'resolved',
        age_preference_target: word.toLowerCase(),
        staff_touched: true,
      })
      expect(screen.queryByRole('dialog')).toBeNull()
    }
  )

  it('takes the answer back with the approval on Undo', async () => {
    open(request('unclear'))
    await pressApprove()
    fireEvent.click(screen.getByRole('button', { name: 'Older' }))
    fireEvent.click(await screen.findByRole('button', { name: /undo/i }))
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2))
    expect(stored[0]).toMatchObject({ status: 'pending', age_preference_target: '' })
  })

  it('asks the plain question when it already says which', async () => {
    open(request('older', { age_preference_target: 'older' }))
    await pressApprove()
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Approve this request?' })).getByRole('button', {
        name: 'Confirm',
      })
    )
    await waitFor(() => expect(update).toHaveBeenCalledTimes(1))
    expect(update).toHaveBeenCalledWith('older', { status: 'resolved', staff_touched: true })
  })

  it('never asks it of a Reject, which needs no answer', async () => {
    open(request('unclear'))
    fireEvent.click(await screen.findByTitle('Reject'))
    expect(screen.getByRole('dialog', { name: 'Decline this request?' })).toBeInTheDocument()
  })
})

describe('Approve on several requests', () => {
  const selectAllAnd = async (button: RegExp) => {
    await screen.findAllByTitle('Approve')
    fireEvent.click(screen.getAllByRole('checkbox')[0]!)
    const bar = screen.getByRole('toolbar', { name: /bulk actions/i })
    fireEvent.click(within(bar).getByRole('button', { name: button }))
    return screen.findByRole('dialog')
  }

  it('leaves out one that says neither, says so, and keeps it selected', async () => {
    open(
      request('unclear'),
      request('older', { requester_id: 611, age_preference_target: 'older' }),
      request('friend', { requester_id: 612, request_type: 'bunk_with', requestee_id: 613 })
    )
    const box = await selectAllAnd(/approve/i)
    expect(box).toHaveTextContent('Confirm approving 2 requests?')
    expect(box).toHaveTextContent(
      "1 age request doesn't say older or younger, so it stays as it is. Approve it on its own row."
    )
    fireEvent.click(within(box).getByRole('button', { name: 'Approve' }))
    await waitFor(() => expect(update).toHaveBeenCalledTimes(2))
    expect(update.mock.calls.map(([id]) => id as string).toSorted()).toEqual(['friend', 'older'])
    expect(await screen.findByText('1 selected')).toBeInTheDocument()
  })

  it('offers no Approve when none of them can be', async () => {
    open(request('unclear'), request('unclear-2', { requester_id: 611 }))
    const box = await selectAllAnd(/approve/i)
    expect(box).toHaveTextContent(
      "2 age requests don't say older or younger, so they stay as they are. Approve each on its own row."
    )
    expect(within(box).queryByRole('button', { name: 'Approve' })).toBeNull()
    fireEvent.click(within(box).getByRole('button', { name: 'Close' }))
    expect(update).not.toHaveBeenCalled()
  })

  it('rejects them all the same', async () => {
    open(request('unclear'))
    const box = await selectAllAnd(/reject/i)
    expect(box).not.toHaveTextContent('older or younger')
    fireEvent.click(within(box).getByRole('button', { name: 'Decline' }))
    await waitFor(() => expect(update).toHaveBeenCalledWith('unclear', expect.anything()))
  })
})
