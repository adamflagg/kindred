/**
 * The weekend board's Swap button and dialog (kindred#3667): who gets a button, what the pick asks for, and when the
 * dialog goes away. Who may be picked is pinned in `spaceSwap.test.ts`, the save in `useSpaceSwap.test.tsx`.
 * Fictional data throughout.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { LodgingBoard, type LodgingBoardProps } from './LodgingBoard'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: true,
    permissions: [],
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: vi.fn(() => new Promise(() => undefined)),
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))

const swap = vi.fn((_intent: unknown) => Promise.resolve())
const swapOptions = vi.fn()
vi.mock('../../hooks/useSpaceSwap', () => ({
  useSpaceSwap: (options: unknown) => {
    swapOptions(options)
    return { swap }
  },
}))

function unit(code: string, name: string, overrides: Partial<LodgingUnitRow> = {}): LodgingUnitRow {
  return {
    unit_id: `id_${code}`,
    code,
    name,
    area_code: 'CG',
    area_name: 'Cedar Grove',
    sleeps: 8,
    is_active: true,
    is_container: false,
    parent_code: '',
    inventory_class: 'family_pool',
    is_family_available: true,
    ...overrides,
  }
}

const riley = {
  unit_id: 'id_birch',
  unit_code: 'birch',
  unit_name: 'Birch',
  occupant_name: 'Riley Sam',
  party_size: 2,
  relation: 'own' as const,
}

const CEDAR = unit('cedar', 'Cedar')
const BIRCH = unit('birch', 'Birch', { write_ins: [riley] })
const MAPLE = unit('maple', 'Maple')

function party(id: number, name: string, code: string, unitName: string): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: id,
    display_name: name,
    unit_code: code,
    unit_name: unitName,
    unit_codes: [code],
  }
}

const PARTIES = [
  party(1000001, 'Johnson', 'cedar', 'Cedar'),
  party(1000002, 'Garcia', 'cedar', 'Cedar'),
]

let client: QueryClient
function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/weekend/fc1/housing']}>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

function board(props: Partial<LodgingBoardProps> = {}) {
  return (
    <LodgingBoard
      parties={PARTIES}
      units={[CEDAR, BIRCH, MAPLE]}
      year={2026}
      sessionCmId={1000001}
      scenario="scn7x2k9qw3mnbv"
      canManage={true}
      sessionType="family"
      {...props}
    />
  )
}

const swapButton = (name: string) =>
  screen.queryByRole('button', { name: `Swap ${name} with another space` })

function openSwap(name: string) {
  const button = swapButton(name)
  if (button === null) throw new Error(`no Swap button on ${name}`)
  fireEvent.click(button)
  return screen.getByRole('dialog', { name: `Swap ${name} with…` })
}

beforeEach(() => {
  vi.clearAllMocks()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
})

describe('LodgingBoard — the Swap button', () => {
  it('is on each space somebody is in, a write-in included, and on no empty one', () => {
    render(board(), { wrapper })

    expect(swapButton('Cedar')).toBeInTheDocument()
    expect(swapButton('Birch')).toBeInTheDocument()
    expect(swapButton('Maple')).not.toBeInTheDocument()
  })

  it('is on an adult weekend’s board too', () => {
    render(board({ sessionType: 'adult' }), { wrapper })
    expect(swapButton('Cedar')).toBeInTheDocument()
  })

  it.each([
    ['on the CampMinder board', { scenario: '' }],
    ['for staff who cannot manage bunking', { canManage: false }],
  ])('is nowhere %s', (_, props) => {
    render(board(props), { wrapper })
    expect(screen.queryByRole('button', { name: /^Swap / })).not.toBeInTheDocument()
  })
})

describe('LodgingBoard — swapping', () => {
  it('trades the space with the one picked, counting everyone who moves', () => {
    render(board(), { wrapper })
    const dialog = openSwap('Cedar')
    fireEvent.click(within(dialog).getByRole('radio', { name: /Birch.*1 family · sleeps 8/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm swap' }))

    expect(swap).toHaveBeenCalledTimes(1)
    expect(swap).toHaveBeenCalledWith({
      source: CEDAR,
      target: BIRCH,
      movedText: '3 families moved',
    })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(swapOptions).toHaveBeenLastCalledWith({
      year: 2026,
      sessionCmId: 1000001,
      scenario: 'scn7x2k9qw3mnbv',
    })
  })

  it('counts guests on an adult weekend', () => {
    render(board({ sessionType: 'adult' }), { wrapper })
    const dialog = openSwap('Cedar')
    fireEvent.click(within(dialog).getByRole('radio', { name: /Birch.*2 guests/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm swap' }))

    expect(swap).toHaveBeenCalledWith(expect.objectContaining({ movedText: '4 guests moved' }))
  })

  it('says one family moved, not one families', () => {
    render(board(), { wrapper })
    const dialog = openSwap('Birch')
    fireEvent.click(within(dialog).getByRole('radio', { name: /Maple/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Confirm swap' }))

    expect(swap).toHaveBeenCalledWith(expect.objectContaining({ movedText: '1 family moved' }))
  })

  it('swaps nobody on Cancel', () => {
    render(board(), { wrapper })
    const dialog = openSwap('Cedar')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(swap).not.toHaveBeenCalled()
  })

  it('says why a room cannot swap while its whole building is written in', () => {
    const house = unit('house', 'Cedar House', {
      is_container: true,
      write_ins: [{ ...riley, unit_id: 'id_house', unit_code: 'house', unit_name: 'Cedar House' }],
    })
    const room = unit('room', 'Cedar Room', { parent_code: 'house' })
    render(
      board({
        units: [house, room, MAPLE],
        parties: [party(1000001, 'Johnson', 'room', 'Cedar Room')],
      }),
      { wrapper }
    )

    const dialog = openSwap('Cedar Room')
    expect(dialog).toHaveTextContent(
      "Riley Sam is written in for all of Cedar House, so one of its rooms can't swap on its own."
    )
    expect(within(dialog).queryByRole('radio')).not.toBeInTheDocument()
  })

  it.each([
    ['weekend', { sessionCmId: 1000002 }],
    ['scenario', { scenario: 'scn_other' }],
  ])('closes the dialog when the %s changes under it', (_, props) => {
    const { rerender } = render(board(), { wrapper })
    openSwap('Cedar')
    rerender(board(props))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    rerender(board())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('closes the dialog when the season changes under the same weekend id', () => {
    const { rerender } = render(board(), { wrapper })
    openSwap('Cedar')
    rerender(board({ year: 2025 }))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('closes the dialog when a refresh empties the space', () => {
    const { rerender } = render(board(), { wrapper })
    openSwap('Cedar')
    rerender(board({ parties: [] }))

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    // Nor does it come back by itself when somebody is placed there again.
    rerender(board())
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })
})
