/**
 * A friend group is saved whole or not at all: the solver obeys a short one. Any save that fails says so, and the
 * screen then shows what is really there.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'
import type { Camper } from '../types/app-types'

const GROUP = { id: 'group-1', name: 'Birdsong, Voss', color: '#ec4899' }
const MEMBERS = [
  { id: 'member-1', group: 'group-1', attendee: 'att-1' },
  { id: 'member-2', group: 'group-1', attendee: 'att-2' },
]
const PENDING = [
  {
    id: 'c1',
    person_cm_id: 101,
    name: 'Pilar Birdsong',
    last_name: 'Birdsong',
    attendee_id: 'att-1',
    gender: 'F',
  },
  {
    id: 'c2',
    person_cm_id: 102,
    name: 'Quiana Voss',
    last_name: 'Voss',
    attendee_id: 'att-2',
    gender: 'F',
  },
] as unknown as Camper[]

const pbWrite = vi.hoisted(() => ({ update: vi.fn(), delete: vi.fn() }))
/** What each batch held when it was sent. */
const batches = vi.hoisted(() => ({ sent: [] as Array<Array<[string, unknown]>>, send: vi.fn() }))
const toastError = vi.hoisted(() => vi.fn())
const conflict = vi.hoisted(() => ({ outcome: 'confirmed' }))

vi.mock('../lib/pocketbase', () => ({
  pb: {
    filter: (text: string) => text,
    collection: (name: string) => ({
      getList: () => Promise.resolve({ items: name === 'locked_groups' ? [GROUP] : MEMBERS }),
      update: (id: string, body: unknown) => pbWrite.update(name, id, body) as unknown,
      delete: (id: string) => pbWrite.delete(name, id) as unknown,
    }),
    createBatch: () => {
      const rows: Array<[string, unknown]> = []
      return {
        collection: (name: string) => ({ create: (body: unknown) => rows.push([name, body]) }),
        send: () => {
          batches.sent.push(rows)
          return batches.send() as unknown
        },
      }
    },
  },
  getCurrentUserEmail: () => 'test@example.com',
}))
vi.mock('../kit/toast', () => ({ toast: { error: toastError, success: vi.fn() } }))
vi.mock('../kit/confirm', () => ({ askConfirm: () => Promise.resolve(true) }))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => 2026 }))
vi.mock('../hooks/useGroupConflictConfirm', () => ({
  useGroupConflictConfirm: () => ({
    dialogState: { isOpen: false },
    checkConflict: () => Promise.resolve(conflict.outcome),
  }),
}))
vi.mock('../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({
    groups: [],
    membersByGroup: {},
    selectedGroupId: null,
    setSelectedGroupId: vi.fn(),
    isActionBarVisible: false,
    isLockPanelOpen: true,
    setIsLockPanelOpen: vi.fn(),
    scenarioId: 'scn-1',
    sessionPbId: 'sess-1',
    isDraftMode: true,
    getCamperLockGroup: () => null,
    addCamperToGroup: vi.fn(),
  }),
}))

const { default: LockGroupActionBar } = await import('./LockGroupActionBar')
const { default: LockGroupPanel } = await import('./LockGroupPanel')

const refreshed = vi.fn()

function show(ui: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  vi.spyOn(client, 'invalidateQueries').mockImplementation((filters) => {
    refreshed(filters?.queryKey?.[0])
    return Promise.resolve()
  })
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
}

const everyGroupRead = () =>
  waitFor(() =>
    expect(refreshed.mock.calls.flat().toSorted()).toEqual([
      'locked-group-members',
      'locked-group-members-panel',
      'locked-groups',
      'locked-groups-panel',
    ])
  )

const onGroupCreated = vi.fn()
const onClearPending = vi.fn()
const actionBar = (pendingCampers = PENDING) => (
  <LockGroupActionBar
    pendingCampers={pendingCampers}
    sessionPbId="sess-1"
    scenarioId="scn-1"
    year={2026}
    onClearPending={onClearPending}
    onGroupCreated={onGroupCreated}
  />
)

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  conflict.outcome = 'confirmed'
  batches.sent = []
  batches.send.mockResolvedValue([])
  pbWrite.update.mockResolvedValue(GROUP)
  pbWrite.delete.mockResolvedValue(true)
})

const create = () => fireEvent.click(screen.getByRole('button', { name: 'Create Group' }))

it('a create sends the group and all its campers together, and refreshes the reads once', async () => {
  show(actionBar())
  create()

  await everyGroupRead()
  expect(batches.sent).toHaveLength(1)
  const [[, group], ...members] = batches.sent[0] as [[string, { id: string }]]
  expect(group).toMatchObject({ name: 'Birdsong, Voss', scenario: 'scn-1', session: 'sess-1' })
  expect(group.id).toMatch(/^[a-z0-9]{15}$/)
  expect(members).toEqual(
    ['att-1', 'att-2'].map((attendee) => [
      'locked_group_members',
      { group: group.id, attendee, added_by: 'test@example.com' },
    ])
  )
  expect(onGroupCreated).toHaveBeenCalledWith(group.id)
  expect(toastError).not.toHaveBeenCalled()
})

it('a create that fails leaves nothing behind, says so and keeps the campers picked, so a retry makes one group', async () => {
  batches.send.mockRejectedValueOnce(new Error('member refused'))
  show(actionBar())
  create()

  await everyGroupRead()
  expect(toastError).toHaveBeenCalledWith('Failed to create friend group')
  expect(onGroupCreated).not.toHaveBeenCalled()
  expect(onClearPending).not.toHaveBeenCalled()

  create()
  await waitFor(() => expect(onGroupCreated).toHaveBeenCalledOnce())
  expect(onClearPending).toHaveBeenCalledOnce()
})

it('a connection lost during a create asks staff to look first: the group may have been saved', async () => {
  batches.send.mockRejectedValueOnce(Object.assign(new Error('Failed to fetch'), { status: 0 }))
  show(actionBar())
  create()

  await everyGroupRead()
  expect(toastError).toHaveBeenCalledWith(
    'Lost the connection while saving. Check Friend Groups before trying again.'
  )
})

it('a camper without an enrollment stops the create by name, before anything is sent', async () => {
  show(actionBar([...PENDING, { id: 'c3', name: 'Greta Nakagawa', gender: 'F' } as Camper]))
  create()

  await waitFor(() =>
    expect(toastError).toHaveBeenCalledWith(
      'No enrollment on file for Greta Nakagawa. The group was not saved.'
    )
  )
  expect(batches.sent).toEqual([])
  expect(onClearPending).not.toHaveBeenCalled()
})

it('backing out of the conflict question is not a failure', async () => {
  conflict.outcome = 'cancelled'
  show(actionBar())
  create()

  await waitFor(() => expect(screen.getByRole('button', { name: 'Create Group' })).toBeEnabled())
  expect(batches.sent).toEqual([])
  expect(toastError).not.toHaveBeenCalled()
})

function showPanel() {
  const onGroupSelect = vi.fn()
  show(
    <LockGroupPanel
      isOpen
      onClose={() => {}}
      sessionPbId="sess-1"
      scenarioId="scn-1"
      selectedGroupId="group-1"
      onGroupSelect={onGroupSelect}
    />
  )
  return onGroupSelect
}

it('a delete is one write: the campers go with their group', async () => {
  const onGroupSelect = showPanel()
  fireEvent.click(await screen.findByRole('button', { name: 'Delete group' }))

  await everyGroupRead()
  expect(pbWrite.delete.mock.calls).toEqual([['locked_groups', 'group-1']])
  expect(onGroupSelect).toHaveBeenCalledWith(null)
})

it('a delete that fails says so and keeps the group open', async () => {
  pbWrite.delete.mockRejectedValueOnce(new Error('down'))
  const onGroupSelect = showPanel()
  fireEvent.click(await screen.findByRole('button', { name: 'Delete group' }))

  await everyGroupRead()
  expect(toastError).toHaveBeenCalledWith('Failed to delete friend group')
  expect(onGroupSelect).not.toHaveBeenCalled()
})

it('a new color that fails to save says so', async () => {
  pbWrite.update.mockRejectedValueOnce(new Error('down'))
  showPanel()
  fireEvent.click(await screen.findByTitle('#ef4444'))

  await waitFor(() =>
    expect(toastError).toHaveBeenCalledWith('Failed to save the friend group change')
  )
})

it('a camper who could not be taken out says so', async () => {
  pbWrite.delete.mockRejectedValueOnce(new Error('down'))
  showPanel()
  const [remove] = await screen.findAllByTitle('Remove from group')
  if (remove) fireEvent.click(remove)

  await waitFor(() =>
    expect(toastError).toHaveBeenCalledWith('Failed to remove the camper from the friend group')
  )
})
