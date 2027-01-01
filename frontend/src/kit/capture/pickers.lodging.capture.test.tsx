// Commit A for plan 05, lodging admin: select and row-picker looks pinned on the unmigrated code.
// Setups follow LodgingUnitForm.test and JotformQueue.formIcon.test.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, it, vi } from 'vitest'

import { BedInventoryEditor } from '../../components/admin/lodging/BedInventoryEditor'
import { JotformFormCard } from '../../components/admin/lodging/JotformFormCard'
import { JotformQueue } from '../../components/admin/lodging/JotformQueue'
import { UnitAmenityFieldset } from '../../components/admin/lodging/UnitAmenityFieldset'
import { amenitiesOf } from '../../components/admin/lodging/unitAmenities'
import { UnitIdentityFields } from '../../components/admin/lodging/UnitIdentityFields'
import { JOTFORM_ROLE_LABELS } from '../../components/admin/lodging/jotformRoles'
import { around, capture } from './pickerHelpers'

const act = { mutate: vi.fn(), isPending: false }
const queue = { data: undefined as unknown, isLoading: false, error: null as Error | null }
vi.mock('../../hooks/useJotformAdmin', () => ({
  useJotformWeekendQueue: () => queue,
  useJotformSubmissionAction: () => act,
  useSaveJotformForm: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useJotformPull: () => ({ pull: vi.fn(), isPulling: false }),
}))

const SESSION = 1000002
const ROW = '6600000000000000031'

beforeEach(() => {
  queue.data = {
    year: 2026,
    session_cm_id: SESSION,
    unmatched: [
      {
        submission_id: ROW,
        session_cm_id: SESSION,
        submitted_name: 'Emma Johnson',
        submitted_at: '2026-08-31 09:00:00',
        match_status: 'unmatched',
        suggestions: [],
        write_in_suggestion: 'u_fern/Kitchen crew',
      },
    ],
    resolved: [],
    write_in_options: [
      {
        option_id: 'u_elm/Liv C.',
        session_cm_id: SESSION,
        unit_id: 'u_elm',
        unit_name: 'Elm 1',
        occupant_name: 'Liv C.',
        linked_filers: ['Olivia Chen'],
      },
      {
        option_id: 'u_fern/Kitchen crew',
        session_cm_id: SESSION,
        unit_id: 'u_fern',
        unit_name: 'Fern 1',
        occupant_name: 'Kitchen crew',
        linked_filers: [],
      },
    ],
    duplicates: [],
    guests: [
      {
        person_cm_id: 1000006,
        display_name: 'Liam Garcia',
        session_cm_id: SESSION,
        has_submission: true,
      },
      {
        person_cm_id: 1000007,
        display_name: 'Samuel Johnson',
        session_cm_id: SESSION,
        has_submission: false,
      },
    ],
  }
})

const AREAS = [
  { id: 'area1', name: 'Lakeside', code: 'lakeside', map_x: 0, map_y: 0, sort_order: 1 },
  { id: 'area2', name: 'Ridge', code: 'ridge', map_x: 0, map_y: 0, sort_order: 2 },
]
const unit = (id: string, name: string, over: Record<string, unknown> = {}) =>
  ({
    id,
    name,
    code: id,
    area: 'area1',
    parent_unit: '',
    map_x: 0,
    map_y: 0,
    sleeps: 4,
    beds: null,
    is_container: false,
    inventory_class: 'family_pool',
    ...over,
  }) as never

describe('plan 05 capture: lodging unit form selects', () => {
  it('captures unit-identity-fields', async () => {
    const view = render(
      <UnitIdentityFields
        value={{ name: 'Ridge 1', code: 'ridge-1', area: 'area1', parent_unit: '' }}
        onChange={vi.fn()}
        areas={AREAS as never}
        units={[unit('b1', 'Main Lodge', { is_container: true }), unit('u1', 'Ridge 1')]}
        unitId="u1"
        inventoryClass="family_pool"
        onInventoryClassChange={vi.fn()}
      />
    )
    await capture('unit-identity-fields', view.container)
  })

  it('captures unit-amenity-fieldset', async () => {
    const view = render(
      <UnitAmenityFieldset
        value={amenitiesOf()}
        onChange={vi.fn()}
        bathroomGroups={[]}
        shareParent={unit('b1', 'Main Lodge', { is_container: true })}
        sharePeers={[]}
        shareCandidates={[unit('u2', 'Ridge 2')]}
        onAddSharePeer={vi.fn()}
        onRemoveSharePeer={vi.fn()}
        shareability=""
        onShareabilityChange={vi.fn()}
        inventoryClass="family_pool"
        isContainer={false}
      />
    )
    await capture('unit-amenity-fieldset', view.container)
  })

  it('captures bed-inventory-editor', async () => {
    const view = render(
      <BedInventoryEditor beds={[{ type: 'twin', count: 2 }]} onChange={vi.fn()} />
    )
    await capture('bed-inventory-editor', view.container)
  })
})

describe('plan 05 capture: Jotform selects', () => {
  it('captures jotform-form-card-selects', async () => {
    const roles = Object.keys(JOTFORM_ROLE_LABELS)
    const view = render(
      <JotformFormCard
        year={2026}
        row={{
          session_cm_id: SESSION,
          session_name: "Women's Weekend",
          form_id: '260000000000001',
          form_title: 'Weekend 2026',
          enabled: true,
          questions: [
            { question_id: '3', text: 'Parent name' },
            { question_id: '4', text: 'Camper name' },
          ],
          field_map: Object.fromEntries(roles.map((r) => [r, '3'])),
          field_map_meta: {},
        }}
      />
    )
    await capture(
      'jotform-form-card-selects',
      around(...Array.from(view.container.querySelectorAll('button[aria-haspopup="listbox"]')))
    )
  })

  async function pickerRow() {
    render(<JotformQueue year={2026} sessionCmId={SESSION} scenario="" />)
    const item = screen.getByTestId(`jotform-unmatched-${ROW}`)
    return within(item).getByRole('button', { name: 'Guest for Emma Johnson' })
  }

  it('captures jotform-row-picker', async () => {
    const button = await pickerRow()
    await capture('jotform-row-picker', button.parentElement)
  })

  it('captures jotform-row-picker-open', async () => {
    const button = await pickerRow()
    await userEvent.click(button)
    await capture('jotform-row-picker-open', button.parentElement)
  })
})
