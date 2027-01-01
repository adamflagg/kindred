/**
 * Form intake B4 (owner 2026-12-08): a session chip's request opened in place, to read, with Correct… for its amount.
 * Fictional households only.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { KIT_EDITOR } from '../../../kit/tokens'
import { RequestEditor } from './RequestEditor'
import { became, intakeRow, SESSIONS, S2, TWR } from './intakeFixtures'
import type { FormIntakeRowOut } from './intakeTypes'
import { sessionIndex } from './intakeModel'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

vi.mock('../../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))

const names = sessionIndex(SESSIONS, 2027)
const VIEW = { year: 2027, asOf: { kind: 'live' as const } }

/** One the retired registration rule left stored reads as an added request. */
const added = (over: Parameters<typeof became>[0]) =>
  became({
    origin: 'added',
    addition_id: 'add00000000007',
    added_by: 'quiana.voss@example.com',
    added_at: '2027-10-02 18:00:00.000Z',
    added_reason: 'Called in',
    ...over,
  })

const MATEO = intakeRow({
  key: '1000002:1000021',
  household_cm_id: 1000002,
  camper_name: 'Mateo Chen',
  enrolled_session_cm_ids: [TWR],
  registration_ask: { amount: 900, on: '2027-10-01' },
  became: [added({ request_id: 'reqmateo000001', session_cm_id: TWR, ask: 900 })],
})

const EMMA = intakeRow({
  key: '1000001:1000011',
  household_cm_id: 1000001,
  camper_name: 'Emma Garcia',
  enrolled_session_cm_ids: [S2, TWR],
  became: [
    became({ request_id: 'reqemma0000001', session_cm_id: S2, ask: 3000 }),
    became({ request_id: 'reqemma0000002', session_cm_id: TWR, ask: 290 }),
  ],
})

let fetchSpy: MockInstance<typeof fetch>
beforeEach(() => {
  fetchSpy = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(() => Promise.resolve(new Response('{}', { status: 200 })))
})
afterEach(() => fetchSpy.mockRestore())

const posted = () =>
  fetchSpy.mock.calls
    .filter(([, init]) => init?.method === 'POST')
    .map(([url, init]) => ({
      url: String(url),
      body: init?.body ? (JSON.parse(init.body as string) as Record<string, unknown>) : null,
    }))

function renderEditor(row: FormIntakeRowOut, requestId: string) {
  const onSaved = vi.fn()
  const onCancel = vi.fn()
  const request = (row.became ?? []).find((b) => b.request_id === requestId)!
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <RequestEditor
          row={row}
          request={request}
          names={names}
          view={VIEW}
          onSaved={onSaved}
          onCancel={onCancel}
        />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { onSaved, onCancel }
}

describe("a session chip's request (B4)", () => {
  it('shows the request, where it came from, Correct… and the household link, on the white card', () => {
    renderEditor(MATEO, 'reqmateo000001')
    expect(screen.getByText('Request · Mateo Chen · TWR')).toBeInTheDocument()
    expect(screen.getByText('Teen Winter Retreat · $900')).toBeInTheDocument()
    expect(screen.getByText('Added by Quiana, Oct 2: “Called in”')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Looks Right' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Correct…' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open household ›' })).toHaveAttribute(
      'href',
      '/aid/households/1000002?year=2027'
    )
    expect((screen.getByTestId('aid-editor-form').parentElement as HTMLElement).className).toBe(
      KIT_EDITOR
    )
  })

  it.each([
    ['form', 'From the aid form.'],
    ['match', 'Made for a match CampMinder posted. Change the match in CampMinder, not here.'],
  ] as const)('says where a %s request came from', (origin, words) => {
    const row = {
      ...MATEO,
      became: [became({ request_id: 'reqmateo000001', session_cm_id: TWR, ask: 900, origin })],
    }
    renderEditor(row, 'reqmateo000001')
    expect(screen.getByText(words)).toBeInTheDocument()
  })

  it('keeps the cents beside the old amount when they are all that changes', async () => {
    renderEditor(EMMA, 'reqemma0000001')
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    const amount = screen.getByLabelText('Amount')
    await userEvent.clear(amount)
    await userEvent.type(amount, '3000.40')
    expect(screen.getByText('was $3,000')).toBeInTheDocument()
    expect(screen.getByText('Saving makes the request $3,000.40.')).toBeInTheDocument()
  })

  it('Correct… switches to the amount, says what it was and what saving does, and saves a correction', async () => {
    const { onSaved } = renderEditor(EMMA, 'reqemma0000001')
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    expect(screen.getByText('Update Amount · Emma Garcia · S2')).toBeInTheDocument()
    const amount = screen.getByLabelText('Amount')
    expect(amount).toHaveValue('3000')
    expect(screen.getByText('was $3,000')).toBeInTheDocument()
    await userEvent.clear(amount)
    await userEvent.type(amount, '2800')
    expect(screen.getByText('Saving makes the request $2,800.')).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Reason'), 'Family emailed{Enter}')
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith("✓ Updated: Emma Garcia's S2 request is now $2,800")
    )
    expect(posted()).toEqual([
      {
        url: expect.stringContaining('/applications/2027/1000001/corrections'),
        body: {
          field: 'ask',
          new_value: '2800',
          reason: 'Family emailed',
          request_id: 'reqemma0000001',
        },
      },
    ])
  })

  it('refuses an amount that is not one, beside the buttons', async () => {
    renderEditor(EMMA, 'reqemma0000001')
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    const amount = screen.getByLabelText('Amount')
    await userEvent.clear(amount)
    await userEvent.type(amount, 'lots')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('Not an amount')).toBeInTheDocument()
    expect(posted()).toEqual([])
  })

  it('goes back on Cancel', async () => {
    const { onCancel } = renderEditor(MATEO, 'reqmateo000001')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})

describe('the amount a request is now (B4 review, 2026-12-08)', () => {
  it('shows a request updated since it was made at its current amount, in its head and as "was"', async () => {
    const updated = {
      ...MATEO,
      became: [{ ...MATEO.became![0]!, current_ask: 1000 }],
    }
    renderEditor(updated, 'reqmateo000001')
    expect(screen.getByText('Teen Winter Retreat · $1,000')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    expect(screen.getByLabelText('Amount')).toHaveValue('1000')
    expect(screen.getByText('was $1,000')).toBeInTheDocument()
  })
})
