// Kit capture 09b (field): Camperships fields. Harnesses follow UseFormControls.test.tsx,
// JumpBox.test.tsx, EditPlan.test.tsx and SandboxCards.test.tsx. ProgramsCostsEditor no longer has
// a price box (prices are shown, never typed: #3048), so its `costBox` look has no site left.
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { UseFormStrip } from '../../components/camperships/household/UseFormControls'
import { useFormsControl } from '../../components/camperships/household/useFormsControl'
import { householdPage } from '../../components/camperships/household/householdFixtures'
import { income } from '../../components/camperships/household/sectionsFixtures'
import { EditPlan } from '../../components/camperships/season/EditPlan'
import { rulesDraft } from '../../components/camperships/season/rules/rulesFixtures'
import { SANDBOX_DOC } from '../../components/camperships/season/scenarios/sandboxFixtures'
import { bindingOf } from '../../components/camperships/season/scenarios/sandboxModel'
import { SandboxTierCard } from '../../components/camperships/season/scenarios/SandboxTierCard'
import { SeasonChromeContext } from '../../components/camperships/season/seasonChrome'
import { JumpBox } from '../../components/camperships/shell/JumpBox'
import type { ApiAidHouseholdPage, ApiAidRulesDraft } from '../../types/api-types'
import { fieldSites } from './fieldSites'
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

const CHROME = {
  notice: null,
  setNotice: () => undefined,
  approving: false,
  canApprove: false,
  editing: false,
  setEditing: () => undefined,
  setApproveBusy: () => undefined,
  openApprove: () => undefined,
  closeApprove: () => undefined,
  section: 'budget',
  done: false,
  locked: false,
  unreadable: null,
  unlocked: null,
  unlocking: false,
  openUnlock: () => undefined,
  closeUnlock: () => undefined,
  unlock: () => undefined,
  lockAgain: () => undefined,
  pastSeasonReason: null,
  relocks: 0,
} as unknown as React.ContextType<typeof SeasonChromeContext>

function budgetDraft(over: Partial<ApiAidRulesDraft> = {}): ApiAidRulesDraft {
  const d = rulesDraft()
  return {
    ...d,
    ...over,
    document: {
      ...d.document,
      budget: {
        total: '1000000',
        pools: {
          pool_a: { label: 'Pool A', share_pct: '90' },
          pool_b: { label: 'Pool B', share_pct: '10' },
        },
      },
    },
    sections: d.sections.map((s) =>
      s.section === 'budget' ? { ...s, fingerprint: 'fp-budget', changes: [] } : s
    ),
  }
}

function plan(draft: ApiAidRulesDraft) {
  return (
    <SeasonChromeContext.Provider value={CHROME}>
      <EditPlan
        draft={draft}
        pools={[
          { key: 'pool_a', label: 'Pool A' },
          { key: 'pool_b', label: 'Pool B' },
        ]}
        opened={{ total: '1000000', shares: { pool_a: '90', pool_b: '10' } }}
        typed={{ total: '1000000', shares: { pool_a: '90', pool_b: '10' } }}
        shareNote={11}
        inEffectTotal={null}
        onType={vi.fn()}
        onClose={vi.fn()}
      />
    </SeasonChromeContext.Provider>
  )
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

describe('field capture: camperships', () => {
  it('UseFormControls.reason', () => {
    const page = householdPage({ incomes: [income({ flags: FLAGS })] })
    const { container } = render(<FormsHarness page={page} />)
    expectFixture('field', 'use-form-controls-reason', fieldSites(container))
  })

  it('JumpBox.default', () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/aid/requests']}>
        <JumpBox />
      </MemoryRouter>
    )
    expectFixture('field', 'jump-box-default', fieldSites(container, { withParent: true }))
  })

  it('EditPlan.split', () => {
    const { container } = render(plan(budgetDraft()))
    expectFixture('field', 'edit-plan-split', fieldSites(container))
  })

  it('EditPlan.locked', () => {
    const { container } = render(plan(budgetDraft({ budget_total_locked: true })))
    expectFixture('field', 'edit-plan-locked', fieldSites(container))
  })

  it('SandboxBox.plain', () => {
    const { container } = render(tier({}))
    expectFixture('field', 'sandbox-box-plain', fieldSites(container))
  })

  it('SandboxBox.bad', () => {
    const { container } = render(tier({ 'tiers.width': '0' }))
    expectFixture('field', 'sandbox-box-bad', fieldSites(container))
  })

  it('SandboxBox.changed', () => {
    const { container } = render(tier({ 'awards.minimum': '125' }))
    expectFixture('field', 'sandbox-box-changed', fieldSites(container))
  })
})
