/**
 * "New write-in…" on a filing's row (kindred#2893): name and room, then one save that creates the
 * write-in and links the filing. The hooks are mocked; the page-level refresh is pinned in
 * `pages/WeekendRosterPage.requestsRefresh.test.tsx`. Fictional names only.
 */
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { JotformActionOutcome } from '../../../types/jotform'
import type { LodgingUnitRow } from '../../../types/lodging'
import { JotformQueue } from './JotformQueue'

const action = { mutate: vi.fn(), isPending: false }
let actionDone: (outcome: JotformActionOutcome) => void = () => undefined
const queue = { data: undefined as unknown, isLoading: false, error: null as Error | null }
vi.mock('../../../hooks/useJotformAdmin', () => ({
  useJotformWeekendQueue: () => queue,
  useJotformSubmissionAction: (onDone: typeof actionDone) => {
    actionDone = onDone
    return action
  },
}))

const setAvailability = vi.fn<(intent: unknown) => Promise<JotformActionOutcome>>()
const availabilityScope = vi.fn()
vi.mock('../../../hooks/useUnitAvailability', () => ({
  useUnitAvailability: (scope: unknown) => {
    availabilityScope(scope)
    return { setAvailability, removeWriteIn: vi.fn(), pendingUnitId: '' }
  },
}))

const SESSION = 1000002
const ROW = '6600000000000000041'

function unit(id: string, name: string): LodgingUnitRow {
  return {
    unit_id: id,
    code: id,
    name,
    area_code: 'RG',
    area_name: 'Ridge',
    sleeps: 12,
    bathroom: 'shared',
    bathroom_group: '',
    near_bathhouse: false,
    has_power: false,
    has_ac: false,
    has_fridge: false,
    is_accessible: false,
    is_confirmed: true,
    is_active: true,
    is_container: false,
    inventory_class: 'family_pool',
    shareability: 'shareable',
    family_available_override: null,
    reason: '',
    is_family_available: true,
    map_x: 0.5,
    map_y: 0.5,
  }
}

const UNITS = [unit('u_cedar', 'Cedar 1'), unit('u_fern', 'Fern 1')]
const KITCHEN = {
  option_id: 'u_fern/Kitchen crew',
  session_cm_id: SESSION,
  unit_id: 'u_fern',
  unit_name: 'Fern 1',
  occupant_name: 'Kitchen crew',
}

function setQueue(writeIns: unknown[] = []) {
  queue.data = {
    year: 2026,
    session_cm_id: SESSION,
    unmatched: [
      {
        submission_id: ROW,
        session_cm_id: SESSION,
        submitted_name: 'Emma Johnson',
        submitted_at: '2026-08-31 09:00:00',
        match_status: 'unmatched',
        suggestions: [],
      },
    ],
    resolved: [],
    write_in_options: writeIns,
    duplicates: [],
    guests: [{ person_cm_id: 1000006, display_name: 'Liam Garcia', session_cm_id: SESSION }],
  }
}

function show(props: Partial<Parameters<typeof JotformQueue>[0]> = {}) {
  render(
    <JotformQueue
      year={2026}
      sessionCmId={SESSION}
      scenario="scn_a"
      parties={[]}
      units={UNITS}
      {...props}
    />
  )
  return screen.getByTestId(`jotform-unmatched-${ROW}`)
}

const trigger = (row: HTMLElement) => within(row).queryByRole('button', { name: 'New write-in…' })
const nameBox = (row: HTMLElement) =>
  within(row).getByRole('textbox', { name: 'Write-in name for Emma Johnson' })
const save = (row: HTMLElement) => within(row).getByRole('button', { name: 'Create and link' })

async function openLine(user: ReturnType<typeof userEvent.setup>, row: HTMLElement) {
  await user.click(trigger(row)!)
}

async function pickRoom(user: ReturnType<typeof userEvent.setup>, row: HTMLElement, typed: string) {
  await user.click(within(row).getByRole('button', { name: 'Room for Emma Johnson' }))
  await user.keyboard(`${typed}{Enter}`)
}

beforeEach(() => {
  action.mutate.mockReset()
  action.isPending = false
  setAvailability.mockReset()
  setAvailability.mockResolvedValue(null)
  availabilityScope.mockReset()
  setQueue()
})

describe('New write-in… on a filing', () => {
  it('is offered on a weekend with no write-ins yet', () => {
    const row = show()
    expect(trigger(row)).toBeInTheDocument()
    expect(within(row).queryByRole('button', { name: /^Write-in for/ })).not.toBeInTheDocument()
  })

  it("opens with the filer's name and the board's rooms, and asks for nothing else", async () => {
    const user = userEvent.setup()
    const row = show()
    await openLine(user, row)
    expect(nameBox(row)).toHaveValue('Emma Johnson')
    expect(within(row).getAllByRole('textbox')).toHaveLength(1)
    await user.click(within(row).getByRole('button', { name: 'Room for Emma Johnson' }))
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual([
      'Choose a room…',
      'Cedar 18 of 8 guest places free',
      'Fern 18 of 8 guest places free',
    ])
    await user.keyboard('zzz')
    expect(screen.getByText('No room matches')).toBeInTheDocument()
  })

  it('creates and links in one save, in the scenario being viewed', async () => {
    const user = userEvent.setup()
    const row = show()
    await openLine(user, row)
    expect(save(row)).toBeDisabled()
    await pickRoom(user, row, 'fern')
    await user.clear(nameBox(row))
    expect(save(row)).toBeDisabled()
    await user.type(nameBox(row), ' Emmy J. ')
    await user.click(save(row))
    expect(availabilityScope).toHaveBeenLastCalledWith({
      year: 2026,
      sessionCmId: SESSION,
      scenario: 'scn_a',
    })
    expect(setAvailability).toHaveBeenCalledExactlyOnceWith({
      unitId: 'u_fern',
      unitName: 'Fern 1',
      familyAvailable: false,
      occupantName: 'Emmy J.',
      reason: '',
      partySize: null,
      previousOccupantName: null,
      jotformSubmissionId: ROW,
    })
    expect(action.mutate).not.toHaveBeenCalled()
  })

  it('saves on Enter in the name box once a room is picked', async () => {
    const user = userEvent.setup()
    const row = show()
    await openLine(user, row)
    await user.type(nameBox(row), '{Enter}')
    expect(setAvailability).not.toHaveBeenCalled()
    await pickRoom(user, row, 'cedar')
    expect(setAvailability).not.toHaveBeenCalled()
    await user.type(nameBox(row), '{Enter}')
    expect(setAvailability).toHaveBeenCalledOnce()
  })

  it('links the write-in already in that room instead of writing over it', async () => {
    setQueue([KITCHEN])
    const user = userEvent.setup()
    const row = show()
    await openLine(user, row)
    await user.clear(nameBox(row))
    await user.type(nameBox(row), 'Kitchen crew')
    await pickRoom(user, row, 'cedar')
    expect(within(row).queryByText(/already written in/)).not.toBeInTheDocument()
    await pickRoom(user, row, 'fern')
    expect(
      within(row).getByText(
        'Kitchen crew is already written in to Fern 1. The form will be linked to them.'
      )
    ).toBeInTheDocument()
    const link = within(row).getByRole('button', { name: 'Link to Kitchen crew' })
    // A long name is cut inside the button: the kit's button never wraps, and would run off the page.
    expect(link).toHaveClass('max-w-full')
    expect(within(link).getByText('Link to Kitchen crew')).toHaveClass('truncate')
    await user.click(link)
    expect(action.mutate).toHaveBeenCalledExactlyOnceWith({
      kind: 'write_in',
      submissionId: ROW,
      unitId: 'u_fern',
      occupantName: 'Kitchen crew',
    })
    expect(setAvailability).not.toHaveBeenCalled()
  })

  it('holds the whole row while saving, and gives it back with the typing kept when refused', async () => {
    let refuse: (error: Error) => void = () => undefined
    setAvailability.mockReturnValue(
      new Promise((_, reject) => {
        refuse = reject
      })
    )
    const user = userEvent.setup()
    const row = show()
    await openLine(user, row)
    await user.type(nameBox(row), ' Jr')
    await pickRoom(user, row, 'cedar')
    await user.click(save(row))
    expect(save(row)).toBeDisabled()
    expect(within(row).getByRole('button', { name: 'Ignore' })).toBeDisabled()
    act(() => {
      refuse(new Error('refused'))
    })
    await waitFor(() => {
      expect(save(row)).toBeEnabled()
    })
    expect(within(row).getByRole('button', { name: 'Ignore' })).toBeEnabled()
    expect(nameBox(row)).toHaveValue('Emma Johnson Jr')
  })

  it('stays held once saved, until the filing leaves the list', async () => {
    const user = userEvent.setup()
    const row = show()
    await openLine(user, row)
    await pickRoom(user, row, 'cedar')
    await user.click(save(row))
    await act(async () => {
      await Promise.resolve()
    })
    expect(save(row)).toBeDisabled()
    expect(within(row).getByRole('button', { name: 'Ignore' })).toBeDisabled()
  })

  it("says which of the filer's other filings it also linked, as linking an existing one does", async () => {
    setAvailability.mockResolvedValue({
      action: 'linked',
      also: [
        {
          submission_id: '6600000000000000042',
          submitted_name: 'Emma Johnson',
          submitted_at: '2026-08-30 09:00:00',
        },
      ],
    })
    const user = userEvent.setup()
    const row = show()
    await openLine(user, row)
    await pickRoom(user, row, 'cedar')
    await user.click(save(row))
    expect(
      await screen.findByText("Also linked Emma Johnson's other filing (Aug 30)")
    ).toBeInTheDocument()
  })

  it("clears an earlier action's line, which would read as this save's result", async () => {
    const user = userEvent.setup()
    const row = show()
    act(() => {
      actionDone({
        action: 'linked',
        also: [
          {
            submission_id: '6600000000000000042',
            submitted_name: 'Olivia Chen',
            submitted_at: '2026-08-31 09:00:00',
          },
        ],
      })
    })
    expect(screen.getByText(/^Also linked Olivia Chen's other filing/)).toBeInTheDocument()
    await openLine(user, row)
    await pickRoom(user, row, 'cedar')
    await user.click(save(row))
    await waitFor(() => {
      expect(screen.queryByText(/^Also linked/)).not.toBeInTheDocument()
    })
  })

  it('closes again without writing', async () => {
    const user = userEvent.setup()
    const row = show()
    await openLine(user, row)
    await user.click(within(row).getByRole('button', { name: 'Cancel' }))
    expect(within(row).queryByRole('textbox')).not.toBeInTheDocument()
    expect(trigger(row)).toBeInTheDocument()
    expect(setAvailability).not.toHaveBeenCalled()
  })

  it('is not offered where there is no board to write in on', () => {
    expect(trigger(show({ showWriteIns: false }))).not.toBeInTheDocument()
  })

  it('is not offered before the board has any rooms', () => {
    expect(trigger(show({ units: [] }))).not.toBeInTheDocument()
  })
})
