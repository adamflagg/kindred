// Commit A for plan 10 (page chrome): the Season band (Rounds & budget), pinned on the
// unmigrated AidSeasonPage. Mocks follow pages/camperships/AidSeasonPage.test.tsx.
import { render } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import { BUDGET } from '../../components/camperships/season/budgetFixtures'
import { rulesDraft } from '../../components/camperships/season/rules/rulesFixtures'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({
    hasPermission: (p: string) => ['financial_aid.view'].includes(p),
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({
  useYear: () => 2027,
  useConfiguredYear: () => 2027,
}))
vi.mock('../../pages/PermissionDeniedPage', () => ({ default: () => <div>Permission denied</div> }))
vi.mock('../../hooks/camperships/useAidBudget', () => ({
  useAidBudget: () => ({ data: BUDGET, isLoading: false, error: null }),
}))
vi.mock('../../hooks/camperships/useAidRules', () => ({
  useAidRulesDraft: () => ({ data: rulesDraft(), isLoading: false, error: null }),
  useAidApprovedRules: () => ({ data: { season_done: false }, isLoading: false, error: null }),
}))
vi.mock('../../hooks/camperships/useAidSessionNames', () => ({
  useAidSessionNames: () => undefined,
  useAidSessionRecords: () => undefined,
}))
vi.mock('../../hooks/camperships/useAidSessionCatalog', () => ({
  useAidSessionCatalog: () => [],
  useAidSessionCatalogError: () => null,
}))
vi.mock('../../hooks/camperships/useLodgingCancelledSessions', () => ({
  useLodgingCancelledSessions: () => new Set<number>(),
}))
vi.mock('../../hooks/camperships/useAidRulesWrites', () => ({
  useAidApproveRules: () => ({ mutate: vi.fn(), isPending: false }),
  useFreshAidRulesDraft: () => () => Promise.resolve(rulesDraft()),
}))
vi.mock('../../components/camperships/season/RoundsBudgetTab', () => ({
  RoundsBudgetTab: () => <div>Rounds and budget body</div>,
  RoundsBudgetCsv: () => <button type="button">Download CSV</button>,
}))

const { default: AidSeasonPage } = await import('../../pages/camperships/AidSeasonPage')

beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-04-10T18:00:00Z'))
})
afterAll(() => {
  vi.useRealTimers()
})

describe('plan 10 capture: season band', () => {
  it('season-budget-band', () => {
    const view = render(
      <MemoryRouter initialEntries={['/aid/season/rounds-budget?as_of=2027-03-15']}>
        <Routes>
          <Route path="/aid/season/:tab?" element={<AidSeasonPage />} />
        </Routes>
      </MemoryRouter>
    )
    const el = view.container.querySelector('h1')?.closest('.rounded-xl')
    if (!el) throw new Error('no anchor')
    expectFixture('page-head', 'season-budget-band', normalisedOuterHtml(el))
  })
})
