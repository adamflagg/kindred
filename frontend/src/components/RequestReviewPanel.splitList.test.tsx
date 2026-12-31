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

interface Link {
  bunk_request: string
  original_request: string
  source_field: string
  is_primary: boolean
}

let stored: Row[]
/** Which answers stand behind each request. */
let links: Link[]
/** Resolves the read of the Split window's list; a test swaps it to hold that read back. */
let listGate: Promise<void>
/** What fails to read: a table's name, or 'merged' for the list itself. */
const down = new Set<string>()

const ok = (body: object) => ({ ok: true, json: async () => body })

/** PocketBase and the two routes, over one set of rows. */
function serve() {
  collection.mockImplementation((name: string) => ({
    getFullList: async ({ filter = '' }: { filter?: string } = {}) => {
      if (down.has(name)) throw new Error('read timed out')
      if (name === 'bunk_request_sources') {
        const requestId = /bunk_request = "(\w+)"/.exec(filter)?.[1]
        const primaryOnly = filter.includes('is_primary = true')
        return links.filter((l) => l.bunk_request === requestId && (l.is_primary || !primaryOnly))
      }
      if (name !== 'bunk_requests') return []
      const keptId = /merged_into = "(\w+)"/.exec(filter)?.[1]
      if (keptId) await listGate
      if (keptId && down.has('merged')) throw new Error('read timed out')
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
    down.clear()
    links = []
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

  it('says so when it could not be read again, and has the request merged in since once Try again works', async () => {
    stored.push(row('third', 'Katya Popescu'))
    serve()
    await openSplit()
    await waitFor(() => expect(ticks()).toEqual({ first: true, second: true }))
    await cancel()
    await mergeAnotherIn()

    down.add('merged')
    const dialog = await openSplit()
    expect(await within(dialog).findByText(/The last refresh failed/)).toBeInTheDocument()
    expect(ticks()).toEqual({ first: true, second: true })

    down.clear()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(ticks()).toEqual({ first: true, second: true, third: true }))
    expect(within(dialog).queryByText(/The last refresh failed/)).not.toBeInTheDocument()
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

describe('a staff note that two other requests were merged into', () => {
  /** The merge gave the note the form's source, because a family's request counts for more. */
  beforeEach(() => {
    window.localStorage.clear()
    listGate = Promise.resolve()
    down.clear()
    stored = [
      {
        ...row('kept', 'Pilar Birdsong'),
        source_fields: ['bunking_notes', 'bunk_request_form'],
        metadata: { merged_from: ['form', 'note'] },
      },
      row('form', 'Quiana Voss', 'kept'),
      { ...row('note', 'Bianca Quesada', 'kept'), source_field: 'bunking_notes' },
    ]
    links = [
      { original_request: 'onote', source_field: 'bunking_notes', is_primary: true },
      { original_request: 'oform', source_field: 'bunk_request_form', is_primary: false },
    ].map((link) => ({ bunk_request: 'kept', ...link }))
  })

  const remaining = () => screen.getByText(/^Remaining sources:/).textContent
  /** The one entry that cannot be split off: the request's own. */
  const ownEntry = () =>
    within(screen.getByRole('dialog')).getByText('Primary (cannot split)').parentElement
      ?.textContent
  const UNREAD = "Pilar Birdsong(source couldn't be read)Primary (cannot split)"

  it('says what is left before the split: the note', async () => {
    serve()
    await openSplit()

    await waitFor(() => expect(remaining()).toBe('Remaining sources: Bunking Notes'))
    await userEvent.click(box('form'))
    expect(remaining()).toBe('Remaining sources: Bunking Notes, Bunk Request Form')
  })

  it('says which way each age preference in it goes', async () => {
    const age = { request_type: 'age_preference', requested_person_name: '' }
    stored = stored.map((r) => ({
      ...r,
      ...age,
      age_preference_target: r.id === 'form' ? 'younger' : 'older',
    }))
    serve()
    await openSplit()
    await waitFor(() => expect(ticks()).toEqual({ form: true, note: true }))
    expect(ownEntry()).toBe('Prefers older (Bunking Notes)Primary (cannot split)')
    expect(box('form')).toHaveAccessibleName('Prefers younger (Bunk Request Form)')
  })

  it("never shows another request's source as its own when its own could not be read", async () => {
    down.add('bunk_request_sources')
    serve()
    await openSplit()
    expect(await screen.findByText(/Couldn't load this request's own source/)).toBeInTheDocument()
    expect(ownEntry()).toBe(UNREAD)

    down.clear()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() =>
      expect(ownEntry()).toBe('Pilar Birdsong(Bunking Notes)Primary (cannot split)')
    )
    expect(screen.queryByText(/Couldn't load/)).not.toBeInTheDocument()
  })

  it('says nothing when the merged requests alone tell which source is its own', async () => {
    stored = stored.filter((r) => r.id !== 'note')
    down.add('bunk_request_sources')
    serve()
    await openSplit()
    await waitFor(() => expect(ticks()).toEqual({ form: true }))
    await waitFor(() =>
      expect(ownEntry()).toBe('Pilar Birdsong(Bunking Notes)Primary (cannot split)')
    )
    expect(screen.queryByText(/Couldn't load/)).not.toBeInTheDocument()
  })

  it('goes by its own source when only the merged requests could not be read, and reads them again', async () => {
    down.add('merged')
    serve()
    await openSplit()
    expect(await screen.findByText(/Couldn't load the merged requests/)).toBeInTheDocument()
    expect(ownEntry()).toBe('Pilar Birdsong(Bunking Notes)Primary (cannot split)')

    down.clear()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(ticks()).toEqual({ form: true, note: true }))
  })

  it('no longer lists the answer of a request that was split off', async () => {
    // As the server leaves it: the form's link stays, its source is off the list.
    stored = stored
      .filter((r) => r.id !== 'form')
      .map((r) => (r.id === 'kept' ? { ...r, source_fields: ['bunking_notes'] } : r))
    serve()
    await userEvent.click(await screen.findByTestId('request-row-expand-button'))

    const sources = (await screen.findByText('Contributing Sources')).parentElement as HTMLElement
    expect(await within(sources).findByText('Bunking Notes')).toBeInTheDocument()
    expect(within(sources).queryByText('Bunk Request Form')).not.toBeInTheDocument()
  })
})
