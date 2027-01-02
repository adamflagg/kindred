/** Create a request by hand: who can be found, whose session it is stored in, and what stops a double. */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import CreateRequestModal from './CreateRequestModal'
import { chooseAid } from '../test/aidPicker'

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

describe('the request type', () => {
  it('keeps the picked camper when staff pick the type it already has', async () => {
    await pick('requester', 'Theodore Winterbourne', 'Theodore')
    await pick('target', 'Vikram Igwe')
    await chooseAid('Request Type', 'Bunk With')
    expect(screen.getByText('Selected: Vikram Igwe')).toBeInTheDocument()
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
    expect(box.getByText('Bunk Request Form')).toBeInTheDocument()
    expect(db.create).not.toHaveBeenCalled()
    expect(box.queryByRole('button', { name: 'Merge Requests' })).toBeNull()
    fireEvent.click(box.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText('Conflict Detected')).toBeNull()
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByText('Selected: Vikram Igwe')).toBeInTheDocument()
  })

  it("is saved at once when the other one is staff's: each keeps its own", async () => {
    db.repeats = [
      { id: 'b', request_type: 'bunk_with', status: 'resolved', source_field: 'bunking_notes' },
    ]
    await pick('requester', 'Theodore Winterbourne', 'Theodore')
    await pick('target', 'Vikram Igwe')
    submit()
    await waitFor(() => expect(db.create).toHaveBeenCalledTimes(1))
    expect(screen.queryByText('Conflict Detected')).toBeNull()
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
