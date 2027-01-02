/**
 * A friend group save that ends after staff opened another plan or session: the one it was made in is read again, and
 * the group open in the new one stays open. Fictional data throughout.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { everyReadIn } from '../test/everyReadIn'

const GROUP = { id: 'group-1', name: 'Birdsong, Voss', color: '#ec4899' }
const MEMBERS = [{ id: 'member-1', group: 'group-1', attendee: 'att-1' }]

/** The one save on its way: it answers when `finish` is called. */
const save = vi.hoisted(() => ({ sent: vi.fn(), finish: () => {} }))
const year = vi.hoisted(() => ({ now: 2026 }))
const onItsWay = vi.hoisted(() => () => {
  save.sent()
  return new Promise<boolean>((resolve) => {
    save.finish = () => {
      resolve(true)
    }
  })
})

vi.mock('../lib/pocketbase', () => ({
  pb: {
    filter: (text: string) => text,
    collection: (name: string) => ({
      getList: () => Promise.resolve({ items: name === 'locked_groups' ? [GROUP] : MEMBERS }),
      update: onItsWay,
      delete: onItsWay,
    }),
  },
}))
vi.mock('../kit/toast', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('../kit/confirm', () => ({ askConfirm: () => Promise.resolve(true) }))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => year.now }))
vi.mock('../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    groups: [],
    membersByGroup: {},
    selectedGroupId: null,
    isActionBarVisible: false,
    getCamperLockGroup: () => null,
    addCamperToGroup: vi.fn(),
  }),
}))

const { default: LockGroupPanel } = await import('./LockGroupPanel')

const HERE = { plan: 'scn-1', session: 'sess-1', season: 2026 }
type Board = typeof HERE
const OTHERS: Array<[string, Board]> = [
  ['plan', { ...HERE, plan: 'scn-2' }],
  ['session', { ...HERE, plan: 'scn-2', session: 'sess-2' }],
]

let refreshed: unknown[][]
/** The first board, with its groups and then their members read and drawn. Gives back what opens another one. */
async function show(ui: (board: Board) => ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.spyOn(client, 'invalidateQueries').mockImplementation((filters) => {
    refreshed.push([...(filters?.queryKey ?? [])])
    return Promise.resolve()
  })
  const page = (board: Board) => (
    <QueryClientProvider client={client}>{ui(board)}</QueryClientProvider>
  )
  year.now = HERE.season
  const { rerender } = render(page(HERE))
  await everyReadIn(client)
  return (board: Board) => {
    year.now = board.season
    rerender(page(board))
  }
}

beforeEach(() => {
  save.sent.mockClear()
  refreshed = []
})

const SAVES: Array<[string, () => void, string[]]> = [
  [
    'a new colour',
    () => fireEvent.click(screen.getByTitle('#ef4444')),
    ['locked-groups', 'locked-groups-panel'],
  ],
  [
    'a delete',
    () => fireEvent.click(screen.getByRole('button', { name: 'Delete group' })),
    ['locked-group-members', 'locked-group-members-panel', 'locked-groups', 'locked-groups-panel'],
  ],
  [
    'a camper taken out',
    () => fireEvent.click(screen.getByTitle('Remove from group')),
    ['locked-group-members', 'locked-group-members-panel'],
  ],
]
const CASES = SAVES.flatMap(([what, press, reads]) =>
  OTHERS.map(([other, next]) => ({ what, press, reads, other, next }))
)

describe('the Friend Groups panel', () => {
  const onGroupSelect = vi.fn()
  const panel = (selected: (board: Board) => string) => (board: Board) => (
    <LockGroupPanel
      isOpen
      onClose={() => {}}
      sessionPbId={board.session}
      scenarioId={board.plan}
      selectedGroupId={selected(board)}
      onGroupSelect={onGroupSelect}
    />
  )
  beforeEach(() => onGroupSelect.mockClear())

  it.each(CASES)(
    '$what: reads its own board again when another $other is open by then',
    async ({ press, reads, next }) => {
      const open = await show(panel(() => GROUP.id))
      press()
      await waitFor(() => expect(save.sent).toHaveBeenCalledTimes(1))
      open(next)
      await act(async () => save.finish())

      await waitFor(() => expect(refreshed.map(([read]) => read).toSorted()).toEqual(reads))
      expect(refreshed.map(([, plan, session]) => [plan, session])).toEqual(
        reads.map(() => [HERE.plan, HERE.session])
      )
    }
  )

  it('a new colour: reads its own season again when another one is open by then', async () => {
    const open = await show(panel(() => GROUP.id))
    SAVES[0]?.[1]()
    await waitFor(() => expect(save.sent).toHaveBeenCalledTimes(1))
    open({ ...HERE, season: 2025 })
    await act(async () => save.finish())

    await waitFor(() => expect(refreshed).toHaveLength(2))
    expect(refreshed.map((key) => key.at(-1))).toEqual([2026, 2026])
  })

  it('a delete leaves the group open that staff picked since', async () => {
    const open = await show(panel((board) => (board.plan === HERE.plan ? GROUP.id : 'group-9')))
    SAVES[1]?.[1]()
    await waitFor(() => expect(save.sent).toHaveBeenCalledTimes(1))
    open({ ...HERE, plan: 'scn-2' })
    await act(async () => save.finish())

    await waitFor(() => expect(refreshed).toHaveLength(4))
    expect(onGroupSelect).not.toHaveBeenCalled()
  })
})
