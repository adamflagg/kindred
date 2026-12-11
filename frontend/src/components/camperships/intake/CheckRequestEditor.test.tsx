/**
 * Form intake B4 (owner 2026-12-08): Check Request… opens the request in place, with Looks Right (it confirms the
 * request and clears the row) and Correct…; Update Amount… is Correct… opened directly, prefilled with the family's
 * new amount, "was $X", an optional reason, and Save clears the row in the same write. Fictional households only.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { KIT_EDITOR } from '../../../kit/kitType'
import { CheckRequestEditor } from './CheckRequestEditor'
import { became, intakeRow, SESSIONS, S2, TWR } from './intakeFixtures'
import type { FormIntakeRowOut } from './intakeTypes'
import { sessionIndex } from './intakeModel'

vi.mock('../../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))

const names = sessionIndex(SESSIONS)
const VIEW = { year: 2027, asOf: { kind: 'live' as const } }

const ruleMade = (over: Parameters<typeof became>[0]) =>
  became({
    origin: 'registration_ask',
    addition_id: 'add00000000007',
    reviewed: false,
    added_by: 'registration ask',
    ...over,
  })

const MATEO = intakeRow({
  key: '1000002:1000021',
  household_cm_id: 1000002,
  camper_name: 'Mateo Chen',
  enrolled_session_cm_ids: [TWR],
  registration_ask: { amount: 900, on: '2027-10-01' },
  became: [ruleMade({ request_id: 'reqmateo000001', session_cm_id: TWR, ask: 900 })],
  needs_look: true,
  look_reasons: ['registration_ask_unreviewed'],
})

const EMMA = intakeRow({
  key: '1000001:1000011',
  household_cm_id: 1000001,
  camper_name: 'Emma Garcia',
  enrolled_session_cm_ids: [S2, TWR],
  became: [
    became({ request_id: 'reqemma0000001', session_cm_id: S2, ask: 3000 }),
    ruleMade({
      request_id: 'reqemma0000002',
      session_cm_id: TWR,
      ask: 290,
      ask_changed: { amount: 600, changed_on: '2027-10-05', made_at: 290, reviewed: false },
    }),
  ],
  needs_look: true,
  look_reasons: ['registration_ask_unreviewed', 'registration_ask_changed'],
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

function renderEditor(row: FormIntakeRowOut, requestId: string, mode: 'check' | 'update' | 'view') {
  const onSaved = vi.fn()
  const onCancel = vi.fn()
  const request = (row.became ?? []).find((b) => b.request_id === requestId)!
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <CheckRequestEditor
          row={row}
          request={request}
          names={names}
          view={VIEW}
          mode={mode}
          onSaved={onSaved}
          onCancel={onCancel}
        />
      </MemoryRouter>
    </QueryClientProvider>
  )
  return { onSaved, onCancel }
}

describe('Check Request… (B4)', () => {
  it('shows the request, where it came from, Looks Right, Correct… and the household link, on the white card', () => {
    renderEditor(MATEO, 'reqmateo000001', 'check')
    expect(screen.getByText('Check Request · Mateo Chen · TWR')).toBeInTheDocument()
    expect(screen.getByText('Teen Winter Retreat · $900')).toBeInTheDocument()
    expect(screen.getByText('From the $900 entered at registration.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Looks Right' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Correct…' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Open household ›' })).toHaveAttribute(
      'href',
      '/aid/households/1000002?year=2027'
    )
    expect((screen.getByTestId('aid-editor-form').parentElement as HTMLElement).className).toBe(
      KIT_EDITOR
    )
  })

  it('Looks Right marks the request reviewed and hands the page its status words', async () => {
    const { onSaved } = renderEditor(MATEO, 'reqmateo000001', 'check')
    await userEvent.click(screen.getByRole('button', { name: 'Looks Right' }))
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith(
        "✓ Looks right: Mateo Chen's TWR request from the amount entered at registration"
      )
    )
    expect(posted()).toEqual([
      {
        url: expect.stringContaining('/requests/2027/additions/add00000000007/review'),
        body: null,
      },
    ])
  })

  it('Correct… switches to the amount, which saves as a correction that also clears the row', async () => {
    const { onSaved } = renderEditor(MATEO, 'reqmateo000001', 'check')
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    const amount = screen.getByLabelText('Amount')
    expect(amount).toHaveValue('900')
    await userEvent.clear(amount)
    await userEvent.type(amount, '750{Enter}')
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith("✓ Updated: Mateo Chen's TWR request is now $750")
    )
    expect(posted()).toEqual([
      {
        url: expect.stringContaining('/applications/2027/1000002/corrections'),
        body: {
          field: 'ask',
          new_value: '750',
          reason: '',
          request_id: 'reqmateo000001',
          review_addition_id: 'add00000000007',
        },
      },
    ])
  })

  it('goes back on Cancel and on Esc', async () => {
    const { onCancel } = renderEditor(MATEO, 'reqmateo000001', 'check')
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(onCancel).toHaveBeenCalledTimes(1)
  })
})

describe('Update Amount… (B4)', () => {
  it("opens on the family's new amount, says what it was, and what saving does", () => {
    renderEditor(EMMA, 'reqemma0000002', 'update')
    expect(screen.getByText('Update Amount · Emma Garcia · TWR')).toBeInTheDocument()
    expect(
      screen.getByText(
        'The family changed the amount they entered at registration from $290 to $600 on Oct 5.'
      )
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Amount')).toHaveValue('600')
    expect(screen.getByText('was $290')).toBeInTheDocument()
    expect(screen.getByLabelText('Reason')).toHaveAttribute(
      'placeholder',
      'e.g. the family changed it in CampMinder'
    )
    expect(
      screen.getByText("Saving makes the request $600 and takes Emma's row off Needs a look.")
    ).toBeInTheDocument()
  })

  it('ruling 7: "was" is the request\'s current amount, a correction included', () => {
    const corrected = {
      ...EMMA,
      became: [
        EMMA.became![0]!,
        {
          ...EMMA.became![1]!,
          ask_changed: { ...EMMA.became![1]!.ask_changed!, request_ask: 450 },
        },
      ],
    }
    renderEditor(corrected, 'reqemma0000002', 'update')
    expect(screen.getByText('was $450')).toBeInTheDocument()
  })

  it("says the family changed it from the amount the request was made from, not staff's correction", () => {
    const corrected = {
      ...EMMA,
      became: [
        EMMA.became![0]!,
        {
          ...EMMA.became![1]!,
          ask_changed: { ...EMMA.became![1]!.ask_changed!, request_ask: 450 },
        },
      ],
    }
    renderEditor(corrected, 'reqemma0000002', 'update')
    expect(
      screen.getByText(
        'The family changed the amount they entered at registration from $290 to $600 on Oct 5.'
      )
    ).toBeInTheDocument()
  })

  it('saves the amount with its reason, and clears the row in the same write', async () => {
    const { onSaved } = renderEditor(EMMA, 'reqemma0000002', 'update')
    await userEvent.type(screen.getByLabelText('Reason'), 'Family emailed')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith("✓ Updated: Emma Garcia's TWR request is now $600")
    )
    expect(posted()[0]?.body).toEqual({
      field: 'ask',
      new_value: '600',
      reason: 'Family emailed',
      request_id: 'reqemma0000002',
      review_addition_id: 'add00000000007',
    })
  })

  it('refuses an amount that is not one, beside the buttons', async () => {
    renderEditor(EMMA, 'reqemma0000002', 'update')
    const amount = screen.getByLabelText('Amount')
    await userEvent.clear(amount)
    await userEvent.type(amount, 'lots')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(screen.getByText('Not an amount')).toBeInTheDocument()
    expect(posted()).toEqual([])
  })
})

describe('a plain chip: the request, to read (B4)', () => {
  it('shows the request with Correct…, and no Looks Right; a correction there marks nothing reviewed', async () => {
    const { onSaved } = renderEditor(EMMA, 'reqemma0000001', 'view')
    expect(screen.getByText('Request · Emma Garcia · S2')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Looks Right' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    const amount = screen.getByLabelText('Amount')
    await userEvent.clear(amount)
    await userEvent.type(amount, '2800{Enter}')
    await waitFor(() => expect(onSaved).toHaveBeenCalled())
    expect(posted()[0]?.body).toEqual({
      field: 'ask',
      new_value: '2800',
      reason: '',
      request_id: 'reqemma0000001',
    })
  })
})

describe('the amount a request is now (B4 review, 2026-12-08)', () => {
  it('shows a request updated since it was made at its current amount, in its head and as "was"', async () => {
    const updated = {
      ...MATEO,
      became: [{ ...MATEO.became![0]!, reviewed: true, current_ask: 1000 }],
    }
    renderEditor(updated, 'reqmateo000001', 'view')
    expect(screen.getByText('Teen Winter Retreat · $1,000')).toBeInTheDocument()
    expect(screen.getByText('From the $900 entered at registration.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Correct…' }))
    expect(screen.getByLabelText('Amount')).toHaveValue('1000')
    expect(screen.getByText('was $1,000')).toBeInTheDocument()
  })
})
