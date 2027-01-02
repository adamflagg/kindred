/**
 * What a move on the board says and how many a cabin takes, with the real move hook behind the board: one action gets
 * one answer, a refusal carries the server's reason, and the limit counts everyone who is coming.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { pb } from '../lib/pocketbase'
import type { Bunk, BunkWithCampers, Camper } from '../types/app-types'

vi.mock('./FloatingUnassignedBadge', () => ({ default: () => null }))
vi.mock('./CamperDetailsPanel', () => ({ default: () => null }))
vi.mock('./BunkSocialGraphModal', () => ({ default: () => null }))
vi.mock('./LockGroupActionBar', () => ({ default: () => null }))
vi.mock('./LockGroupPanel', () => ({ default: () => null }))
vi.mock('./LockGroupsHub', () => ({ default: () => null }))
vi.mock('./BunkCard', () => ({
  default: ({
    bunk,
    onCamperUnassign,
  }: {
    bunk: BunkWithCampers
    onCamperUnassign: (camper: Camper) => void
  }) =>
    bunk.campers.map((camper) => (
      <button key={camper.id} onClick={() => onCamperUnassign(camper)}>
        Unassign {camper.name}
      </button>
    )),
}))

/** Everything the board said, in order. */
let said: string[] = []
vi.mock('react-hot-toast', () => {
  const say = (kind: string) => (message: unknown) => {
    said.push(`${kind}: ${String(message)}`)
    return 'id'
  }
  const toast = Object.assign(say('note'), { success: say('success'), error: say('error') })
  return { default: toast, toast }
})

let group: number[] = []
vi.mock('../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    pendingCampers: [],
    clearPendingCampers: () => {},
    addPendingCamper: () => {},
    removePendingCamper: () => {},
    getCamperLockState: (cmId: number) => (group.includes(cmId) ? 'locked' : 'none'),
    getCamperLockGroup: (cmId: number) => (group.includes(cmId) ? { id: 'group-1' } : null),
    getGroupMembers: () => group,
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

let dragStart: (event: unknown) => void
let dragEnd: (event: unknown) => Promise<void>
vi.mock('@dnd-kit/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@dnd-kit/core')>()
  return {
    ...actual,
    DndContext: ({
      children,
      onDragStart,
      onDragEnd,
    }: {
      children: React.ReactNode
      onDragStart: (event: unknown) => void
      onDragEnd: (event: unknown) => Promise<void>
    }) => {
      dragStart = onDragStart
      dragEnd = onDragEnd
      return <>{children}</>
    },
    DragOverlay: ({ children }: { children: React.ReactNode }) => (
      <div data-testid="drag-picture">{children}</div>
    ),
  }
})

import { useCamperMovement } from '../hooks/session/useCamperMovement'
import BunkingBoardByArea from './BunkingBoardByArea'

const MAIN = 1000001
const AG = 1000002

const bunks = [
  { id: 'g9', cm_id: 9, name: 'G-9', gender: 'F' },
  { id: 'g10', cm_id: 10, name: 'G-10', gender: 'F' },
  { id: 'ag8', cm_id: 8, name: 'AG-8', gender: 'Mixed' },
] as unknown as Bunk[]

const camper = (cmId: number, cabin: string | undefined, session = MAIN, name = `Camper ${cmId}`) =>
  ({
    id: `${cmId}:${session}`,
    person_cm_id: cmId,
    session_cm_id: session,
    name,
    gender: 'F',
    grade: 6,
    assigned_bunk: cabin,
    expand: { session: { session_type: session === AG ? 'ag' : 'main' } },
  }) as unknown as Camper

/** Pilar (1), Quiana (2) and Bianca (3) in G-9, and `count` others in G-10. */
const withOthers = (count: number) => [
  camper(1, 'g9', MAIN, 'Pilar Birdsong'),
  camper(2, 'g9', MAIN, 'Quiana Voss'),
  camper(3, 'g9', MAIN, 'Bianca Quesada'),
  ...Array.from({ length: count }, (_, i) => camper(100 + i, 'g10')),
]

const fetchWithAuth = vi.fn()
const answer = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function Board({ campers }: { campers: Camper[] }) {
  const { moveCamper, moveCampers } = useCamperMovement({
    selectedSession: String(MAIN),
    currentYear: 2026,
    currentScenario: { id: 'scn1' },
    fetchWithAuth,
  })
  return (
    <BunkingBoardByArea
      sessionId="s1"
      sessionCmId={MAIN}
      bunks={bunks}
      campers={campers}
      selectedArea="all"
      onAreaChange={() => {}}
      onCamperMove={moveCamper}
      onCampersMove={moveCampers}
    />
  )
}

const show = (campers: Camper[]) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { mutations: { retry: false } } })}
    >
      <Board campers={campers} />
    </QueryClientProvider>
  )

const drag = (camperId: string, target: string) =>
  act(() => dragEnd({ active: { id: camperId }, over: { id: target } }))

const sent = () =>
  fetchWithAuth.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string))

beforeEach(() => {
  vi.restoreAllMocks()
  group = []
  said = []
  fetchWithAuth
    .mockReset()
    .mockImplementation(() => Promise.resolve(answer(200, { changed: true })))
  vi.spyOn(pb, 'collection').mockReturnValue({
    getOne: (id: string) => Promise.resolve({ id, cm_id: bunks.find((b) => b.id === id)?.cm_id }),
  } as never)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('one move, one message', () => {
  it('unassigning from the card', async () => {
    show(withOthers(0))
    fireEvent.click(screen.getByText('Unassign Pilar Birdsong'))
    await vi.waitFor(() => expect(said).not.toEqual([]))
    expect(said).toEqual(['success: Unassigned Pilar Birdsong'])
  })

  it('unassigning from the card, when it fails', async () => {
    fetchWithAuth.mockResolvedValue(answer(502, { detail: 'Upstream service error' }))
    show(withOthers(0))
    fireEvent.click(screen.getByText('Unassign Pilar Birdsong'))
    await vi.waitFor(() => expect(said).not.toEqual([]))
    expect(said).toEqual(['error: Failed to unassign camper'])
  })

  it('a drag that saves', async () => {
    show(withOthers(0))
    await drag(`1:${MAIN}`, 'bunk-g10')
    expect(said).toEqual(['success: Camper moved successfully'])
  })

  it('a refused drag, with the reason', async () => {
    fetchWithAuth.mockResolvedValue(
      answer(409, { detail: 'G-10 is not set up for their session.' })
    )
    show(withOthers(0))
    await drag(`1:${MAIN}`, 'bunk-g10')
    expect(said).toEqual(['error: Failed to move camper. G-10 is not set up for their session.'])
  })

  it.each([
    [404, 'Bunk with cm_id 10 not found for year 2026'],
    [400, 'Invalid request'],
  ])('a %i, whose text is not for staff', async (status, detail) => {
    fetchWithAuth.mockResolvedValue(answer(status, { detail }))
    show(withOthers(0))
    await drag(`1:${MAIN}`, 'bunk-g10')
    expect(said).toEqual(['error: Failed to move camper'])
  })

  it('a move on a session that was cancelled meanwhile, with the reason alone', async () => {
    const sentence = "This session was cancelled, so its board can't be changed."
    fetchWithAuth.mockImplementation(() => Promise.resolve(answer(404, { detail: sentence })))
    show(withOthers(0))
    await drag(`1:${MAIN}`, 'bunk-g10')
    fireEvent.click(screen.getByText('Unassign Pilar Birdsong'))
    await vi.waitFor(() => expect(said).toHaveLength(2))
    expect(said).toEqual([`error: ${sentence}`, `error: ${sentence}`])
  })

  it('a group move on one too', async () => {
    const sentence = "This session was cancelled, so its board can't be changed."
    group = [1, 2, 3]
    fetchWithAuth.mockResolvedValue(answer(404, { detail: sentence }))
    show(withOthers(0))
    await drag(`1:${MAIN}`, 'bunk-g10')
    expect(said).toEqual(['note: Moving 3 campers as a group', `error: ${sentence}`])
  })

  it('claims no move when the server changed nothing', async () => {
    fetchWithAuth.mockImplementation(() => Promise.resolve(answer(200, { changed: false })))
    show(withOthers(0))
    await drag(`1:${MAIN}`, 'unassigned')
    fireEvent.click(screen.getByText('Unassign Pilar Birdsong'))
    await vi.waitFor(() => expect(fetchWithAuth).toHaveBeenCalledTimes(2))
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
    expect(said).toEqual([])
  })

  it('does nothing with a card that left the board during the drag', async () => {
    show(withOthers(0))
    await drag(`50:${MAIN}`, 'bunk-g10')
    expect(fetchWithAuth).not.toHaveBeenCalled()
    expect(said).toEqual([])
  })

  it('claims no group move when the server changed nothing', async () => {
    group = [1, 2, 3]
    fetchWithAuth.mockResolvedValue(answer(200, { changed: false }))
    show(withOthers(0))
    await drag(`1:${MAIN}`, 'unassigned')
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
    expect(said).toEqual(['note: Moving 3 campers as a group'])
  })

  it('a refused group, with the reason', async () => {
    group = [1, 2, 3]
    fetchWithAuth.mockResolvedValue(
      answer(409, { detail: 'G-10 is not set up for their session.' })
    )
    show(withOthers(0))
    await drag(`1:${MAIN}`, 'bunk-g10')
    expect(said).toEqual([
      'note: Moving 3 campers as a group',
      'error: Group move failed — nobody was moved. G-10 is not set up for their session.',
    ])
  })
})

describe('the limit counts everyone who is coming', () => {
  const WARNING = 'note: ⚠️ Warning: Bunk will exceed standard capacity (12 campers)'

  it('refuses a group that would pass the maximum, before saying it moves', async () => {
    group = [1, 2, 3]
    show(withOthers(13))
    await drag(`1:${MAIN}`, 'bunk-g10')
    expect(fetchWithAuth).not.toHaveBeenCalled()
    expect(said).toEqual([
      'error: Moving this group would put 16 campers in G-10. The maximum is 14.',
    ])
  })

  it('warns when a group passes the standard from below it', async () => {
    group = [1, 2, 3]
    show(withOthers(10))
    await drag(`1:${MAIN}`, 'bunk-g10')
    expect(said).toEqual([WARNING, 'note: Moving 3 campers as a group', 'success: 3 campers moved'])
  })

  it('says nothing when a group just fills the cabin', async () => {
    group = [1, 2, 3]
    show(withOthers(9))
    await drag(`1:${MAIN}`, 'bunk-g10')
    expect(said).toEqual(['note: Moving 3 campers as a group', 'success: 3 campers moved'])
  })

  it('leaves out the members already in the cabin', async () => {
    group = [1, 100, 101]
    show(withOthers(13))
    await drag(`1:${MAIN}`, 'bunk-g10')
    expect(said).toContain('success: 3 campers moved')
  })

  it('counts a camper with two cards once, and moves the card that was dragged', async () => {
    group = [1, 2]
    show([
      camper(1, undefined),
      camper(2, undefined),
      camper(1, undefined, AG),
      camper(2, undefined, AG),
      ...Array.from({ length: 12 }, (_, i) => camper(100 + i, 'ag8', AG)),
    ])
    await drag(`1:${AG}`, 'bunk-ag8')
    expect(sent()).toEqual([
      {
        session_cm_id: MAIN,
        year: 2026,
        moves: [
          { person_id: 1, bunk_id: 8, session_cm_id: AG },
          { person_id: 2, bunk_id: 8, session_cm_id: AG },
        ],
      },
    ])
    expect(said).toContain('success: 2 campers moved')
  })

  it('shows as many in the drag picture as will move', () => {
    group = [1, 2]
    show([camper(1, 'g9'), camper(2, 'g9'), camper(1, undefined, AG), camper(2, undefined, AG)])
    act(() => dragStart({ active: { id: `1:${MAIN}` } }))
    const picture = screen.getByTestId('drag-picture')
    expect(within(picture).getAllByText(/^Camper /)).toHaveLength(2)
    expect(within(picture).getByText('2')).toBeTruthy()
  })

  it('treats one camper as before: a warning on 13, refused on 14', async () => {
    const { unmount } = show(withOthers(13))
    await drag(`1:${MAIN}`, 'bunk-g10')
    expect(said).toEqual([WARNING, 'success: Camper moved successfully'])
    unmount()

    said = []
    show(withOthers(14))
    await drag(`1:${MAIN}`, 'bunk-g10')
    expect(said).toEqual(['error: Target bunk has reached maximum capacity (14 campers)'])
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
  })
})
