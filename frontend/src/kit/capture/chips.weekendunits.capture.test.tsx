// Capture proof for family `chip` (03b, commit A): Family Camp unit chips (map popover, unit card)
// and the friend-group "Proposed" mark.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { LodgingUnitCard } from '../../components/weekend/LodgingUnitCard'
import { MapUnitPopover } from '../../components/weekend/MapUnitPopover'
import { WeekendFriendGroups } from '../../components/weekend/WeekendFriendGroups'
import type { BoardSlot } from '../../components/weekend/boardLayout'
import type { MapUnit } from '../../components/weekend/mapModel'
import { partyKey } from '../../components/weekend/partyKey'
import type { LodgingUnitRow, RosterPartyRow } from '../../types/lodging'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

const groups = { data: { groups: [] as unknown[] } }
vi.mock('../../hooks/useWeekendFriendGroups', () => ({
  useWeekendFriendGroups: () => ({
    data: groups.data,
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

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    permissions: [],
    isAdmin: false,
    hasPermission: () => false,
    hasAnyPermission: () => false,
  }),
}))

function row(overrides: Partial<LodgingUnitRow> = {}): LodgingUnitRow {
  return {
    unit_id: 'u1',
    code: 'cedar-1',
    name: 'Cedar 1',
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
    power_coverage: 'none',
    ac_coverage: 'none',
    fridge_coverage: 'none',
    has_ramp: '',
    ramp_coverage: 'none',
    is_confirmed: true,
    is_active: true,
    is_container: false,
    inventory_class: 'family_pool',
    shareability: 'single_party',
    family_available_override: null,
    occupant_name: '',
    reason: '',
    is_family_available: true,
    map_x: 0.4,
    map_y: 0.5,
    ...overrides,
  }
}

function party(name: string, cmId = 9001): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: cmId,
    person_cm_id: 0,
    display_name: name,
    adults: [],
    children: [],
    party_size: 3,
    unit_code: 'cedar-1',
    unit_name: 'Cedar 1',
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
}

function mapUnit(unit: LodgingUnitRow, parties: RosterPartyRow[] = []): MapUnit {
  return {
    unit,
    parties,
    consent: null,
    hue: 'hsl(160 45% 42%)',
    buildingCode: unit.code,
    roomCount: 1,
    capacity: unit.sleeps ?? null,
    spanWidth: 0,
    x: 0.4,
    y: 0.5,
  }
}

const HUE = 'hsl(160 45% 42%)'

function popover(unit: LodgingUnitRow, parties: RosterPartyRow[] = [], whole = new Set<string>()) {
  return (
    <MapUnitPopover
      units={[mapUnit(unit, parties)]}
      hue={HUE}
      onOpenParty={vi.fn()}
      wholeBuildingKeys={whole}
    />
  )
}

function slot(overrides: Partial<BoardSlot> = {}): BoardSlot {
  return { unit: row(), parties: [], consent: null, ...overrides }
}

describe('chip capture 03b: Family Camp unit chips', () => {
  it('components/weekend/MapUnitPopover.tsx:485 every unit badge kind, whole building, tags', () => {
    const johnson = party('Johnson')
    const { container } = render(
      <div>
        {/* staff cabin: Staff badge, Inactive, Unconfirmed, Shared OK, staff-default tag */}
        {popover(
          row({
            inventory_class: 'staff_default',
            is_active: false,
            is_confirmed: false,
            shareability: 'shareable',
            near_bathhouse: true,
          })
        )}
        {/* staff cabin opened to families: Released */}
        {popover(
          row({ unit_id: 'u2', inventory_class: 'staff_default', family_available_override: true })
        )}
        {/* family cabin with a write-in: Write-in, Sharing unset */}
        {popover(
          row({
            unit_id: 'u3',
            shareability: 'unknown',
            write_ins: [
              {
                unit_id: 'u3',
                unit_code: 'cedar-3',
                unit_name: 'Cedar 3',
                occupant_name: 'Emma Johnson',
                note: '',
              },
            ],
          })
        )}
        {/* a building, and an occupant that holds the whole building */}
        {popover(
          row({ unit_id: 'u4', is_container: true }),
          [johnson],
          new Set([partyKey(johnson)])
        )}
        {/* two parties: the shared-by tag */}
        {popover(row({ unit_id: 'u5' }), [party('Garcia', 9002), party('Chen', 9003)])}
      </div>
    )
    expectFixture('chip', 'map-unit-popover-badges', normalisedHtml(container))
  })

  it('components/weekend/LodgingUnitCard.tsx:1618 reconfirm space and inactive', () => {
    const { container } = render(
      <LodgingUnitCard
        slot={slot({ unit: row({ is_confirmed: false, is_active: false }) })}
        onOpenParty={vi.fn()}
      />
    )
    expectFixture('chip', 'lodging-unit-card-reconfirm-inactive', normalisedHtml(container))
  })

  it('components/weekend/WeekendFriendGroups.tsx:225 a proposed group', () => {
    groups.data = {
      groups: [
        {
          group_id: 'g1',
          year: 2026,
          session_cm_id: 1000001,
          name: 'Lakeside friends',
          color: '#2f7d4f',
          source: 'proposed',
          created_by: '',
          members: [{ household_cm_id: 2000001, added_by: '' }],
        },
      ],
    }
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <WeekendFriendGroups
          year={2026}
          sessionCmId={1000001}
          parties={[
            {
              grain: 'household',
              household_cm_id: 2000001,
              person_cm_id: 0,
              display_name: 'The Johnson Family',
              sort_name: 'Johnson',
              adults: [],
              children: [{ person_cm_id: 2000002, display_name: 'Emma Johnson' }],
              party_size: 3,
            },
          ]}
          canManage
          sessionType="family"
        />
      </QueryClientProvider>
    )
    expectFixture('chip', 'weekend-friend-groups-proposed', normalisedHtml(container))
  })
})
