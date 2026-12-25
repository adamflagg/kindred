/** Every way to add a camper to a friend group ends in addCamperToGroup, so it is what refuses a group no cabin can hold. */
import { renderHook } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { Camper } from '../types/app-types'

const GROUP = { id: 'g1', name: 'Birdsong, Voss', color: '#ec4899' }
const SESSION = { id: 's2', cm_id: 1002, name: 'Session 2', session_type: 'main' }
const ALL_GENDER = { id: 's9', cm_id: 1009, name: 'All-Gender Cabin', session_type: 'ag' }

/** What the board has loaded, and what is saved. */
const read = vi.hoisted(() => ({ members: [] as unknown[] }))
const getFullList = vi.hoisted(() => vi.fn())
const create = vi.hoisted(() => vi.fn())
const checkConflict = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }))

vi.mock('@tanstack/react-query', () => ({
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => ({
    data: queryKey[0] === 'locked-group-members' ? read.members : [GROUP],
    isLoading: false,
  }),
  useQueryClient: () => ({ invalidateQueries: () => Promise.resolve() }),
}))
vi.mock('../lib/pocketbase', () => ({
  pb: {
    filter: (text: string, values: object) => `${text} ${JSON.stringify(values)}`,
    collection: () => ({ create, getFullList }),
    authStore: { record: null },
  },
}))
vi.mock('../kit/toast', () => ({ toast }))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../hooks/useScenario', () => ({
  useScenario: () => ({ currentScenario: { id: 'scn-1' }, isProductionMode: false }),
}))
vi.mock('../hooks/useGroupConflictConfirm', () => ({
  useGroupConflictConfirm: () => ({ dialogState: { isOpen: false }, checkConflict }),
}))

const { LockGroupProvider, useLockGroupContext } = await import('./LockGroupContext')

const member = (gender: string, session = SESSION) => ({
  id: `m-${gender}`,
  group: 'g1',
  expand: {
    attendee: { person_id: 101, expand: { person: { id: 'p1', cm_id: 101, gender }, session } },
  },
})
const camper = (name: string, gender: string, session = SESSION) =>
  ({
    id: name,
    attendee_id: `att-${name}`,
    person_cm_id: 202,
    name,
    gender,
    session_cm_id: session.cm_id,
    expand: { session },
  }) as unknown as Camper

function add(joining: Camper) {
  const { result } = renderHook(() => useLockGroupContext(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <LockGroupProvider>{children}</LockGroupProvider>
    ),
  })
  return result.current.addCamperToGroup(joining, 'g1')
}

beforeEach(() => {
  vi.clearAllMocks()
  create.mockResolvedValue({ id: 'new' })
  getFullList.mockImplementation(() => Promise.resolve(read.members))
})

it('refuses a boy for a group of girls, and says why', async () => {
  read.members = [member('F')]

  expect(await add(camper('Tariq Castellanos', 'M'))).toBe(false)
  expect(create).not.toHaveBeenCalled()
  expect(toast.error).toHaveBeenCalledWith(
    "Can't add Tariq Castellanos to Birdsong, Voss. Cross-gender: Cannot group M and F campers together"
  )
})

it('refuses a boy for a group of girls the board has not loaded yet', async () => {
  read.members = []
  getFullList.mockResolvedValue([member('F')])

  expect(await add(camper('Tariq Castellanos', 'M'))).toBe(false)
  expect(getFullList).toHaveBeenCalledWith(
    expect.objectContaining({ filter: 'group = {:group} {"group":"g1"}' })
  )
  expect(create).not.toHaveBeenCalled()
})

it('adds nobody when who is in the group cannot be read', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  read.members = []
  getFullList.mockRejectedValue(new Error('down'))

  expect(await add(camper('Tariq Castellanos', 'M'))).toBe(false)
  expect(create).not.toHaveBeenCalled()
  expect(toast.error).toHaveBeenCalledWith('Failed to add camper to group')
})

it("refuses a camper from another session's cabins", async () => {
  read.members = [member('F')]

  expect(await add(camper('Greta Nakagawa', 'F', ALL_GENDER))).toBe(false)
  expect(create).not.toHaveBeenCalled()
})

it.each([
  ['a girl for a group of girls', member('F'), camper('Greta Nakagawa', 'F')],
  ['a non-binary camper for a group of girls', member('F'), camper('Shiloh Achterberg', 'NB')],
  [
    'a boy for a girl in an all-gender session',
    member('F', ALL_GENDER),
    camper('Tariq Castellanos', 'M', ALL_GENDER),
  ],
])('adds %s', async (_case, present, joining) => {
  read.members = [present]

  expect(await add(joining)).toBe(true)
  expect(create).toHaveBeenCalledWith(
    expect.objectContaining({ group: 'g1', attendee: joining.attendee_id })
  )
})
