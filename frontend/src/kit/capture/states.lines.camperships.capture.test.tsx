// Capture proof for family `state` (07b, commit A): camperships rules and definitions states.
// Pinned on UNMIGRATED code; later commits must leave each fixture byte-equal.
/**
 * Season › Rules on screen (spec §6, §7.5; D39, D76), as chapters under a chapter bar. The reads are mocked with
 * rulesFixtures' invented 2027 rules; finance holds `rules`, the registrar doesn't.
 */
import { render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { beforeEach, describe, it, vi } from 'vitest'

import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'
import { AidApiError } from '../../services/camperships/aidApi'
import type { ApiAidApprovedRules, ApiAidRulesDraft } from '../../types/api-types'
import { CATALOG } from '../../components/camperships/season/rules/programsCostsFixtures'
import { APPROVED_RULES, rulesDraft } from '../../components/camperships/season/rules/rulesFixtures'
import {
  ApproveButton,
  SeasonChromeProvider,
  UnlockButton,
} from '../../components/camperships/season/SeasonChrome'
import { RulesTab } from '../../components/camperships/season/rules/RulesTab'

interface Read<T> {
  data: T | undefined
  isLoading: boolean
  error: Error | null
}
let approved: Read<ApiAidApprovedRules>
let draft: Read<ApiAidRulesDraft>
const askedVersion: Array<number | null> = []
vi.mock('../../hooks/camperships/useAidRules', () => ({
  useAidApprovedRules: (version: number | null, { enabled = true } = {}) => {
    if (enabled) askedVersion.push(version)
    return enabled ? approved : { data: undefined, isLoading: false, error: null }
  },
  useAidRulesDraft: ({ enabled = true } = {}) =>
    enabled ? draft : { data: undefined, isLoading: false, error: null },
}))
// The editing has its own tests (RulesEditing.test.tsx); here the writes do nothing.
vi.mock('../../hooks/camperships/useAidRulesWrites', () => {
  const idle = () => ({ isPending: false, mutate: vi.fn() })
  return {
    useAidSaveRulesSection: idle,
    useAidApproveRules: idle,
    useAidStartRulesFromLastYear: idle,
    useAidDiscardRulesDraft: idle,
    useFreshAidRulesDraft: () => () => new Promise(() => undefined),
  }
})
let granted: string[] = []
vi.mock('../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => granted.includes(p) }),
}))
let seasonFacts: {
  data:
    | {
        year: number
        application_deadline: string | null
        locked: boolean
        prices?: Array<{
          cm_id: number
          price: number | null
          family_rate_standard: number | null
          family_rate_infant: number | null
        }>
      }
    | undefined
  isLoading?: boolean
  error?: Error | null
}
vi.mock('../../hooks/useSeasonFacts', () => ({
  useSeasonFacts: () => seasonFacts,
}))
let year = 2027
// jsdom measures every height as 0: the card's flow is mocked to one column, as ProgramsCostsCard.test does.
vi.mock('../../components/camperships/season/rules/useFlowColumns', () => ({
  useFlowColumns: () => ({
    ref: { current: null },
    cut: (heights: number[]) => [heights.map((_, index) => ({ index, continued: false }))],
  }),
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useYear: () => year }))
let sessionNames: ReadonlyMap<number, string> | undefined
vi.mock('../../hooks/camperships/useAidSessionNames', () => ({
  useAidSessionNames: () => sessionNames,
  useAidSessionRecords: () => undefined,
}))

// The Programs and costs card's two reads (RulesTab calls them beside useAidSessionNames).
let catalog: typeof CATALOG | undefined
let catalogError: Error | null
vi.mock('../../hooks/camperships/useAidSessionCatalog', () => ({
  useAidSessionCatalog: () => catalog,
  useAidSessionCatalogError: () => catalogError,
}))
vi.mock('../../hooks/camperships/useLodgingCancelledSessions', () => ({
  useLodgingCancelledSessions: () => new Set<number>(),
}))

const observed: Array<(entries: Array<{ isIntersecting: boolean; target: Element }>) => void> = []
vi.stubGlobal(
  'IntersectionObserver',
  class {
    constructor(cb: (entries: Array<{ isIntersecting: boolean; target: Element }>) => void) {
      observed.push(cb)
    }
    observe() {}
    disconnect() {}
  }
)

const REGISTRAR = ['financial_aid.view', 'financial_aid.casework']
const FINANCE = [...REGISTRAR, 'financial_aid.rules']

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SeasonChromeProvider section="income" tab="rules">
        <ApproveButton />
        <UnlockButton />
        <RulesTab />
      </SeasonChromeProvider>
    </MemoryRouter>
  )
}

beforeEach(() => {
  granted = REGISTRAR
  year = 2027
  approved = { data: APPROVED_RULES, isLoading: false, error: null }
  draft = { data: rulesDraft(), isLoading: false, error: null }
  askedVersion.length = 0
  observed.length = 0
  sessionNames = undefined
  catalog = CATALOG
  catalogError = null
  seasonFacts = { data: { year: 2027, application_deadline: '2027-01-15', locked: false } }
})

let defs: { notes: Array<{ n: number; text: string }>; isPending: boolean; error: Error | null }
vi.mock('../../hooks/camperships/useAidDefinitions', () => ({
  useAidDefinitions: () => ({ ...defs, numberOf: () => null }),
}))

import { AidDefinitionNotes } from '../../components/camperships/shell/AidDefinitionNotes'

describe('state capture: camperships rules and definitions', () => {
  it('RulesTab no rules in effect', () => {
    approved = {
      data: undefined,
      isLoading: false,
      error: new AidApiError('2027 has no approved rules yet', 404),
    }
    renderAt('/aid/season/rules')
    expectFixture(
      'state',
      'rules-tab-none-in-effect',
      normalisedOuterHtml(
        screen.getByText('No rules are in effect for 2027 yet.').parentElement as Element
      )
    )
  })
  it('RulesTab version missing', () => {
    approved = {
      data: undefined,
      isLoading: false,
      error: new AidApiError('Rules v9 does not exist', 404),
    }
    renderAt('/aid/season/rules?version=9&year=2027')
    expectFixture(
      'state',
      'rules-tab-version-missing',
      normalisedOuterHtml(
        screen.getByText("Rules v9 doesn't exist for 2027.").parentElement as Element
      )
    )
  })
  it('RulesTab no rules yet', () => {
    draft = { data: undefined, isLoading: false, error: new AidApiError('No rules for 2027', 404) }
    granted = FINANCE
    renderAt('/aid/season/rules')
    expectFixture(
      'state',
      'rules-tab-no-rules-yet',
      normalisedOuterHtml(screen.getByText('No rules for 2027 yet.').parentElement as Element)
    )
  })
  it('AidDefinitionNotes failed', () => {
    defs = { notes: [], isPending: false, error: new Error('boom') }
    render(<AidDefinitionNotes surface="requests" />)
    expectFixture(
      'state',
      'aid-definition-notes-failed',
      normalisedOuterHtml(screen.getByText(/couldn.t load/))
    )
  })
})
