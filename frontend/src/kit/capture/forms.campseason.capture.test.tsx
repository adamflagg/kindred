// Kit capture 09a (checkbox): Camperships season boxes (scenario compare, equity card, promotion dialog)
// and the history / grid toolbar boxes. Harnesses follow tables.aid-scenarios.capture,
// MakeRulesDraftDialog.test, toolbars.camperships.capture and GridFiltersBar.test.
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { MemoryRouter } from 'react-router'
import { describe, it, vi } from 'vitest'

import { ShowIdsToggle } from '../../components/camperships/requests/GridFiltersBar'
import { HistoryFilters } from '../../components/camperships/season/HistoryFilters'
import type { HistoryFilters as Filters } from '../../components/camperships/season/historyModel'
import { CompareTools } from '../../components/camperships/season/scenarios/CompareTable'
import { columnChoices } from '../../components/camperships/season/scenarios/compareModel'
import { MakeRulesDraftDialog } from '../../components/camperships/season/scenarios/MakeRulesDraftDialog'
import { OPTIONS, workspace } from '../../components/camperships/season/scenarios/scenarioFixtures'
import { SandboxEquityCard } from '../../components/camperships/season/scenarios/SandboxEquityCard'
import { SANDBOX_DOC } from '../../components/camperships/season/scenarios/sandboxFixtures'
import { bindingOf, enabledKey } from '../../components/camperships/season/scenarios/sandboxModel'
import type { ApiAidPromotionPreview } from '../../types/api-types'
import { expectFixture } from './fixture'
import { boxSites } from './formsSites'

const PREVIEW: ApiAidPromotionPreview = {
  code: 'A1',
  origin_version: 3,
  base_version: 4,
  sections: [
    {
      section: 'award_tables',
      changes: [
        { path: ['general', 'tiers', '2', 'r1_pct'], kind: 'changed', before: '55', after: '58' },
      ],
      warning: {
        kind: 'unapproved_edit',
        by: 'Test User',
        at: '2027-01-21T17:00:00Z',
        via: 'B2',
        token: 'tok-1',
      },
    },
  ],
  unchanged: ['income', 'tiers'],
}

vi.mock('../../hooks/camperships/useAidPromotion', () => ({
  useAidPromotionPreview: (code: string | null) => ({
    data: code === null ? undefined : PREVIEW,
    isLoading: false,
    error: null,
  }),
  useAidMakeRulesDraft: () => ({ isPending: false, reset: vi.fn(), mutate: vi.fn() }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => 2027 }))

const WS = workspace({
  pricing_version: 4,
  options: OPTIONS.map((o) =>
    o.code === 'B'
      ? { ...o, promotable: true }
      : {
          ...o,
          promotable: false,
          blocked: 'changes Round 1 settings, locked since Round 1 posted',
        }
  ),
})
const NONE: Filters = {
  kind: null,
  actor: null,
  since: null,
  until: null,
  q: '',
  intake: false,
  page: 1,
}

function PromotionHarness() {
  const [code, setCode] = useState<string | null>(null)
  return (
    <>
      <button type="button" onClick={() => setCode('A1')}>
        Make A1 the Rules Draft…
      </button>
      <MakeRulesDraftDialog
        code={code}
        names={{ pools: {}, programs: { ffp: 'FFP' }, decisionTypes: {}, criteria: {} }}
        onClose={() => setCode(null)}
      />
    </>
  )
}

describe('checkbox capture: camperships season', () => {
  it('CompareTable.byTier', () => {
    const { container } = render(
      <CompareTools
        choices={columnChoices(WS, false)}
        checked={['rules', 'kept:A']}
        onToggle={vi.fn()}
        byTier={false}
        onByTier={vi.fn()}
      />
    )
    expectFixture('checkbox', 'compare-table-by-tier', boxSites(container))
  })

  it('MakeRulesDraftDialog.open', async () => {
    render(
      <MemoryRouter initialEntries={['/aid/season/scenarios?compare=A1']}>
        <PromotionHarness />
      </MemoryRouter>
    )
    await userEvent.click(screen.getByRole('button', { name: 'Make A1 the Rules Draft…' }))
    expectFixture('checkbox', 'make-rules-draft-dialog-open', boxSites(document.body))
  })

  it('SandboxEquityCard.changed', () => {
    const binding = (edits: Record<string, string>) =>
      bindingOf({
        recorded: SANDBOX_DOC,
        source: SANDBOX_DOC,
        edits: new Map(Object.entries(edits)),
        canEdit: true,
        type: vi.fn(),
        release: vi.fn(),
      })
    const plain = render(<SandboxEquityCard binding={binding({})} />)
    const unchanged = boxSites(plain.container)
    plain.unmount()
    // Criterion 1 starts unchecked, so ticking it is the "changed" outline.
    const edited = render(<SandboxEquityCard binding={binding({ [enabledKey(1)]: 'true' })} />)
    expectFixture(
      'checkbox',
      'sandbox-equity-card-changed',
      `${unchanged}\n<!-- next -->\n${boxSites(edited.container)}`
    )
  })

  it('HistoryFilters.default', () => {
    const { container } = render(
      <HistoryFilters
        filters={NONE}
        actors={['finance@example.com', 'system:intake']}
        kindCounts={[
          { kind: 'rules', operations: 15 },
          { kind: 'offers', operations: 73 },
        ]}
        total={112}
        canSeeRules
        counting={false}
        onChange={vi.fn()}
        onClear={vi.fn()}
      />
    )
    expectFixture('checkbox', 'history-filters-default', boxSites(container))
  })

  it('ShowIdsToggle.default', () => {
    const { container } = render(<ShowIdsToggle showIds={false} onChange={vi.fn()} />)
    expectFixture('checkbox', 'show-ids-toggle-default', boxSites(container))
  })
})
