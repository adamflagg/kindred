/**
 * Friend groups are saved one row at a time from the browser, so a failure partway leaves a short or empty group
 * the solver will obey. The screen must show what is really there, and say the save failed.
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
  { id: 'c1', person_cm_id: 101, name: 'Pilar Birdsong', attendee_id: 'att-1', gender: 'F' },
  { id: 'c2', person_cm_id: 102, name: 'Quiana Voss', attendee_id: 'att-2', gender: 'F' },
] as unknown as Camper[]

const pbWrite = vi.hoisted(() => ({ create: vi.fn(), delete: vi.fn() }))
const toastError = vi.hoisted(() => vi.fn())
const conflict = vi.hoisted(() => ({ outcome: 'confirmed' }))

vi.mock('../lib/pocketbase', () => ({
  pb: {
    filter: (text: string) => text,
    collection: (name: string) => ({
      getList: () => Promise.resolve({ items: name === 'locked_groups' ? [GROUP] : MEMBERS }),
      create: (body: unknown) => pbWrite.create(name, body) as unknown,
      delete: (id: string) => pbWrite.delete(name, id) as unknown,
    }),
  },
  getCurrentUserEmail: () => 'test@example.com',
}))
vi.mock('../kit/toast', () => ({ toast: { error: toastError, success: vi.fn() } }))
vi.mock('../kit/confirm', () => ({ askConfirm: () => true }))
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
const actionBar = (
  <LockGroupActionBar
    pendingCampers={PENDING}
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
  pbWrite.create.mockResolvedValue({ id: 'group-1' })
  pbWrite.delete.mockResolvedValue(true)
})

it('a create that fails partway refreshes the groups and says so, keeping the selection', async () => {
  pbWrite.create
    .mockResolvedValueOnce({ id: 'group-1' })
    .mockResolvedValueOnce({ id: 'member-1' })
    .mockRejectedValueOnce(new Error('down'))
  show(actionBar)
  fireEvent.click(screen.getByRole('button', { name: 'Create Group' }))

  await everyGroupRead()
  expect(toastError).toHaveBeenCalledWith('Failed to create friend group')
  expect(onGroupCreated).not.toHaveBeenCalled()
  expect(onClearPending).not.toHaveBeenCalled()
})

it('a create that works refreshes the same reads once', async () => {
  show(actionBar)
  fireEvent.click(screen.getByRole('button', { name: 'Create Group' }))

  await everyGroupRead()
  expect(onGroupCreated).toHaveBeenCalledWith('group-1')
  expect(toastError).not.toHaveBeenCalled()
})

it('backing out of the conflict question is not a failure', async () => {
  conflict.outcome = 'cancelled'
  show(actionBar)
  fireEvent.click(screen.getByRole('button', { name: 'Create Group' }))

  await waitFor(() => expect(screen.getByRole('button', { name: 'Create Group' })).toBeEnabled())
  expect(pbWrite.create).not.toHaveBeenCalled()
  expect(toastError).not.toHaveBeenCalled()
})

it('a delete that fails partway refreshes the groups and says so, keeping the group open', async () => {
  const onGroupSelect = vi.fn()
  pbWrite.delete.mockResolvedValueOnce(true).mockRejectedValueOnce(new Error('down'))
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
  fireEvent.click(await screen.findByRole('button', { name: 'Delete group' }))

  await everyGroupRead()
  expect(pbWrite.delete.mock.calls).toEqual([
    ['locked_group_members', 'member-1'],
    ['locked_group_members', 'member-2'],
  ])
  expect(toastError).toHaveBeenCalledWith('Failed to delete friend group')
  expect(onGroupSelect).not.toHaveBeenCalled()
})
