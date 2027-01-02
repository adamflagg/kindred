// Kit capture 09a (checkbox): Camperships rules boxes (approval form, rule controls).
// Harnesses follow RuleControl.test and SeasonChrome's use of ApproveForm.
import { render as rtlRender, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { ApproveForm } from '../../components/camperships/season/rules/ApproveForm'
import { RuleControl } from '../../components/camperships/season/rules/RuleControl'
import { rulesDraft } from '../../components/camperships/season/rules/rulesFixtures'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'
import { CAPTURE_WAIT } from './wait'

const writes = vi.hoisted(() => ({ fresh: vi.fn() }))
vi.mock('../../hooks/camperships/useAidRulesWrites', () => ({
  useAidSaveRulesSections: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useAidApproveRules: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useFreshAidRulesDraft: () => writes.fresh,
}))
vi.mock('../../hooks/camperships/useAidSessionNames', () => ({
  useAidSessionNames: () => new Map<number, string>(),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))

const inRouter = (ui: ReactElement) => <MemoryRouter>{ui}</MemoryRouter>

const CONTEXT = {
  classes: ['camp', 'teen', 'family'],
  classLabels: new Map<string, string>(),
  pools: [{ key: 'pool_a', label: 'Pool A' }],
  sessions: [{ id: 1000101, name: 'Session 1' }],
  programs: [
    { key: 'summer', label: 'Summer' },
    { key: 'weekend', label: 'Weekend' },
  ],
  claimed: new Set<number>(),
}

describe('checkbox capture: camperships rules', () => {
  it('ApproveForm.default', async () => {
    writes.fresh.mockReset().mockImplementation(() => Promise.resolve(rulesDraft()))
    const { container } = rtlRender(
      inRouter(<ApproveForm initial="award_tables" onDone={vi.fn()} />)
    )
    await screen.findByText(/Approve sections of the rules draft/, undefined, CAPTURE_WAIT)
    expectFixture('checkbox', 'approve-form-default', boxSites(container))
  })

  it('RuleControl.checks', () => {
    const { container } = rtlRender(
      <div>
        <RuleControl
          path={['income', 'use_dependents']}
          value="true"
          spec={{ kind: 'yesno' }}
          raw="true"
          problem={null}
          onChange={vi.fn()}
        />
        <RuleControl
          path={['offset_programs']}
          value="summer"
          spec={{ kind: 'programs', options: CONTEXT.programs }}
          raw="summer"
          problem={null}
          onChange={vi.fn()}
        />
      </div>
    )
    expectFixture('checkbox', 'rule-control-checks', boxSites(container))
  })
})
