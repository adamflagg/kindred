// Kit capture 09a (checkbox): the lodging admin boxes. Harnesses follow the components' own
// tests (AliasUnitPicker, UnitMapPositionField, LodgingUnitForm) and pickers.lodging / cards.jotform.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { describe, it, vi } from 'vitest'

import { AliasUnitPicker } from '../../components/admin/lodging/AliasUnitPicker'
import { JotformFormCard } from '../../components/admin/lodging/JotformFormCard'
import { LodgingUnitForm } from '../../components/admin/lodging/LodgingUnitForm'
import { LodgingUnitRow } from '../../components/admin/lodging/LodgingUnitRow'
import { UnitAmenityFieldset } from '../../components/admin/lodging/UnitAmenityFieldset'
import { UnitMapPositionField } from '../../components/admin/lodging/UnitMapPositionField'
import { amenitiesOf } from '../../components/admin/lodging/unitAmenities'
import type { JotformFormRowData } from '../../types/jotform'
import type { LodgingAreaRecord, LodgingUnitRecord } from '../../types/lodging'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'

vi.mock('../../services/lodgingCrud', () => ({
  createLodgingUnit: vi.fn(),
  updateLodgingUnit: vi.fn(),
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

describe('checkbox capture: admin lodging', () => {
  it('AliasUnitPicker.open', async () => {
    render(<PickerHarness />)
    await userEvent.click(screen.getByRole('searchbox', { name: 'Search units' }))
    expectFixture('checkbox', 'alias-unit-picker-open', boxSites(document.body))
  })

  it('LodgingUnitRow.default', () => {
    const { container } = render(
      <table>
        <tbody>
          <LodgingUnitRow
            unit={unit('u1', 'Cabin A')}
            depth={0}
            isSelected={false}
            onToggleSelect={vi.fn()}
            onEdit={vi.fn()}
            onConfirm={vi.fn()}
            onDeactivate={vi.fn()}
          />
        </tbody>
      </table>
    )
    expectFixture('checkbox', 'lodging-unit-row-default', boxSites(container))
  })

  it('UnitMapPositionField.default', () => {
    const { container } = render(<UnitMapPositionField unit={unit('u1', 'Cabin A')} />)
    expectFixture('checkbox', 'unit-map-position-field-default', boxSites(container))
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
    expectFixture('checkbox', 'lodging-unit-form-edit', boxSites(container))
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
    expectFixture('checkbox', 'unit-amenity-fieldset-default', boxSites(container))
  })

  it('JotformFormCard.default', () => {
    const { container } = render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <JotformFormCard row={FORM_ROW} year={2026} />
      </QueryClientProvider>
    )
    expectFixture('checkbox', 'jotform-form-card-default', boxSites(container))
  })
})
