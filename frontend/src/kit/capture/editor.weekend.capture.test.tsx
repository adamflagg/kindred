// Kit capture 09c (editor): Family Camp fields. Harnesses follow WriteInCard.test.tsx,
// AssignFamilyModal.test.tsx, AddHouseholdPicker.test.tsx, FriendGroupActionBar and
// WeekendFriendGroups.test.tsx; data is fictional.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { FriendGroupActionBar } from '../../components/weekend/FriendGroupActionBar'
import { AssignFamilyModal } from '../../components/weekend/AssignFamilyModal'
import { WeekendFriendGroups } from '../../components/weekend/WeekendFriendGroups'
import type { FriendGroupRow } from '../../types/friendGroups'
import type { RosterPartyRow } from '../../types/lodging'
import { expectFixture } from './fixture'
import { captionSites } from './captionSites'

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

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    isAdmin: true,
    permissions: [],
    hasPermission: () => true,
    hasAnyPermission: () => true,
  }),
}))
vi.mock('../../utils/queryClient', () => ({ queryClient: { invalidateQueries: vi.fn() } }))
vi.mock('../../hooks/useWeekendFriendGroups', () => ({
  useWeekendFriendGroups: () => ({
    data: { groups: [GROUP] },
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
  } as unknown as RosterPartyRow
}

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

const UNIT = {
  unit_id: 'u1',
  code: 'ridge-1',
  name: 'Ridge 1',
  sleeps: 4,
  bathroom: 'none',
  has_power: false,
  power_coverage: 'none',
  has_ac: false,
  has_fridge: false,
  has_shared_fridge: false,
  fridge_coverage: 'none',
  has_ramp: '',
  ramp_coverage: 'none',
  is_confirmed: true,
  is_active: true,
  is_container: false,
  is_family_available: true,
}

describe('editor capture: weekend', () => {
  it('AssignFamilyModal.writeIn', () => {
    render(
      <AssignFamilyModal
        isOpen
        onClose={vi.fn()}
        unit={UNIT as never}
        parties={[household(2000001, 'Johnson', 'Emma Johnson')]}
        units={[]}
        occupants={2}
        onSelect={vi.fn()}
        onWriteIn={vi.fn()}
        jotformFilings={[]}
      />
    )
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Burst pipe' } })
    expectFixture('editor', 'assign-family-modal-write-in', captionSites(document.body))
  })

  it('FriendGroupActionBar.create', () => {
    const { container } = render(
      <FriendGroupActionBar
        selected={[household(2000001, 'Johnson', 'Emma Johnson')]}
        name=""
        onNameChange={vi.fn()}
        color="#22c55e"
        onColorChange={vi.fn()}
        onClear={vi.fn()}
        onCreate={vi.fn()}
        isPending={false}
        groups={[GROUP]}
        onAddToGroup={vi.fn()}
        isAddingToGroup={false}
      />,
      { wrapper }
    )
    expectFixture('editor', 'friend-group-action-bar-create', captionSites(container))
  })

  it('WeekendFriendGroups.editName', async () => {
    const { container } = render(
      <WeekendFriendGroups
        year={2026}
        sessionCmId={1000001}
        parties={[
          household(2000001, 'Johnson', 'Emma Johnson'),
          household(2000002, 'Garcia', 'Liam Garcia'),
        ]}
        canManage
        sessionType="family"
      />,
      { wrapper }
    )
    await userEvent.click(screen.getByRole('button', { name: 'Rename' }))
    expectFixture('editor', 'weekend-friend-groups-edit-name', captionSites(container))
  })
})
