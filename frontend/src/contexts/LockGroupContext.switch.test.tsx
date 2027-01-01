/**
 * A friend group save that ends after staff opened another plan: the campers picked there stay picked, and a question
 * it asks goes with its own plan. Fictional data throughout.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Camper } from '../types/app-types'

/** The one call on its way: it answers when `finish` is called. */
const save = vi.hoisted(() => ({ sent: vi.fn(), finish: () => {} }))
const onItsWay = vi.hoisted(() => (answer: unknown) => () => {
  save.sent()
  return new Promise<unknown>((resolve) => {
    save.finish = () => resolve(answer)
  })
})
const plan = vi.hoisted(() => ({ now: 'scn-1' }))
const pbCalls = vi.hoisted(() => ({
  /** Who is in the groups of plan 1. */
  members: [] as unknown[],
  /** The groups a camper is in already, asked before an add. */
  othersOf: (): Promise<unknown> => Promise.resolve([]),
  create: vi.fn((): Promise<unknown> => Promise.resolve({})),
}))

const GROUPS = [
  { id: 'group-1', name: 'Birdsong, Voss', color: '#ec4899' },
  { id: 'group-2', name: 'Nakagawa', color: '#ef4444' },
]

vi.mock('../lib/pocketbase', () => ({
  pb: {
    filter: (text: string) => text,
    authStore: { record: null },
    collection: (name: string) => ({
      getList: () =>
        Promise.resolve({
          items: plan.now === 'scn-1' ? (name === 'locked_groups' ? GROUPS : pbCalls.members) : [],
        }),
      getFullList: ({ filter }: { filter: string }) =>
        filter.startsWith('attendee') ? pbCalls.othersOf() : Promise.resolve([]),
      create: pbCalls.create,
    }),
    createBatch: () => ({
      collection: () => ({ create: () => {} }),
      send: onItsWay([]),
    }),
  },
  getCurrentUserEmail: () => 'test@example.com',
}))
vi.mock('../kit/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../hooks/useScenario', () => ({
  useScenario: () => ({ currentScenario: { id: plan.now }, isProductionMode: false }),
}))

const { LockGroupProvider, useLockGroupContext } = await import('./LockGroupContext')
const { default: LockGroupActionBar } = await import('../components/LockGroupActionBar')

const camper = (id: number, name: string) =>
  ({
    id: `c${String(id)}`,
    attendee_id: `att-${String(id)}`,
    person_cm_id: id,
    name,
    last_name: name.split(' ')[1],
    gender: 'F',
  }) as unknown as Camper
const PILAR = camper(101, 'Pilar Birdsong')
const QUIANA = camper(102, 'Quiana Voss')
const GRETA = camper(103, 'Greta Nakagawa')

let board: ReturnType<typeof useLockGroupContext>
/** The summer board's own way of showing the bar: only while campers are picked. */
function Board() {
  board = useLockGroupContext()
  if (board.pendingCampers.length === 0 || !board.scenarioId || !board.sessionPbId) return null
  return (
    <LockGroupActionBar
      pendingCampers={board.pendingCampers}
      sessionPbId={board.sessionPbId}
      scenarioId={board.scenarioId}
      year={2026}
      onClearPending={board.clearPendingCampers}
      onGroupCreated={() => {}}
    />
  )
}

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // New every time: the same element again would render nothing.
  const page = () => (
    <QueryClientProvider client={client}>
      <LockGroupProvider>
        <Board />
      </LockGroupProvider>
    </QueryClientProvider>
  )
  const { rerender } = render(page())
  act(() => board.setSessionPbId('sess-1'))
  return (next: string) => {
    plan.now = next
    rerender(page())
  }
}
const pick = (...campers: Camper[]) => act(() => campers.forEach((c) => board.addPendingCamper(c)))
const picked = () => board.pendingCampers.map((c) => c.name)
const press = async (name: string | RegExp) =>
  fireEvent.click(await screen.findByRole('button', { name }))

beforeEach(() => {
  vi.clearAllMocks()
  plan.now = 'scn-1'
  pbCalls.members = []
  pbCalls.othersOf = () => Promise.resolve([])
  pbCalls.create.mockImplementation(() => Promise.resolve({}))
})

/** Where staff are by the time the save ends, and the plans they opened on the way. */
const SWITCHES: Array<[string, string[]]> = [
  ['another plan', ['scn-2']],
  ['the same plan again, after another one', ['scn-2', 'scn-1']],
]

describe.each(SWITCHES)('open by then: %s', (_where, plans) => {
  it('Create Group leaves the campers picked there', async () => {
    const open = show()
    pick(PILAR, QUIANA)
    await press('Create Group')
    await waitFor(() => expect(save.sent).toHaveBeenCalledTimes(1))

    plans.forEach(open)
    pick(GRETA)
    await act(async () => save.finish())

    expect(picked()).toEqual(['Greta Nakagawa'])
  })

  it('Add to group leaves the campers picked there', async () => {
    pbCalls.create.mockImplementation(onItsWay({}))
    const open = show()
    await waitFor(() => expect(board.groups).toHaveLength(2))
    act(() => board.setSelectedGroupId('group-1'))
    pick(PILAR)
    await press(/Add to Group/i)
    await waitFor(() => expect(save.sent).toHaveBeenCalledTimes(1))

    plans.forEach(open)
    pick(GRETA)
    await act(async () => save.finish())

    expect(picked()).toEqual(['Greta Nakagawa'])
  })
})

it('a camper added to a group stays picked in another plan, where she is in none', async () => {
  pbCalls.create.mockImplementation(onItsWay({}))
  const open = show()
  pick(PILAR)
  act(() => void board.addCamperToGroup(PILAR, 'group-1'))
  await waitFor(() => expect(save.sent).toHaveBeenCalledTimes(1))

  open('scn-2')
  pick(PILAR)
  await act(async () => save.finish())

  expect(picked()).toEqual(['Pilar Birdsong'])
})

it('Create Group still clears its own campers when its plan stays open', async () => {
  show()
  pick(PILAR, QUIANA)
  await press('Create Group')
  await waitFor(() => expect(save.sent).toHaveBeenCalledTimes(1))
  await act(async () => save.finish())

  expect(picked()).toEqual([])
})

describe('the question about a camper who is in another group', () => {
  const question = () => screen.queryByRole('dialog')
  const inGroup2 = [{ id: 'm1', attendee: 'att-101', group: 'group-2' }]

  /** Pilar, in group 2 already, is added to group 1. */
  async function addPilar() {
    pbCalls.members = [
      {
        ...inGroup2[0],
        expand: {
          attendee: {
            person_id: 101,
            expand: { person: { cm_id: 101, gender: 'F' }, session: { session_type: 'main' } },
          },
        },
      },
    ]
    const open = show()
    await waitFor(() => expect(board.getCamperLockGroup(101)?.id).toBe('group-2'))
    let added: Promise<boolean> = Promise.resolve(true)
    act(() => {
      added = board.addCamperToGroup(PILAR, 'group-1')
    })
    return { open, added }
  }

  it('closes when another plan is opened, and nobody is added', async () => {
    pbCalls.othersOf = () => Promise.resolve(inGroup2)
    const { open, added } = await addPilar()
    await waitFor(() => expect(question()).toBeInTheDocument())

    open('scn-2')
    await waitFor(() => expect(question()).not.toBeInTheDocument())
    expect(await added).toBe(false)
    expect(pbCalls.create).not.toHaveBeenCalled()
  })

  it('is not asked on a plan opened before it was ready', async () => {
    pbCalls.othersOf = onItsWay(inGroup2) as () => Promise<unknown>
    const { open, added } = await addPilar()
    await waitFor(() => expect(save.sent).toHaveBeenCalledTimes(1))

    open('scn-2')
    await act(async () => save.finish())

    expect(question()).not.toBeInTheDocument()
    expect(await added).toBe(false)
    expect(pbCalls.create).not.toHaveBeenCalled()
  })
})
