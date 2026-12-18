// Kit capture 02b (cards): WeekendFriendGroups' group card (a left-border card with an inline colour
// stripe). Mocks follow components/weekend/WeekendFriendGroups.test.tsx; data is fictional.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { describe, it, vi } from 'vitest'

import { WeekendFriendGroups } from '../../components/weekend/WeekendFriendGroups'
import type { FriendGroupRow } from '../../types/friendGroups'
import type { RosterPartyRow } from '../../types/lodging'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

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
  }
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

describe('card surfaces: weekend friend groups', () => {
  it('card-weekend-friend-groups', () => {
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
    const card = container.querySelector('[data-testid="friend-group-grp_1"]')
    if (!card) throw new Error('group card not found')
    expectFixture('card', 'weekend-friend-groups-205', normalisedOuterHtml(card))
  })
})
