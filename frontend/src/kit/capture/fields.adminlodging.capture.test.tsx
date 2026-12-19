// Kit capture 09b (field): the lodging admin fields. Harnesses follow the components' own tests
// (LodgingAliasForm, UnresolvedAliasQueue, LodgingAreasDrawer, UnitCapacityFields) and
// forms.adminlodging.capture.test.tsx. The aliases panel search is ToolbarSearch (plan 06).
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'

import { AliasUnitPicker } from '../../components/admin/lodging/AliasUnitPicker'
import { BedInventoryEditor } from '../../components/admin/lodging/BedInventoryEditor'
import { JotformFormCard } from '../../components/admin/lodging/JotformFormCard'
import { LodgingAliasForm } from '../../components/admin/lodging/LodgingAliasForm'
import { LodgingAreasDrawer } from '../../components/admin/lodging/LodgingAreasDrawer'
import { LodgingUnitForm } from '../../components/admin/lodging/LodgingUnitForm'
import { UnitAmenityFieldset } from '../../components/admin/lodging/UnitAmenityFieldset'
import { UnitCapacityFields } from '../../components/admin/lodging/UnitCapacityFields'
import { UnitIdentityFields } from '../../components/admin/lodging/UnitIdentityFields'
import { UnresolvedAliasQueue } from '../../components/admin/lodging/UnresolvedAliasQueue'
import { amenitiesOf } from '../../components/admin/lodging/unitAmenities'
import { CurrentYearContext } from '../../hooks/useCurrentYear'
import type { JotformFormRowData } from '../../types/jotform'
import type { LodgingAliasRecord, LodgingAreaRecord, LodgingUnitRecord } from '../../types/lodging'
import { expectFixture } from './fixture'
import { fieldSites } from './fieldSites'
import { CAPTURE_WAIT } from './wait'

const lodging = vi.hoisted(() => ({
  listLodgingAreas: vi.fn(),
  listLodgingUnits: vi.fn(),
  listLodgingAliases: vi.fn(),
  listUnresolvedAliasIssues: vi.fn(),
}))
vi.mock('../../services/lodgingCrud', () => ({
  createLodgingUnit: vi.fn(),
  updateLodgingUnit: vi.fn(),
  createLodgingAlias: vi.fn(),
  updateLodgingAlias: vi.fn(),
  listLodgingAreas: (...a: unknown[]) => lodging.listLodgingAreas(...a),
  listLodgingUnits: (...a: unknown[]) => lodging.listLodgingUnits(...a),
  listLodgingAliases: (...a: unknown[]) => lodging.listLodgingAliases(...a),
  listUnresolvedAliasIssues: (...a: unknown[]) => lodging.listUnresolvedAliasIssues(...a),
  mapUnresolvedAlias: vi.fn(),
  extendAliasForIssue: vi.fn(),
  ignoreIngestIssue: vi.fn(),
  createLodgingArea: vi.fn(),
  updateLodgingArea: vi.fn(),
  deleteLodgingArea: vi.fn(),
  reorderLodgingAreas: vi.fn(),
}))
vi.mock('react-hot-toast', () => ({ default: { success: vi.fn(), error: vi.fn() } }))
vi.mock('../../hooks/useJotformAdmin', () => ({
  useSaveJotformForm: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useJotformPull: () => ({ pull: vi.fn(), isPulling: false }),
}))

const NORTH: LodgingAreaRecord = {
  id: 'area_1',
  name: 'North Zone',
  code: 'NORTH',
  map_x: 0.3,
  map_y: 0.2,
  sort_order: 1,
}

function unit(id: string, name: string, over: Partial<LodgingUnitRecord> = {}): LodgingUnitRecord {
  return {
    id,
    area: 'area_1',
    name,
    code: id,
    parent_unit: '',
    map_x: 0.3,
    map_y: 0.2,
    sleeps: 0,
    beds: null,
    bathroom: 'none',
    bathroom_group: '',
    near_bathhouse: false,
    has_power: false,
    has_ac: false,
    has_fridge: false,
    is_accessible: false,
    has_tub: false,
    has_crib: false,
    has_changing_table: false,
    has_shared_fridge: false,
    is_weatherized: false,
    has_plumbing: false,
    has_space_heater: false,
    has_lights: false,
    has_heat: false,
    has_pack_play_space: false,
    has_kitchen: false,
    has_living_room: false,
    inventory_class: 'family_pool',
    shareability: '',
    is_confirmed: false,
    is_active: true,
    is_container: false,
    default_combined: false,
    notes: '',
    expand: { area: NORTH },
    ...over,
  } as unknown as LodgingUnitRecord
}

const FORM_ROW = {
  session_cm_id: 1000002,
  session_name: "Women's Weekend",
  form_id: '261700000000001',
  form_title: "Women's Weekend 2026",
  field_map: { first_name: '3' },
  field_map_meta: { first_name: { question_id: '3', text: 'First Name', source: 'carried' } },
  questions: [{ question_id: '3', text: 'First Name', type: 'control_textbox' }],
  enabled: true,
  last_pull_status: 'ok · 1 submission',
  submission_count: 1,
} as unknown as JotformFormRowData

const AREAS = [
  NORTH,
  { id: 'area_2', name: 'South Zone', code: 'SOUTH', map_x: 0.6, map_y: 0.7, sort_order: 3 },
]

const EXISTING_ALIAS = {
  id: 'ex1',
  alias_string: 'north lodge - 1AND2',
  member_units: ['u1'],
  valid_from_year: 0,
  valid_to_year: 0,
  source_field: '',
  notes: '',
  expand: { member_units: [{ id: 'u1', name: 'Cabin 1', code: 'cabin-1' }] },
} as unknown as LodgingAliasRecord

const QUEUE_ROW = {
  id: 'q1',
  kind: 'unresolved_alias' as const,
  raw_value: 'North Lodge - 1and2',
  source_field: 'Family Camp Cabin',
  year: 2026,
  household_cm_id: 0,
  person_cm_id: 0,
  suggested_session: '',
  candidate_session_cm_ids: [],
  occurrences: 4,
  resolved_alias: '',
  first_seen: '2026-07-31 03:31:18.711Z',
  last_seen: '2026-07-31 10:04:24.058Z',
  is_resolved: false,
  resolution_note: '',
}

function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: false } } })
  )
  return (
    <QueryClientProvider client={client}>
      <CurrentYearContext.Provider
        value={{
          currentYear: 2026,
          setCurrentYear: vi.fn(),
          availableYears: [2026],
          isTransitioning: false,
          isYearReady: true,
        }}
      >
        {children}
      </CurrentYearContext.Provider>
    </QueryClientProvider>
  )
}

function PickerHarness() {
  const [selected, setSelected] = useState<string[]>(['n1'])
  return (
    <AliasUnitPicker
      units={[unit('n1', 'Cabin 1'), unit('n2', 'Cabin 2')]}
      selected={selected}
      onChange={setSelected}
    />
  )
}

describe('field capture: admin lodging', () => {
  it('AliasUnitPicker.open', async () => {
    render(<PickerHarness />)
    await userEvent.click(screen.getByRole('searchbox', { name: 'Search units' }))
    expectFixture('field', 'alias-unit-picker-open', fieldSites(document.body))
  })

  it('BedInventoryEditor.oneRow', () => {
    const { container } = render(
      <BedInventoryEditor beds={[{ type: 'twin', count: 2 }]} onChange={vi.fn()} />
    )
    expectFixture('field', 'bed-inventory-editor-one-row', fieldSites(container))
  })

  it('LodgingAliasForm.clear', () => {
    const { container } = render(
      <LodgingAliasForm
        units={[unit('u1', 'Cabin A'), unit('u2', 'Cabin B')]}
        aliases={[]}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    )
    expectFixture('field', 'lodging-alias-form-clear', fieldSites(container))
  })

  it('LodgingAliasForm.blocked', async () => {
    const { container } = render(
      <LodgingAliasForm
        units={[unit('u1', 'Cabin A'), unit('u2', 'Cabin B')]}
        aliases={[EXISTING_ALIAS]}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    )
    await userEvent.type(screen.getByLabelText('Cabin string'), 'north lodge - 1AND2')
    await userEvent.click(screen.getByRole('button', { name: /Set a year window/ }))
    expectFixture('field', 'lodging-alias-form-blocked', fieldSites(container))
  })

  it('LodgingAreasDrawer.open', async () => {
    lodging.listLodgingAreas.mockResolvedValue(AREAS)
    render(<LodgingAreasDrawer open onClose={vi.fn()} />, { wrapper: Providers })
    await waitFor(() => {
      expect(screen.getByDisplayValue('North Zone')).toBeInTheDocument()
    }, CAPTURE_WAIT)
    expectFixture('field', 'lodging-areas-drawer-open', fieldSites(document.body))
  })

  it('LodgingUnitForm.edit', () => {
    const { container } = render(
      <LodgingUnitForm
        areas={[NORTH]}
        units={[]}
        year={2026}
        unit={unit('u1', 'Cabin A', { is_container: true })}
        onSaved={vi.fn()}
        onCancel={vi.fn()}
      />
    )
    expectFixture('field', 'lodging-unit-form-edit', fieldSites(container))
  })

  it('UnitAmenityFieldset.default', () => {
    const { container } = render(
      <UnitAmenityFieldset
        value={amenitiesOf()}
        onChange={vi.fn()}
        bathroomGroups={[]}
        shareParent={undefined}
        sharePeers={[]}
        shareCandidates={[]}
        onAddSharePeer={vi.fn()}
        onRemoveSharePeer={vi.fn()}
        shareability=""
        onShareabilityChange={vi.fn()}
        inventoryClass="family_pool"
        isContainer={false}
      />
    )
    expectFixture('field', 'unit-amenity-fieldset-default', fieldSites(container))
  })

  it('UnitCapacityFields.default', () => {
    const { container } = render(
      <UnitCapacityFields
        value={{ sleeps: '4', beds: [{ type: 'twin', count: 2 }] }}
        onChange={vi.fn()}
        isConfirmed={false}
        isContainer={false}
        unit={undefined}
        units={[]}
      />
    )
    expectFixture('field', 'unit-capacity-fields-default', fieldSites(container))
  })

  it('UnitIdentityFields.default', () => {
    const { container } = render(
      <UnitIdentityFields
        value={{ name: 'Ridge 1', code: 'ridge-1', area: 'area_1', parent_unit: '' }}
        onChange={vi.fn()}
        areas={[NORTH]}
        units={[unit('b1', 'Main Lodge', { is_container: true }), unit('u1', 'Ridge 1')]}
        unitId="u1"
        inventoryClass="family_pool"
        onInventoryClassChange={vi.fn()}
      />
    )
    expectFixture('field', 'unit-identity-fields-default', fieldSites(container))
  })

  it('UnresolvedAliasQueue.valid', async () => {
    lodging.listUnresolvedAliasIssues.mockResolvedValue([QUEUE_ROW])
    lodging.listLodgingUnits.mockResolvedValue([unit('u1', 'North 1')])
    lodging.listLodgingAliases.mockResolvedValue([
      { ...EXISTING_ALIAS, alias_string: 'north lodge - 1AND2', valid_from_year: 2028 },
    ])
    const { container } = render(<UnresolvedAliasQueue />, { wrapper: Providers })
    await screen.findByLabelText('Valid from year', undefined, CAPTURE_WAIT)
    expectFixture('field', 'unresolved-alias-queue-valid', fieldSites(container))
  })

  it('UnresolvedAliasQueue.invalidYears', async () => {
    lodging.listUnresolvedAliasIssues.mockResolvedValue([QUEUE_ROW])
    lodging.listLodgingUnits.mockResolvedValue([unit('u1', 'North 1')])
    lodging.listLodgingAliases.mockResolvedValue([
      { ...EXISTING_ALIAS, alias_string: 'north lodge - 1AND2', valid_to_year: 2024 },
    ])
    const { container } = render(<UnresolvedAliasQueue />, { wrapper: Providers })
    const from = await screen.findByLabelText('Valid from year', undefined, CAPTURE_WAIT)
    await userEvent.clear(from)
    await userEvent.type(from, '2020')
    expectFixture('field', 'unresolved-alias-queue-invalid-years', fieldSites(container))
  })

  it('JotformFormCard.default', () => {
    const { container } = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <JotformFormCard row={FORM_ROW} year={2026} />
      </QueryClientProvider>
    )
    expectFixture('field', 'jotform-form-card-default', fieldSites(container))
  })
})
