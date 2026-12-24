/** The page as staff open it: the book, its question and its toast, over the real save hook. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Toaster } from 'react-hot-toast'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import toast from '../../kit/toast'
import { PAYLOAD } from './testPayload'

const { fetchWithAuth, app } = vi.hoisted(() => {
  const app: { year: number; sync: unknown } = { year: 2027, sync: undefined }
  return { fetchWithAuth: vi.fn(), app }
})
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => app.year }))
vi.mock('../../hooks/useSyncStatusAPI', () => ({ useSyncStatusAPI: () => ({ data: app.sync }) }))
vi.mock('./slideTurn', () => ({
  slideTurn: (_root: unknown, change: () => void) => Promise.resolve(change()),
  fadeUp: (_root: unknown, change: () => void) => Promise.resolve(change()),
  openBook: () => null,
}))

import { LineagePage } from './LineagePage'

const F = '2027:9100016'
const ROW = {
  op: 'upsert',
  year: 2027,
  session_cm_id: 9100016,
  lineage_key: 'ID:9100006',
  role: 'member',
  lineage_season: null,
  note: '',
  reviewed_name: 'Session F',
  expect: null,
}
const PLAN = {
  rows: [ROW],
  revision: '4:v1',
  also_moves: [],
  price_moves: [],
  also_reviewed: [],
  pairs: [[2026, 2027]],
}
const SAVED = {
  changes: [{ year: 2027, session_cm_id: 9100016, before: null, after: { ...ROW, updated: 'v2' } }],
  revision: '5:v2',
  cache_cleared: true,
}
let plan: object
let rows: () => Promise<unknown>
const ok = (body: unknown) => Promise.resolve({ ok: true, status: 200, json: async () => body })
const saves = () => fetchWithAuth.mock.calls.filter(([url]) => String(url).endsWith('/rows'))
const reads = () => fetchWithAuth.mock.calls.filter(([url]) => String(url).endsWith('/explorer'))

/**
 * `removeDelay: 0`: a toast's removal is a timer that outlives its toaster. Undo toasts share one id, so the Undo one
 * test pressed took down a later test's toast a second on, sometimes just before its own Undo was pressed.
 */
function page() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const ui = (open: boolean) => (
    <QueryClientProvider client={client}>
      <MemoryRouter>{open && <LineagePage />}</MemoryRouter>
      <Toaster toastOptions={{ removeDelay: 0 }} />
    </QueryClientProvider>
  )
  const view = render(ui(true))
  return { again: () => view.rerender(ui(true)), leave: () => view.rerender(ui(false)) }
}
const item = () => document.querySelector<HTMLElement>(`[data-side] [data-item="${F}"]`)
async function link() {
  await waitFor(() => expect(item()).not.toBeNull())
  fireEvent.click(within(item()!).getByRole('button', { name: 'Link' }))
}

beforeEach(() => {
  Object.assign(app, { year: 2027, sync: undefined })
  plan = PLAN
  rows = () => ok(SAVED)
  fetchWithAuth.mockImplementation((url: string) =>
    url.endsWith('/explorer') ? ok(PAYLOAD) : url.endsWith('/plan') ? ok(plan) : rows()
  )
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  act(() => toast.remove())
  vi.clearAllMocks()
})

describe('LineagePage', () => {
  it("opens on the app's season, and waits while that is not known", async () => {
    app.year = 0
    const view = page()
    await act(async () => Promise.resolve())
    expect(screen.queryByTestId('lineage-head-newer')).toBeNull()
    app.year = 2026
    view.again()
    expect(await screen.findByTestId('lineage-head-newer')).toHaveTextContent('2026')
  })

  it('saves a link of the newest pair at once and offers Undo', async () => {
    page()
    await link()
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await screen.findByText('Undone. It is back as it was.')
    expect(saves().map(([, init]) => JSON.parse(init.body).undo)).toEqual([false, true])
  })

  it('asks before an older pair, and saves only after the yes', async () => {
    plan = { ...PLAN, pairs: [[2024, 2025]] }
    page()
    await link()
    const dialog = await screen.findByRole('dialog', { name: 'Change how 2024 and 2025 link?' })
    expect(saves()).toHaveLength(0)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Link anyway' }))
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('turns every edit control on again after a no', async () => {
    plan = { ...PLAN, pairs: [[2024, 2025]] }
    page()
    await link()
    const dialog = await screen.findByRole('dialog', { name: 'Change how 2024 and 2025 link?' })
    expect(within(item()!).getByRole('button', { name: 'Link' })).toBeDisabled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(within(item()!).getByRole('button', { name: 'Link' })).not.toBeDisabled()
    )
    expect(saves()).toHaveLength(0)
  })

  it('undoes a save from its toast after the page was left', async () => {
    const view = page()
    await link()
    const undo = await screen.findByRole('button', { name: 'Undo' })
    view.leave()
    fireEvent.click(undo)
    await screen.findByText('Undone. It is back as it was.')
    expect(saves()).toHaveLength(2)
  })

  it('reads the book again when a sessions sync finishes while it is open', async () => {
    app.sync = { sessions: { status: 'success', end_time: '2026-10-20T10:00:00Z' } }
    const view = page()
    await waitFor(() => expect(item()).not.toBeNull())
    expect(reads()).toHaveLength(1)
    app.sync = { sessions: { status: 'success', end_time: '2026-10-20T11:00:00Z' } }
    view.again()
    await waitFor(() => expect(reads()).toHaveLength(2))
  })
})
