/**
 * Changing a request's type or camper so that it repeats another of the same camper's requests asks first
 * ("Conflict Detected"). The question is about the edit just made, never the one before it.
 */
import { fireEvent, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { camper, request, tables } from '../test/requestsBench'
import { db, resetDb } from '../test/requestsDb'
import { answer, click, openPage, openRow, press, row } from '../test/requestsPage'
import { invalidateRequestQueries } from '../utils/queryKeys'

vi.mock('../lib/pocketbase', () => import('../test/requestsDb'))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock('../kit/toast', () => ({ default: toasts, toast: toasts }))

const CAMPERS = [
  camper(1, 'Pilar Birdsong'),
  camper(2, 'Quiana Voss'),
  camper(3, 'Bianca Quesada'),
  camper(4, 'Katya Popescu'),
]
/** Both the family's, each from its own answer, so the database takes a repeat without a word. */
const first = (id: string, more: object = {}) =>
  request(1, { id, requestee_id: 2, status: 'resolved' as never, ...more })
const second = (id: string, more: object = {}) =>
  first(id, { source_field: 'manual', source_fields: null, ...more })
const APART = { request_type: 'not_bunk_with' }

async function open(at: string, ...rows: Array<ReturnType<typeof request>>) {
  resetDb(tables(CAMPERS, rows))
  const page = openPage({ at: `/?list=all&open=${at}` })
  await waitFor(() => expect(openRow()).toBe(at))
  return page
}
async function pick(name: string) {
  press('s')
  fireEvent.change(await screen.findByPlaceholderText('Any camper in Session 2'), {
    target: { value: name },
  })
  answer(new RegExp(`^⏎\\s*${name}`))
}
const asked = () => screen.queryByText('Conflict Detected')

beforeEach(() => toasts.error.mockReset())

describe('an edit that repeats another request', () => {
  it('asks on the first clashing edit, and saves nothing until staff answer', async () => {
    await open('a', first('a', APART), second('b'))
    answer('Together')
    const box = (await screen.findByText('Conflict Detected')).closest('[data-kit-dialog]')
    expect(box).toHaveTextContent('Type: Together')
    expect(box).toHaveTextContent('Source: Family told us')
    expect(box).toHaveTextContent('Status: Approved')
    expect(db.update).not.toHaveBeenCalled()
  })

  it('takes no key while it asks', async () => {
    await open('a', first('a', APART), second('b'))
    answer('Together')
    await screen.findByText('Conflict Detected')
    press('d')
    press('ArrowDown')
    expect(openRow()).toBe('a')
    expect(db.update).not.toHaveBeenCalled()
  })

  it('saves a clean edit after it without asking, and never about the first pair', async () => {
    await open('a', first('a', APART), second('b'), request(3, { id: 'c', requestee_id: 4 }))
    answer('Together')
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    fireEvent.click(row('c')!)
    await pick('Quiana Voss')
    await waitFor(() => expect(db.update).toHaveBeenCalledTimes(1))
    expect(db.update).toHaveBeenCalledWith('c', expect.objectContaining({ requestee_id: 2 }))
    expect(asked()).toBeNull()
  })

  // The rows are still as they were before the edit, so the merge window must be told what staff asked for.
  describe('Merge Requests', () => {
    const post = vi.fn()
    beforeEach(() => {
      post.mockReset().mockResolvedValue(new Response('{}'))
      vi.stubGlobal('fetch', post)
    })
    afterEach(() => vi.unstubAllGlobals())
    const mergeAsOffered = async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Merge Requests' }))
      await screen.findByRole('button', { name: /^Final request type: / })
      fireEvent.click(screen.getAllByRole('button', { name: 'Merge Requests' }).at(-1)!)
      await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
      const [url, { body }] = post.mock.calls[0] as [string, { body: string }]
      expect(url).toBe('/api/requests/merge')
      const sent = JSON.parse(body) as { request_ids: string[] }
      return { ...sent, request_ids: sent.request_ids.toSorted() }
    }

    it('offers the type just picked, on the request it was picked for', async () => {
      await open('a', first('a', APART), second('b'))
      answer('Together')
      expect(await mergeAsOffered()).toEqual({
        request_ids: ['a', 'b'],
        keep_target_from: 'a',
        final_type: 'bunk_with',
      })
    })

    // The merge keeps the offered request's status, so offering a declined one would hide the live one behind it.
    it('offers the request that is not declined, when the edited one is', async () => {
      await open('a', first('a', { ...APART, status: 'declined' }), second('b'))
      answer('Together')
      expect(await mergeAsOffered()).toEqual({
        request_ids: ['a', 'b'],
        keep_target_from: 'b',
        final_type: 'bunk_with',
      })
    })

    // Picking a camper approves a request, so the merge it leads to does too (owner, 2026-12-26).
    it('offers the camper just picked, not the one before, and approves the result', async () => {
      await open('a', first('a', { requestee_id: 3 }), second('b', { status: 'pending' }))
      await pick('Quiana Voss')
      expect(await mergeAsOffered()).toEqual({
        request_ids: ['a', 'b'],
        keep_target_from: 'b',
        final_type: 'bunk_with',
        status: 'resolved',
      })
    })
  })

  it('sees a request that became the same after the page opened', async () => {
    const { client } = await open('a', first('a', APART))
    db.tables['bunk_requests']?.push({ ...second('new') })
    invalidateRequestQueries(client)
    await waitFor(() => expect(row('new')).toBeDefined())
    answer('Together')
    expect(await screen.findByText('Conflict Detected')).toBeInTheDocument()
    expect(db.update).not.toHaveBeenCalled()
  })

  it('never takes two requests that name no camper for the same one', async () => {
    await open('a', first('a', { ...APART, requestee_id: 0 }), second('b', { requestee_id: 0 }))
    answer('Together')
    await waitFor(() => expect(db.update).toHaveBeenCalledTimes(1))
    expect(asked()).toBeNull()
  })

  // The tab opens on Pending, so the approved request a pick repeats is not among the rows on screen.
  describe('of a request that is not in the list', () => {
    const hidden = async (more: object = {}) => {
      resetDb(
        tables(CAMPERS, [
          first('a', { requestee_id: 3, status: 'pending' }),
          second('b', { ...more }),
        ])
      )
      openPage()
      await waitFor(() => expect(openRow()).toBe('a'))
      expect(row('b')).toBeUndefined()
      await pick('Quiana Voss')
      await screen.findByText('Conflict Detected')
    }

    it('saves both when staff say so', async () => {
      await hidden()
      click('Create Anyway')
      await waitFor(() => expect(db.update).toHaveBeenCalledTimes(1))
      expect(asked()).toBeNull()
    })

    // The database keeps one request per source, so the save would only fail.
    it('offers no Create Anyway when both come from the same source', async () => {
      await hidden({ source_field: 'bunk_request_form' })
      expect(screen.queryByRole('button', { name: 'Create Anyway' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Merge Requests' })).toBeInTheDocument()
    })
  })

  it('saves nothing when it could not find out, and says it failed', async () => {
    await open('a', first('a', { requestee_id: 3 }))
    db.down.add('requester_id')
    await pick('Quiana Voss')
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith('Failed to update request'))
    expect(db.update).not.toHaveBeenCalled()
  })

  it('says why when the database refuses the save as a repeat', async () => {
    await open('a', first('a', { requestee_id: 3 }))
    db.update.mockRejectedValue({
      response: { data: { requester_id: { code: 'validation_not_unique' } } },
    })
    await pick('Quiana Voss')
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        expect.stringMatching(/^Not saved: this camper already has the same request/)
      )
    )
    expect(openRow()).toBe('a')
  })
})
