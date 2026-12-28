/** The list of what staff saved about names, and Undo on each, against the real hooks. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import toast from '../../../../kit/toast'
import type { SavedNameItem } from '../../../../types/api-generated'
import { SavedNamesPanel } from '../SavedNamesPanel'

const fetchWithAuth = vi.fn<(url: string, options?: RequestInit) => Promise<Response>>()
vi.mock('../../../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../../../../kit/toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))

function saved(id: string, fields: Partial<SavedNameItem> = {}): SavedNameItem {
  const item = {
    id,
    kind: 'merge' as const,
    name: 'Oakwood Academy',
    becomes: 'Oakwood Day School',
    year: 2027,
    counts_from: 2026,
    saved_at: '2026-03-01T18:30:00Z',
    saved_by: null,
    replaced: false,
    kept_from: null,
    unchanged_seasons: [],
    stays: [],
    drops_name: false,
    drops_spot: false,
    ...fields,
  }
  const moves = [{ name: item.name, now: item.becomes, after: null }]
  return { changes: [{ seasons: [2026], moves }], ...item }
}

const TWO = [
  saved('ov2', { kind: 'mapping', name: 'The Oaks', becomes: 'Riverside Elementary' }),
  saved('ov1'),
]

/** What the server holds, and what it answers to an undo. */
let list: SavedNameItem[]
let undoStatus: number

beforeEach(() => {
  vi.clearAllMocks()
  list = TWO
  undoStatus = 204
  fetchWithAuth.mockImplementation((url, options) => {
    if (options?.method !== 'POST') return Promise.resolve(Response.json(list))
    if (undoStatus === 204) list = list.filter((item) => !url.includes(item.id))
    return Promise.resolve(new Response(null, { status: undoStatus }))
  })
})

function show({ isOpen = true } = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <SavedNamesPanel category="school" year={2026} isOpen={isOpen} onToggle={() => {}} />
    </QueryClientProvider>
  )
}

const rows = () => screen.getAllByTestId('saved-name').map((row) => row.textContent)
const undoOf = async (name: string) => {
  const row = (await screen.findAllByTestId('saved-name')).find((r) => r.textContent.includes(name))
  await userEvent.click(within(row!).getByRole('button', { name: 'Undo…' }))
  return screen.findByRole('dialog')
}
const undos = () => fetchWithAuth.mock.calls.filter(([, options]) => options?.method === 'POST')

describe('SavedNamesPanel', () => {
  it('lists what was saved, what it became and when', async () => {
    show()

    await screen.findAllByTestId('saved-name')
    expect(rows()).toEqual([
      'The Oaks → Riverside ElementaryMapped Mar 1, 2026 · from season 2026 onUndo…',
      'Oakwood Academy → Oakwood Day SchoolMerged Mar 1, 2026 · from season 2026 onUndo…',
    ])
    expect(fetchWithAuth).toHaveBeenCalledWith('/api/geo/saved-names?category=school&year=2026')
  })

  it('shows an approval and a rejection under their one name, and who saved them', async () => {
    const one = { name: 'Oakwood Academy', becomes: 'Oakwood Academy' }
    list = [
      saved('ov2', { ...one, kind: 'rejection' }),
      saved('ov1', { ...one, kind: 'approval', saved_by: 'Emma Johnson' }),
    ]
    show()

    await screen.findAllByTestId('saved-name')
    expect(rows()).toEqual([
      'Oakwood AcademyRejected Mar 1, 2026 · from season 2026 onUndo…',
      'Oakwood AcademyApproved Mar 1, 2026 by Emma Johnson · from season 2026 onUndo…',
    ])
  })

  it('folded, says only how many there are', async () => {
    show({ isOpen: false })

    expect(
      await screen.findByRole('button', { name: /Saved Name Changes\s*2/ })
    ).toBeInTheDocument()
    expect(screen.queryByTestId('saved-name')).toBeNull()
  })

  it('takes no room when nothing was saved', async () => {
    list = []
    const { container } = show()

    await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })

  it('says so when the list did not load', async () => {
    fetchWithAuth.mockResolvedValue(new Response(null, { status: 500 }))
    show()

    expect(await screen.findByText('Saved name changes didn’t load')).toBeInTheDocument()
  })

  it('marks a choice a later one replaced', async () => {
    list = [saved('ov1', { replaced: true })]
    show()

    expect(await screen.findByText(/A later choice counts instead\./)).toBeInTheDocument()
  })

  it('has a search only once the list is long, on either name', async () => {
    const { unmount } = show()
    await screen.findAllByTestId('saved-name')
    expect(screen.queryByRole('searchbox')).toBeNull()
    unmount()

    list = [...TWO, ...Array.from({ length: 7 }, (_, i) => saved(`x${i}`, { name: `School ${i}` }))]
    show()
    await userEvent.type(await screen.findByRole('searchbox'), 'riverside')
    expect(rows()).toHaveLength(1)
    await userEvent.clear(screen.getByRole('searchbox'))
    await userEvent.type(screen.getByRole('searchbox'), 'school 3')
    expect(rows()).toHaveLength(1)
    await userEvent.type(screen.getByRole('searchbox'), 'zzz')
    expect(screen.getByText('No saved change has that name.')).toBeInTheDocument()
  })
})

describe('Undo', () => {
  it('asks first, and Cancel changes nothing', async () => {
    show()
    const dialog = await undoOf('Oakwood Academy')

    expect(dialog).toHaveTextContent('Undo this merge?')
    expect(dialog).toHaveTextContent('After the next sync, in 2026:')
    expect(dialog).toHaveTextContent('goes back to what it was before.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(undos()).toEqual([])
  })

  it('only asks, so its top is blue', async () => {
    show()
    const dialog = await undoOf('Oakwood Academy')
    expect(within(dialog).getByTestId('dialog-head')).toHaveClass('from-sky-500/15')
    expect(within(dialog).getByTestId('dialog-head-icon')).toHaveClass('bg-sky-500')
  })

  it('takes the choice off the list and says when the rest follows', async () => {
    show()
    const dialog = await undoOf('Oakwood Academy')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Undo' }))

    await waitFor(() => expect(rows()).toHaveLength(1))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(undos()).toEqual([
      [
        '/api/geo/saved-names/ov1/undo',
        expect.objectContaining({ body: JSON.stringify({ becomes: 'Oakwood Day School' }) }),
      ],
    ])
    expect(toast.success).toHaveBeenCalledWith(
      'Undone. The lists here and Analytics show it after the next sync.'
    )
  })

  it.each([
    ['approval', 'Undone.'],
    ['rejection', 'Undone. The lists here show it after the next sync.'],
  ] as const)('says when an undone %s shows', async (kind, words) => {
    list = [saved('ov1', { kind, becomes: 'Oakwood Academy' })]
    show()
    const dialog = await undoOf('Oakwood Academy')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Undo' }))

    await waitFor(() => expect(toast.success).toHaveBeenCalledWith(words))
  })

  it.each([404, 409])('closes and reads the list again when it moved on (%s)', async (status) => {
    undoStatus = status
    show()
    const dialog = await undoOf('Oakwood Academy')
    const reads = fetchWithAuth.mock.calls.length
    await userEvent.click(within(dialog).getByRole('button', { name: 'Undo' }))

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(toast.error).toHaveBeenCalledWith(
      'Someone changed this name since the list loaded. Here is the list as it is now.'
    )
    expect(fetchWithAuth.mock.calls.length).toBe(reads + 2) // the undo, and the list
  })

  it('stays open to try again when the server fails', async () => {
    undoStatus = 500
    show()
    const dialog = await undoOf('Oakwood Academy')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Undo' }))

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("That wasn't undone. Try again in a minute.")
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
