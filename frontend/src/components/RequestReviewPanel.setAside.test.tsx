/**
 * A request the nightly job declined because its camper changed session carries a note, and comes
 * back by itself if the camper does. Staff turning it down, or undoing that, has to reach the note.
 */
import { fireEvent, render, screen, waitFor, within } from '../test/testUtils'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import RequestReviewPanel from './RequestReviewPanel'
import type { BunkRequestsResponse } from '../types/pocketbase-types'

const { collection } = vi.hoisted(() => ({ collection: vi.fn() }))

vi.mock('../lib/pocketbase', () => ({ pb: { collection } }))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'test-user' }, isLoading: false }),
}))

const NOTE = { status: 'resolved', disposition_reason: 'exact_match' }

const setAside = {
  id: 'set-aside',
  requester_id: 610,
  requestee_id: 611,
  session_id: 1001,
  year: 2025,
  status: 'declined',
  disposition_reason: 'session_mismatch',
  request_type: 'bunk_with',
  source_field: 'bunk_request_form',
  confidence_score: 0.8,
  staff_touched: false,
  metadata: { before_session_move: NOTE },
}
const rejected = { ...setAside, id: 'rejected', disposition_reason: '', metadata: {} }

let stored: Array<Record<string, unknown>>

/** PocketBase, with the hook that takes the note off a request staff save (releaseOnStaffSave). */
function serve(records: Array<Record<string, unknown>>) {
  stored = records.map((r) => ({ ...r }))
  const byId = (id: string) => stored.find((r) => r['id'] === id) ?? {}
  const update = vi.fn(async (id: string, updates: Partial<BunkRequestsResponse>) => {
    const record = byId(id)
    const { before_session_move: noted, ...rest } = (record['metadata'] ?? {}) as Record<
      string,
      unknown
    >
    Object.assign(record, updates)
    if (noted) Object.assign(record, { metadata: rest, disposition_reason: '' })
    return { ...record }
  })
  collection.mockImplementation((name: string) =>
    name === 'bunk_requests'
      ? {
          getFullList: async () => stored.map((r) => ({ ...r })),
          getOne: async (id: string) => ({ ...byId(id) }),
          update,
        }
      : { getFullList: async () => [] }
  )
  render(<RequestReviewPanel sessionId={1001} year={2025} />)
  return update
}

async function bulk(button: RegExp, confirm: string, count: number) {
  await waitFor(() => expect(screen.getAllByRole('checkbox').length).toBeGreaterThan(count))
  for (const box of screen.getAllByRole('checkbox')) {
    if ((box as HTMLInputElement).checked) continue
    fireEvent.click(box)
    const bar = screen.queryByRole('toolbar', { name: /bulk actions/i })
    if (bar && within(bar).queryByText(`${count} selected`)) break
  }
  const bar = screen.getByRole('toolbar', { name: /bulk actions/i })
  await userEvent.click(within(bar).getByRole('button', { name: button }))
  await userEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: confirm })
  )
}

const bulkReject = async (count: number) => bulk(/reject/i, 'Decline', count)

const clickUndo = async () =>
  userEvent.click(await screen.findByRole('button', { name: /undo/i }, { timeout: 3000 }))

describe('a request set aside because its camper changed session', () => {
  beforeEach(() => {
    window.localStorage.setItem(
      'kindred-requests-filters-1001-2025',
      JSON.stringify({ filters: { requestTypes: [], statuses: ['declined'], searchQuery: '' } })
    )
  })

  it('is turned down by a bulk Reject, which still skips one staff already rejected', async () => {
    const update = serve([setAside, rejected])
    await bulkReject(2)
    await waitFor(() => expect(update).toHaveBeenCalled())
    expect(update.mock.calls.map(([id]) => id)).toEqual(['set-aside'])
  })

  it('leaves alone a live request that only got the note from one merged into it', async () => {
    window.localStorage.setItem(
      'kindred-requests-filters-1001-2025',
      JSON.stringify({ filters: { requestTypes: [], statuses: [], searchQuery: '' } })
    )
    const live = { ...setAside, id: 'live', status: 'resolved', disposition_reason: '' }
    const update = serve([live, { ...rejected, id: 'waiting', status: 'pending' }])
    await bulk(/approve/i, 'Approve', 2)
    await waitFor(() => expect(update).toHaveBeenCalled())
    expect(update.mock.calls.map(([id]) => id)).toEqual(['waiting'])
  })

  it('is set aside again by Undo after a bulk Reject', async () => {
    serve([setAside])
    await bulkReject(1)
    await waitFor(() => expect(stored[0]?.['metadata']).toEqual({}))
    await clickUndo()
    await waitFor(() => expect(stored).toEqual([setAside]))
  })

  it.each(['Approve', 'Reject'])('is set aside again by Undo after %s', async (action) => {
    serve([setAside])
    fireEvent.click((await screen.findAllByTitle(action))[0] as HTMLElement)
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(stored[0]?.['metadata']).toEqual({}))
    await clickUndo()
    await waitFor(() => expect(stored).toEqual([setAside]))
  })

  it('keeps what else was noted on the request since', async () => {
    serve([setAside])
    fireEvent.click((await screen.findAllByTitle('Reject'))[0] as HTMLElement)
    await userEvent.click(await screen.findByRole('button', { name: 'Confirm' }))
    await waitFor(() => expect(stored[0]?.['metadata']).toEqual({}))
    Object.assign(stored[0] ?? {}, { metadata: { merged_from: ['another'] } })
    await clickUndo()
    await waitFor(() =>
      expect(stored[0]?.['metadata']).toEqual({
        merged_from: ['another'],
        before_session_move: NOTE,
      })
    )
  })
})
