/**
 * Integration tests for the bunk-swap action (#1546).
 *
 * Asserts that BunkingBoardByArea:
 *   1. Passes onSwapClick down to each BunkCard.
 *   2. Opens BunkSwapModal with the source bunk when a card's Swap button
 *      is clicked.
 *   3. Saves both rosters with ONE onCampersMove call when the user confirms
 *      a swap (kindred#2865), then closes the modal.
 *   4. Does not move any campers when the modal is dismissed via Cancel.
 *
 * Toast-aggregation tests (#1632):
 *   5. A swap involving N+M campers shows exactly ONE success toast whose
 *      message includes the total count — not one toast per camper.
 *   6. A swap of a single camper (one-sided bunk empty) still produces
 *      the expected single summary toast with count "1".
 *
 * BunkCard itself is stubbed so the test exercises the wiring layer
 * without booting dnd-kit / lock contexts. BunkSwapModal renders for real.
 */
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { toast } from 'react-hot-toast'

import type { BunkWithCampers, Camper, Bunk } from '../types/app-types'

const { mockHasPermission } = vi.hoisted(() => ({
  mockHasPermission: vi.fn(() => true),
}))

vi.mock('./FloatingUnassignedBadge', () => ({ default: () => null }))
vi.mock('./CamperDetailsPanel', () => ({ default: () => null }))
vi.mock('./BunkSocialGraphModal', () => ({ default: () => null }))
vi.mock('./LockGroupActionBar', () => ({ default: () => null }))
vi.mock('./LockGroupPanel', () => ({ default: () => null }))

// Stub BunkCard to expose only what the swap-wiring test needs: the bunk
// name and a Swap button that fires onSwapClick. Keeps the test free of
// dnd-kit / lock / context dependencies BunkCard pulls in for real.
vi.mock('./BunkCard', () => ({
  default: ({ bunk, onSwapClick }: { bunk: BunkWithCampers; onSwapClick?: () => void }) => (
    <div data-testid={`bunk-card-${bunk.id}`}>
      <span>{bunk.name}</span>
      {onSwapClick && (
        <button onClick={onSwapClick} aria-label={`Swap bunk ${bunk.name}`}>
          Swap
        </button>
      )}
    </div>
  ),
}))

vi.mock('../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    pendingCampers: [],
    clearPendingCampers: () => {},
    addPendingCamper: () => {},
    removePendingCamper: () => {},
    getCamperLockState: () => 'none',
    getCamperLockGroup: () => null,
    getGroupMembers: () => [],
    scenarioId: null,
    sessionPbId: null,
    isDraftMode: false,
    isLockPanelOpen: false,
    setIsLockPanelOpen: () => {},
    selectedGroupId: null,
    setSelectedGroupId: () => {},
    groups: [],
    membersByGroup: new Map(),
  }),
}))

vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: mockHasPermission }),
}))

import BunkingBoardByArea from './BunkingBoardByArea'
import { BatchMoveError } from '../services/batchMove'

function makeBunk(overrides: Partial<Bunk> = {}): Bunk {
  return {
    id: 'bunk-1',
    cm_id: 1001,
    name: 'G-9',
    gender: 'F',
    is_active: true,
    sort_order: 0,
    year: 2026,
    created: '2026-01-01T00:00:00Z',
    updated: '2026-01-01T00:00:00Z',
    collectionId: 'bunks',
    collectionName: 'bunks',
    ...overrides,
  } as Bunk
}

function makeCamper(overrides: Partial<Camper> & { id: string }): Camper {
  const personCmId = parseInt(overrides.id.replace(/\D/g, ''), 10) || 9999
  return {
    name: 'Test Camper',
    age: 12,
    grade: 7,
    gender: 'F',
    session_cm_id: 1000001,
    person_cm_id: personCmId,
    created: '2026-01-01T00:00:00Z',
    updated: '2026-01-01T00:00:00Z',
    ...overrides,
  }
}

const bunkG9 = makeBunk({ id: 'g9', name: 'G-9', gender: 'F' })
const bunkG10b = makeBunk({ id: 'g10b', name: 'G-10b', gender: 'F' })
const bunks = [bunkG9, bunkG10b]
const c1 = makeCamper({ id: 'c1', assigned_bunk: 'g9' })
const c2 = makeCamper({ id: 'c2', assigned_bunk: 'g9' })
const c3 = makeCamper({ id: 'c3', assigned_bunk: 'g10b' })
const campers = [c1, c2, c3]

/** Swap G-9 (c1, c2) with G-10b (c3). */
function confirmSwap() {
  fireEvent.click(screen.getByRole('button', { name: 'Swap bunk G-9' }))
  fireEvent.click(screen.getByRole('radio', { name: /G-10b/ }))
  fireEvent.click(screen.getByRole('button', { name: /confirm swap/i }))
}

describe('BunkingBoardByArea — bunk swap', () => {
  const baseProps = {
    sessionId: 's1',
    sessionCmId: 1000001,
    bunks,
    campers,
    selectedArea: 'all' as const,
    onAreaChange: () => {},
    onCamperMove: vi.fn(),
    onCampersMove: vi.fn(),
  }

  beforeEach(() => {
    mockHasPermission.mockReturnValue(true)
    vi.restoreAllMocks()
  })

  it('opens the swap modal when a bunk Swap button is clicked', () => {
    render(<BunkingBoardByArea {...baseProps} />)
    fireEvent.click(screen.getByRole('button', { name: 'Swap bunk G-9' }))
    expect(screen.getByText(/Swap G-9 with/i)).toBeInTheDocument()
  })

  it('saves both rosters with one call when Confirm is clicked', async () => {
    const onCampersMove = vi.fn().mockResolvedValue(undefined)
    const onCamperMove = vi.fn()
    render(
      <BunkingBoardByArea
        {...baseProps}
        onCamperMove={onCamperMove}
        onCampersMove={onCampersMove}
      />
    )
    confirmSwap()

    await waitFor(() => {
      expect(onCampersMove).toHaveBeenCalledTimes(1)
    })
    expect(onCampersMove).toHaveBeenCalledWith([
      { camperId: 'c1', bunkId: 'g10b' },
      { camperId: 'c2', bunkId: 'g10b' },
      { camperId: 'c3', bunkId: 'g9' },
    ])
    expect(onCamperMove).not.toHaveBeenCalled()
  })

  it('closes the modal after a successful swap', async () => {
    const onCampersMove = vi.fn().mockResolvedValue(undefined)
    render(<BunkingBoardByArea {...baseProps} onCampersMove={onCampersMove} />)
    fireEvent.click(screen.getByRole('button', { name: 'Swap bunk G-9' }))
    fireEvent.click(screen.getByRole('radio', { name: /G-10b/ }))
    fireEvent.click(screen.getByRole('button', { name: /confirm swap/i }))
    await waitFor(() => {
      expect(screen.queryByText(/Swap G-9 with/i)).not.toBeInTheDocument()
    })
  })

  it('does not move anyone when the modal is cancelled', () => {
    const onCampersMove = vi.fn()
    render(<BunkingBoardByArea {...baseProps} onCampersMove={onCampersMove} />)
    fireEvent.click(screen.getByRole('button', { name: 'Swap bunk G-9' }))
    fireEvent.click(screen.getByRole('button', { name: /cancel/i }))
    expect(onCampersMove).not.toHaveBeenCalled()
    expect(screen.queryByText(/Swap G-9 with/i)).not.toBeInTheDocument()
  })

  it('hides the Swap button on every bunk when isProductionMode is true', () => {
    render(<BunkingBoardByArea {...baseProps} isProductionMode={true} />)
    expect(screen.queryByRole('button', { name: /Swap bunk/ })).not.toBeInTheDocument()
  })

  it('hides the Swap button when the user lacks BUNKING_MANAGE permission', () => {
    mockHasPermission.mockReturnValue(false)
    render(<BunkingBoardByArea {...baseProps} />)
    expect(screen.queryByRole('button', { name: /Swap bunk/ })).not.toBeInTheDocument()
  })

  it('says nobody was moved, in one toast, when the swap fails', async () => {
    const toastErrorSpy = vi.spyOn(toast, 'error').mockReturnValue('mock-id')
    const toastSuccessSpy = vi.spyOn(toast, 'success').mockReturnValue('mock-id')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const onCampersMove = vi.fn().mockRejectedValue(new Error('move failed'))
    render(<BunkingBoardByArea {...baseProps} onCampersMove={onCampersMove} />)
    confirmSwap()

    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledTimes(1)
    })
    expect(toastErrorSpy).toHaveBeenCalledWith('Bunk swap failed — nobody was moved')
    expect(toastSuccessSpy).not.toHaveBeenCalled()
  })

  it('gives the reason when the server refuses the swap', async () => {
    const toastErrorSpy = vi.spyOn(toast, 'error').mockReturnValue('mock-id')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const refusal = new BatchMoveError('G-10 is not set up for their session.', 409)
    const onCampersMove = vi.fn().mockRejectedValue(refusal)
    render(<BunkingBoardByArea {...baseProps} onCampersMove={onCampersMove} />)
    confirmSwap()

    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledTimes(1)
    })
    expect(toastErrorSpy).toHaveBeenCalledWith(
      'Bunk swap failed — nobody was moved. G-10 is not set up for their session.'
    )
  })

  it('does not claim nobody moved when the outcome is unknown', async () => {
    const toastErrorSpy = vi.spyOn(toast, 'error').mockReturnValue('mock-id')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const onCampersMove = vi.fn().mockRejectedValue(new BatchMoveError('timed out', 504))
    render(<BunkingBoardByArea {...baseProps} onCampersMove={onCampersMove} />)
    confirmSwap()

    await waitFor(() => {
      expect(toastErrorSpy).toHaveBeenCalledTimes(1)
    })
    expect(toastErrorSpy).toHaveBeenCalledWith(
      'Bunk swap: the save could not be confirmed. Check the board before trying again.'
    )
  })

  // Toast-aggregation tests (#1632) — multi-camper swap must show ONE
  // summary toast, not one-per-camper.
  it('shows exactly one success toast with the total count when a swap moves multiple campers (#1632)', async () => {
    // G-9 has c1 + c2 (2 campers), G-10b has c3 (1 camper) → 3 total moves
    const toastSuccessSpy = vi.spyOn(toast, 'success').mockReturnValue('mock-id')
    const onCampersMove = vi.fn().mockResolvedValue(undefined)
    render(<BunkingBoardByArea {...baseProps} onCampersMove={onCampersMove} />)

    fireEvent.click(screen.getByRole('button', { name: 'Swap bunk G-9' }))
    fireEvent.click(screen.getByRole('radio', { name: /G-10b/ }))
    fireEvent.click(screen.getByRole('button', { name: /confirm swap/i }))

    await waitFor(() => {
      expect(toastSuccessSpy).toHaveBeenCalled()
    })

    // Must be exactly ONE toast call (not 3)
    expect(toastSuccessSpy).toHaveBeenCalledTimes(1)
    // The message must include the count
    expect(toastSuccessSpy).toHaveBeenCalledWith(expect.stringMatching(/3/))
  })

  it('shows one toast for a single-camper swap (#1632)', async () => {
    // G-10b has only c3 (1 camper), G-9 has c1 + c2. Test from G-10b side:
    // Build scenario where only one side is populated to exercise count=1.
    const bunkSolo = makeBunk({ id: 'solo', name: 'G-11', gender: 'F' })
    const bunkEmpty = makeBunk({ id: 'empty', name: 'G-12', gender: 'F' })
    const cSolo = makeCamper({ id: 'cSolo', assigned_bunk: 'solo' })
    const singleProps = {
      ...baseProps,
      bunks: [bunkSolo, bunkEmpty],
      campers: [cSolo],
    }

    const toastSuccessSpy = vi.spyOn(toast, 'success').mockReturnValue('mock-id')
    const onCampersMove = vi.fn().mockResolvedValue(undefined)
    render(<BunkingBoardByArea {...singleProps} onCampersMove={onCampersMove} />)

    fireEvent.click(screen.getByRole('button', { name: 'Swap bunk G-11' }))
    fireEvent.click(screen.getByRole('radio', { name: /G-12/ }))
    fireEvent.click(screen.getByRole('button', { name: /confirm swap/i }))

    await waitFor(() => {
      expect(toastSuccessSpy).toHaveBeenCalled()
    })

    expect(toastSuccessSpy).toHaveBeenCalledTimes(1)
    expect(toastSuccessSpy).toHaveBeenCalledWith(expect.stringMatching(/1/))
  })
})
