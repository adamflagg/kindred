// Kit capture 12d1, commit A (weekend): the button faces Family Camp draws with raw classes today, pinned on the
// UNMIGRATED code. Data follows the components' own tests; fictional throughout. (The roster page's Print button
// lives in covered-sweep.buttons-weekend-roster.capture.test.tsx: its mocks are file-wide.)
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, it, vi } from 'vitest'

import { HouseholdHistorySection } from '../../components/weekend/HouseholdHistorySection'
import type { MapUnit } from '../../components/weekend/mapModel'
import { MapUnitPopover } from '../../components/weekend/MapUnitPopover'
import { ScenarioCompareModal } from '../../components/weekend/ScenarioCompareModal'
import { WeekendFriendGroups } from '../../components/weekend/WeekendFriendGroups'
import { WriteInCard } from '../../components/weekend/WriteInCard'
import type { FriendGroupRow } from '../../types/friendGroups'
import type {
  BunkingRequest,
  HouseholdJourney,
  LodgingUnitRow,
  RosterPartyRow,
  ScenarioCompare,
} from '../../types/lodging'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { CAPTURE_WAIT } from './wait'

let groups: FriendGroupRow[] = []
vi.mock('../../hooks/useWeekendFriendGroups', () => ({
  useWeekendFriendGroups: () => ({
    data: { groups },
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

let journey: HouseholdJourney | undefined
vi.mock('../../hooks/useWeekendRoster', () => ({
  useHouseholdJourney: () => ({ data: journey, isLoading: false, error: null }),
  useWeekendRoster: () => ({ data: undefined }),
}))

const mockFetchWithAuth = vi.fn()
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: mockFetchWithAuth,
    isAuthenticated: true,
    isAuthLoading: false,
  }),
}))
vi.mock('../../hooks/useSyncStatusAPI', () => ({
  useSyncStatusAPI: () => ({ data: undefined }),
}))

beforeEach(() => {
  groups = []
  journey = undefined
  mockFetchWithAuth.mockReset()
})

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

describe('button faces, weekend (12d1, unmigrated)', () => {
  it('weekend-friend-groups:289 and :316 render as captured', () => {
    groups = [
      {
        group_id: 'grp_1',
        year: 2026,
        session_cm_id: 1000001,
        name: 'Garcia, Johnson',
        color: '#22c55e',
        source: 'staff_manual',
        created_by: 'staff@example.com',
        members: [{ household_cm_id: 2000001 }, { household_cm_id: 9999999 }],
      },
    ]
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <WeekendFriendGroups
          year={2026}
          sessionCmId={1000001}
          parties={[
            household(2000001, 'Johnson', 'Emma Johnson'),
            household(2000002, 'Garcia', 'Liam Garcia'),
          ]}
          canManage
          sessionType="family"
        />
      </QueryClientProvider>
    )
    const card = screen.getByTestId('friend-group-grp_1')
    const [live] = Array.from(card.querySelectorAll('button[title="Remove from group"]')).filter(
      (b) => (b.getAttribute('aria-label') ?? '').includes('Johnson')
    )
    const [gone] = Array.from(card.querySelectorAll('button[title="Remove from group"]')).filter(
      (b) => (b.getAttribute('aria-label') ?? '').includes('household 9999999')
    )
    expectFixture('button', 'weekend-friend-groups-289', normalisedOuterHtml(gone as Element))
    expectFixture('button', 'weekend-friend-groups-316', normalisedOuterHtml(live as Element))
  })

  describe('write-in-card', () => {
    const occupant = { name: 'Emma Johnson', note: '', partySize: null }
    const request: BunkingRequest = {
      state: 'request',
      current_text: 'Emma Johnson',
      versions: [{ submitted_at: '2026-08-31 09:00:00', text: 'Emma Johnson' }],
      changed: false,
      coming_with: [],
      submitted: ['2026-08-31 09:00:00'],
      staff_linked: true,
      jotform_says: [],
    }

    it(':412 renders as captured', () => {
      render(<WriteInCard occupant={occupant} bunkingRequest={request} onOpen={vi.fn()} />)
      expectFixture(
        'button',
        'write-in-card-412',
        normalisedOuterHtml(screen.getByRole('button', { name: 'Open Emma Johnson' }))
      )
    })

    it(':437 and :451 render as captured', () => {
      render(<WriteInCard occupant={occupant} onEdit={vi.fn()} onRemove={vi.fn()} />)
      expectFixture(
        'button',
        'write-in-card-437',
        normalisedOuterHtml(screen.getByRole('button', { name: 'Edit write-in Emma Johnson' }))
      )
      expectFixture(
        'button',
        'write-in-card-451',
        normalisedOuterHtml(screen.getByRole('button', { name: 'Remove write-in Emma Johnson' }))
      )
    })
  })

  it('map-unit-popover:1112 renders as captured', async () => {
    const room = (
      id: string,
      name: string,
      sleeps: number,
      parties: RosterPartyRow[] = []
    ): MapUnit => {
      const unit = {
        unit_id: id,
        code: id,
        name,
        area_code: 'CG',
        area_name: 'Cedar Grove',
        sleeps,
        bathroom: 'shared',
        bathroom_group: '',
        near_bathhouse: false,
        has_power: false,
        has_ac: false,
        has_fridge: false,
        is_accessible: false,
        power_coverage: 'none',
        ac_coverage: 'none',
        fridge_coverage: 'none',
        has_ramp: '',
        ramp_coverage: 'none',
        is_confirmed: false,
        is_active: true,
        is_container: false,
        inventory_class: 'family_pool',
        shareability: 'single_party',
        family_available_override: null,
        reason: '',
        is_family_available: true,
        map_x: 0.4,
        map_y: 0.5,
      } as LodgingUnitRow
      return {
        unit,
        parties,
        consent: null,
        hue: 'hsl(160 45% 42%)',
        buildingCode: id,
        roomCount: 1,
        capacity: sleeps,
        spanWidth: 0,
        x: 0.4,
        y: 0.5,
      }
    }
    const garcias: RosterPartyRow = {
      grain: 'household',
      household_cm_id: 9002,
      person_cm_id: 0,
      display_name: 'The Garcias',
      adults: [],
      children: [],
      party_size: 3,
      unit_code: 'u2',
      unit_name: 'Cedar Lodge Loft',
      is_merged_slot: false,
      arrival_eta: '',
      is_returning: false,
      share: { preference: 'unknown', preference_raw: '', proximity: [], request_text: '' },
      flags: {
        needs_private_bathroom: false,
        needs_power: false,
        needs_accommodation: false,
        accommodation_is_mandatory: false,
        has_infant: false,
      },
    }
    render(
      <MapUnitPopover
        units={[
          room('u1', 'Cedar Lodge Back', 4),
          room('u2', 'Cedar Lodge Loft', 2, [garcias]),
          room('u3', 'Cedar Lodge Side', 3),
        ]}
        hue="hsl(160 45% 42%)"
        onOpenParty={vi.fn()}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: /Cedar Lodge Loft/ }))
    expectFixture(
      'button',
      'map-unit-popover-1112',
      normalisedOuterHtml(screen.getByRole('button', { name: '← All of Cedar Lodge' }))
    )
  })

  it('scenario-compare-modal:506 and :618 render as captured', async () => {
    const side = (label: string, code: string) => ({
      scenario_unit_label: label,
      scenario_unit_codes: [code],
      mirror_unit_label: label,
      mirror_unit_codes: [code],
    })
    const compare: ScenarioCompare = {
      year: 2026,
      session_cm_id: 1309001,
      scenario: 'scn_1',
      session_name: 'Family Weekend One',
      counts: { match: 1, both_unassigned: 0, conflict: 0, add: 1, remove: 0 },
      parties: [
        {
          grain: 'household',
          household_cm_id: 101,
          person_cm_id: 0,
          display_name: 'The Johnson Family',
          cls: 'match',
          both_unassigned: false,
          ...side('Alpha 1', 'alpha-1'),
        },
        {
          grain: 'household',
          household_cm_id: 105,
          person_cm_id: 0,
          display_name: 'The Novak Family',
          cls: 'add',
          both_unassigned: false,
          scenario_unit_label: 'Beta 3',
          scenario_unit_codes: ['beta-3'],
          mirror_unit_label: '',
          mirror_unit_codes: [],
        },
      ],
      write_ins: [
        {
          key: 'gamma-1',
          label: 'Gamma 1',
          cls: 'add',
          live: [],
          draft: [
            {
              unit_id: 'g1',
              unit_code: 'gamma-1',
              unit_name: 'Gamma 1',
              occupant_name: 'Abara',
              note: '',
              party_size: 4,
            },
          ],
        },
        {
          key: 'gamma-2',
          label: 'Gamma 2',
          cls: 'match',
          live: [
            {
              unit_id: 'g2',
              unit_code: 'gamma-2',
              unit_name: 'Gamma 2',
              occupant_name: 'Delacroix',
              note: '',
              party_size: null,
            },
          ],
          draft: [
            {
              unit_id: 'g2',
              unit_code: 'gamma-2',
              unit_name: 'Gamma 2',
              occupant_name: 'Delacroix',
              note: '',
              party_size: null,
            },
          ],
        },
      ],
    }
    mockFetchWithAuth.mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve(compare),
    })
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <ScenarioCompareModal
          year={2026}
          sessionCmId={1309001}
          scenario="scn_1"
          isOpen
          onClose={vi.fn()}
        />
      </QueryClientProvider>
    )
    expectFixture(
      'button',
      'scenario-compare-modal-506',
      normalisedOuterHtml(
        await screen.findByRole('button', { name: /1 matching write-in/ }, CAPTURE_WAIT)
      )
    )
    expectFixture(
      'button',
      'scenario-compare-modal-618',
      normalisedOuterHtml(
        await screen.findByRole('button', { name: /1 matching famil/ }, CAPTURE_WAIT)
      )
    )
  })

  it('household-history-section renders as captured', () => {
    journey = {
      household_cm_id: 2000001,
      family_name: '',
      years: [
        {
          year: 2025,
          housing: 'placed',
          cabin_name: 'Cedar Lodge - Room 2',
          adults: [{ adult_number: 1, display_name: 'Olivia Johnson', relationship: 'Parent' }],
          children: [
            {
              person_cm_id: 1000001,
              display_name: 'Emma Johnson',
              last_name: 'Johnson',
              age: 9,
              grade: 4,
            },
          ],
        },
      ],
    }
    render(
      <MemoryRouter>
        <HouseholdHistorySection householdCmId={2000001} currentYear={2026} />
      </MemoryRouter>
    )
    expectFixture(
      'button',
      'household-history-section-see-members',
      normalisedOuterHtml(screen.getByRole('button', { name: 'See members for 2025' }))
    )
  })
})
