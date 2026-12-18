// Commit A for plan 04 (tables, Camperships rules): the equity, named awards and checks tables,
// the tier grid, and every settings table of the read-only section view.
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { CardTables } from '../../components/camperships/season/rules/CardTables'
import { contentOf, RULES_DOCUMENT } from '../../components/camperships/season/rules/rulesFixtures'
import type { RulesNames, StatusWords } from '../../components/camperships/season/rules/rulesModel'
import { SectionView } from '../../components/camperships/season/rules/SectionView'
import { TierGridCard } from '../../components/camperships/season/rules/TierGridCard'
import { bandsOf } from '../../components/camperships/season/rules/tierGrid'
import type { ApiAidRulesDocument } from '../../types/api-types'
import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'

const NAMES: RulesNames = {
  section: 'equity',
  pools: { pool_a: 'Pool A', pool_b: 'Pool B' },
  programs: { summer: 'Summer', weekend: 'Weekend' },
  decisionTypes: {},
  criteria: {},
  sessions: new Map([
    [1000101, 'Session 1'],
    [1000102, 'Session 2'],
    [1000201, 'Weekend A'],
  ]),
}

const EQUITY = {
  criteria: [
    {
      key: 'first_gen',
      label: 'First generation',
      source: 'camper',
      field: 'first_gen',
      also_fields: ['first_gen_other'],
      match: 'equals_any',
      values: ['yes'],
      min_value: null,
      enabled: true,
    },
    {
      key: 'pronouns',
      label: 'Pronouns',
      source: 'camper',
      field: 'pronouns',
      also_fields: [],
      match: 'contains_any',
      values: ['they', 'non-binary'],
      min_value: null,
      enabled: false,
    },
    {
      key: 'dependents',
      label: 'Dependents at or above 3',
      source: 'household',
      field: 'dependents',
      also_fields: [],
      match: 'at_least',
      values: [],
      min_value: '3',
      enabled: true,
    },
  ],
  weights: {
    summer: { first_gen: '0.5', pronouns: '0.5', dependents: '1' },
    family: { first_gen: '0', pronouns: '0', dependents: '0' },
  },
  aggregation: 'ceil',
  max_shift: null,
}

const AWARDS = {
  minimum: '150',
  decision_types: {
    appeal_top_up: {
      label: 'Appeal top-up',
      kind: 'top_up',
      round: 2,
      amount: '300',
      extra_amount: '0',
      allows_appeal: true,
      counts_toward_budget: true,
    },
    full_cost_program: {
      label: 'Full-cost program',
      kind: 'full_cost',
      round: 1,
      amount: null,
      extra_amount: '75',
      allows_appeal: true,
      counts_toward_budget: true,
    },
    named_full_cost_fund: {
      label: 'Named full-cost fund',
      kind: 'full_cost_after_aid',
      round: 1,
      amount: null,
      extra_amount: '0',
      allows_appeal: false,
      counts_toward_budget: false,
    },
  },
}

const CHECKS = {
  checks: {
    income_above: { enabled: true, severity: 'hold', threshold: '250000' },
    placeholder_income: { enabled: false, severity: 'warn', threshold: null },
  },
}

const DOC: ApiAidRulesDocument = {
  ...RULES_DOCUMENT,
  tiers: { ...RULES_DOCUMENT.tiers, bands: bandsOf(0, 35000, 3), income_ceiling: null },
  award_tables: {
    summer: {
      inherits: null,
      tiers: { '1': { r1_pct: '90' }, '2': { r1_pct: '75' }, '3': { r1_pct: '55' } },
      overrides: {},
    },
    teen: { inherits: 'summer', tiers: {}, overrides: { '2': { r1_pct: '70' } } },
    family: { inherits: 'summer', tiers: {}, overrides: {} },
  },
  round2: {
    ...RULES_DOCUMENT.round2,
    tables: {
      summer: {
        inherits: null,
        tiers: { '1': { total_pct: '95' }, '2': { total_pct: '85' }, '3': { total_pct: '65' } },
        overrides: {},
      },
      teen: { inherits: 'summer', tiers: {}, overrides: {} },
      family: { inherits: 'summer', tiers: {}, overrides: {} },
    },
  },
  programs: {
    summer: {
      ...(RULES_DOCUMENT.programs['summer'] as Record<string, unknown>),
      equity_class: 'summer',
    },
    weekend: {
      ...(RULES_DOCUMENT.programs['weekend'] as Record<string, unknown>),
      equity_class: 'family',
    },
  },
}

const GRID_NAMES: RulesNames = {
  section: 'award_tables',
  pools: {},
  programs: {},
  decisionTypes: {},
  criteria: {},
}
const LOCKED: StatusWords = {
  pill: 'Locked',
  tone: 'stone',
  meta: 'in use since Mar 9, 2027 · Test User',
  note: null,
}
const STATUSES = new Map([
  ['tiers', LOCKED],
  ['award_tables', LOCKED],
  ['round2', LOCKED],
] as const)

function cardTables(section: 'equity' | 'awards' | 'quality_checks', content: unknown) {
  return render(
    <MemoryRouter>
      <CardTables
        section={section}
        content={content as never}
        approved={null}
        names={NAMES}
        details={false}
        dependentsMode="income_reduction"
      />
    </MemoryRouter>
  )
}

describe('Camperships rules tables', () => {
  it('aid-card-tables-equity', () => {
    const { container } = cardTables('equity', EQUITY)
    expectFixture('table', 'aid-card-tables-equity', tablesOf(container, 'table', 1))
  })

  it('aid-card-tables-awards', () => {
    const { container } = cardTables('awards', AWARDS)
    expectFixture('table', 'aid-card-tables-awards', tablesOf(container, 'table', 1))
  })

  it('aid-card-tables-checks', () => {
    const { container } = cardTables('quality_checks', CHECKS)
    expectFixture('table', 'aid-card-tables-checks', tablesOf(container, 'table', 1))
  })

  it('aid-tier-grid-card', () => {
    const { container } = render(
      <TierGridCard
        document={DOC}
        approved={null}
        approvedVersion={3}
        names={GRID_NAMES}
        statuses={STATUSES}
        changesBySection={{}}
        issuesBySection={{}}
        canEdit
        onEdit={vi.fn()}
        editing={null}
      />
    )
    expectFixture('table', 'aid-tier-grid-card', tablesOf(container, 'table', 1))
  })

  it('aid-rules-section-view', () => {
    const sections = [
      'tiers',
      'award_tables',
      'cost',
      'round2',
      'budget',
      'quality_checks',
    ] as const
    const parts = sections.map((s) => {
      const { container, unmount } = render(<SectionView content={contentOf(s)} />)
      const html = tablesOf(container)
      unmount()
      return html
    })
    expectFixture('table', 'aid-rules-section-view', parts.join('\n\n'))
  })
})
