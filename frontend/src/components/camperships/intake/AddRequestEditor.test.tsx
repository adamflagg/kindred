/**
 * Add a Request… (the form-intake mock's steps 3, 4, 10–13): the kit's EditorForm, pre-filled from the row, its
 * Session picker limited to the gap sessions (held ones switched off), Q5-A's Round 1 checkbox ticked on a session
 * CampMinder already paid, the effects on the money, and one amber problem beside the buttons once a save is tried.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'

import { AddRequestEditor } from './AddRequestEditor'
import { EMMA, FC2, OKAFOR_HH, RILEY, SESSIONS, S3, TWR, WFC } from './intakeFixtures'
import { KIT_EDITOR, KIT_EDITOR_ON_WHITE } from '../../../kit/tokens'
import { sessionIndex, targetFromRow } from './intakeModel'
import { storeSessionNames } from '../../../test/sessionNames'

storeSessionNames()

vi.mock('../../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-jwt', clear: vi.fn() } },
}))
vi.mock('../../../contexts/AuthContext', () => ({
  useAuth: () => ({ isLoading: false, user: { id: 'u1' } }),
}))
vi.mock('../../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))
vi.mock('../../../hooks/camperships/useAidProgramNames', () => ({
  useAidProgramPool: () => (program: string) => (program === 'summer' ? 'Camp & Quest' : null),
}))

const names = sessionIndex(SESSIONS, 2027)
/** The kit's Effects lines, one per effect. */
const effectLines = () => [...document.querySelectorAll<HTMLElement>('[data-effect]')]
let fetchSpy: MockInstance<typeof fetch>
let answer: () => Response

beforeEach(() => {
  answer = () =>
    new Response(JSON.stringify({ addition: { id: 'add1' }, request: { id: 'req1' } }), {
      status: 201,
    })
  fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => Promise.resolve(answer()))
})
afterEach(() => fetchSpy.mockRestore())

function renderEditor(
  row = EMMA,
  extra: { onSaved?: () => void; onCancel?: () => void; onWhite?: boolean } = {}
) {
  const onSaved = extra.onSaved ?? vi.fn()
  const onCancel = extra.onCancel ?? vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <AddRequestEditor
        target={targetFromRow(row)}
        names={names}
        onSaved={onSaved}
        onCancel={onCancel}
        onWhite={extra.onWhite ?? false}
      />
    </QueryClientProvider>
  )
  return { onSaved, onCancel }
}

const posted = () => fetchSpy.mock.calls.filter(([, init]) => init?.method === 'POST')
const bodyOf = (i = 0) => JSON.parse(posted()[i]![1]!.body as string) as Record<string, unknown>

describe('Add a Request…', () => {
  it('pre-fills a registration-ask row: its gap session, its ask, and says where the ask came from', () => {
    renderEditor()
    expect(screen.getByText('Add a Request · Emma Johnson')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Session/ })).toHaveTextContent('Teen Winter Retreat')
    expect(screen.getByLabelText('Ask')).toHaveValue('290')
    expect(screen.getByText('registration ask')).toBeInTheDocument()
    // No CampMinder money on TWR: no Round 1 checkbox.
    expect(screen.queryByRole('checkbox')).toBeNull()
    const effects = effectLines()
    expect(effects[0]).toHaveTextContent('Makes a TWR request, asking $290')
    expect(effects[0]).toHaveTextContent('→ Needs an offer, Round 1')
  })

  it('lists only the gap sessions, with a held session shown switched off under Already held', async () => {
    renderEditor()
    await userEvent.click(screen.getByRole('button', { name: /Session/ }))
    expect(screen.getByRole('option', { name: /Teen Winter Retreat/ })).not.toHaveAttribute(
      'aria-disabled',
      'true'
    )
    expect(screen.getByText('Already held')).toBeInTheDocument()
    expect(
      screen.getByRole('option', { name: /Teen Leadership Institute · holds a request/ })
    ).toHaveAttribute('aria-disabled', 'true')
  })

  it('offers CampMinder’s posted amount as Round 1, ticked, and says what each choice does (Q5-A)', async () => {
    renderEditor(RILEY)
    expect(screen.getByRole('button', { name: /Session/ })).toHaveTextContent(
      'Session 3 · CampMinder aid here'
    )
    expect(screen.getByLabelText('Ask')).toHaveValue('2500')
    const box = screen.getByRole('checkbox', {
      // The kit's caption ("Round 1") and the sentence both label the box.
      name: /Record CampMinder's \$2,200 as Round 1, posted \(Feb 20\)$/,
    })
    expect(box).toBeChecked()
    const first = () => effectLines()[0]!
    expect(first()).toHaveTextContent('→ Round 1 $2,200, posted: the money counts in Camp & Quest')
    // No aid form at all: a blank application is made.
    expect(screen.getByText('No aid form: a blank application is made')).toBeInTheDocument()
    await userEvent.click(box)
    expect(first()).toHaveTextContent(
      "→ Needs an offer, Round 1; CampMinder's $2,200 counts once Round 1 is decided"
    )
  })

  it('sends Round 1 when ticked, and the request only when unticked', async () => {
    renderEditor(RILEY)
    await userEvent.type(screen.getByLabelText('Reason'), 'Assessed by phone')
    await userEvent.click(screen.getByRole('button', { name: 'Add Request' }))
    await waitFor(() => expect(posted()).toHaveLength(1))
    expect(posted()[0]![0]).toBe('/api/financial-aid/requests/2027/additions')
    expect(bodyOf()).toEqual({
      household_cm_id: 1000004,
      person_cm_id: 1000041,
      session_cm_id: S3,
      ask: 2500,
      reason: 'Assessed by phone',
      round1_campminder: 2200,
    })
  })

  it('sends no Round 1 when the box is unticked', async () => {
    renderEditor(RILEY)
    await userEvent.click(screen.getByRole('checkbox'))
    await userEvent.type(screen.getByLabelText('Reason'), 'Assessed by phone')
    await userEvent.click(screen.getByRole('button', { name: 'Add Request' }))
    await waitFor(() => expect(posted()).toHaveLength(1))
    expect(bodyOf()['round1_campminder']).toBeNull()
  })

  it('shows no problem until a save is tried, then one amber problem beside the buttons', async () => {
    renderEditor()
    expect(screen.queryByText('Reason is required')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Add Request' }))
    expect(screen.getByText('Reason is required')).toBeInTheDocument()
    expect(posted()).toHaveLength(0)
    // It follows the typing once tried.
    const ask = screen.getByLabelText('Ask')
    await userEvent.clear(ask)
    await userEvent.type(ask, '0')
    await userEvent.type(screen.getByLabelText('Reason'), 'Asked at registration')
    expect(screen.getByText('The ask must be above $0')).toBeInTheDocument()
    expect(screen.queryByText('Reason is required')).toBeNull()
  })

  it("shows the server's refusal beside the buttons, and keeps what was typed", async () => {
    answer = () =>
      new Response(
        JSON.stringify({
          detail: 'CampMinder shows $2,200 on no request for that family and session, not $2,000',
        }),
        { status: 422 }
      )
    renderEditor(RILEY)
    await userEvent.type(screen.getByLabelText('Reason'), 'Assessed by phone')
    await userEvent.click(screen.getByRole('button', { name: 'Add Request' }))
    expect(
      await screen.findByText(
        'CampMinder shows $2,200 on no request for that family and session, not $2,000'
      )
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Reason')).toHaveValue('Assessed by phone')
  })

  it('saves on Enter and hands the page the status words', async () => {
    const { onSaved } = renderEditor()
    await userEvent.type(screen.getByLabelText('Reason'), 'Asked at TWR registration{Enter}')
    await waitFor(() =>
      expect(onSaved).toHaveBeenCalledWith('✓ Added a TWR request for Emma Johnson · ask $290')
    )
    expect(bodyOf()).toMatchObject({ session_cm_id: TWR, ask: 290, round1_campminder: null })
  })

  it('goes back on Cancel and on Esc', async () => {
    const { onCancel } = renderEditor()
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.keyDown(screen.getByLabelText('Reason'), { key: 'Escape' })
    expect(onCancel).toHaveBeenCalledTimes(2)
  })

  it('makes a household request on a Family Camp row, its picker the household’s weekends', async () => {
    renderEditor(OKAFOR_HH)
    expect(
      screen.getByText('Add a Household Request · ⌂ Daniel & Priya Chen-Okafor')
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Session/ }))
    const list = screen.getByRole('listbox')
    expect(within(list).getByText('Family Camp weekends, no request')).toBeInTheDocument()
    expect(within(list).getAllByRole('option')).toHaveLength(2)
  })

  // B4 (owner 2026-12-08): "FC6 picked; choose $1,200 or $800".
  it("offers the kids' different amounts as a choice beside Ask, and picking one fills it", async () => {
    const sam = {
      ...OKAFOR_HH,
      campminder_aid: [],
      gap_sessions: [{ session_cm_id: WFC, program_key: 'family_camp', campminder_amount: null }],
      why_not: 'registration_ask_ambiguous' as const,
      why_not_detail: 'family_asks_differ' as const,
      family_asks: [{ session_cm_id: WFC, amounts: [1200, 800] }],
    }
    renderEditor(sam)
    expect(screen.getByLabelText('Ask')).toHaveValue('')
    const choice = screen.getByRole('group', { name: 'The kids entered' })
    expect(
      within(choice)
        .getAllByRole('button')
        .map((b) => b.textContent)
    ).toEqual(['$1,200', '$800'])
    await userEvent.click(within(choice).getByRole('button', { name: '$800' }))
    expect(screen.getByLabelText('Ask')).toHaveValue('800')
    expect(within(choice).getByRole('button', { name: '$800' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )
  })

  it('tells apart two amounts that differ only in cents', () => {
    renderEditor({
      ...OKAFOR_HH,
      campminder_aid: [],
      gap_sessions: [{ session_cm_id: WFC, program_key: 'family_camp', campminder_amount: null }],
      why_not: 'registration_ask_ambiguous' as const,
      why_not_detail: 'family_asks_differ' as const,
      family_asks: [{ session_cm_id: WFC, amounts: [900.4, 900.1] }],
    })
    const buttons = within(screen.getByRole('group', { name: 'The kids entered' })).getAllByRole(
      'button'
    )
    expect(buttons.map((b) => b.textContent)).toEqual(['$900.40', '$900.10'])
    expect(buttons[0]).toHaveAttribute('title', 'One of the kids entered $900.40 at registration')
  })

  it("follows the Session picker: another weekend offers that weekend's amounts (B4 review)", async () => {
    const two = {
      ...OKAFOR_HH,
      campminder_aid: [],
      gap_sessions: [
        { session_cm_id: FC2, program_key: 'family_camp', campminder_amount: null },
        { session_cm_id: WFC, program_key: 'family_camp', campminder_amount: null },
      ],
      why_not: 'registration_ask_ambiguous' as const,
      why_not_detail: 'family_asks_differ' as const,
      family_asks: [
        { session_cm_id: FC2, amounts: [300, 500] },
        { session_cm_id: WFC, amounts: [200, 400] },
      ],
    }
    renderEditor(two)
    const amounts = () =>
      within(screen.getByRole('group', { name: 'The kids entered' }))
        .getAllByRole('button')
        .map((b) => b.textContent)
    expect(amounts()).toEqual(['$500', '$300'])
    await userEvent.click(screen.getByRole('button', { name: /Session/ }))
    await userEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'WFC' }))
    expect(amounts()).toEqual(['$400', '$200'])
  })

  // Bug 140: the ask is the session's own, so it never goes with another one.
  describe('the ask follows the session', () => {
    const paidOnOne = {
      ...OKAFOR_HH,
      campminder_aid: [
        { session_cm_id: FC2, amount: 458.25, posted_on: '2026-10-04', on_request: false },
      ],
      gap_sessions: [
        { session_cm_id: FC2, program_key: 'family_camp', campminder_amount: 458.25 },
        { session_cm_id: WFC, program_key: 'family_camp', campminder_amount: null },
      ],
    }
    const pickSession = async (name: string | RegExp) => {
      await userEvent.click(screen.getByRole('button', { name: /Session/ }))
      await userEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name }))
    }

    it("empties on a session with no amount, and takes the session's own back", async () => {
      renderEditor(paidOnOne)
      expect(screen.getByLabelText('Ask')).toHaveValue('458.25')
      await pickSession('WFC')
      expect(screen.getByLabelText('Ask')).toHaveValue('')
      expect(screen.getByText('no ask on file: type it')).toBeInTheDocument()
      await userEvent.type(screen.getByLabelText('Reason'), 'She called')
      await userEvent.click(screen.getByRole('button', { name: 'Add Request' }))
      expect(screen.getByText('Enter the Ask')).toBeInTheDocument()
      expect(posted()).toHaveLength(0)
      await pickSession(/^FC2/)
      expect(screen.getByLabelText('Ask')).toHaveValue('458.25')
    })

    it('keeps an amount typed by hand, on a session with an amount too', async () => {
      renderEditor(paidOnOne)
      const ask = screen.getByLabelText('Ask')
      await userEvent.clear(ask)
      await userEvent.type(ask, '700')
      await pickSession('WFC')
      expect(ask).toHaveValue('700')
      await pickSession(/^FC2/)
      expect(ask).toHaveValue('700')
    })

    it("drops the kids' amount picked for another weekend", async () => {
      renderEditor({
        ...paidOnOne,
        campminder_aid: [],
        gap_sessions: paidOnOne.gap_sessions.map((g) => ({ ...g, campminder_amount: null })),
        why_not: 'registration_ask_ambiguous' as const,
        why_not_detail: 'family_asks_differ' as const,
        family_asks: [{ session_cm_id: FC2, amounts: [300, 500] }],
      })
      await userEvent.click(screen.getByRole('button', { name: '$500' }))
      expect(screen.getByLabelText('Ask')).toHaveValue('500')
      await pickSession('WFC')
      expect(screen.getByLabelText('Ask')).toHaveValue('')
    })

    it('stays the amount entered at registration, which names no session', async () => {
      renderEditor({ ...paidOnOne, registration_ask: { amount: 600, on: '2026-10-01' } })
      await pickSession('WFC')
      expect(screen.getByLabelText('Ask')).toHaveValue('600')
    })
  })

  it('shows no choice when there is nothing to choose between', () => {
    renderEditor()
    expect(screen.queryByRole('group', { name: 'The kids entered' })).toBeNull()
  })

  it('is the white card on a row’s cream, and band-tinted inside a white card (green on white)', () => {
    renderEditor()
    const card = () => screen.getByTestId('aid-editor-form').parentElement as HTMLElement
    expect(card().className).toBe(KIT_EDITOR)
    cleanup()
    renderEditor(EMMA, { onWhite: true })
    expect(card().className).toBe(KIT_EDITOR_ON_WHITE)
  })
})
