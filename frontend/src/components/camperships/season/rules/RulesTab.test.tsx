/**
 * Season › Rules on screen (spec §6, §7.5; D39, D76), as chapters under a chapter bar. The reads are mocked with
 * rulesFixtures' invented 2027 rules; finance holds `rules`, the registrar doesn't.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState, type ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { AidApiError } from '../../../../services/camperships/aidApi'
import type { ApiAidApprovedRules, ApiAidRulesDraft } from '../../../../types/api-types'
import { CATALOG, GROUPS, pcDoc } from './programsCostsFixtures'
import { APPROVED_RULES, rulesDraft } from './rulesFixtures'
import { ApproveButton, SeasonChromeProvider, UnlockButton } from '../SeasonChrome'
import { SeasonTabRowContext } from '../seasonTabRow'
import { RulesTab } from './RulesTab'

interface Read<T> {
  data: T | undefined
  isLoading: boolean
  error: Error | null
}
let approved: Read<ApiAidApprovedRules>
let draft: Read<ApiAidRulesDraft>
const askedVersion: Array<number | null> = []
vi.mock('../../../../hooks/camperships/useAidRules', () => ({
  useAidApprovedRules: (version: number | null, { enabled = true } = {}) => {
    if (enabled) askedVersion.push(version)
    return enabled ? approved : { data: undefined, isLoading: false, error: null }
  },
  useAidRulesDraft: ({ enabled = true } = {}) =>
    enabled ? draft : { data: undefined, isLoading: false, error: null },
}))
// The editing has its own tests (RulesEditing.test.tsx); here the writes do nothing.
vi.mock('../../../../hooks/camperships/useAidRulesWrites', () => {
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
vi.mock('../../../../hooks/usePermissions', () => ({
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
vi.mock('../../../../hooks/useSeasonFacts', () => ({
  useSeasonFacts: () => seasonFacts,
}))
let year = 2027
// jsdom measures every height as 0: the card's flow is mocked to one column, as ProgramsCostsCard.test does.
vi.mock('./useFlowColumns', () => ({
  useFlowColumns: () => ({
    ref: { current: null },
    cut: (heights: number[]) => [heights.map((_, index) => ({ index, continued: false }))],
  }),
}))
vi.mock('../../../../hooks/useCurrentYear', () => ({ useYear: () => year }))
let sessionNames: ReadonlyMap<number, string> | undefined
vi.mock('../../../../hooks/camperships/useAidSessionNames', () => ({
  useAidSessionNames: () => sessionNames,
}))

// The Programs and costs card's two reads (RulesTab calls them beside useAidSessionNames).
let catalog: typeof CATALOG | undefined
let catalogError: Error | null
vi.mock('../../../../hooks/camperships/useAidSessionCatalog', () => ({
  useAidSessionCatalog: () => catalog,
  useAidSessionCatalogError: () => catalogError,
}))
vi.mock('../../../../hooks/camperships/useLodgingCancelledSessions', () => ({
  useLodgingCancelledSessions: () => new Set<number>(),
}))

const observed: Array<(entries: Array<{ isIntersecting: boolean; target: Element }>) => void> = []
const observedMargins: Array<string | undefined> = []
vi.stubGlobal(
  'IntersectionObserver',
  class {
    constructor(
      cb: (entries: Array<{ isIntersecting: boolean; target: Element }>) => void,
      options?: IntersectionObserverInit
    ) {
      observed.push(cb)
      observedMargins.push(options?.rootMargin)
    }
    observe() {}
    disconnect() {}
  }
)

const REGISTRAR = ['financial_aid.view']
const FINANCE = [...REGISTRAR, 'financial_aid.rules']

function Where() {
  const { search } = useLocation()
  return <div data-testid="where">{search}</div>
}

/** The page's tab row, as AidSeasonPage draws it: the slot the version note goes in, then Approve… and Unlock…. */
function TabRow({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  return (
    <SeasonTabRowContext.Provider value={slot}>
      <nav data-testid="tab-row">
        <span ref={setSlot} className="contents" />
        <ApproveButton />
        <UnlockButton />
      </nav>
      {children}
    </SeasonTabRowContext.Provider>
  )
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SeasonChromeProvider section="income" tab="rules">
        <TabRow>
          <RulesTab />
        </TabRow>
      </SeasonChromeProvider>
      <Where />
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
  observedMargins.length = 0
  sessionNames = undefined
  catalog = CATALOG
  catalogError = null
  seasonFacts = { data: { year: 2027, application_deadline: '2027-01-15', locked: false } }
})

describe('RulesTab for the registrar (D76: the approved version, read only)', () => {
  it("opens a receipt's version, and offers the rules as they price the season", () => {
    renderAt('/aid/season/rules?version=2&year=2027')
    expect(askedVersion).toContain(2)
    expect(screen.getByText(/Rules v2 · approved Jan 20, 2027$/)).toBeInTheDocument()
    expect(screen.queryByText(/receipt/)).toBeNull()
    expect(screen.getByRole('link', { name: 'Back to the rules in effect ›' })).toHaveAttribute(
      'href',
      '/aid/season/rules?year=2027'
    )
  })

  it('says so when no rules are approved for the season yet', () => {
    approved = {
      data: undefined,
      isLoading: false,
      error: new AidApiError('2027 has no approved rules yet', 404),
    }
    renderAt('/aid/season/rules')
    expect(screen.getByText('No rules are in effect for 2027 yet.')).toBeInTheDocument()
  })

  it('the Rules page has no Milestones card and links to Manage', () => {
    renderAt('/aid/season/rules?open=6')
    expect(screen.queryByTestId('card-head-milestones')).toBeNull()
    expect(screen.getByText('Aid application deadline')).toBeInTheDocument()
    expect(screen.getByText('Jan 15, 2027')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Manage › Registration/ })).toHaveAttribute(
      'href',
      '/manage/registration'
    )
  })

  it('links to Manage in the season the address names', () => {
    renderAt('/aid/season/rules?open=6&year=2026')
    expect(screen.getByRole('link', { name: /Manage › Registration/ })).toHaveAttribute(
      'href',
      '/manage/registration?year=2026'
    )
  })

  it('says so when the season has no aid deadline yet', () => {
    seasonFacts = { data: { year: 2027, application_deadline: null, locked: false } }
    renderAt('/aid/season/rules?open=6')
    expect(screen.getByText('No deadline set yet.')).toBeInTheDocument()
  })

  it('says nothing about the deadline while it loads', () => {
    seasonFacts = { data: undefined, isLoading: true }
    renderAt('/aid/season/rules?open=6')
    expect(screen.queryByText('No deadline set yet.')).toBeNull()
  })

  it('says so when the deadline fails to load, never "no deadline"', () => {
    seasonFacts = { data: undefined, error: new Error('The stored deadline is not a date') }
    renderAt('/aid/season/rules?open=6')
    expect(screen.queryByText('No deadline set yet.')).toBeNull()
    expect(
      screen.getByText("Couldn't load the aid deadline: The stored deadline is not a date")
    ).toBeInTheDocument()
  })
})

describe('RulesTab chapter 5: one Programs and costs card (spec §5.2 A)', () => {
  it('says so when the season’s sessions fail to load, instead of loading for ever', async () => {
    granted = FINANCE
    catalog = undefined
    catalogError = new Error('Network down')
    renderAt('/aid/season/rules?open=5')
    expect(
      await screen.findByText("Couldn't load the season's sessions: Network down")
    ).toBeInTheDocument()
    expect(screen.queryByText(/Loading the season/)).toBeNull()
  })

  it('holds one Programs and costs card and no programs or tuition table', async () => {
    granted = FINANCE
    renderAt('/aid/season/rules?open=5')
    expect(await screen.findByRole('heading', { name: 'Programs and costs' })).toBeInTheDocument()
    expect(screen.queryByTestId('programs-table')).toBeNull()
    expect(screen.queryByTestId('tuition-table')).toBeNull()
  })

  it('names the tier grid’s columns by the draft’s groups (spec §9.2)', () => {
    granted = FINANCE
    draft = {
      data: {
        ...rulesDraft(),
        groups: [{ pool: 'pool_a', label: 'Pool A', equity_class: 'general' }],
      },
      isLoading: false,
      error: null,
    }
    renderAt('/aid/season/rules?open=1')
    expect(
      within(screen.getByTestId('tier-grid')).getAllByRole('columnheader', { name: /Pool A/ })
        .length
    ).toBeGreaterThan(0)
  })

  it('shows the season record’s prices on Programs and costs, from the season facts, not the rules document', async () => {
    granted = FINANCE
    seasonFacts = {
      data: {
        year: 2027,
        application_deadline: '2027-01-15',
        locked: false,
        prices: [
          { cm_id: 1000101, price: 7000, family_rate_standard: null, family_rate_infant: null },
        ],
      },
    }
    const doc = pcDoc()
    draft = {
      data: {
        ...rulesDraft(),
        groups: [...GROUPS],
        document: {
          ...rulesDraft().document,
          programs: doc.programs,
          cost: doc.cost,
          budget: { ...rulesDraft().document.budget, pools: doc.pools },
        },
      },
      isLoading: false,
      error: null,
    }
    renderAt('/aid/season/rules?open=5')
    expect(await screen.findByRole('heading', { name: 'Programs and costs' })).toBeInTheDocument()
    const card = within(document.getElementById('card-programs_costs') as HTMLElement)
    expect(card.getByText('$7,000')).toBeInTheDocument()
    expect(card.getByRole('link', { name: /Manage › Registration/ })).toHaveAttribute(
      'href',
      '/manage/registration'
    )
  })

  it('?section=cost scrolls to the card', async () => {
    granted = FINANCE
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    renderAt('/aid/season/rules?section=cost')
    await waitFor(() => expect(scroll).toHaveBeenCalled())
    expect(scroll.mock.contexts[0]).toHaveProperty('id', 'card-programs_costs')
  })
})

describe('RulesTab keeps what it has when a refetch fails', () => {
  it('still shows the approved rules when data and an error are both held', () => {
    approved = { data: APPROVED_RULES, isLoading: false, error: new Error('refetch failed') }
    renderAt('/aid/season/rules?open=1')
    expect(screen.getByTestId('card-head-income')).toBeInTheDocument()
  })

  it('still shows the draft when a refetch fails', () => {
    granted = FINANCE
    draft = { data: rulesDraft(), isLoading: false, error: new Error('refetch failed') }
    renderAt('/aid/season/rules')
    expect(screen.getByTestId('card-head-award_tables')).toBeInTheDocument()
  })
})

describe('RulesTab review fixes', () => {
  it('keeps the page as-of in every in-tab link (I6, D15)', () => {
    granted = FINANCE
    renderAt('/aid/season/rules?as_of=2026-03-15')
    expect(screen.getByRole('link', { name: 'v3 in effect' }).getAttribute('href')).toContain(
      'as_of=2026-03-15'
    )
  })

  it("names a version that doesn't exist, and offers the way out", () => {
    approved = {
      data: undefined,
      isLoading: false,
      error: new AidApiError('No aid rules for 2027 version 99', 404),
    }
    renderAt('/aid/season/rules?version=99&year=2027')
    expect(screen.getByText("Rules v99 doesn't exist for 2027.")).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to the rules in effect ›' })).toHaveAttribute(
      'href',
      '/aid/season/rules?year=2027'
    )
  })

  it("says which version a section comes from when it isn't the pricing one", () => {
    approved = {
      data: {
        ...APPROVED_RULES,
        sections: APPROVED_RULES.sections.map((s) =>
          s.section === 'programs' ? { ...s, version: 4 } : s
        ),
      },
      isLoading: false,
      error: null,
    }
    renderAt('/aid/season/rules?open=5')
    expect(screen.getByTestId('card-meta-programs')).toHaveTextContent(/from v4/)
  })

  it('shows the loading state, not the no-rules note', () => {
    approved = { data: undefined, isLoading: true, error: null }
    renderAt('/aid/season/rules')
    expect(screen.getByText(/Loading the rules/)).toBeInTheDocument()
  })
})

describe('RulesTab for finance (D39)', () => {
  beforeEach(() => {
    granted = FINANCE
  })

  it("shows a section's changes in words and in amber", () => {
    renderAt('/aid/season/rules')
    const line = screen.getByText(/Tier 2 › Round 1 %: 60% → 55%/)
    expect(line.closest('[data-testid="changed-since"]')).toHaveTextContent(/^Changed since v3:/)
    expect(line.closest('[data-testid="changed-since"]')).toHaveClass('text-amber-700')
  })

  it('puts the draft / in-effect switch and Open All / Close All on the chapter bar’s line', () => {
    renderAt('/aid/season/rules')
    const bar = screen.getByTestId('chapter-bar')
    expect(within(bar).getByTestId('lead-switch')).toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: 'Open All' })).toBeInTheDocument()
    expect(within(bar).getByRole('button', { name: 'Close All' })).toBeInTheDocument()
  })

  it('switches to the approved version, as the registrar sees it, in the URL', () => {
    renderAt('/aid/season/rules?show=approved&section=programs')
    expect(screen.getByRole('link', { name: /^Draft v4/ })).toHaveAttribute(
      'href',
      '/aid/season/rules?section=programs&year=2027'
    )
  })

  it("opens a receipt's version as the approved read, never the draft (Decision 31)", () => {
    renderAt('/aid/season/rules?version=2&year=2027')
    expect(askedVersion).toContain(2)
    expect(screen.getByText(/Rules v2 · approved Jan 20, 2027$/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /^Draft v/ })).toBeNull()
  })

  it('keeps every validation row when two issues share a code and path', async () => {
    const d = rulesDraft()
    const issue = d.report.issues?.[0]
    if (!issue) throw new Error('fixture has no issue')
    d.report = {
      ...d.report,
      issues: [
        { ...issue, section: 'awards' },
        { ...issue, section: 'awards' },
      ],
    }
    d.sections = d.sections.map((s) => (s.section === 'awards' ? { ...s, errors: 2 } : s))
    draft = { data: d, isLoading: false, error: null }
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    renderAt('/aid/season/rules?section=awards')
    await userEvent.click(screen.getByRole('button', { name: '2 errors' }))
    expect(screen.getAllByTestId('card-issue')).toHaveLength(2)
    expect(spy.mock.calls.some((c) => String(c[0]).includes('same key'))).toBe(false)
    spy.mockRestore()
  })

  it('a folded chapter names its errors as errors, not warnings (scan #3043)', () => {
    const d = rulesDraft()
    const issue = d.report.issues?.[0]
    if (!issue) throw new Error('fixture has no issue')
    d.report = {
      ...d.report,
      issues: [
        { ...issue, section: 'awards', severity: 'error', path: 'awards.minimum' },
        { ...issue, section: 'awards', severity: 'error', path: 'awards.rounding' },
      ],
    }
    d.sections = d.sections.map((s) => (s.section === 'awards' ? { ...s, errors: 2 } : s))
    draft = { data: d, isLoading: false, error: null }
    granted = FINANCE
    renderAt('/aid/season/rules?open=1')
    const chapter = document.getElementById('chap-2')
    if (chapter === null) throw new Error('no Awards chapter')
    expect(within(chapter).getByText('2 errors')).toBeInTheDocument()
    expect(within(chapter).queryByText(/warning/)).toBeNull()
  })

  it('a folded chapter never counts a note as a warning (B3)', () => {
    const d = rulesDraft()
    const issue = d.report.issues?.[0]
    if (!issue) throw new Error('fixture has no issue')
    const cell = (severity: 'warning' | 'note', tier: number) => ({
      ...issue,
      section: 'award_tables' as const,
      code: 'value_cannot_bind',
      severity,
      path: `award_tables.general.tiers.${String(tier)}`,
      message: `general tier ${String(tier)}`,
    })
    d.report = { ...d.report, issues: [cell('warning', 1), cell('note', 2), cell('note', 3)] }
    draft = { data: d, isLoading: false, error: null }
    granted = FINANCE
    renderAt('/aid/season/rules?open=2')
    const chapter = document.getElementById('chap-1')
    if (chapter === null) throw new Error('no tier chapter')
    expect(within(chapter).getByText('1 warning')).toBeInTheDocument()
    expect(within(chapter).queryByText(/3 warnings|note/)).toBeNull()
  })

  it('says so when the season has no rules at all yet', () => {
    draft = { data: undefined, isLoading: false, error: new AidApiError('No rules for 2027', 404) }
    renderAt('/aid/season/rules')
    expect(screen.getByText('No rules for 2027 yet.')).toBeInTheDocument()
  })

  it("points at Rounds & budget with the budget section's warning count", () => {
    renderAt('/aid/season/rules')
    expect(screen.getByRole('link', { name: 'Rounds & budget ›' })).toHaveAttribute(
      'href',
      '/aid/season/rounds-budget?year=2027'
    )
  })
})

describe('RulesTab has no session capacity form', () => {
  it('shows finance only the Round 3 section in chapter 3', () => {
    granted = FINANCE
    renderAt('/aid/season/rules?open=3')
    expect(screen.queryByRole('heading', { name: /capacity/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/session capacity/i)).not.toBeInTheDocument()
  })

  it('shows the registrar none either', () => {
    renderAt('/aid/season/rules?open=3')
    expect(screen.queryByRole('heading', { name: /capacity/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/session capacity/i)).not.toBeInTheDocument()
  })

  it('shows finance none on a season with no rules yet', () => {
    granted = FINANCE
    year = 2028
    draft = {
      data: undefined,
      isLoading: false,
      error: new AidApiError('2028 has no rules yet', 404),
    }
    approved = {
      data: undefined,
      isLoading: false,
      error: new AidApiError('2028 has no approved rules yet', 404),
    }
    renderAt('/aid/season/rules?year=2028')
    expect(screen.getByText('No rules for 2028 yet.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /capacity/i })).not.toBeInTheDocument()
    expect(screen.queryByText(/session capacity/i)).not.toBeInTheDocument()
  })
})

describe('Rules as chapters (spec §6)', () => {
  it('draws the chapter bar on one line: Awards and Setup strips, seven chips and Budget ›', () => {
    granted = FINANCE
    renderAt('/aid/season/rules')
    const bar = screen.getByTestId('chapter-bar')
    expect(bar).toHaveClass('sticky')
    // ONE line at every width (rules-v3 "Fix 1"): the bar never wraps, it scrolls sideways if it must;
    // each strip keeps its width rather than squeezing its chips onto a second line.
    expect(bar).toHaveClass('flex-nowrap', 'overflow-x-auto')
    expect(bar).not.toHaveClass('flex-wrap')
    for (const strip of within(bar).getAllByTestId('chapter-strip'))
      expect(strip).toHaveClass('shrink-0')
    expect(
      // The fixture has no issue in any chapter, so no chip carries a count: the text is the name alone.
      within(bar)
        .getAllByTestId('chapter-strip')
        .flatMap((strip) => within(strip).getAllByRole('button'))
        .map((b) => b.textContent)
    ).toEqual(['Tiers & equity', 'Awards', 'Round 3', 'Checks', 'Programs', 'Dates', 'Grants'])
    expect(within(bar).getByRole('link', { name: 'Budget ›' })).toHaveAttribute(
      'href',
      '/aid/season/rounds-budget?year=2027'
    )
  })

  it('marks a chapter holding a draft section with a dot', () => {
    granted = FINANCE
    renderAt('/aid/season/rules')
    expect(
      within(screen.getByRole('button', { name: /^Tiers & equity/ })).getByTestId('chip-dot')
    ).toBeInTheDocument()
  })

  it('reads the lead line for finance on the draft and on the version in effect', () => {
    granted = FINANCE
    renderAt('/aid/season/rules')
    expect(screen.getByRole('link', { name: 'Draft v4' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'v3 in effect' })).toBeInTheDocument()
    expect(screen.getByText('v3 is approved · approving puts v4 in effect')).toBeInTheDocument()
    cleanup()
    renderAt('/aid/season/rules?show=approved')
    expect(screen.getByText('Approved · edits go to draft v4')).toBeInTheDocument()
  })

  it('shows the registrar the version in effect, read only: no switch, no Edit…, chapters folded', () => {
    granted = REGISTRAR
    renderAt('/aid/season/rules')
    expect(screen.getByText(/^The approved rules: v\d+, in effect\.$/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /^Draft v/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Edit…' })).toBeNull()
    expect(screen.queryByTestId('card-head-income')).toBeNull() // folded
  })

  it('shows finance no Edit… on a past date (Review Focus 5)', () => {
    granted = FINANCE
    renderAt('/aid/season/rules?as_of=2027-03-15')
    expect(screen.queryByRole('button', { name: 'Edit…' })).toBeNull()
  })

  it('offers finance no Discard Draft… on a past date: only where a card can be edited (scan #3093)', () => {
    granted = FINANCE
    renderAt('/aid/season/rules?as_of=2027-03-15')
    expect(screen.queryByRole('button', { name: 'Discard Draft…' })).toBeNull()
    cleanup()
    renderAt('/aid/season/rules')
    expect(screen.getByRole('button', { name: 'Discard Draft…' })).toBeInTheDocument()
  })

  // Mock: switching the shown version sets P.discardAsk = false. Both views share one ChaptersBody, so the question
  // would otherwise sit on the version in effect's bar with no Discard or Keep, and come back on the draft.
  it('drops the Discard question when the switch moves to the version in effect, and does not bring it back', async () => {
    granted = FINANCE
    renderAt('/aid/season/rules')
    await userEvent.click(screen.getByRole('button', { name: 'Discard Draft…' }))
    expect(screen.getByText('Discard v4? Changes since v3 are lost.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: 'v3 in effect' }))
    expect(screen.queryByText(/Changes since v3 are lost/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Open All' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('link', { name: 'Draft v4' }))
    expect(screen.queryByText(/Changes since v3 are lost/)).toBeNull()
    expect(screen.getByRole('button', { name: 'Discard Draft…' })).toBeInTheDocument()
  })

  it('opens the chapters with a draft section by default, and Open All / Close All folds every one', async () => {
    granted = FINANCE
    renderAt('/aid/season/rules')
    expect(screen.getByTestId('card-head-award_tables')).toBeInTheDocument()
    expect(screen.queryByTestId('card-head-programs')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Open All' }))
    expect(screen.getByTestId('card-head-programs')).toBeInTheDocument()
    expect(screen.getByTestId('where')).toHaveTextContent('open=1%2C2%2C3%2C4%2C5%2C6%2C7')
    await userEvent.click(screen.getByRole('button', { name: 'Close All' }))
    expect(screen.queryByTestId('card-head-award_tables')).toBeNull()
  })

  it('opens the chapter a ?section= link names, and section=budget lands on the pointer', () => {
    granted = FINANCE
    renderAt('/aid/season/rules?section=programs')
    expect(screen.getByTestId('card-head-programs')).toBeInTheDocument()
    cleanup()
    renderAt('/aid/season/rules?version=3&section=budget')
    expect(screen.getByRole('link', { name: 'Rounds & budget ›' })).toBeInTheDocument()
  })

  it('reads a receipt link as that version with Back to the rules in effect ›', () => {
    granted = REGISTRAR
    renderAt('/aid/season/rules?version=3')
    expect(screen.getByRole('link', { name: 'Back to the rules in effect ›' })).toBeInTheDocument()
  })

  it('has no sentence restating the draft version under the tab bar', () => {
    granted = FINANCE
    renderAt('/aid/season/rules')
    expect(screen.queryByText(/^Rules draft v\d+, against the approved/)).toBeNull()
  })

  it('fills the chip of the chapter in view', () => {
    granted = FINANCE
    renderAt('/aid/season/rules')
    act(() =>
      observed.at(-1)?.([{ isIntersecting: true, target: document.getElementById('chap-5')! }])
    )
    expect(screen.getByRole('button', { name: /^Programs/ })).toHaveClass('bg-primary')
  })

  describe('the current chapter is the one at the top of the page, not the last one on it', () => {
    const cross = (on: number[], off: number[] = []) =>
      act(() =>
        observed.at(-1)?.(
          [...on, ...off].map((n) => ({
            isIntersecting: on.includes(n),
            target: document.getElementById(`chap-${String(n)}`)!,
          }))
        )
      )
    const current = () =>
      within(screen.getByTestId('chapter-bar'))
        .getAllByRole('button')
        .filter((b) => b.classList.contains('font-bold'))
        .map((b) => b.textContent)

    beforeEach(() => {
      granted = FINANCE
      Element.prototype.scrollIntoView = vi.fn()
      renderAt('/aid/season/rules')
    })

    it('with several chapters on the page, marks the top one, and the next as that one scrolls off', () => {
      cross([1, 2, 3])
      expect(current()).toEqual(['Tiers & equity'])
      cross([], [1])
      expect(current()).toEqual(['Awards'])
      cross([1])
      expect(current()).toEqual(['Tiers & equity'])
    })

    it('counts a chapter as gone once it is behind the app header and the bar', () => {
      expect(observedMargins.at(-1)).toBe('-56px 0px 0px 0px')
    })

    it('marks the chapter you jump to, even one too near the end to reach the top, until you scroll', async () => {
      cross([1])
      await userEvent.click(screen.getByRole('button', { name: 'Dates' }))
      cross([5, 6, 7], [1])
      expect(current()).toEqual(['Dates'])
      fireEvent.wheel(window)
      cross([4])
      expect(current()).toEqual(['Checks'])
    })

    it('goes back to the top chapter as soon as you scroll, before any chapter comes or goes', async () => {
      cross([4, 5, 6, 7])
      await userEvent.click(screen.getByRole('button', { name: 'Dates' }))
      fireEvent.scroll(window)
      expect(current()).toEqual(['Dates'])
      fireEvent.wheel(window)
      fireEvent.scroll(window)
      expect(current()).toEqual(['Checks'])
    })

    it('keeps the chapter you jumped to while you click and type on it: only scrolling moves the mark', async () => {
      cross([5, 6, 7])
      await userEvent.click(screen.getByRole('button', { name: 'Dates' }))
      fireEvent.pointerDown(document.getElementById('chap-6')!)
      fireEvent.keyDown(document.body, { key: 'a' })
      const field = document.getElementById('chap-6')!.appendChild(document.createElement('input'))
      fireEvent.keyDown(field, { key: 'ArrowDown' })
      cross([], [7])
      expect(current()).toEqual(['Dates'])
      fireEvent.keyDown(document.body, { key: 'PageUp' })
      fireEvent.scroll(window)
      expect(current()).toEqual(['Programs'])
    })

    it('marks the chapter a ?section= link names, even one too near the end to reach the top', () => {
      cleanup()
      renderAt('/aid/season/rules?section=grants')
      cross([5, 6, 7])
      expect(current()).toEqual(['Grants'])
    })

    it("marks Tiers & equity after the Awards head's link up to its tier grid", async () => {
      cross([1, 2])
      await userEvent.click(
        within(screen.getByTestId('chapter-bar')).getByRole('button', { name: /^Awards/ })
      )
      expect(current()).toEqual(['Awards'])
      await userEvent.click(screen.getByRole('button', { name: /in the tier grid/ }))
      expect(current()).toEqual(['Tiers & equity'])
      cross([1, 2])
      expect(current()).toEqual(['Tiers & equity'])
    })

    it('scrolls to a folded chapter, or a card in one, only once it is open', async () => {
      cleanup()
      renderAt('/aid/season/rules?open=2')
      const landed: string[] = []
      Element.prototype.scrollIntoView = vi.fn(function (this: Element) {
        const folded = this.closest('[data-chapter]')?.textContent.startsWith('▸') ?? false
        landed.push(`${this.id} ${folded ? 'folded' : 'open'}`)
      })
      await userEvent.click(screen.getByRole('button', { name: /in the tier grid/ }))
      expect(landed).toEqual(['card-tiergrid open'])
      await userEvent.click(screen.getByRole('button', { name: 'Dates' }))
      expect(landed).toEqual(['card-tiergrid open', 'chap-6 open'])
    })

    it('does not flash the chapter you left when the jump itself scrolls the page', async () => {
      cross([1])
      await userEvent.click(screen.getByRole('button', { name: 'Dates' }))
      fireEvent.scroll(window)
      expect(current()).toEqual(['Dates'])
    })

    it('keeps the mark when Space presses a button or a picker takes the arrow keys', async () => {
      cross([5, 6, 7])
      await userEvent.click(screen.getByRole('button', { name: 'Dates' }))
      const card = document.getElementById('chap-6')!
      const button = card.appendChild(document.createElement('button'))
      fireEvent.keyDown(button, { key: ' ' })
      const list = card.appendChild(document.createElement('div'))
      list.addEventListener('keydown', (event) => event.preventDefault())
      fireEvent.keyDown(list, { key: 'ArrowDown' })
      cross([], [7])
      expect(current()).toEqual(['Dates'])
    })
  })

  it('shows the six footnotes under the page', () => {
    granted = FINANCE
    renderAt('/aid/season/rules')
    // The term leads in bold (kit DefinitionNotes), so the sentence is the list item's, not one text node.
    expect(screen.getByText('Equity class:').closest('li')).toHaveTextContent(
      "6. Equity class: picks a program's equity weights"
    )
    expect(
      screen.getAllByRole('listitem').filter((li) => /^\d\. /.test(li.textContent))
    ).toHaveLength(6)
  })

  it('a season with no rules (2028): "Rules draft | None in effect", "No rules for 2028 yet." and Start for finance', () => {
    granted = FINANCE
    year = 2028
    draft = {
      data: undefined,
      isLoading: false,
      error: new AidApiError('2028 has no rules yet', 404),
    }
    approved = {
      data: undefined,
      isLoading: false,
      error: new AidApiError('2028 has no approved rules yet', 404),
    }
    renderAt('/aid/season/rules?year=2028')
    const lead = screen.getByTestId('lead-switch')
    expect(within(lead).getByText('Rules draft')).toBeInTheDocument()
    expect(within(lead).getByText('None in effect')).toBeInTheDocument()
    expect(within(lead).queryByRole('link')).toBeNull() // nothing to switch to
    expect(screen.getByText('No rules for 2028 yet.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: "Start 2028 from 2027's Rules" })).toBeInTheDocument()
  })

  // Replaces "…the switch inert, no Edit…" (owner 2026-10-14): the cards keep Edit… in view, greyed, saying why.
  it('holds the lead line while the Approve panel is open: "Approve or cancel first.", the switch inert, every Edit… greyed with that reason', async () => {
    granted = FINANCE
    renderAt('/aid/season/rules')
    expect(screen.getAllByRole('button', { name: 'Edit…' }).length).toBeGreaterThan(0)
    await userEvent.click(screen.getByRole('button', { name: 'Approve…' }))
    // Owner 2026-12-24: the reason is on the bar, and the version note stays beside Approve… (it used to give way).
    expect(
      within(screen.getByTestId('chapter-bar')).getByText('Approve or cancel first.')
    ).toBeInTheDocument()
    expect(
      within(screen.getByTestId('tab-row')).getByText(
        'v3 is approved · approving puts v4 in effect'
      )
    ).toBeInTheDocument()
    const lead = screen.getByTestId('lead-switch')
    expect(within(lead).getByText('v3 in effect')).toBeInTheDocument()
    expect(within(lead).queryByRole('link')).toBeNull()
    const edits = screen.getAllByRole('button', { name: 'Edit…' })
    expect(edits.length).toBeGreaterThan(0)
    for (const edit of edits) {
      expect(edit).toBeDisabled()
      expect(edit).toHaveAttribute('title', 'Approve or cancel first.')
    }
  })

  it('a fully approved draft reads "Approved · an edit starts v5", and offers no Approve…', () => {
    granted = FINANCE
    draft = { data: fullyApproved(), isLoading: false, error: null }
    renderAt('/aid/season/rules')
    expect(screen.getByText('Approved · an edit starts v5')).toBeInTheDocument()
    expect(
      within(screen.getByTestId('lead-switch')).getByRole('link', { name: 'Rules v4' })
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Approve…' })).toBeNull()
  })

  it("links the named fund's read-only row to Grants › Grantors, where named funds are managed (owner 10-06)", () => {
    granted = FINANCE
    const d = rulesDraft()
    const fund = {
      label: 'Named full-cost fund',
      kind: 'full_cost_after_aid' as const,
      round: 1,
      amount: null,
      extra_amount: '0',
      allows_appeal: false,
      counts_toward_budget: false,
      ceiling_exempt: false,
    }
    const awards = { ...d.document.awards, decision_types: { named_full_cost_fund: fund } }
    draft = { data: { ...d, document: { ...d.document, awards } }, isLoading: false, error: null }
    renderAt('/aid/season/rules?open=2')
    expect(
      screen.getByRole('link', { name: "Funder's terms in Money › Funders ›" })
    ).toHaveAttribute('href', '/aid/money/funders?year=2027')
  })
})

/** rulesDraft() with its one draft section approved: v4 is in effect and nothing waits. */
describe('the lead line after a discard (owner 2026-10-14)', () => {
  it('names the version the server says an edit starts: v4 discarded, v3 in effect, so v5', () => {
    granted = FINANCE
    draft = {
      data: { ...fullyApproved(), version: 3, approved_version: 3, next_version: 5 },
      isLoading: false,
      error: null,
    }
    renderAt('/aid/season/rules')
    expect(screen.getByText('Approved · an edit starts v5')).toBeInTheDocument()
    expect(screen.queryByText('Approved · an edit starts v4')).toBeNull()
  })
})

describe('the chapter bar under the app header (owner 2026-10-14)', () => {
  it('measures the app header and hands its height to the sticky bar, the chapters and the cards', () => {
    const header = document.createElement('div')
    header.setAttribute('data-app-chrome', '')
    header.style.position = 'sticky'
    header.getBoundingClientRect = () => ({ height: 65 }) as DOMRect
    document.body.prepend(header)
    try {
      granted = FINANCE
      renderAt('/aid/season/rules')
      const bar = screen.getByTestId('chapter-bar')
      const page = bar.parentElement as HTMLElement
      expect(page.style.getPropertyValue('--app-chrome-h')).toBe('65px')
      // A jump lands a chapter or a card under the header and the bar, not behind them.
      expect(document.getElementById('chap-1')).toHaveClass(
        'scroll-mt-[calc(var(--app-chrome-h,0px)+56px)]'
      )
      expect(page).toHaveClass('[&_[data-card]]:scroll-mt-[calc(var(--app-chrome-h,0px)+56px)]')
    } finally {
      header.remove()
    }
  })
})

function fullyApproved(): ApiAidRulesDraft {
  const d = rulesDraft()
  return {
    ...d,
    approved_version: 4,
    sections: d.sections.map((s) =>
      s.status.state === 'draft'
        ? {
            ...s,
            status: {
              state: 'approved' as const,
              approved_by: 'Test User',
              approved_at: '2027-01-22T17:00:00Z',
              note: 'Finance, Jan 22 meeting',
            },
            changes: [],
          }
        : s
    ),
  }
}

describe('a done season on Rules (spec §11.3)', () => {
  it('hides Edit… until finance unlocks it, and Lock Again hides it again', async () => {
    granted = FINANCE
    draft = {
      data: { ...rulesDraft(), season_done: true, configured_year: 2028 },
      isLoading: false,
      error: null,
    }
    renderAt('/aid/season/rules')
    expect(screen.queryByRole('button', { name: 'Edit…' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Approve…' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Unlock…' }))
    await userEvent.type(
      screen.getByLabelText('Why correct a completed season?'),
      'A typo in the minimum'
    )
    await userEvent.click(screen.getByRole('button', { name: 'Unlock' }))
    expect(screen.getAllByRole('button', { name: 'Edit…' }).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Approve…' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Lock Again' }))
    expect(screen.queryByRole('button', { name: 'Edit…' })).toBeNull()
  })

  // Coordinator ruling: Lock Again (a deliberate click) closes an open editor; its Save would only meet a refusal.
  it('Lock Again closes an open editor', async () => {
    granted = FINANCE
    draft = {
      data: { ...rulesDraft(), season_done: true, configured_year: 2028 },
      isLoading: false,
      error: null,
    }
    renderAt('/aid/season/rules')
    await userEvent.click(screen.getByRole('button', { name: 'Unlock…' }))
    await userEvent.type(screen.getByLabelText('Why correct a completed season?'), 'Late fix')
    await userEvent.click(screen.getByRole('button', { name: 'Unlock' }))
    await userEvent.click(screen.getAllByRole('button', { name: 'Edit…' })[0] as HTMLElement)
    expect(screen.getByText('Save or cancel the edit first.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Lock Again' }))
    expect(screen.queryByText('Save or cancel the edit first.')).toBeNull()
  })

  it('says "Completed season" in the lead line, for finance and the registrar both', () => {
    granted = FINANCE
    draft = {
      data: { ...rulesDraft(), season_done: true, configured_year: 2028 },
      isLoading: false,
      error: null,
    }
    renderAt('/aid/season/rules')
    expect(screen.getByText('Completed season')).toBeInTheDocument()
    cleanup()
    granted = REGISTRAR
    approved = {
      data: { ...APPROVED_RULES, season_done: true, configured_year: 2028 },
      isLoading: false,
      error: null,
    }
    renderAt('/aid/season/rules')
    expect(screen.getByText('Completed season')).toBeInTheDocument()
  })

  it('says nothing of it on an open season', () => {
    granted = FINANCE
    renderAt('/aid/season/rules')
    expect(screen.queryByText('Completed season')).toBeNull()
  })
})

describe("Rules when the dashboard's season can't be read (503)", () => {
  const WORDS =
    "The dashboard's season couldn't be read, so no rules change is accepted; try again shortly"

  it("shows the server's words, not a generic failure, and no Edit… or Unlock…", () => {
    granted = FINANCE
    draft = { data: undefined, isLoading: false, error: new AidApiError(WORDS, 503) }
    renderAt('/aid/season/rules')
    expect(screen.getAllByText(new RegExp(WORDS)).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: 'Edit…' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Unlock…' })).toBeNull()
  })
})

// ux3 chrome-7: the rhythm under the chapter bar follows the kit (.cf-grp-lbl margin 10px 0 6px,
// .cf-chap padding 9px 14px and margin-bottom 8px): label → first chapter 6px, chapter → chapter 8px,
// last chapter → the next group label 18px (8 + 10), so 'Awards' → first chapter head reads 16px.
describe('Rules chapter rhythm (ux3 chrome-7)', () => {
  it('spaces the group label 6px over its chapters, chapters 8px apart and groups 18px apart', () => {
    granted = FINANCE
    renderAt('/aid/season/rules')
    const label = screen.getByText('Awards', { selector: 'div' })
    expect(label).toHaveClass('mb-1.5')
    const chapters = label.nextElementSibling as HTMLElement
    expect(chapters).toHaveClass('space-y-2')
    expect(label.parentElement?.parentElement).toHaveClass('space-y-[18px]')
  })

  it('pads each chapter card 9px top and bottom, as .cf-chap', () => {
    granted = FINANCE
    renderAt('/aid/season/rules')
    const chapter = document.querySelector('[data-chapter="1"]') as HTMLElement
    expect(chapter).toHaveClass('py-[9px]')
    expect(chapter).not.toHaveClass('py-3')
  })
})
