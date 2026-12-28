/**
 * A board write-in linked to an adult-weekend Jotform filing (kindred#2759
 * follow-up): the adult card's Handshake mark on the write-in, a side
 * panel on click, and making a write-in FROM a filing in the Assign
 * modal. Family Camp draws none of it. Fictional names only.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { BunkingRequest, LodgingUnitRow } from '../../types/lodging'
import { AssignFamilyModal } from './AssignFamilyModal'
import { LodgingBoard } from './LodgingBoard'
import { WriteInCard } from './WriteInCard'
import { WriteInDetailsPanel, type WriteInDetailsPanelProps } from './WriteInDetailsPanel'
import { writeInEntries } from './writeIn'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: true,
    permissions: [],
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthenticated: true, isAuthLoading: false }),
}))

const setUnitAvailability = vi.fn()
vi.mock('../../services/lodgingApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../services/lodgingApi')>()
  return {
    ...actual,
    setUnitAvailability: (...args: unknown[]) => setUnitAvailability(...args) as unknown,
  }
})

const jotformQueue = vi.fn()
vi.mock('../../hooks/useJotformAdmin', () => ({
  useJotformQueue: (year: number, enabled: boolean) => jotformQueue(year, enabled) as unknown,
}))

const REQUEST: BunkingRequest = {
  state: 'request',
  current_text: 'Emma Johnson',
  versions: [{ submitted_at: '2026-08-31 09:00:00', text: 'Emma Johnson' }],
  changed: false,
  coming_with: [],
  submitted: ['2026-08-31 09:00:00'],
  staff_linked: true,
  jotform_says: [],
}

function unit(overrides: Partial<LodgingUnitRow> = {}): LodgingUnitRow {
  return {
    unit_id: 'u1',
    code: 'cedar-1',
    name: 'Cedar 1',
    area_code: 'CG',
    area_name: 'Cedar Grove',
    sleeps: 5,
    bathroom: 'shared',
    bathroom_group: '',
    near_bathhouse: false,
    has_power: false,
    has_ac: false,
    has_fridge: false,
    is_accessible: false,
    is_confirmed: false,
    is_active: true,
    is_container: false,
    inventory_class: 'family_pool',
    family_available_override: null,
    reason: '',
    is_family_available: false,
    map_x: 0.5,
    map_y: 0.5,
    ...overrides,
  }
}

function writtenInto(bunkingRequest: BunkingRequest | null): LodgingUnitRow {
  return unit({
    write_ins: [
      {
        unit_id: 'u1',
        unit_code: 'cedar-1',
        unit_name: 'Cedar 1',
        occupant_name: 'Pat Doe',
        note: '',
        party_size: null,
        relation: 'own',
        bunking_request: bunkingRequest,
      },
    ],
  })
}

let client: QueryClient
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  setUnitAvailability.mockReset()
  setUnitAvailability.mockResolvedValue({ record_id: 'w1', deleted: false })
  jotformQueue.mockReset()
  jotformQueue.mockReturnValue({ data: undefined, isLoading: false, error: null })
})

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/weekend/ww/housing']}>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

describe('writeInEntries', () => {
  it("carries a linked write-in's bunking request, and nothing for an unlinked one", () => {
    expect(writeInEntries(writtenInto(REQUEST))[0]?.bunkingRequest).toEqual(REQUEST)
    expect(writeInEntries(writtenInto(null))[0]).not.toHaveProperty('bunkingRequest')
  })
})

describe('WriteInCard — a linked write-in', () => {
  const occupant = { name: 'Pat Doe', note: '', partySize: null }

  it('draws the adult card mark and opens on a click', () => {
    const onOpen = vi.fn()
    render(<WriteInCard occupant={occupant} bunkingRequest={REQUEST} onOpen={onOpen} />)
    expect(screen.getByLabelText('Jotform: Has a bunking request')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Open Pat Doe' }))
    expect(onOpen).toHaveBeenCalledTimes(1)
  })

  it('stays a plain, unclickable card with no link', () => {
    render(<WriteInCard occupant={occupant} onOpen={vi.fn()} />)
    expect(screen.queryByLabelText(/^Jotform:/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open Pat Doe' })).not.toBeInTheDocument()
  })
})

describe('WriteInDetailsPanel', () => {
  const show = (props: Partial<WriteInDetailsPanelProps> = {}) => {
    const onClose = vi.fn()
    const element = (next: Partial<WriteInDetailsPanelProps> = {}) => (
      <WriteInDetailsPanel
        name="Pat Doe"
        cabin="Cedar 1"
        request={REQUEST}
        onClose={onClose}
        {...props}
        {...next}
      />
    )
    const { rerender } = render(element())
    return {
      onClose,
      update: (next: Partial<WriteInDetailsPanelProps>) => {
        rerender(element(next))
      },
    }
  }
  const panel = () => screen.getByTestId('write-in-details-panel')
  const slidOut = () => {
    // Both spellings, as FamilyDetailsPanel.test.tsx does: jsdom has no
    // AnimationEvent, so React listens for the webkit-prefixed one.
    fireEvent(panel(), new Event('animationend', { bubbles: true, cancelable: true }))
    fireEvent(panel(), new Event('webkitAnimationEnd', { bubbles: true, cancelable: true }))
  }

  it('wears the shared side-panel frame: a letter tile, the name, and what it is', () => {
    show()
    // The one slide-over every board's panel is, which the click-outside handler spares.
    expect(panel()).toHaveAttribute('data-panel', 'camper-details')
    expect(within(panel()).getByText('P')).toBeInTheDocument()
    expect(within(panel()).getByRole('heading', { name: 'Pat Doe' })).toBeInTheDocument()
    expect(within(panel()).getByText('Write-in')).toBeInTheDocument()
  })

  it('has the cabin in the strip, and nothing a write-in does not have', () => {
    show()
    expect(screen.getByTestId('write-in-strip').textContent).toBe('Cedar 1')
    // No CampMinder record: no first-timer, no needs, no journey, no links out.
    expect(panel()).not.toHaveTextContent(/First-time|Returning|Housing needs|Camp Journey/)
    expect(within(panel()).queryAllByRole('link')).toEqual([])
  })

  it('folds and unfolds the Jotform request, under the heading a guest’s panel has', () => {
    show()
    const fold = within(panel()).getByRole('button', { name: 'Bunking request (Jotform)' })
    expect(panel()).toHaveTextContent('Emma Johnson')
    fireEvent.click(fold)
    expect(panel()).not.toHaveTextContent('Emma Johnson')
    fireEvent.click(fold)
    expect(panel()).toHaveTextContent('Emma Johnson')
  })

  describe('the housing accommodation answer', () => {
    const LONG = `${'A ground-floor room close to the bathhouse, please. '.repeat(12)}\n\nThank you!`
    const filed = (answer: string, details = ''): BunkingRequest => ({
      ...REQUEST,
      accommodation: {
        answer,
        registration: 'blank',
        details,
        submitted_at: '2026-08-31 09:00:00',
      },
      // What the server sends for a Yes: a write-in has no registration to agree with.
      jotform_says:
        answer === 'Yes'
          ? [
              {
                need: 'accommodation',
                registration: 'blank',
                jotform: 'Yes',
                submitted_at: '2026-08-31 09:00:00',
              },
            ]
          : [],
    })
    const row = () => within(panel()).getByTestId('need-row-jotform-accommodation')

    it('shows a Yes and every word they wrote, under the heading a guest’s panel has', () => {
      show({ request: filed('Yes', LONG) })
      expect(within(panel()).getByRole('button', { name: 'Housing needs' })).toBeInTheDocument()
      expect(row()).toHaveTextContent('Accommodation')
      expect(within(row()).getByText('Jotform · Aug 31')).toBeInTheDocument()
      expect(within(row()).getByTestId('jotform-answer-accommodation')).toHaveTextContent(/^Yes$/)
      expect(within(row()).getByTestId('jotform-details-accommodation').textContent).toBe(
        LONG.trim()
      )
    })

    it('shows a Yes with nothing written', () => {
      show({ request: filed('Yes') })
      expect(within(row()).getByTestId('jotform-answer-accommodation')).toHaveTextContent(/^Yes$/)
      expect(within(row()).queryByTestId('jotform-details-accommodation')).toBeNull()
    })

    it('shows the words of somebody who ticked No, or ticked nothing, and still wrote a need', () => {
      const { update } = show({ request: filed('No', 'Bottom bunk please') })
      expect(within(row()).getByTestId('jotform-answer-accommodation')).toHaveTextContent(/^No$/)
      expect(row()).toHaveTextContent('Bottom bunk please')
      update({ request: filed('', 'Bottom bunk please') })
      expect(within(row()).queryByTestId('jotform-answer-accommodation')).toBeNull()
      expect(row()).toHaveTextContent('Bottom bunk please')
    })

    it('never speaks of a registration, which a write-in does not have', () => {
      show({ request: filed('Yes', 'Bottom bunk please') })
      expect(row()).not.toHaveTextContent(/registration/i)
    })

    // As on a guest's panel: a bare No asks for nothing.
    it.each([
      ['did not answer', filed('')],
      ['answered No and wrote nothing', filed('No')],
      ['wrote only spaces', filed('', '   ')],
      ['has a filing with no such question', REQUEST],
    ])('draws no Housing needs section when they %s', (_, request) => {
      show({ request })
      expect(panel()).not.toHaveTextContent('Housing needs')
    })
  })

  describe('the CPAP answer', () => {
    // What the server sends for a Yes: a write-in has no registration to agree with.
    const withCpap = (jotform: string): BunkingRequest => ({
      ...REQUEST,
      accommodation: {
        answer: '',
        registration: 'blank',
        details: '',
        submitted_at: '2026-08-31 09:00:00',
      },
      jotform_says:
        jotform === 'Yes'
          ? [
              {
                need: 'cpap',
                registration: 'blank',
                jotform: 'Yes',
                submitted_at: '2026-08-31 09:00:00',
              },
            ]
          : [],
    })

    it('shows a Yes in the row a guest’s panel has', () => {
      show({ request: withCpap('Yes') })
      expect(within(panel()).getByRole('button', { name: 'Housing needs' })).toBeInTheDocument()
      const row = within(panel()).getByTestId('need-row-jotform-cpap')
      expect(row).toHaveTextContent('Power (CPAP)')
      expect(within(row).getByText('Jotform · Aug 31')).toBeInTheDocument()
      expect(within(row).getByTestId('jotform-answer-cpap')).toHaveTextContent(/^Yes$/)
      expect(row).not.toHaveTextContent(/registration/i)
      // The other question was not answered, so it has no row.
      expect(within(panel()).queryByTestId('need-row-jotform-accommodation')).toBeNull()
    })

    it('draws nothing for a No, as a guest’s panel does', () => {
      show({ request: withCpap('No') })
      expect(panel()).not.toHaveTextContent('Housing needs')
    })
  })

  describe('a write-in for several people, with a form each', () => {
    type Person = NonNullable<BunkingRequest['people']>[number]
    const person = (
      name: string,
      day: string,
      says: { answer?: string; details?: string; cpap?: string } = {}
    ): Person => ({
      name,
      submitted_at: `2026-08-${day} 09:00:00`,
      accommodation: {
        answer: says.answer ?? '',
        registration: 'blank',
        details: says.details ?? '',
        submitted_at: `2026-08-${day} 09:00:00`,
      },
      cpap: says.cpap ?? '',
      request: { state: 'none' },
    })
    const rows = () => within(panel()).getAllByTestId(/^need-row-jotform-/)

    it('shows each person’s answers with their name, not only the newest form’s', () => {
      const newest = person('Bruno Rook', '31', { answer: 'No', details: 'A quiet room' })
      show({
        request: {
          ...REQUEST,
          accommodation: newest.accommodation,
          people: [
            person('Naomi Trujillo', '03', { answer: 'Yes', details: 'No stairs', cpap: 'Yes' }),
            person('Odette Ivanchuk', '20', { answer: 'No', cpap: 'Yes' }),
            newest,
          ],
        },
      })
      expect(rows().map((row) => row.textContent.replace(/\s+/g, ' ').trim())).toEqual(
        [
          'Accommodation Naomi Trujillo Jotform · Aug 3 Yes No stairs',
          'Power (CPAP) Naomi Trujillo Jotform · Aug 3 Yes ',
          'Power (CPAP) Odette Ivanchuk Jotform · Aug 20 Yes ',
          'Accommodation Bruno Rook Jotform · Aug 31 No A quiet room',
        ].map((text) => text.trim())
      )
    })

    it('names the only one who asked, so nobody takes it for the whole party', () => {
      show({
        request: {
          ...REQUEST,
          people: [person('Naomi Trujillo', '03', { cpap: 'Yes' }), person('Bruno Rook', '31')],
        },
      })
      expect(rows()).toHaveLength(1)
      expect(rows()[0]).toHaveTextContent('Naomi Trujillo')
    })

    it('says so when a form carries no name', () => {
      show({
        request: {
          ...REQUEST,
          people: [person('', '03', { cpap: 'Yes' }), person('Bruno Rook', '31')],
        },
      })
      expect(rows()[0]).toHaveTextContent('No name on the form')
    })

    it('draws no Housing needs section when none of them asked for anything', () => {
      show({
        request: {
          ...REQUEST,
          people: [
            person('Naomi Trujillo', '03', { answer: 'No', cpap: 'No' }),
            person('Bruno Rook', '31'),
          ],
        },
      })
      expect(panel()).not.toHaveTextContent('Housing needs')
    })
  })

  describe('several people’s bunking requests', () => {
    type Person = NonNullable<BunkingRequest['people']>[number]
    const asked = (name: string, request: BunkingRequest): Person => ({
      name,
      accommodation: { answer: '', registration: 'blank', details: '', submitted_at: '' },
      request,
    })
    const filed = (day: string, text: string): BunkingRequest => ({
      state: text === '' ? 'none' : 'request',
      current_text: text,
      versions: [{ submitted_at: `2026-08-${day} 09:00:00`, text }],
      submitted: [`2026-08-${day} 09:00:00`],
    })
    const naomi = asked('Naomi Trujillo', {
      ...filed('03', 'Pilar Birdsong'),
      coming_with: ['friends'],
      director_notes: 'First time back',
    })
    const bruno = asked('Bruno Rook', filed('31', 'Tobias Lindqvist'))
    const several = (...people: Person[]): BunkingRequest => ({ state: 'request', people })
    const people = () =>
      within(panel())
        .getAllByTestId('bunking-request-person')
        .map((block) => block.textContent.replace(/\s+/g, ' ').trim())

    it('shows each person’s own request under their name, with nothing crossed out', () => {
      show({ request: several(naomi, asked('Odette Ivanchuk', filed('20', '')), bruno) })
      const [first, second, third] = people()
      expect(first).toMatch(/^Naomi Trujillo.*Pilar Birdsong.*with friends.*First time back/)
      expect(first).toMatch(/Submitted Aug 3/)
      expect(second).toMatch(/^Odette Ivanchuk.*No bunking request.*Submitted Aug 20/)
      expect(third).toMatch(/^Bruno Rook.*Tobias Lindqvist.*Submitted Aug 31/)
      expect(third).not.toContain('Pilar Birdsong')
      expect(panel()).not.toHaveTextContent('Changed')
      expect(within(panel()).queryByTestId('bunking-request-inline')).toBeNull()
    })

    it('marks only the change of the person who sent two forms', () => {
      const twice = asked('Naomi Trujillo', {
        ...filed('20', 'Odette Ivanchuk'),
        changed: true,
        change: {
          kind: 'list',
          items: [
            { text: 'Pilar Birdsong', op: 'remove' },
            { text: 'Odette Ivanchuk', op: 'add' },
          ],
          from_date: '2026-08-03 09:00:00',
          to_date: '2026-08-20 09:00:00',
        },
      })
      show({ request: several(twice, bruno) })
      const [first, second] = people()
      expect(first).toContain('Changed · Aug 3 → Aug 20')
      expect(second).not.toContain('Changed')
    })

    it('says so when a form carries no name', () => {
      show({ request: several(asked('', filed('03', 'Pilar Birdsong')), bruno) })
      expect(people()[0]).toMatch(/^No name on the form/)
    })

    it('puts no name on the one person’s request', () => {
      show()
      expect(within(panel()).queryByTestId('bunking-request-person')).toBeNull()
    })
  })

  it.each(['Close', 'Close panel'])('slides out on %s, then tells the board', (button) => {
    const { onClose } = show()
    fireEvent.click(within(panel()).getByRole('button', { name: button }))
    expect(panel()).toHaveClass('animate-slide-out-right')
    expect(onClose).not.toHaveBeenCalled()
    slidOut()
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('arrives open when a namesake in another cabin is picked mid-close', () => {
    const { update } = show()
    fireEvent.click(within(panel()).getByRole('button', { name: 'Close' }))
    expect(panel()).toHaveClass('animate-slide-out-right')
    update({ cabin: 'Cedar 2' })
    expect(panel()).toHaveClass('animate-slide-in-right')
  })
})

describe('LodgingBoard — linked write-ins', () => {
  const adultBoard = (units: LodgingUnitRow[]) =>
    render(
      <LodgingBoard
        parties={[]}
        units={units}
        year={2026}
        sessionCmId={1000002}
        canManage
        sessionType="adult"
      />,
      { wrapper }
    )

  it('opens the write-in panel from its mark on an adult weekend', async () => {
    adultBoard([writtenInto(REQUEST)])
    await userEvent.click(screen.getByRole('button', { name: 'Open Pat Doe' }))
    expect(screen.getByTestId('write-in-details-panel')).toHaveTextContent(
      'Bunking request (Jotform)'
    )
    expect(screen.getByTestId('write-in-strip')).toHaveTextContent('Cedar 1')
  })

  it('shows the housing answer the board was sent with the write-in', async () => {
    adultBoard([
      writtenInto({
        ...REQUEST,
        accommodation: {
          answer: 'Yes',
          registration: 'blank',
          details: 'Bottom bunk please',
          submitted_at: '2026-08-31 09:00:00',
        },
      }),
    ])
    await userEvent.click(screen.getByRole('button', { name: 'Open Pat Doe' }))
    expect(screen.getByTestId('jotform-details-accommodation')).toHaveTextContent(
      'Bottom bunk please'
    )
  })

  it('names the room the write-in is in, as a guest’s panel does, when the house is one card', async () => {
    const written = writtenInto(REQUEST)
    const room = {
      ...unit({ unit_id: 'r1', code: 'juniper-1', name: 'Juniper 1' }),
      parent_code: 'juniper',
    }
    const house = {
      ...unit({ unit_id: 'h1', code: 'juniper', name: 'Juniper House' }),
      is_container: true,
      is_combined: true,
      write_ins: (written.write_ins ?? []).map((row) => ({
        ...row,
        unit_id: 'r1',
        unit_code: 'juniper-1',
        unit_name: 'Juniper 1',
        relation: 'descendant' as const,
      })),
    }
    adultBoard([house, room])
    await userEvent.click(screen.getByRole('button', { name: 'Open Pat Doe' }))
    expect(screen.getByTestId('write-in-strip').textContent).toBe('Juniper 1 · Cedar Grove')
  })

  it('moves the not-placed button off the panel, as a guest’s does', async () => {
    adultBoard([writtenInto(REQUEST)])
    const badge = () => document.querySelector<HTMLElement>('[data-floating-badge]')
    expect(badge()?.style.transform).toBe('none')
    await userEvent.click(screen.getByRole('button', { name: 'Open Pat Doe' }))
    expect(badge()?.style.transform).toBe('translateX(-28.5rem)')
  })

  // The same name linked in the same cabin both seasons still matches, so only
  // the year says the weekend changed (CampMinder reuses the id).
  it('closes the write-in panel when the season changes under the same weekend id', async () => {
    const user = userEvent.setup()
    const board = (year: number) => (
      <LodgingBoard
        parties={[]}
        units={[writtenInto(REQUEST)]}
        year={year}
        sessionCmId={1000002}
        canManage
        sessionType="adult"
      />
    )
    const { rerender } = render(board(2026), { wrapper })
    await user.click(screen.getByRole('button', { name: 'Open Pat Doe' }))
    expect(screen.getByTestId('write-in-details-panel')).toHaveTextContent('Pat Doe')

    // A refetch of the same season keeps it.
    rerender(board(2026))
    expect(screen.getByTestId('write-in-details-panel')).toHaveTextContent('Pat Doe')

    rerender(board(2025))
    expect(screen.queryByTestId('write-in-details-panel')).not.toBeInTheDocument()
  })

  it('draws no mark and no panel on a Family Camp weekend, even if a row carries a link', () => {
    render(
      <LodgingBoard
        parties={[]}
        units={[writtenInto(REQUEST)]}
        year={2026}
        sessionCmId={1000001}
        canManage
        sessionType="family"
      />,
      { wrapper }
    )
    expect(screen.queryByLabelText(/^Jotform:/)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Open Pat Doe' })).not.toBeInTheDocument()
  })

  it('reads the Jotform queue only for a bunking.manage caller on an adult weekend', () => {
    render(
      <LodgingBoard
        parties={[]}
        units={[unit()]}
        year={2026}
        sessionCmId={1000001}
        canManage
        sessionType="family"
      />,
      { wrapper }
    )
    expect(jotformQueue).toHaveBeenLastCalledWith(2026, false)
    render(
      <LodgingBoard
        parties={[]}
        units={[unit()]}
        year={2026}
        sessionCmId={1000002}
        sessionType="adult"
      />,
      { wrapper }
    )
    expect(jotformQueue).toHaveBeenLastCalledWith(2026, false)
    render(
      <LodgingBoard
        parties={[]}
        units={[unit()]}
        year={2026}
        sessionCmId={1000002}
        canManage
        sessionType="adult"
      />,
      { wrapper }
    )
    expect(jotformQueue).toHaveBeenLastCalledWith(2026, true)
  })

  it("writes in FROM one of the weekend's unlinked filings, linking it in the same write", async () => {
    jotformQueue.mockReturnValue({
      data: {
        year: 2026,
        unmatched: [
          {
            submission_id: '6600000000000000011',
            session_cm_id: 1000002,
            submitted_name: 'Pat Doe',
            nametag: 'Patty',
            submitted_at: '2026-08-31 09:00:00',
            match_status: 'unmatched',
          },
          {
            submission_id: '6600000000000000012',
            session_cm_id: 1000003,
            submitted_name: 'Riley Sam',
            submitted_at: '2026-08-31 09:00:00',
            match_status: 'unmatched',
          },
        ],
      },
      isLoading: false,
      error: null,
    })
    const user = userEvent.setup()
    render(
      <LodgingBoard
        parties={[]}
        units={[unit({ is_family_available: true })]}
        year={2026}
        sessionCmId={1000002}
        canManage
        sessionType="adult"
      />,
      { wrapper }
    )
    await user.click(screen.getByRole('button', { name: 'Write in an occupant for Cedar 1' }))
    const dialog = screen.getByRole('dialog')
    await user.type(within(dialog).getByRole('searchbox'), 'Pat')
    const picker = within(dialog).getByRole('combobox', { name: 'Jotform filing' })
    // Only this weekend's filings.
    expect(
      within(picker)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(['None', 'Pat Doe (nametag “Patty”)'])
    await user.selectOptions(picker, '6600000000000000011')
    expect(within(dialog).getByRole('searchbox')).toHaveValue('Pat Doe')
    await user.click(within(dialog).getByRole('button', { name: 'Write in' }))

    expect(setUnitAvailability).toHaveBeenCalledTimes(1)
    expect(setUnitAvailability.mock.calls[0]?.[1]).toMatchObject({
      familyAvailable: false,
      occupantName: 'Pat Doe',
      jotformSubmissionId: '6600000000000000011',
    })
  })
})

describe("LodgingBoard — the Assign dialog's chips", () => {
  it("hands the dialog the weekend's male-only flag, so Men's drops 'Child under 2'", async () => {
    const user = userEvent.setup()
    render(
      <LodgingBoard
        parties={[
          { grain: 'person', person_cm_id: 7001, display_name: 'Tariq Castellanos', party_size: 1 },
        ]}
        units={[unit({ is_family_available: true })]}
        year={2026}
        sessionCmId={1000002}
        scenario="scn7x2k9qw3mnbv"
        canManage
        sessionType="adult"
        maleOnly
      />,
      { wrapper }
    )
    await user.click(screen.getByRole('button', { name: 'Assign to Cedar 1' }))
    const chips = within(screen.getByTestId('assign-group-chips'))
    expect(chips.getAllByRole('button').map((chip) => chip.getAttribute('aria-label'))).toEqual([
      'Bathroom in unit',
      'Power',
    ])
  })
})

describe('AssignFamilyModal — the Jotform picker', () => {
  function renderModal(
    filings?: Parameters<typeof AssignFamilyModal>[0]['jotformFilings'],
    parties: Parameters<typeof AssignFamilyModal>[0]['parties'] = [],
    room: LodgingUnitRow = unit({ is_family_available: true })
  ) {
    const onWriteIn = vi.fn()
    render(
      <AssignFamilyModal
        isOpen
        onClose={vi.fn()}
        unit={room}
        parties={parties}
        canPlace={false}
        occupants={0}
        onSelect={vi.fn()}
        onWriteIn={onWriteIn}
        jotformFilings={filings}
      />
    )
    return onWriteIn
  }

  it('offers no picker without filings, and writes in exactly as before', async () => {
    const user = userEvent.setup()
    const onWriteIn = renderModal()
    await user.type(screen.getByRole('searchbox'), 'Kitchen crew')
    expect(screen.queryByRole('combobox', { name: 'Jotform filing' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Write in' }))
    expect(onWriteIn).toHaveBeenCalledWith({
      occupantName: 'Kitchen crew',
      note: '',
      partySize: null,
    })
  })

  it('shows the picker before anything is typed', () => {
    renderModal([{ submissionId: '6600000000000000011', name: 'Pat Doe', nametag: '' }])
    expect(screen.getByRole('combobox', { name: 'Jotform filing' })).toBeInTheDocument()
  })

  it('writes in a picked filing even when its name also matches a family', async () => {
    // The filer is not registered, so a family sharing the name is not them:
    // picking the filing is the staff member saying "write this person in".
    const user = userEvent.setup()
    const onWriteIn = renderModal(
      [{ submissionId: '6600000000000000011', name: 'Pat Doe', nametag: '' }],
      [
        {
          grain: 'household',
          household_cm_id: 101,
          display_name: 'Doe',
          sort_name: 'Doe',
          adults: [{ adult_number: 1, display_name: 'Pat Doe', relationship: 'Mother' }],
          children: [],
          party_size: 1,
          unit_code: '',
          unit_name: '',
        },
      ]
    )
    await user.selectOptions(
      screen.getByRole('combobox', { name: 'Jotform filing' }),
      '6600000000000000011'
    )
    await user.click(screen.getByRole('button', { name: 'Write in' }))
    expect(onWriteIn).toHaveBeenCalledWith({
      occupantName: 'Pat Doe',
      note: '',
      partySize: null,
      jotformSubmissionId: '6600000000000000011',
    })
  })

  describe('a filing for somebody this cabin already holds', () => {
    const FILING = { submissionId: '6600000000000000011', name: 'Quiana Voss', nametag: '' }
    const held = unit({
      write_ins: [
        {
          unit_id: 'u1',
          unit_code: 'cedar-1',
          unit_name: 'Cedar 1',
          occupant_name: 'Quiana Voss',
          note: 'arrives Saturday',
          party_size: 2,
          relation: 'own',
        },
      ],
    })

    it('links the form and keeps the note and headcount left blank here', async () => {
      const user = userEvent.setup()
      const onWriteIn = renderModal([FILING], [], held)
      await user.selectOptions(
        screen.getByRole('combobox', { name: 'Jotform filing' }),
        FILING.submissionId
      )
      expect(screen.getByTestId('write-in-region')).toHaveTextContent(
        '“Quiana Voss” is already written in here. The form will be linked to them'
      )
      const link = screen.getByRole('button', { name: 'Link to Quiana Voss' })
      // A long name is cut inside the button: the kit's button never wraps, and would run off the dialog.
      expect(link).toHaveClass('max-w-full')
      expect(within(link).getByText('Link to Quiana Voss')).toHaveClass('truncate')
      await user.click(link)
      expect(onWriteIn).toHaveBeenCalledWith({
        occupantName: 'Quiana Voss',
        note: 'arrives Saturday',
        partySize: 2,
        jotformSubmissionId: FILING.submissionId,
      })
    })

    it('sends what staff typed over what was there', async () => {
      const user = userEvent.setup()
      const onWriteIn = renderModal([FILING], [], held)
      await user.selectOptions(
        screen.getByRole('combobox', { name: 'Jotform filing' }),
        FILING.submissionId
      )
      await user.selectOptions(screen.getByRole('combobox', { name: 'People' }), '3')
      await user.type(screen.getByRole('textbox', { name: 'Note' }), 'arrives Friday')
      await user.click(screen.getByRole('button', { name: 'Link to Quiana Voss' }))
      expect(onWriteIn).toHaveBeenCalledWith({
        occupantName: 'Quiana Voss',
        note: 'arrives Friday',
        partySize: 3,
        jotformSubmissionId: FILING.submissionId,
      })
    })
  })

  it('back to None writes in with no link', async () => {
    const user = userEvent.setup()
    const onWriteIn = renderModal([
      { submissionId: '6600000000000000011', name: 'Pat Doe', nametag: '' },
    ])
    await user.type(screen.getByRole('searchbox'), 'Pat')
    const picker = screen.getByRole('combobox', { name: 'Jotform filing' })
    await user.selectOptions(picker, '6600000000000000011')
    await user.selectOptions(picker, '')
    await user.click(screen.getByRole('button', { name: 'Write in' }))
    expect(onWriteIn).toHaveBeenCalledWith({ occupantName: 'Pat Doe', note: '', partySize: null })
  })
})
