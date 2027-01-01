// Commit A for plan 05, Family Camp: select, listbox and search-panel looks pinned on the unmigrated code.
// Setups follow WriteInCard.test, AssignFamilyModal.test, AddHouseholdPicker.test and AddToGroupPicker.test.
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, vi } from 'vitest'

import { AddHouseholdPicker } from '../../components/weekend/AddHouseholdPicker'
import { AddToGroupPicker } from '../../components/weekend/AddToGroupPicker'
import { AssignFamilyModal } from '../../components/weekend/AssignFamilyModal'
import { WeekendScenarioPicker } from '../../components/weekend/WeekendScenarioPicker'
import { WriteInCard } from '../../components/weekend/WriteInCard'
import type { FriendGroupRow } from '../../types/friendGroups'
import type { RosterPartyRow } from '../../types/lodging'
import { capture, must } from './pickerHelpers'
import { aidPicker } from '../../test/aidPicker'

vi.mock('../../hooks/useScenario', () => ({
  useScenario: () => ({
    currentScenario: { id: 'sc1', name: 'Balanced Cabins v3' },
    scenarios: [
      { id: 'sc1', name: 'Balanced Cabins v3' },
      { id: 'sc2', name: 'Strict Grades' },
    ],
    selectScenario: vi.fn(),
    isLoading: false,
  }),
}))
vi.mock('../../components/NewScenarioModal', () => ({ default: () => null }))
vi.mock('../../components/ScenarioManagementModal', () => ({ default: () => null }))

const q = (sel: string) => document.querySelector(sel)

function party(overrides: Partial<RosterPartyRow> = {}): RosterPartyRow {
  return {
    grain: 'household',
    household_cm_id: 201,
    person_cm_id: 0,
    display_name: 'The Chen Family',
    sort_name: 'Chen',
    adults: [{ adult_number: 1, display_name: 'Olivia Chen', relationship: 'Mother' }],
    children: [],
    party_size: 1,
    unit_code: '',
    unit_name: '',
    unit_codes: [],
    is_merged_slot: false,
    arrival_eta: '',
    is_returning: false,
    ...overrides,
  }
}

function group(overrides: Partial<FriendGroupRow> = {}): FriendGroupRow {
  return {
    group_id: 'group-1',
    year: 2026,
    session_cm_id: 5001,
    name: 'The Chen Family',
    color: '#84cc16',
    source: 'staff_manual',
    ...overrides,
  }
}

describe('plan 05 capture: WriteInCard edit fields', () => {
  it('captures write-in-card-edit', async () => {
    render(
      <WriteInCard
        occupant={{ name: 'Liam Garcia', note: 'Kitchen lead, Fri–Sun', partySize: null }}
        onEdit={() => undefined}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Edit write-in Liam Garcia' }))
    await capture('write-in-card-edit', screen.getByTestId('write-in-edit-fields'))
  })
})

describe('plan 05 capture: AssignFamilyModal selects', () => {
  const unit = {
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
  function modal() {
    render(
      <AssignFamilyModal
        isOpen
        onClose={vi.fn()}
        unit={unit as never}
        parties={[
          party({
            household_cm_id: 101,
            display_name: 'Johnson',
            sort_name: 'Johnson',
            adults: [{ adult_number: 1, display_name: 'Emma Johnson', relationship: 'Mother' }],
          }),
        ]}
        units={[]}
        occupants={2}
        onSelect={vi.fn()}
        onWriteIn={vi.fn()}
        jotformFilings={[
          { submissionId: '6600000000000000031', name: 'Emma Johnson', nametag: 'Emma' },
          { submissionId: '6600000000000000032', name: 'Liam Garcia', nametag: 'Liam' },
        ]}
      />
    )
  }

  it('captures assign-family-filing', async () => {
    modal()
    await capture(
      'assign-family-filing',
      must(aidPicker('Jotform filing').parentElement?.parentElement, 'the field')
    )
  })

  it('captures assign-family-write-in', async () => {
    modal()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Burst pipe' } })
    await capture('assign-family-write-in', screen.getByTestId('write-in-fields'))
  })
})

describe('plan 05 capture: WeekendScenarioPicker', () => {
  it('captures weekend-scenario-picker', async () => {
    render(<WeekendScenarioPicker sessionCmId={5001} canManage scenario="sc1" />)
    await capture(
      'weekend-scenario-picker',
      screen.getByRole('button', { name: 'Scenario' }).parentElement
    )
  })

  it('captures weekend-scenario-picker-open', async () => {
    render(<WeekendScenarioPicker sessionCmId={5001} canManage scenario="sc1" />)
    const button = screen.getByRole('button', { name: 'Scenario' })
    await userEvent.click(button)
    await capture('weekend-scenario-picker-open', button.parentElement)
  })
})

describe('plan 05 capture: group pickers', () => {
  function households() {
    render(
      <AddHouseholdPicker
        groupName="The Chen Family"
        households={[
          party(),
          party({
            household_cm_id: 202,
            display_name: 'The Garcia Family',
            sort_name: 'Garcia',
            adults: [{ adult_number: 1, display_name: 'Liam Garcia', relationship: 'Father' }],
          }),
        ]}
        memberCmIds={new Set()}
        householdToGroup={new Map([[202, group({ group_id: 'group-2', name: 'Lakeside pals' })]])}
        disabled={false}
        onAdd={vi.fn()}
      />
    )
  }

  it('captures add-household-open', async () => {
    households()
    await userEvent.click(screen.getByRole('button', { name: /add household/i }))
    await capture('add-household-open', q('[data-panel="add-household-picker"]'))
  })

  it('captures add-household-empty', async () => {
    households()
    await userEvent.click(screen.getByRole('button', { name: /add household/i }))
    await userEvent.type(screen.getByPlaceholderText('Filter households…'), 'zzz')
    await capture('add-household-empty', q('[data-panel="add-household-picker"]'))
  })

  it('captures add-to-group-open', async () => {
    render(
      <AddToGroupPicker
        groups={[group(), group({ group_id: 'group-2', name: 'Lakeside pals', color: '#38bdf8' })]}
        onSelect={vi.fn()}
        disabled={false}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: /add to group/i }))
    await capture('add-to-group-open', q('[data-panel="add-to-group-picker"]'))
  })
})
