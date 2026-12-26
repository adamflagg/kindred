/**
 * Changing a request's type or camper so that it repeats another of the same camper's requests asks first
 * ("Conflict Detected"). The question is about the edit just made, never the one before it.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { invalidateRequestQueries } from '../utils/queryKeys'
import RequestReviewPanel from './RequestReviewPanel'

interface Row {
  id: string
  requester_id: number
  requestee_id: number
  request_type: string
  source_field: string
  status?: string
}
const db = vi.hoisted(() => ({ rows: [] as unknown[], update: vi.fn() }))

vi.mock('../lib/pocketbase', () => ({
  pb: {
    authStore: { token: '' },
    collection: (name: string) => ({
      getFullList: () => Promise.resolve(name === 'bunk_requests' ? [...db.rows] : []),
      getList: () => Promise.resolve({ items: [], totalItems: 0 }),
      update: db.update,
    }),
  },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
// The camper picker has its own tests; here one click picks camper 102.
vi.mock('./EditableRequestTarget', () => ({
  default: ({ onChange }: { onChange: (u: { requestee_id: number }) => void }) => (
    <button onClick={() => onChange({ requestee_id: 102 })}>Pick 102</button>
  ),
}))

const row = (id: string, requester_id: number, requestee_id: number, type: string): Row => ({
  id,
  requester_id,
  requestee_id,
  request_type: type,
  // Each from its own answer, so the database takes a duplicate without a word.
  source_field: `field_${id}`,
})
const stored = (r: Row) => ({
  status: 'resolved',
  ...r,
  session_id: 1000002,
  year: 2026,
  confidence_score: 1,
  merged_into: '',
  metadata: {},
})

let client: QueryClient
function renderPanel(rows: Row[]) {
  db.rows = rows.map(stored)
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RequestReviewPanel sessionId={1000002} year={2026} />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

const TYPES = ['Bunk With', 'Not Bunk With', 'Age Preference']
const typeButton = (line: HTMLElement) =>
  within(line)
    .getAllByRole('button')
    .find((b) => TYPES.includes(b.textContent.trim()))
/** A camper's row of one type. No name is on file, so the panel calls them "Person <id>". */
async function rowOf(requester: number, type: string): Promise<HTMLElement> {
  for (const name of await screen.findAllByText(`Person ${requester}`)) {
    let el: HTMLElement | null = name
    while (el && !within(el).queryByText('Pick 102')) el = el.parentElement
    if (el && typeButton(el)?.textContent.trim() === type) return el
  }
  throw new Error(`no ${type} row for ${requester}`)
}
async function changeType(requester: number, from: string, to: string) {
  const line = await rowOf(requester, from)
  fireEvent.click(typeButton(line)!)
  fireEvent.click(within(line).getByRole('button', { name: to }))
}
const asked = () => screen.queryByText('Conflict Detected')

beforeEach(() => {
  db.update.mockReset().mockResolvedValue({})
})

describe('an edit that repeats another request', () => {
  it('asks on the first clashing edit, and saves nothing until staff answer', async () => {
    renderPanel([row('a', 201, 102, 'not_bunk_with'), row('b', 201, 102, 'bunk_with')])
    await changeType(201, 'Not Bunk With', 'Bunk With')
    expect(await screen.findByText('Conflict Detected')).toBeInTheDocument()
    expect(db.update).not.toHaveBeenCalled()
  })

  it('saves a clean edit after it without asking, and never about the first pair', async () => {
    renderPanel([
      row('a', 201, 102, 'not_bunk_with'),
      row('b', 201, 102, 'bunk_with'),
      row('c', 202, 103, 'bunk_with'),
    ])
    await changeType(201, 'Not Bunk With', 'Bunk With')
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    fireEvent.click(within(await rowOf(202, 'Bunk With')).getByText('Pick 102'))
    await waitFor(() => expect(db.update).toHaveBeenCalledTimes(1))
    expect(db.update).toHaveBeenCalledWith('c', expect.objectContaining({ requestee_id: 102 }))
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
      await screen.findByLabelText('Final request type')
      fireEvent.click(screen.getAllByRole('button', { name: 'Merge Requests' }).at(-1)!)
      await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
      const [url, { body }] = post.mock.calls[0] as [string, { body: string }]
      expect(url).toBe('/api/requests/merge')
      return JSON.parse(body) as unknown
    }

    it('offers the type just picked, on the request it was picked for', async () => {
      renderPanel([row('a', 201, 102, 'not_bunk_with'), row('b', 201, 102, 'bunk_with')])
      await changeType(201, 'Not Bunk With', 'Bunk With')
      expect(await mergeAsOffered()).toEqual({
        request_ids: ['a', 'b'],
        keep_target_from: 'a',
        final_type: 'bunk_with',
      })
    })

    // The merge keeps the offered request's status, so offering a declined one would hide the live one behind it.
    it('offers the request that is not declined, when the edited one is', async () => {
      renderPanel([
        { ...row('a', 201, 102, 'not_bunk_with'), status: 'declined' },
        row('b', 201, 102, 'bunk_with'),
      ])
      await changeType(201, 'Not Bunk With', 'Bunk With')
      expect(await mergeAsOffered()).toEqual({
        request_ids: ['a', 'b'],
        keep_target_from: 'b',
        final_type: 'bunk_with',
      })
    })

    // Picking a camper approves a request, so the merge it leads to does too (owner, 2026-12-26).
    it('offers the camper just picked, not the one before, and approves the result', async () => {
      renderPanel([
        row('a', 201, 103, 'bunk_with'),
        { ...row('b', 201, 102, 'bunk_with'), status: 'pending' },
      ])
      fireEvent.click((await screen.findAllByText('Pick 102'))[0]!)
      expect(await mergeAsOffered()).toEqual({
        request_ids: ['a', 'b'],
        keep_target_from: 'b',
        final_type: 'bunk_with',
        status: 'resolved',
      })
    })
  })

  it('sees a request that became the same after the page opened', async () => {
    renderPanel([row('a', 201, 102, 'not_bunk_with'), row('c', 202, 103, 'bunk_with')])
    await rowOf(201, 'Not Bunk With')
    db.rows = [
      row('a', 201, 102, 'not_bunk_with'),
      row('c', 202, 103, 'bunk_with'),
      row('new', 201, 102, 'bunk_with'),
    ].map(stored)
    invalidateRequestQueries(client)
    await waitFor(() => expect(screen.getAllByText('Person 201').length).toBeGreaterThan(1))
    await changeType(201, 'Not Bunk With', 'Bunk With')
    expect(await screen.findByText('Conflict Detected')).toBeInTheDocument()
    expect(db.update).not.toHaveBeenCalled()
  })

  it('never takes two requests that name no camper for the same one', async () => {
    renderPanel([row('a', 201, 0, 'not_bunk_with'), row('b', 201, 0, 'bunk_with')])
    await changeType(201, 'Not Bunk With', 'Bunk With')
    await waitFor(() => expect(db.update).toHaveBeenCalledTimes(1))
    expect(asked()).toBeNull()
  })
})
