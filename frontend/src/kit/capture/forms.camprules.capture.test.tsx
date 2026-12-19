// Kit capture 09a (checkbox): Camperships rules boxes (Programs and costs editor, approval form, rule
// controls). Harnesses follow ProgramsCostsCard.test, RuleControl.test and SeasonChrome's use of ApproveForm.
import { render as rtlRender, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { ApproveForm } from '../../components/camperships/season/rules/ApproveForm'
import { ProgramsCostsCard } from '../../components/camperships/season/rules/ProgramsCostsCard'
import { ProgramsCostsEditor } from '../../components/camperships/season/rules/ProgramsCostsEditor'
import {
  CATALOG,
  GROUPS,
  pcDoc,
  pricesOf,
} from '../../components/camperships/season/rules/programsCostsFixtures'
import { RuleControl } from '../../components/camperships/season/rules/RuleControl'
import { rulesDraft } from '../../components/camperships/season/rules/rulesFixtures'
import type { ApiAidRulesDraft } from '../../types/api-types'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'
import { CAPTURE_WAIT } from './wait'

// jsdom measures every height as 0: the flow is mocked to one column, as ProgramsCostsCard.test does.
vi.mock('../../components/camperships/season/rules/useFlowColumns', () => ({
  useFlowColumns: () => ({
    ref: { current: null },
    cut: (heights: number[]) => [heights.map((_, index) => ({ index, continued: false }))],
  }),
}))

function editDraft(): ApiAidRulesDraft {
  const base = rulesDraft()
  const d = pcDoc()
  return {
    ...base,
    document: {
      ...base.document,
      programs: d.programs,
      cost: d.cost,
      budget: { ...base.document.budget, pools: d.pools },
    },
    sections: base.sections.map((sec) =>
      sec.section === 'programs' || sec.section === 'cost'
        ? { ...sec, fingerprint: `fp-${sec.section}` }
        : sec
    ),
  }
}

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
  it('ProgramsCostsEditor.default', () => {
    writes.fresh.mockReset().mockImplementation(() => Promise.resolve(editDraft()))
    const base = pcDoc()
    const editor = (
      <ProgramsCostsEditor
        draft={editDraft()}
        prices={pricesOf(base)}
        groups={GROUPS}
        sessions={CATALOG}
        cancelled={new Set<number>()}
        onDone={vi.fn()}
      />
    )
    const wrap = (d: ReturnType<typeof pcDoc>) => ({
      programs: d.programs,
      cost: d.cost,
      budget: { pools: d.pools },
    })
    const { container } = rtlRender(
      inRouter(
        <ProgramsCostsCard
          document={wrap(base)}
          prices={pricesOf(base)}
          approved={wrap(base)}
          approvedVersion={3}
          groups={GROUPS}
          sessions={CATALOG}
          cancelled={new Set<number>()}
          status={{ pill: 'In effect', tone: 'emerald', meta: '', note: null }}
          issues={[]}
          canEdit
          onEdit={vi.fn()}
          editor={editor}
        />
      )
    )
    expectFixture('checkbox', 'programs-costs-editor-default', boxSites(container))
  })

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
