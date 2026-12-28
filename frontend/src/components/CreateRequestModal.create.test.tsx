/** Create a request by hand: who can be found, whose session it is stored in, and what stops a double. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import CreateRequestModal from './CreateRequestModal'

const db = vi.hoisted(() => ({
  attendees: [] as unknown[],
  repeats: [] as unknown[],
  /** What the look for a repeat waits on. */
  wait: undefined as Promise<void> | undefined,
  create: vi.fn(),
  asked: vi.fn(),
}))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: async ({ filter }: { filter: string }) => {
        if (name === 'attendees') return db.attendees
        db.asked(filter)
        await db.wait
        return db.repeats
      },
      create: db.create,
    }),
  },
}))
const toasts = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }))
vi.mock('../kit/toast', () => ({ toast: toasts }))

/** What the server says the nightly sync will decline, per requester. */
const nightly = vi.hoisted(() => ({
  declines: {} as Record<number, Record<string, string>>,
  ask: vi.fn(),
}))
const fetchWithAuth = vi.hoisted(() => async (url: string) => {
  nightly.ask(url)
  const requester = Number(new URL(url, 'http://test').searchParams.get('requester_id'))
  return new Response(JSON.stringify({ declines: nightly.declines[requester] ?? {} }))
})
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => ({ fetchWithAuth }) }))

const camper = (cm_id: number, first_name: string, last_name: string, over: object = {}) => ({
  id: `a${cm_id}`,
  expand: {
    person: { id: `p${cm_id}`, cm_id, first_name, last_name, preferred_name: '', ...over },
    session: { cm_id: 1000001, start_date: '2026-07-06 07:00:00.000Z' },
  },
})
const allGender = (one: ReturnType<typeof camper>) => ({
  ...one,
  expand: { ...one.expand, session: { ...one.expand.session, cm_id: 1000003 } },
})
const onClose = vi.fn()
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const dialog = (isOpen: boolean, nonce: number) => (
  <QueryClientProvider client={client}>
    <CreateRequestModal
      sessionId={1000001}
      year={2026}
      onClose={onClose}
      isOpen={isOpen}
      nonce={nonce}
    />
  </QueryClientProvider>
)
let show: (isOpen: boolean, nonce: number) => void

beforeEach(() => {
  db.attendees = [
    camper(1, 'Theodore', 'Winterbourne', { preferred_name: '"Teddy"' }),
    camper(2, 'Vikram', 'Igwe'),
    allGender(camper(3, 'Shiloh', 'Achterberg')),
    allGender(camper(4, 'Marlowe', 'Vukovic')),
  ]
  nightly.declines = {}
  nightly.ask.mockReset()
  db.repeats = []
  db.wait = undefined
  db.create.mockReset().mockResolvedValue({})
  db.asked.mockReset()
  toasts.error.mockReset()
  onClose.mockReset()
  client.clear()
  const { rerender } = render(dialog(true, 1))
  show = (isOpen, nonce) => rerender(dialog(isOpen, nonce))
})

const FIELDS = { requester: 'Search for requester...', target: 'Search for target person...' }
async function type(field: keyof typeof FIELDS, typed: string) {
  fireEvent.change(await screen.findByPlaceholderText(FIELDS[field]), { target: { value: typed } })
}
async function pick(field: keyof typeof FIELDS, typed: string, shown = typed) {
  await type(field, typed)
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${shown}`) }))
}
const submit = () =>
  fireEvent.click(
    screen.getAllByRole('button', { name: 'Create Request' }).find((b) => b.tagName === 'BUTTON')!
  )

describe('the searches', () => {
  it.each(['Theodore Winterbourne', 'teddy winterbourne'])(
    'find a camper with a nickname by "%s"',
    async (typed) => {
      await type('requester', typed)
      expect(
        screen.getByRole('button', { name: 'Theodore "Teddy" Winterbourne' })
      ).toBeInTheDocument()
    }
  )

  it('say which camper is in an all-gender cabin', async () => {
    await type('target', 'shiloh achterberg')
    expect(
      screen.getByRole('button', { name: 'Shiloh Achterberg • All-gender' })
    ).toBeInTheDocument()
  })
})

describe('what is saved', () => {
  it("goes in the requester's own session, which for an all-gender camper is not the page's", async () => {
    await pick('requester', 'Shiloh Achterberg')
    await pick('target', 'Marlowe Vukovic')
    submit()
    await waitFor(() => expect(db.create).toHaveBeenCalledTimes(1))
    expect(db.create).toHaveBeenCalledWith(
      expect.objectContaining({
        session_id: 1000003,
        requester_id: 3,
        requestee_id: 4,
        original_text: 'Manually created Bunk With request',
      })
    )
    expect(db.asked.mock.calls[0]?.[0]).toContain('session_id = 1000003')
  })
})

describe('a pair the nightly sync will decline', () => {
  const words =
    'The nightly sync will decline this: Shiloh is in an all-gender cabin and Vikram is not.'
  const kind = (value: string) =>
    fireEvent.change(screen.getByLabelText('Request Type'), { target: { value } })
  beforeEach(() => {
    nightly.declines = { 2: { 3: words, 4: 'about Marlowe' }, 3: { 2: words } }
  })

  it.each([
    ['Vikram Igwe', 'Shiloh Achterberg', 1000001],
    ['Shiloh Achterberg', 'Vikram Igwe', 1000003],
  ])('is said before it is saved: %s asks for %s', async (requester, target, session) => {
    await pick('requester', requester)
    await pick('target', target)
    expect(await screen.findByText(words)).toBeInTheDocument()
    expect(db.create).not.toHaveBeenCalled()
    expect(nightly.ask.mock.calls[0]?.[0]).toContain(`session_id=${session}`)
  })

  it('can still be saved', async () => {
    await pick('requester', 'Vikram Igwe')
    await pick('target', 'Shiloh Achterberg')
    await screen.findByText(words)
    submit()
    await waitFor(() => expect(db.create).toHaveBeenCalledTimes(1))
  })

  it('is no longer said once another camper is picked', async () => {
    await pick('requester', 'Vikram Igwe')
    await pick('target', 'Shiloh Achterberg')
    await screen.findByText(words)
    await pick('target', 'Theodore Winterbourne', 'Theodore')
    expect(screen.queryByText(/The nightly sync/)).toBeNull()
  })

  it('is not said of a Not Bunk With, which the sync keeps', async () => {
    await pick('requester', 'Vikram Igwe')
    await pick('target', 'Shiloh Achterberg')
    await screen.findByText(words)
    kind('not_bunk_with')
    await pick('target', 'Shiloh Achterberg')
    expect(screen.getByText('Selected: Shiloh Achterberg')).toBeInTheDocument()
    expect(screen.queryByText(/The nightly sync/)).toBeNull()
  })
})

describe('a camper asked for twice', () => {
  const repeat = async (source_field: string) => {
    db.repeats = [{ id: 'b', request_type: 'bunk_with', status: 'resolved', source_field }]
    await pick('requester', 'Theodore Winterbourne', 'Theodore')
    await pick('target', 'Vikram Igwe')
    submit()
    const box = (await screen.findByText('Conflict Detected')).closest('[data-kit-dialog]')
    return within(box as HTMLElement)
  }

  it('is noticed before anything is saved, and Cancel goes back to the form', async () => {
    const box = await repeat('bunk_request_form')
    expect(db.create).not.toHaveBeenCalled()
    expect(box.queryByRole('button', { name: 'Merge Requests' })).toBeNull()
    fireEvent.click(box.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('Conflict Detected')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByText('Selected: Vikram Igwe')).toBeInTheDocument()
  })

  it('is saved when staff say so', async () => {
    const box = await repeat('bunk_request_form')
    fireEvent.click(box.getByRole('button', { name: 'Create Anyway' }))
    await waitFor(() => expect(db.create).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('can only be cancelled when staff added the first one by hand too', async () => {
    const box = await repeat('manual')
    expect(box.queryByRole('button', { name: 'Create Anyway' })).toBeNull()
  })

  it('says why when the database refuses it', async () => {
    db.create.mockRejectedValue({
      message: 'Failed to create record.',
      response: { data: { requester_id: { code: 'validation_not_unique' } } },
    })
    await pick('requester', 'Theodore Winterbourne', 'Theodore')
    await pick('target', 'Vikram Igwe')
    submit()
    await waitFor(() =>
      expect(toasts.error).toHaveBeenCalledWith(
        expect.stringMatching(/^Not saved: this camper already has the same request/)
      )
    )
  })
})

describe('while it looks for a repeat', () => {
  /** Presses Create for Theodore and Vikram, and hands back the server's answer. */
  const pressed = async () => {
    let answer!: () => void
    db.wait = new Promise((resolve) => (answer = resolve))
    await pick('requester', 'Theodore Winterbourne', 'Theodore')
    await pick('target', 'Vikram Igwe')
    submit()
    await waitFor(() => expect(db.asked).toHaveBeenCalledTimes(1))
    return () => act(async () => answer())
  }

  it('saves the camper it looked for, not one picked since', async () => {
    const answer = await pressed()
    await pick('target', 'Marlowe Vukovic')
    await answer()
    await waitFor(() => expect(db.create).toHaveBeenCalledTimes(1))
    expect(db.create).toHaveBeenCalledWith(expect.objectContaining({ requestee_id: 2 }))
  })

  it('saves nothing once staff close the window', async () => {
    const answer = await pressed()
    show(false, 1)
    await answer()
    expect(db.create).not.toHaveBeenCalled()
  })

  it('asks nothing in a window opened again since', async () => {
    db.repeats = [{ id: 'b', request_type: 'bunk_with', status: 'resolved', source_field: 'x' }]
    const answer = await pressed()
    show(false, 1)
    show(true, 2)
    await answer()
    expect(screen.queryByText('Conflict Detected')).toBeNull()
    expect(toasts.error).not.toHaveBeenCalled()
  })
})
