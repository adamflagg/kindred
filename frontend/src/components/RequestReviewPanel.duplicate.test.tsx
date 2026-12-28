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
type Stored = Record<string, unknown>
const db = vi.hoisted(() => {
  const rows: Array<Record<string, unknown>> = []
  /** The rows a PocketBase filter lets through: (a = 1 || a = 2) && b = "x". */
  const matching = (filter: string) =>
    db.rows.filter((r) =>
      filter.split(' && ').every((part) =>
        part
          .replace(/[()]/g, '')
          .split(' || ')
          .some((test) => {
            const [, field = '', value = ''] = /^(\w+) = (.*)$/.exec(test.trim()) ?? []
            return String(r[field] ?? 'null') === value.replace(/['"]/g, '')
          })
      )
    )
  const db = { rows, matching, update: vi.fn(), fail: false }
  return db
})

vi.mock('../lib/pocketbase', () => ({
  pb: {
    authStore: { token: '' },
    collection: (name: string) => ({
      getFullList: ({ filter = '' }: { filter?: string } = {}) => {
        if (db.fail && filter.includes('requester_id')) return Promise.reject(new Error('offline'))
        return Promise.resolve(name === 'bunk_requests' ? db.matching(filter) : [])
      },
      getList: () => Promise.resolve({ items: [], totalItems: 0 }),
      update: db.update,
    }),
  },
}))
const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock('../kit/toast', () => ({ toast: toasts }))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useNightlyDeclines', () => ({
  useNightlyDeclines: () => () => undefined,
  useApprovalWarning: () => undefined,
}))
// The camper picker has its own tests; here one click picks camper 102.
vi.mock('./EditableRequestTarget', () => ({
  default: ({ onChange }: { onChange: (u: { requestee_id: number | null }) => void }) => (
    <>
      <button onClick={() => onChange({ requestee_id: 102 })}>Pick 102</button>
      <button onClick={() => onChange({ requestee_id: null })}>Clear</button>
    </>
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
const stored = (r: Row): Stored => ({
  status: 'resolved',
  ...r,
  session_id: 1000002,
  year: 2026,
  confidence_score: 1,
  merged_into: '',
  metadata: {},
})

/** Press the status chips the list needs: it opens on Pending alone. */
const alsoShow = (...statuses: string[]) => {
  for (const status of statuses) fireEvent.click(screen.getByRole('button', { name: status }))
}

let client: QueryClient
function renderPanel(rows: Row[], show: string[] = ['resolved', 'declined']) {
  db.rows = rows.map(stored)
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RequestReviewPanel sessionId={1000002} year={2026} />
      </MemoryRouter>
    </QueryClientProvider>
  )
  if (show.length > 0) alsoShow(...show)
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
  db.fail = false
  toasts.error.mockReset()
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

  // The tab opens on Pending alone, so the approved request a pick repeats is not among the rows on screen.
  describe('of a request the filters hide', () => {
    const hiddenPair = (over: Partial<Row> = {}) =>
      renderPanel(
        [
          { ...row('a', 201, 103, 'bunk_with'), status: 'pending' },
          { ...row('b', 201, 102, 'bunk_with'), status: 'resolved', ...over },
        ],
        []
      )
    const pick = async () => fireEvent.click(await screen.findByText('Pick 102'))

    it('asks too, saves nothing yet, and names the other request in words staff know', async () => {
      hiddenPair({ source_field: 'bunk_request_form' })
      await pick()
      const box = (await screen.findByText('Conflict Detected')).closest('[data-kit-dialog]')
      expect(box).toHaveTextContent('Type: Bunk With')
      expect(box).toHaveTextContent('Source: Bunk Request Form')
      expect(box).toHaveTextContent('Status: Resolved')
      expect(db.update).not.toHaveBeenCalled()
    })

    it('merges with it, though it is not in the list, and selects no row that is not', async () => {
      const post = vi.fn().mockResolvedValue(new Response('{}'))
      vi.stubGlobal('fetch', post)
      hiddenPair()
      await pick()
      fireEvent.click(await screen.findByRole('button', { name: 'Merge Requests' }))
      await screen.findByLabelText('Final request type')
      expect(screen.getByText('1 selected')).toBeInTheDocument()
      fireEvent.click(screen.getAllByRole('button', { name: 'Merge Requests' }).at(-1)!)
      await waitFor(() => expect(post).toHaveBeenCalledTimes(1))
      vi.unstubAllGlobals()
      const [, { body }] = post.mock.calls[0] as [string, { body: string }]
      expect(JSON.parse(body)).toEqual({
        request_ids: ['a', 'b'],
        keep_target_from: 'b',
        final_type: 'bunk_with',
        status: 'resolved',
      })
    })

    it('saves both when staff say so', async () => {
      hiddenPair()
      await pick()
      fireEvent.click(await screen.findByRole('button', { name: 'Create Anyway' }))
      await waitFor(() => expect(db.update).toHaveBeenCalledTimes(1))
      expect(asked()).toBeNull()
    })

    // The database keeps one request per source, so the save would only fail.
    it('offers no Create Anyway when both come from the same source', async () => {
      hiddenPair({ source_field: 'field_a' })
      await pick()
      await screen.findByText('Conflict Detected')
      expect(screen.queryByRole('button', { name: 'Create Anyway' })).toBeNull()
      expect(screen.getByRole('button', { name: 'Merge Requests' })).toBeInTheDocument()
    })
  })

  it('never asks when staff clear the camper, even with another request for the one before', async () => {
    renderPanel([row('a', 201, 102, 'bunk_with'), row('b', 201, 102, 'bunk_with')])
    await rowOf(201, 'Bunk With')
    fireEvent.click(screen.getAllByText('Clear')[0]!)
    await waitFor(() => expect(db.update).toHaveBeenCalledTimes(1))
    expect(db.update).toHaveBeenCalledWith('a', expect.objectContaining({ requestee_id: null }))
    expect(asked()).toBeNull()
  })

  it('saves nothing when it could not find out, and says it failed', async () => {
    renderPanel([row('a', 201, 103, 'bunk_with')])
    const line = await rowOf(201, 'Bunk With')
    db.fail = true
    fireEvent.click(within(line).getByText('Pick 102'))
    await waitFor(() => expect(toasts.error).toHaveBeenCalledWith('Failed to update request'))
    expect(db.update).not.toHaveBeenCalled()
  })

  it('says why when the database refuses the save as a repeat', async () => {
    db.update.mockRejectedValue({
      response: { data: { requester_id: { code: 'validation_not_unique' } } },
    })
    renderPanel([row('a', 201, 103, 'bunk_with')])
    fireEvent.click(within(await rowOf(201, 'Bunk With')).getByText('Pick 102'))
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        expect.stringMatching(/^Not saved: this camper already has the same request/)
      )
    )
  })
})
