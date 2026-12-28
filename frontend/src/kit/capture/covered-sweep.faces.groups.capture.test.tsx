// Capture proof for family `button` (12b, commit A): the filled faces of the friend-group surfaces
// (summer hub, action bars and conflict dialogs; weekend friend groups) and the View as menu, drawn
// from the UNMIGRATED code. Harnesses follow each component's own test.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createElement, useState, type ReactNode } from 'react'
import { beforeEach, describe, it, vi } from 'vitest'

import { GroupConflictDialog } from '../../components/GroupConflictDialog'
import LockGroupActionBar from '../../components/LockGroupActionBar'
import LockGroupsHub from '../../components/LockGroupsHub'
import { ViewAsSwitcher } from '../../components/ViewAsSwitcher'
import { FriendGroupConflictDialog } from '../../components/weekend/FriendGroupConflictDialog'
import { WeekendFriendGroups } from '../../components/weekend/WeekendFriendGroups'
import { AuthContext } from '../../contexts/AuthContext'
import { useCanViewAs } from '../../hooks/useCanViewAs'
import { createMockAuthContext, createMockUser } from '../../test/test-helpers'
import type { Camper } from '../../types/app-types'
import type { FriendGroupRow } from '../../types/friendGroups'
import type { RosterPartyRow } from '../../types/lodging'
import { expectFixture } from './fixture'
import { snip } from './snip'

const state = vi.hoisted(() => ({
  groups: [] as unknown[],
}))

vi.mock('@tanstack/react-query', async () => {
  const actual =
    await vi.importActual<typeof import('@tanstack/react-query')>('@tanstack/react-query')
  return {
    ...actual,
    useMutation: (opts: { mutationFn: () => Promise<unknown> }) => ({
      mutate: () => void opts.mutationFn(),
      mutateAsync: opts.mutationFn,
      isPending: false,
    }),
  }
})
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: () => ({ create: vi.fn() }),
    authStore: { record: { email: 'test@example.com' } },
  },
  getCurrentUserEmail: () => 'test@example.com',
}))
vi.mock('../../hooks/useGroupConflictConfirm', () => ({
  useGroupConflictConfirm: () => ({
    dialogState: { isOpen: false },
    checkConflict: () => Promise.resolve('confirmed'),
  }),
}))
vi.mock('../../contexts/LockGroupContext', () => ({
  useLockGroupContext: () => ({ groups: [], selectedGroupId: null, addCamperToGroup: vi.fn() }),
}))
vi.mock('../../hooks/useWeekendFriendGroups', () => ({
  useWeekendFriendGroups: () => ({
    data: { groups: state.groups },
    isLoading: false,
    isPending: false,
    error: null,
  }),
  useFriendGroupMutations: () => ({
    createGroup: vi.fn(),
    updateGroup: vi.fn(),
    updateGroupAsync: vi.fn().mockResolvedValue({}),
    deleteGroup: vi.fn(),
    isPending: false,
  }),
}))
vi.mock('../../hooks/usePermissionNames', () => ({
  usePermissionNames: () => ({ data: undefined, isLoading: false }),
}))
vi.mock('../../hooks/useRoles', () => ({
  useRoles: () => ({
    data: [
      { id: 'r1', name: 'Bunking Staff', slug: 'bunking-staff', permissions: ['bunking.manage'] },
    ],
    isLoading: false,
    error: null,
  }),
}))

function household(cmId: number, surname: string, child: string): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: cmId,
    person_cm_id: 0,
    display_name: `The ${surname} Family`,
    sort_name: surname,
    adults: [],
    children: [{ person_cm_id: cmId + 1, display_name: child }],
    party_size: 3,
  }
}
const JOHNSON = household(2000001, 'Johnson', 'Emma Johnson')
const GARCIA = household(2000002, 'Garcia', 'Liam Garcia')
const CHEN = household(2000003, 'Chen', 'Olivia Chen')

const GROUP: FriendGroupRow = {
  group_id: 'grp_1',
  year: 2026,
  session_cm_id: 1000001,
  name: 'Garcia, Johnson',
  color: '#22c55e',
  source: 'staff_manual',
  created_by: 'staff@example.com',
  members: [{ household_cm_id: 2000001 }, { household_cm_id: 2000002 }],
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {children}
    </QueryClientProvider>
  )
}

function renderTab() {
  return render(
    <WeekendFriendGroups
      year={2026}
      sessionCmId={1000001}
      parties={[JOHNSON, GARCIA, CHEN]}
      canManage
      sessionType="family"
    />,
    { wrapper }
  )
}

const pending = [
  { id: 'pb-1', person_cm_id: 1000001, name: 'Emma Johnson', attendee_id: 'att-1' },
  { id: 'pb-2', person_cm_id: 1000002, name: 'Liam Garcia', attendee_id: 'att-2' },
] as unknown as Camper[]

function ViewAsHarness() {
  const [open, setOpen] = useState(false)
  const canViewAs = useCanViewAs()
  return createElement(
    'div',
    null,
    canViewAs && createElement('button', { onClick: () => setOpen(true) }, 'Open View as'),
    createElement(ViewAsSwitcher, { open, onOpenChange: setOpen })
  )
}

beforeEach(() => {
  state.groups = []
  window.sessionStorage.clear()
})

describe('button capture 12b: friend groups and View as', () => {
  it('LockGroupsHub.tsx:115 active and idle (hubActive / hubIdle)', () => {
    const props = {
      groups: [],
      membersByGroup: {},
      selectedArea: 'all' as const,
      campers: [],
      onOpenPanel: vi.fn(),
      isDraftMode: true,
    }
    const idle = render(<LockGroupsHub {...props} pendingCampers={[]} />)
    expectFixture('button', 'lock-groups-hub-115-idle', snip([screen.getByRole('button')]))
    idle.unmount()
    render(<LockGroupsHub {...props} pendingCampers={pending} />)
    expectFixture('button', 'lock-groups-hub-115-active', snip([screen.getByRole('button')]))
  })

  it('LockGroupActionBar.tsx:403 create group (solidBar)', () => {
    render(
      <LockGroupActionBar
        pendingCampers={pending}
        sessionPbId="sess-1"
        scenarioId="scn-1"
        year={2026}
        onClearPending={vi.fn()}
        onGroupCreated={vi.fn()}
      />,
      { wrapper }
    )
    expectFixture(
      'button',
      'lock-group-action-bar-403',
      snip([screen.getByRole('button', { name: /create group/i })])
    )
  })

  it('GroupConflictDialog.tsx:44 continue (solidMdPlain)', () => {
    render(
      <GroupConflictDialog
        isOpen
        camperName="Emma Johnson"
        existingGroupName="The Lovins"
        targetGroupName="The Garcias"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    )
    expectFixture('button', 'group-conflict-dialog-44', snip([screen.getByText('Continue')]))
  })

  it('FriendGroupConflictDialog.tsx:61 continue (solidMdPlain)', () => {
    render(
      <FriendGroupConflictDialog
        isOpen
        householdName="The Johnson Family"
        existingGroupName="The Lovins"
        targetGroupName="The Garcias"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    )
    expectFixture('button', 'friend-group-conflict-dialog-61', snip([screen.getByText('Continue')]))
  })

  it('FriendGroupActionBar.tsx:162 create group (solidBar)', async () => {
    const user = userEvent.setup()
    renderTab()
    await user.click(
      within(screen.getByTestId('friend-group-households')).getByRole('button', { name: /Johnson/ })
    )
    const bar = screen.getByTestId('friend-group-action-bar')
    expectFixture(
      'button',
      'friend-group-action-bar-162',
      snip([within(bar).getByRole('button', { name: /create group/i })])
    )
  })

  it('WeekendFriendGroups.tsx:392 save rename (solidSmPlain)', async () => {
    state.groups = [GROUP]
    renderTab()
    await userEvent.setup().click(screen.getByRole('button', { name: 'Rename' }))
    expectFixture(
      'button',
      'weekend-friend-groups-392',
      snip([screen.getByRole('button', { name: 'Save' })])
    )
  })

  it('ViewAsSwitcher.tsx:234 apply custom (solidXsBold)', () => {
    render(
      createElement(
        AuthContext.Provider,
        { value: createMockAuthContext({ user: createMockUser({ is_admin: true }) }) },
        createElement(ViewAsHarness)
      )
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open View as' }))
    fireEvent.click(screen.getByRole('button', { name: /Custom/ }))
    expectFixture(
      'button',
      'view-as-switcher-234',
      snip([screen.getByRole('button', { name: 'Apply' })])
    )
  })
})
