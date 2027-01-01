/**
 * Dragging a lock group saves every member in ONE call (kindred#2865): one request per camper meant a failure
 * partway split the group across cabins. A single camper's drag keeps its own path.
 */
import { act, render, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from 'react-hot-toast'

import type { Bunk, Camper } from '../types/app-types'

vi.mock('./FloatingUnassignedBadge', () => ({ default: () => null }))
vi.mock('./CamperDetailsPanel', () => ({ default: () => null }))
vi.mock('./BunkSocialGraphModal', () => ({ default: () => null }))
vi.mock('./LockGroupActionBar', () => ({ default: () => null }))
vi.mock('./LockGroupPanel', () => ({ default: () => null }))
vi.mock('./LockGroupsHub', () => ({ default: () => null }))
vi.mock('./BunkCard', () => ({ default: () => null }))

// Emma (1), Olivia (2) and Riley (3) are locked together; Samuel (4) is on his own.
const GROUP = [1, 2, 3]
vi.mock('../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    pendingCampers: [],
    clearPendingCampers: () => {},
    addPendingCamper: () => {},
    removePendingCamper: () => {},
    getCamperLockState: (cmId: number) => (GROUP.includes(cmId) ? 'locked' : 'none'),
    getCamperLockGroup: (cmId: number) => (GROUP.includes(cmId) ? { id: 'group-1' } : null),
    getGroupMembers: () => GROUP,
    scenarioId: null,
    sessionPbId: null,
    isDraftMode: true,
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
  usePermissions: () => ({ hasPermission: () => true }),
}))

let dragEnd: (event: unknown) => Promise<void>
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>()
  return {
    ...actual,
    DndContext: ({
      children,
      onDragEnd,
    }: {
      children: React.ReactNode
      onDragEnd: (event: unknown) => Promise<void>
    }) => {
      dragEnd = onDragEnd
      return <>{children}</>
    },
  }
})

import BunkingBoardByArea from './BunkingBoardByArea'
import { BatchMoveError } from '../services/batchMove'

const bunks = [
  { id: 'g9', cm_id: 9, name: 'G-9', gender: 'F' },
  { id: 'g10', cm_id: 10, name: 'G-10', gender: 'F' },
] as unknown as Bunk[]

const campers = [
  { id: '1:1000001', person_cm_id: 1, name: 'Emma Johnson' },
  { id: '2:1000001', person_cm_id: 2, name: 'Olivia Chen' },
  { id: '3:1000002', person_cm_id: 3, name: 'Riley Sam' },
  { id: '4:1000001', person_cm_id: 4, name: 'Samuel Johnson' },
].map((c) => ({ ...c, gender: 'F', grade: 6, assigned_bunk: 'g9' })) as unknown as Camper[]

const onCamperMove = vi.fn()
const onCampersMove = vi.fn()

async function drag(camperId: string, target: string) {
  render(
    <BunkingBoardByArea
      sessionId="s1"
      sessionCmId={1000001}
      bunks={bunks}
      campers={campers}
      selectedArea="all"
      onAreaChange={() => {}}
      onCamperMove={onCamperMove}
      onCampersMove={onCampersMove}
    />
  )
  await act(() => dragEnd({ active: { id: camperId }, over: { id: target } }))
}

describe('BunkingBoardByArea — dragging a lock group', () => {
  let success: ReturnType<typeof vi.spyOn>
  let error: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    vi.restoreAllMocks()
    onCamperMove.mockReset().mockResolvedValue(undefined)
    onCampersMove.mockReset().mockResolvedValue(undefined)
    success = vi.spyOn(toast, 'success').mockReturnValue('mock-id')
    error = vi.spyOn(toast, 'error').mockReturnValue('mock-id')
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('saves the whole group with one call and one toast', async () => {
    await drag('1:1000001', 'bunk-g10')

    expect(onCampersMove).toHaveBeenCalledTimes(1)
    expect(onCampersMove).toHaveBeenCalledWith([
      { camperId: '1:1000001', bunkId: 'g10' },
      { camperId: '2:1000001', bunkId: 'g10' },
      { camperId: '3:1000002', bunkId: 'g10' },
    ])
    expect(onCamperMove).not.toHaveBeenCalled()
    expect(success).toHaveBeenCalledTimes(1)
    expect(success).toHaveBeenCalledWith('3 campers moved')
  })

  it('unassigns the whole group with one call', async () => {
    await drag('1:1000001', 'unassigned')

    expect(onCampersMove).toHaveBeenCalledTimes(1)
    expect(onCampersMove.mock.calls[0]?.[0]).toEqual(
      ['1:1000001', '2:1000001', '3:1000002'].map((camperId) => ({ camperId, bunkId: null }))
    )
  })

  it('shows one error toast, saying nobody was moved and why, when the group fails', async () => {
    onCampersMove.mockRejectedValue(
      new BatchMoveError('Someone else changed this at the same time.', 409)
    )
    await drag('1:1000001', 'bunk-g10')

    await waitFor(() => expect(error).toHaveBeenCalledTimes(1))
    expect(error).toHaveBeenCalledWith(
      'Group move failed — nobody was moved. Someone else changed this at the same time.'
    )
    expect(success).not.toHaveBeenCalled()
  })

  it('keeps the single path for a camper on their own', async () => {
    await drag('4:1000001', 'bunk-g10')

    expect(onCamperMove).toHaveBeenCalledTimes(1)
    expect(onCamperMove.mock.calls[0]?.slice(0, 2)).toEqual(['4:1000001', 'g10'])
    expect(onCampersMove).not.toHaveBeenCalled()
  })
})
