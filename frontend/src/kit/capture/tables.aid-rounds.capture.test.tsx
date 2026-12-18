// Commit A for plan 04 (tables, Camperships Rounds & budget): the ruled rounds table and the four
// fold-line tables (stands, below the line, demand, types), with every section and a pool open.
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { BUDGET } from '../../components/camperships/season/budgetFixtures'
import { RoundsBudgetTab } from '../../components/camperships/season/RoundsBudgetTab'
import { rulesDraft } from '../../components/camperships/season/rules/rulesFixtures'
import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'

vi.mock('../../hooks/camperships/useAidBudget', () => ({
  useAidBudget: () => ({ data: BUDGET, isLoading: false, error: null }),
}))
vi.mock('../../components/camperships/intake/AidOnNoRequestPanel', () => ({
  AidOnNoRequestPanel: ({ pool }: { pool: string | null }) => (
    <div data-testid="aid-on-no-request-panel" data-pool={pool ?? 'all'} />
  ),
}))
vi.mock('../../hooks/camperships/useAidDefinitions', () => ({
  useAidDefinitions: () => ({
    notes: [],
    numberOf: () => null,
    isPending: false,
    error: null,
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: (p: string) => ['financial_aid.view', 'financial_aid.casework'].includes(p),
  }),
}))
vi.mock('../../hooks/camperships/useAidRules', () => ({
  useAidRulesDraft: () => ({ data: rulesDraft(), isLoading: false, error: null }),
}))
vi.mock('../../hooks/camperships/useAidRulesWrites', () => ({
  useAidApproveRules: () => ({ mutate: vi.fn(), isPending: false }),
  useFreshAidRulesDraft: () => () => Promise.resolve(rulesDraft()),
  useAidSaveRulesSection: () => ({ mutate: vi.fn(), isPending: false }),
}))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-04-10T18:00:00Z'))
})
afterEach(() => {
  vi.useRealTimers()
})

describe('Rounds & budget tables', () => {
  it('aid-rounds-budget-tab', () => {
    const { container } = render(
      <MemoryRouter
        initialEntries={[
          '/aid/season/rounds-budget?open=pool_a,lines:stands,lines:below,lines:demand,lines:types',
        ]}
      >
        <RoundsBudgetTab />
      </MemoryRouter>
    )
    expectFixture('table', 'aid-rounds-budget-tab', tablesOf(container, 'table', 1))
  })
})
