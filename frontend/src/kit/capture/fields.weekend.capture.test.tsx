// Kit capture 09b (field): Family Camp fields. Harnesses follow WriteInCard.test.tsx,
// AssignFamilyModal.test.tsx, AddHouseholdPicker.test.tsx, FriendGroupActionBar and
// WeekendFriendGroups.test.tsx; data is fictional.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { FriendGroupActionBar } from '../../components/weekend/FriendGroupActionBar'
import { AddHouseholdPicker } from '../../components/weekend/AddHouseholdPicker'
import { AssignFamilyModal } from '../../components/weekend/AssignFamilyModal'
import { WriteInCard } from '../../components/weekend/WriteInCard'
import { WeekendFriendGroups } from '../../components/weekend/WeekendFriendGroups'
import type { FriendGroupRow } from '../../types/friendGroups'
import type { RosterPartyRow } from '../../types/lodging'
import { expectFixture } from './fixture'
import { fieldSites } from './fieldSites'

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

describe('field capture: weekend', () => {
  it('AddHouseholdPicker.open', async () => {
    render(
      <AddHouseholdPicker
        groupName="Garcia, Johnson"
        households={[
          household(2000001, 'Johnson', 'Emma Johnson'),
          household(2000002, 'Garcia', 'Liam Garcia'),
        ]}
        memberCmIds={new Set()}
        householdToGroup={new Map()}
        disabled={false}
        onAdd={vi.fn()}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: /add household/i }))
    expectFixture('field', 'add-household-picker-open', fieldSites(document.body))
  })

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
    expectFixture('field', 'assign-family-modal-write-in', fieldSites(document.body))
  })

  it('WriteInCard.editing', () => {
    render(
      <WriteInCard
        occupant={{ name: 'Liam Garcia', note: 'Kitchen lead, Fri–Sun', partySize: null }}
        onEdit={() => undefined}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Edit write-in Liam Garcia' }))
    expectFixture('field', 'write-in-card-editing', fieldSites(document.body))
  })

  it('WriteInCard.invalid', () => {
    render(
      <WriteInCard
        occupant={{ name: 'Liam Garcia', note: 'Kitchen lead, Fri–Sun', partySize: null }}
        onEdit={() => undefined}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Edit write-in Liam Garcia' }))
    fireEvent.change(screen.getByLabelText('Occupant'), { target: { value: '' } })
    fireEvent.submit(screen.getByLabelText('Occupant').closest('form') as HTMLFormElement)
    expectFixture('field', 'write-in-card-invalid', fieldSites(document.body))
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
    expectFixture('field', 'friend-group-action-bar-create', fieldSites(container))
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
    expectFixture('field', 'weekend-friend-groups-edit-name', fieldSites(container))
  })
})
