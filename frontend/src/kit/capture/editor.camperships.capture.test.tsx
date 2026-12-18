// Kit capture 09c (editor): Camperships fields. Harnesses follow UseFormControls.test.tsx,
// JumpBox.test.tsx, EditPlan.test.tsx and SandboxCards.test.tsx. ProgramsCostsEditor no longer has
// a price box (prices are shown, never typed: #3048), so its `costBox` look has no site left.
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { UseFormStrip } from '../../components/camperships/household/UseFormControls'
import { useFormsControl } from '../../components/camperships/household/useFormsControl'
import { householdPage } from '../../components/camperships/household/householdFixtures'
import { income } from '../../components/camperships/household/sectionsFixtures'
import { SANDBOX_DOC } from '../../components/camperships/season/scenarios/sandboxFixtures'
import { bindingOf } from '../../components/camperships/season/scenarios/sandboxModel'
import { SandboxIncomeCard } from '../../components/camperships/season/scenarios/SandboxIncomeCard'
import { SandboxTierCard } from '../../components/camperships/season/scenarios/SandboxTierCard'
import type { ApiAidHouseholdPage } from '../../types/api-types'
import { captionSites } from './captionSites'
import { expectFixture } from './fixture'

vi.mock('../../hooks/camperships/useAidWrites', () => ({
  useAidUseForm: () => ({ isPending: false, error: null, mutateAsync: vi.fn() }),
}))
vi.mock('../../hooks/camperships/useAidRulesWrites', () => ({
  useAidSaveRulesSection: () => ({ mutate: vi.fn(), isPending: false }),
}))
vi.mock('../../hooks/camperships/useAidJumpIndex', () => ({
  useAidJumpIndex: () => ({
    data: {
      year: 2027,
      households: [
        {
          household_cm_id: 1000001,
          family_name: 'Johnson',
          people: [{ person_cm_id: 1000002, name: 'Emma Johnson', role: 'camper' }],
        },
      ],
    },
    isPending: false,
    error: null,
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))

const FLAGS = [
  {
    code: 'income_conflict',
    detail: {
      fields: {
        total_gross_income: [
          { value: 84000, person_cm_ids: [1000002] },
          { value: 88000, person_cm_ids: [1000010] },
        ],
      },
      resolved_by_correction: false,
    },
  },
]

function FormsHarness({ page }: { page: ApiAidHouseholdPage }) {
  const control = useFormsControl(page)
  return <UseFormStrip page={page} income={page.incomes[0]!} control={control} />
}

function tier(edits: Record<string, string>) {
  const binding = bindingOf({
    recorded: SANDBOX_DOC,
    source: SANDBOX_DOC,
    edits: new Map(Object.entries(edits)),
    canEdit: true,
    type: vi.fn(),
    release: vi.fn(),
  })
  return <SandboxTierCard binding={binding} fitButton={null} fitAnswer={null} />
}

describe('editor capture: camperships', () => {
  it('UseFormControls.reason', () => {
    const page = householdPage({ incomes: [income({ flags: FLAGS })] })
    const { container } = render(<FormsHarness page={page} />)
    expectFixture('editor', 'use-form-controls-reason', captionSites(container))
  })

  it('SandboxBox.plain', () => {
    const { container } = render(tier({}))
    expectFixture('editor', 'sandbox-box-plain', captionSites(container))
  })

  it('SandboxBox.bad', () => {
    const { container } = render(tier({ 'tiers.width': '0' }))
    expectFixture('editor', 'sandbox-box-bad', captionSites(container))
  })

  it('SandboxBox.changed', () => {
    const { container } = render(tier({ 'awards.minimum': '125' }))
    expectFixture('editor', 'sandbox-box-changed', captionSites(container))
  })

  it('SandboxIncomeCard.default', () => {
    const binding = bindingOf({
      recorded: SANDBOX_DOC,
      source: SANDBOX_DOC,
      edits: new Map(),
      canEdit: true,
      type: vi.fn(),
      release: vi.fn(),
    })
    const { container } = render(<SandboxIncomeCard binding={binding} />)
    expectFixture('editor', 'sandbox-income-card-default', captionSites(container))
  })
})
