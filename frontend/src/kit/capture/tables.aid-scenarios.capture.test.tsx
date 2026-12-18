// Commit A for plan 04 (tables, Camperships scenarios): the compare table and the sandbox cards' tables.
import { render } from '@testing-library/react'
import { describe, it, vi } from 'vitest'

import { RULES_DOCUMENT } from '../../components/camperships/season/rules/rulesFixtures'
import { rulesVocabulary } from '../../components/camperships/season/rules/rulesModel'
import { CompareTable } from '../../components/camperships/season/scenarios/CompareTable'
import {
  compareOut,
  OPTIONS,
  workspace,
} from '../../components/camperships/season/scenarios/scenarioFixtures'
import { SandboxEquityCard } from '../../components/camperships/season/scenarios/SandboxEquityCard'
import { SandboxTierCard } from '../../components/camperships/season/scenarios/SandboxTierCard'
import { SANDBOX_DOC } from '../../components/camperships/season/scenarios/sandboxFixtures'
import { bindingOf } from '../../components/camperships/season/scenarios/sandboxModel'
import type { ApiAidCompareColumn } from '../../types/api-types'
import { expectFixture } from './fixture'
import { tablesOf } from './tablesOf'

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
const [draftColumn, a1] = compareOut().columns
const KEPT_A1: ApiAidCompareColumn = { ...a1!, code: 'A1' }
const KEPT_B: ApiAidCompareColumn = { ...a1!, code: 'B', up: 4, down: 1 }
const NAMES = rulesVocabulary((s) => (RULES_DOCUMENT as Record<string, unknown>)[s])

function sandbox(edits: Record<string, string> = {}) {
  return bindingOf({
    recorded: SANDBOX_DOC,
    source: SANDBOX_DOC,
    edits: new Map(Object.entries(edits)),
    canEdit: true,
    type: vi.fn(),
    release: vi.fn(),
  })
}

describe('Camperships scenario tables', () => {
  it('aid-compare-table', () => {
    const { container } = render(
      <CompareTable
        compare={compareOut({ columns: [draftColumn!, KEPT_A1, KEPT_B] })}
        loading={false}
        error={null}
        stale={false}
        workspace={WS}
        held
        lastSeason
        requestSet={{ kind: 'all' }}
        byTier={false}
        locked={false}
        draftName="from B · 1 change"
        effectName="Rules v4"
        names={NAMES}
        canEdit
        printedOn="Feb 3, 2027"
        onPromote={vi.fn()}
        onRename={vi.fn()}
      />
    )
    expectFixture('table', 'aid-compare-table', tablesOf(container))
  })

  it('aid-sandbox-equity-card', () => {
    const { container } = render(<SandboxEquityCard binding={sandbox()} />)
    expectFixture('table', 'aid-sandbox-equity-card', tablesOf(container, 'table', 1))
  })

  it('aid-sandbox-tier-card', () => {
    const { container } = render(
      <SandboxTierCard
        binding={sandbox()}
        fitButton={<button type="button">Fit to Budget</button>}
        fitAnswer={null}
      />
    )
    expectFixture('table', 'aid-sandbox-tier-card', tablesOf(container, 'table', 1))
  })
})
