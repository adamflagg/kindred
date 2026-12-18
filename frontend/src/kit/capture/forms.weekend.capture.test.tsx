// Kit capture 09a (checkbox): Family Camp boxes. Harnesses follow LodgingMap.test.tsx and
// WeekendFriendGroups.test.tsx; data is fictional.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ReactNode } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { FriendGroupActionBar } from '../../components/weekend/FriendGroupActionBar'
import { LodgingMap } from '../../components/weekend/LodgingMap'
import { WeekendFriendGroups } from '../../components/weekend/WeekendFriendGroups'
import type { FriendGroupRow } from '../../types/friendGroups'
import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'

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

function mapUnit(id: string, name: string, x: number, y: number): LodgingUnitRow {
  return {
    unit_id: id,
    code: id,
    name,
    area_code: 'CG',
    area_name: 'Cedar Grove',
    sleeps: 4,
    bathroom: 'shared',
    bathroom_group: '',
    near_bathhouse: false,
    has_power: false,
    has_ac: false,
    has_fridge: false,
    is_accessible: false,
    is_confirmed: false,
    is_active: true,
    is_container: false,
    inventory_class: 'family_pool',
    family_available_override: null,
    reason: '',
    is_family_available: true,
    map_x: x,
    map_y: y,
  } as unknown as LodgingUnitRow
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

describe('checkbox capture: weekend', () => {
  it('LodgingMap.controls', () => {
    render(
      <LodgingMap
        parties={[]}
        units={[mapUnit('cedar-1', 'Cedar 1', 0.4, 0.5), mapUnit('cedar-2', 'Cedar 2', 0.7, 0.2)]}
        year={2026}
      />,
      { wrapper }
    )
    expectFixture(
      'checkbox',
      'lodging-map-controls',
      boxSites(screen.getByRole('group', { name: 'Map controls' }))
    )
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
    expectFixture('checkbox', 'friend-group-action-bar-create', boxSites(container))
  })

  it('WeekendFriendGroups.editColour', async () => {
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
    expectFixture('checkbox', 'weekend-friend-groups-edit-colour', boxSites(container))
  })
})
