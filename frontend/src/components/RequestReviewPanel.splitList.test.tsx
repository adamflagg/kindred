/**
 * The Split window lists what is merged into a request, every one ticked. That list has to follow each
 * merge and split: an old one still ticks a request that is already back, and the server refuses it.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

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

interface Row {
  id: string
  merged_into: string
  metadata: { merged_from?: string[] }
  [field: string]: unknown
}

const row = (id: string, name: string, mergedInto = ''): Row => ({
  id,
  requester_id: 610,
  requestee_id: 0,
  requested_person_name: name,
  session_id: 1001,
  year: 2025,
  status: 'pending',
  request_type: 'bunk_with',
  source_field: 'bunk_request_form',
  confidence_score: 0.8,
  merged_into: mergedInto,
  metadata: {},
})

let stored: Row[]
/** Resolves the read of the Split window's list; a test swaps it to hold that read back. */
let listGate: Promise<void>

const ok = (body: object) => ({ ok: true, json: async () => body })

/** PocketBase and the two routes, over one set of rows. */
function serve() {
  collection.mockImplementation((name: string) => ({
    getFullList: async ({ filter = '' }: { filter?: string } = {}) => {
      if (name !== 'bunk_requests') return []
      const keptId = /merged_into = "(\w+)"/.exec(filter)?.[1]
      if (keptId) await listGate
      return stored.filter((r) => r.merged_into === (keptId ?? '')).map((r) => ({ ...r }))
    },
  }))
  fetchWithAuth.mockImplementation(async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body)
    if (url === '/api/requests/merge') {
      for (const r of stored) {
        if (body.request_ids.includes(r.id) && r.id !== body.keep_target_from) {
          r.merged_into = body.keep_target_from
        }
      }
      return ok({})
    }
    const leaving = stored.filter((r) =>
      body.split_sources.some(
        (s: { original_request_id: string }) => s.original_request_id === r.id
      )
    )
    if (leaving.some((r) => r.merged_into !== body.request_id)) {
      return { ok: false, json: async () => ({ detail: 'not a merged request' }) }
    }
    for (const r of leaving) r.merged_into = ''
    return ok({})
  })
  // The app's own cache time: with the test default of 0 every reopening would read again.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60 * 1000 } },
  })
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RequestReviewPanel sessionId={1001} year={2025} />
      </MemoryRouter>
    </QueryClientProvider>
  )
}

const dialogGone = async () =>
  waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

async function openSplit() {
  await userEvent.click((await screen.findAllByTitle('Split merged request'))[0] as HTMLElement)
  return screen.findByRole('dialog')
}

/** Each merged-in request in the window and whether it is ticked. The kept one is left out. */
const ticks = () =>
  Object.fromEntries(
    within(screen.getByRole('dialog'))
      .getAllByRole<HTMLInputElement>('checkbox')
      .filter((box) => !box.disabled)
      .map((box) => [box.id.replace('source-', ''), box.checked])
  )

const box = (id: string) =>
  within(screen.getByRole('dialog'))
    .getAllByRole('checkbox')
    .find((b) => b.id === `source-${id}`) as HTMLElement

async function cancel() {
  await userEvent.click(
    within(screen.getByRole('dialog')).getByRole('button', { name: /^cancel$/i })
  )
  await dialogGone()
}

/** Merges the one request still on its own into the kept one. */
async function mergeAnotherIn() {
  for (const checkbox of screen.getAllByRole<HTMLInputElement>('checkbox')) {
    if (screen.queryByTitle('Merge these two requests into one')) break
    if (!checkbox.checked) await userEvent.click(checkbox)
  }
  await userEvent.click(await screen.findByTitle('Merge these two requests into one'))
  const dialog = await screen.findByRole('dialog')
  await userEvent.click(
    within(dialog)
      .getAllByRole('radio')
      .find((r) => (r as HTMLInputElement).value === 'kept') as HTMLElement
  )
  await userEvent.click(within(dialog).getByRole('button', { name: /merge/i }))
  await dialogGone()
}

describe("the Split window's list", () => {
  beforeEach(() => {
    window.localStorage.clear()
    listGate = Promise.resolve()
    stored = [
      { ...row('kept', 'Pilar Birdsong'), metadata: { merged_from: ['first', 'second'] } },
      row('first', 'Quiana Voss', 'kept'),
      row('second', 'Bianca Quesada', 'kept'),
    ]
  })

  it('no longer has a request that was split off', async () => {
    serve()
    const dialog = await openSplit()
    await waitFor(() => expect(ticks()).toEqual({ first: true, second: true }))
    await userEvent.click(box('second'))
    await userEvent.click(within(dialog).getByRole('button', { name: /split request/i }))
    await dialogGone()

    await openSplit()
    await waitFor(() => expect(ticks()).toEqual({ second: true }))
  })

  it('has a request merged in since, ticked', async () => {
    stored.push(row('third', 'Katya Popescu'))
    serve()
    await openSplit()
    await waitFor(() => expect(ticks()).toEqual({ first: true, second: true }))
    await cancel()
    await mergeAnotherIn()

    await openSplit()
    await waitFor(() => expect(ticks()).toEqual({ first: true, second: true, third: true }))
  })

  it('is read again when the server refuses a split, because someone else split one off', async () => {
    serve()
    const dialog = await openSplit()
    await waitFor(() => expect(ticks()).toEqual({ first: true, second: true }))
    for (const r of stored) if (r.id === 'second') r.merged_into = ''
    await userEvent.click(within(dialog).getByRole('button', { name: /split request/i }))

    expect(await within(dialog).findByText(/not a merged request/)).toBeInTheDocument()
    await waitFor(() => expect(ticks()).toEqual({ first: true }))
    await userEvent.click(within(dialog).getByRole('button', { name: /split request/i }))
    await dialogGone()
    expect(stored.map((r) => r.merged_into)).toEqual(['', '', ''])
  })

  it('keeps a tick staff removed off when the new list arrives', async () => {
    stored.push(row('third', 'Katya Popescu'))
    serve()
    await openSplit()
    await waitFor(() => expect(ticks()).toEqual({ first: true, second: true }))
    await cancel()
    await mergeAnotherIn()

    let arrive = () => {}
    listGate = new Promise((resolve) => (arrive = resolve))
    await openSplit()
    await userEvent.click(box('first'))
    expect(ticks()).toEqual({ first: false, second: true })
    arrive()
    await waitFor(() => expect(ticks()).toEqual({ first: false, second: true, third: true }))
  })
})
