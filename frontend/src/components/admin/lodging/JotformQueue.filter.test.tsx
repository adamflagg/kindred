/**
 * The Requests tab's pickers narrow as staff type (kindred#2892). The hooks are mocked. Fictional
 * names only.
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { JotformQueue } from './JotformQueue'

const queue = { data: undefined as unknown, isLoading: false, error: null as Error | null }
vi.mock('../../../hooks/useJotformAdmin', () => ({
  useJotformWeekendQueue: () => queue,
  useJotformSubmissionAction: () => ({ mutate: vi.fn(), isPending: false }),
}))

const SESSION = 1000002
const ROW = '6600000000000000051'
const guest = (id: number, name: string) => ({
  person_cm_id: id,
  display_name: name,
  session_cm_id: SESSION,
})
const option = (unitId: string, unitName: string, name: string, filers: string[] = []) => ({
  option_id: `${unitId}/${name}`,
  session_cm_id: SESSION,
  unit_id: unitId,
  unit_name: unitName,
  occupant_name: name,
  linked_filers: filers,
})

beforeEach(() => {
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
    write_in_options: [
      option('u_elm', 'Elm 1', 'Liv C.', ['Olivia Chen']),
      option('u_fern', 'Fern 1', 'Kitchen crew'),
    ],
    guests: [guest(1000006, 'Liam Garcia'), guest(1000007, 'Samuel Johnson')],
  }
})

async function typeInto(name: string, typed: string) {
  render(<JotformQueue year={2026} sessionCmId={SESSION} scenario="" />)
  const row = screen.getByTestId(`jotform-unmatched-${ROW}`)
  await userEvent.click(within(row).getByRole('button', { name }))
  await userEvent.keyboard(typed)
  return screen.queryAllByRole('option').map((o) => o.textContent)
}

describe('typing in the guest picker', () => {
  it('lists only the guests whose name holds it', async () => {
    expect(await typeInto('Guest for Emma Johnson', 'johns')).toEqual(['Samuel Johnson'])
  })

  it('says when no guest does', async () => {
    expect(await typeInto('Guest for Emma Johnson', 'zzz')).toEqual([])
    expect(screen.getByText('No guest matches')).toBeInTheDocument()
  })
})

describe('typing in the write-in picker', () => {
  it.each([
    ['its own name', 'kitch', 'Kitchen crew · Fern 1'],
    ['its cabin', 'FERN', 'Kitchen crew · Fern 1'],
    ["a linked filer's name", 'olivia', 'Liv C. · Elm 1Olivia Chen'],
  ])('finds a write-in by %s (%s)', async (_, typed, found) => {
    expect(await typeInto('Write-in for Emma Johnson', typed)).toEqual([found])
  })

  it('says when no write-in does', async () => {
    expect(await typeInto('Write-in for Emma Johnson', 'zzz')).toEqual([])
    expect(screen.getByText('No write-in matches')).toBeInTheDocument()
  })
})
