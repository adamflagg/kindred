/**
 * Season › Rounds & budget on screen (spec §5; final design, layout C): the Budget heading, a strip of compact cards
 * (a pool each, the season in the band), ONE ruled table, four folding sections, with the CSV on the tab bar's right. The reads and the notes are mocked; the figures are
 * budgetFixtures' invented season.
 */
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, useLocation, useNavigate, useNavigationType } from 'react-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { ApiAidBudget, ApiAidRulesDraft } from '../../../types/api-types'
import {
  BUDGET,
  pastBudget,
  pastBudgetUnmasked,
  poolOverShare,
  unrecordedBudget,
} from './budgetFixtures'
import { AidWriteError } from '../../../services/camperships/aidApi'
import { rulesDraft } from './rules/rulesFixtures'
import { SeasonChromeContext } from './seasonChrome'
import { RoundsBudgetCsv, RoundsBudgetTab } from './RoundsBudgetTab'

let read: { data: ApiAidBudget | undefined; isLoading: boolean; error: Error | null }
vi.mock('../../../hooks/camperships/useAidBudget', () => ({ useAidBudget: () => read }))
// The opened line's own table and editor have their own tests (intake/AidOnNoRequestPanel.test.tsx).
vi.mock('../intake/AidOnNoRequestPanel', () => ({
  AidOnNoRequestPanel: ({ pool }: { pool: string | null }) => (
    <div data-testid="aid-on-no-request-panel" data-pool={pool ?? 'all'} />
  ),
}))
let notes: Array<{ n: number; term?: string; text: string }> = []
vi.mock('../../../hooks/camperships/useAidDefinitions', () => ({
  useAidDefinitions: () => ({
    notes,
    numberOf: (key: string) =>
      ({
        rounds_allocated: 1,
        rounds_committed: 2,
        rounds_posted: 3,
        rounds_needs_offer: 4,
        rounds_remaining: 5,
        rounds_below_the_line: 6,
      })[key] ?? null,
    isPending: false,
    error: null,
  }),
}))
let year = 2027
vi.mock('../../../hooks/useCurrentYear', () => ({
  useYear: () => year,
  useConfiguredYear: () => 2027,
}))
let granted: string[] = []
vi.mock('../../../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: (p: string) => granted.includes(p) }),
}))
let draft: ApiAidRulesDraft = rulesDraft()
vi.mock('../../../hooks/camperships/useAidRules', () => ({
  useAidRulesDraft: () => ({ data: draft, isLoading: false, error: null }),
}))
const saveSection = vi.fn()
vi.mock('../../../hooks/camperships/useAidRulesWrites', () => ({
  useAidApproveRules: () => ({ mutate: vi.fn(), isPending: false }),
  useFreshAidRulesDraft: () => () => Promise.resolve(draft),
  useAidSaveRulesSection: () => ({ mutate: saveSection, isPending: false }),
}))
const download = vi.fn<(content: string, name: string) => void>()
vi.mock('../../../utils/csvExport', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/csvExport')>()),
  downloadCsv: (content: string, name: string) => {
    download(content, name)
  },
}))

/** The chrome's done-season fields (spec §11.3), open by default: a literal context spreads these in. */
const DONE_FIELDS = {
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
}

const REGISTRAR = ['financial_aid.view']
const FINANCE = [...REGISTRAR, 'financial_aid.rules']

function Where() {
  const { search } = useLocation()
  const navigation = useNavigationType()
  return (
    <div data-testid="where" data-nav={navigation}>
      {search}
    </div>
  )
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <RoundsBudgetTab />
      <Where />
    </MemoryRouter>
  )
}

const below = (key: string) => {
  const row = document.querySelector(`[data-below-line="${key}"]`)
  if (!(row instanceof HTMLElement)) throw new Error(`no below-the-line ${key}`)
  return row
}

const keys = (attribute: string) =>
  [...document.querySelectorAll(`[${attribute}]`)].map((el) => el.getAttribute(attribute))

beforeEach(() => {
  read = { data: BUDGET, isLoading: false, error: null }
  granted = REGISTRAR
  draft = rulesDraft()
  notes = []
  download.mockReset()
  saveSection.mockReset()
  year = 2027
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2027-04-10T18:00:00Z'))
})
afterEach(() => vi.useRealTimers())

describe('Rounds & budget (spec §5)', () => {
  it('leads with the Budget heading, the strip of cards (pools, then the Season), ONE ruled table, then the sections', () => {
    renderAt('/aid/season/rounds-budget')
    const order = [...document.querySelectorAll('[data-testid]')]
      .map((el) => el.getAttribute('data-testid'))
      .filter((id) =>
        [
          'budget-head',
          'pool-card-pool_a',
          'pool-card-pool_b',
          'season-card',
          'rounds-table',
          'fold-lines',
        ].includes(id ?? '')
      )
    expect(order).toEqual([
      'budget-head',
      'pool-card-pool_a',
      'pool-card-pool_b',
      'season-card',
      'rounds-table',
      'fold-lines',
    ])
    // Pool cards open nothing and No pool is a muted table row, never a card (rounds-1, -18)
    expect(screen.queryByTestId('no-pool-card')).toBeNull()
    expect(document.querySelector('[data-ledger="nopool"]')).not.toBeNull()
  })

  it('draws the ruled table with five What-is-committed columns, rounds under each open pool, the season in the band (rounds-1, -2, -3)', () => {
    renderAt('/aid/season/rounds-budget')
    const table = screen.getByTestId('rounds-table')
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent)
    ).toEqual([
      '',
      'What is committed2',
      'Pool · round',
      'Committed2',
      'Posted3',
      'Accepted',
      'Needs an offer4',
      'Pending approval4',
      'Not yet confirmed3',
    ])
    // pools open by default: each pool, its three rounds, No pool, the Season total
    expect(
      [...table.querySelectorAll('tbody tr')].map((tr) => tr.getAttribute('data-ledger'))
    ).toEqual([
      'pool',
      'round',
      'round',
      'round',
      'pool',
      'round',
      'round',
      'round',
      'nopool',
      'foot',
    ])
    expect(within(table).getByText('Season total')).toBeInTheDocument()
  })

  it('folds a pool with its caret and still has the season row (never an empty table)', async () => {
    vi.useRealTimers()
    renderAt('/aid/season/rounds-budget')
    await userEvent.click(screen.getByRole('button', { name: /Pool A/ }))
    expect(document.querySelectorAll('[data-pool="pool_a"]')).toHaveLength(1)
    expect(document.querySelectorAll('tr[data-round]')).toHaveLength(3)
    expect(within(screen.getByTestId('rounds-table')).getByText('Season total')).toBeInTheDocument()
  })

  it('writes the whole fold state to ?open=, replacing the entry; an old ?fold= is ignored and dropped', async () => {
    vi.useRealTimers()
    renderAt('/aid/season/rounds-budget?fold=pool_a')
    await userEvent.click(screen.getByRole('button', { name: /Pool A/ }))
    const where = screen.getByTestId('where')
    expect(new URLSearchParams(where.textContent).get('open')).toBe('pool_b,lines:stands')
    expect(where).not.toHaveTextContent('fold=')
    expect(where).toHaveAttribute('data-nav', 'REPLACE')
  })

  it('puts the four sections under the table: Where each round stands OPEN, the other three closed, each with its summary', () => {
    renderAt('/aid/season/rounds-budget')
    const lines = screen.getByTestId('fold-lines')
    const state = (label: string) =>
      within(lines)
        .getByRole('button', { name: new RegExp(label) })
        .getAttribute('aria-expanded')
    expect(state('Where each round stands')).toBe('true')
    expect(state('Shown, not counted')).toBe('false')
    expect(state('Demand still to come')).toBe('false')
    expect(state('In the budget, by decision type')).toBe('false')
    expect(
      within(lines).getByText(/^needs an offer 13 req · pending approval 1 req/)
    ).toBeInTheDocument()
    // How the rules count and the Notes are not fold lines any more (rounds-5)
    expect(within(lines).queryByRole('button', { name: /How rules/ })).toBeNull()
    expect(within(lines).queryByRole('button', { name: /Notes/ })).toBeNull()
  })

  it('shows where each round stands as a ruled Round × stage table, Pending approval only on Round 3 (rounds-6)', () => {
    renderAt('/aid/season/rounds-budget')
    const lines = screen.getByTestId('fold-lines')
    const table = within(lines).getAllByRole('table')[0]!
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent)
    ).toEqual(['Round', 'Needs an offer', 'Posted', 'Accepted', 'Held', 'Pending approval'])
    expect(within(table).getAllByRole('row')).toHaveLength(4)
  })

  it('gives the Budget heading the rules version and how the rules count (rounds-5)', () => {
    renderAt('/aid/season/rounds-budget')
    expect(
      within(screen.getByTestId('budget-head')).getByText(
        'rules v3 · counts when offered · each pool keeps its own Remaining · only the total is a cap'
      )
    ).toBeInTheDocument()
  })

  it('on a one-pool page keeps the Budget heading with a removable chip, no Season card, and says "All pools · the whole season"', async () => {
    vi.useRealTimers()
    renderAt('/aid/season/rounds-budget?pool=pool_a')
    expect(screen.getByTestId('budget-head')).toBeInTheDocument()
    expect(screen.queryByTestId('season-card')).toBeNull()
    expect(screen.getByText(/^All pools · the whole season · needs an offer/)).toBeInTheDocument()
    expect(within(screen.getByTestId('rounds-table')).getByText('Pool A only')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear Pool A only' }))
    expect(screen.getByTestId('where').textContent).toBe('')
    expect(screen.getByTestId('season-card')).toBeInTheDocument()
  })

  it('says so in the large empty panel for a pool the season does not have', () => {
    renderAt('/aid/season/rounds-budget?pool=nope')
    const words = screen.getByText(/No pool "nope" in 2027's budget\./)
    expect(words.closest('[data-kit-state="empty"]')).not.toBeNull()
    expect(screen.getByRole('link', { name: 'All Pools ›' })).toBeInTheDocument()
  })

  it('Edit Plan… is finance-only and live-only, and also serves a season with no approved rules yet (it sets the first budget)', () => {
    granted = FINANCE
    renderAt('/aid/season/rounds-budget')
    expect(
      within(screen.getByTestId('budget-head')).getByRole('button', { name: 'Edit Plan…' })
    ).toBeInTheDocument()
    cleanup()
    granted = REGISTRAR
    renderAt('/aid/season/rounds-budget')
    expect(screen.queryByRole('button', { name: 'Edit Plan…' })).toBeNull()
    cleanup()
    granted = FINANCE
    renderAt('/aid/season/rounds-budget?as_of=2027-03-15')
    expect(screen.queryByRole('button', { name: 'Edit Plan…' })).toBeNull()
  })

  // Slice 2: leaving approve mode before editing; Edit Plan… waits while the Approve panel is open.
  it('Edit Plan… waits while the Approve panel is open', () => {
    granted = FINANCE
    render(
      <MemoryRouter initialEntries={['/aid/season/rounds-budget']}>
        <SeasonChromeContext.Provider
          value={{
            notice: null,
            setNotice: () => undefined,
            approving: true,
            canApprove: true,
            editing: false,
            setEditing: () => undefined,
            setApproveBusy: () => undefined,
            openApprove: () => undefined,
            closeApprove: () => undefined,
            section: 'budget',
            ...DONE_FIELDS,
          }}
        >
          <RoundsBudgetTab />
        </SeasonChromeContext.Provider>
      </MemoryRouter>
    )
    expect(screen.queryByRole('button', { name: 'Edit Plan…' })).toBeNull()
  })

  it('Edit Plan… waits on a locked season (a done one not unlocked)', () => {
    granted = FINANCE
    render(
      <MemoryRouter initialEntries={['/aid/season/rounds-budget']}>
        <SeasonChromeContext.Provider
          value={{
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
            ...DONE_FIELDS,
            done: true,
            locked: true,
          }}
        >
          <RoundsBudgetTab />
        </SeasonChromeContext.Provider>
      </MemoryRouter>
    )
    expect(screen.queryByRole('button', { name: 'Edit Plan…' })).toBeNull()
  })

  // Coordinator ruling: Lock Again closes Edit Plan…; the chrome counts each Lock Again in `relocks`.
  it('closes Edit Plan… when Lock Again counts a relock', async () => {
    granted = FINANCE
    const chromeAt = (relocks: number) => (
      <MemoryRouter initialEntries={['/aid/season/rounds-budget']}>
        <SeasonChromeContext.Provider
          value={{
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
            ...DONE_FIELDS,
            done: true,
            unlocked: { year: 2027, reason: 'Late fix', at: 0 },
            pastSeasonReason: 'Late fix',
            relocks,
          }}
        >
          <RoundsBudgetTab />
        </SeasonChromeContext.Provider>
      </MemoryRouter>
    )
    const view = render(chromeAt(0))
    await userEvent.click(
      within(screen.getByTestId('budget-head')).getByRole('button', { name: 'Edit Plan…' })
    )
    expect(screen.getByLabelText('Total')).toBeInTheDocument()
    view.rerender(chromeAt(1))
    expect(screen.queryByLabelText('Total')).toBeNull()
  })

  // Scan of #3042: a past date shows no editor; leaving for one closes the plan, so no card keeps a preview of typing
  // nobody can save or cancel. (A one-pool page keeps the editor: the Budget heading stays there, rounds-15.)
  it('closes Edit Plan… when Back leads to a past date, and does not reopen it on Forward', async () => {
    granted = FINANCE
    function Step() {
      const navigate = useNavigate()
      return (
        <>
          <button type="button" onClick={() => void navigate(-1)}>
            Back
          </button>
          <button type="button" onClick={() => void navigate(1)}>
            Forward
          </button>
        </>
      )
    }
    render(
      <MemoryRouter
        initialEntries={['/aid/season/rounds-budget?as_of=2027-03-15', '/aid/season/rounds-budget']}
        initialIndex={1}
      >
        <RoundsBudgetTab />
        <Step />
      </MemoryRouter>
    )
    await userEvent.click(
      within(screen.getByTestId('budget-head')).getByRole('button', { name: 'Edit Plan…' })
    )
    expect(screen.getByLabelText('Total')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.queryByLabelText('Total')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Forward' }))
    expect(screen.getByTestId('budget-head')).toBeInTheDocument()
    expect(screen.queryByLabelText('Total')).toBeNull()
    expect(screen.queryByText('preview')).toBeNull()
  })

  it('shows ONE amber preview pill once typing moves a figure, and marks the moved figures (rounds-13)', async () => {
    vi.useRealTimers()
    granted = FINANCE
    draft = { ...rulesDraft(), budget_total_locked: false }
    renderAt('/aid/season/rounds-budget')
    await userEvent.click(
      within(screen.getByTestId('budget-head')).getByRole('button', { name: 'Edit Plan…' })
    )
    // opened as the draft stands: nothing moved, so no pill and no amber mark yet
    expect(screen.queryByText('preview')).toBeNull()
    const total = screen.getByLabelText('Total')
    await userEvent.clear(total)
    await userEvent.type(total, '1010000')
    expect(screen.getAllByText('preview')).toHaveLength(1)
    expect(within(screen.getByTestId('budget-head')).getByText('preview')).toBeInTheDocument()
    expect(document.querySelectorAll('[data-moved]').length).toBeGreaterThan(0)
  })

  it('Edit Plan… on a one-pool page edits in place and keeps the page on that pool', async () => {
    granted = FINANCE
    read = { data: poolOverShare(), isLoading: false, error: null }
    renderAt('/aid/season/rounds-budget?pool=pool_b')
    await userEvent.click(
      within(screen.getByTestId('budget-head')).getByRole('button', { name: 'Edit Plan…' })
    )
    expect(screen.getByTestId('where')).toHaveTextContent('pool=pool_b')
    expect(screen.getByLabelText('Total')).toBeInTheDocument()
    expect(screen.getByTestId('pool-card-pool_b')).toBeInTheDocument()
  })

  describe('Edit Plan… while the rules draft moves under it', () => {
    const page = () => (
      <MemoryRouter initialEntries={['/aid/season/rounds-budget']}>
        <RoundsBudgetTab />
      </MemoryRouter>
    )
    /** The draft with this budget total, Pool A's share and the fingerprint the server would give that content. */
    const budgetDraft = (total: string, shareA: string, fingerprint: string): ApiAidRulesDraft => {
      const base = rulesDraft()
      return {
        ...base,
        budget_total_locked: false,
        document: {
          ...base.document,
          budget: {
            total,
            pools: {
              pool_a: { label: 'Pool A', share_pct: shareA },
              pool_b: { label: 'Pool B', share_pct: String(100 - Number(shareA)) },
            },
          },
        },
        sections: base.sections.map((s) => (s.section === 'budget' ? { ...s, fingerprint } : s)),
      }
    }
    const openPlan = () =>
      userEvent.click(
        within(screen.getByTestId('budget-head')).getByRole('button', { name: 'Edit Plan…' })
      )
    const typeTotal = async (value: string) => {
      await userEvent.clear(screen.getByLabelText('Total'))
      await userEvent.type(screen.getByLabelText('Total'), value)
    }
    /** The server, as `_rules_draft` and `_assert_unchanged` answer: refused unless the save names the latest version and
     *  the content it holds now. */
    const serverHolds = (fingerprint: string) =>
      saveSection.mockImplementation(
        (
          vars: { body: { base_version: number; expected_fingerprint: string } },
          on: { onSuccess: () => void; onError: (error: Error) => void }
        ) =>
          vars.body.base_version === draft.version && vars.body.expected_fingerprint === fingerprint
            ? on.onSuccess()
            : on.onError(new AidWriteError('The rules draft changed', 409))
      )
    const save = () => userEvent.click(screen.getByRole('button', { name: 'Save to Rules Draft' }))

    beforeEach(() => {
      vi.useRealTimers()
      granted = FINANCE
      draft = budgetDraft('1000000', '90', 'fp-opened')
    })

    it("refuses, every time, to save over someone else's budget, and says to open it again", async () => {
      const view = render(page())
      await openPlan()
      await typeTotal('1010000')
      // Someone else moves the shares, and a refresh of this screen reads their draft.
      draft = budgetDraft('1000000', '80', 'fp-theirs')
      serverHolds('fp-theirs')
      view.rerender(page())
      await save()
      expect(saveSection).toHaveBeenCalledTimes(1)
      expect(
        screen.getByText(
          'Someone else changed the rules draft. Nothing was saved: Cancel, then Edit Plan… again to see their change.'
        )
      ).toBeInTheDocument()
      // The write's own refetch, then a second try: still refused.
      view.rerender(page())
      await save()
      expect(saveSection).toHaveBeenCalledTimes(2)
      expect(screen.getByLabelText('Total')).toHaveValue('1010000')
      // Opened again, it shows their shares and saves on them.
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      await openPlan()
      expect(screen.getByLabelText('Pool A')).toHaveValue('80')
      await typeTotal('1010000')
      await save()
      expect(screen.queryByLabelText('Total')).toBeNull()
    })

    it("saves when someone else's change was to another section, though it started a new version", async () => {
      const view = render(page())
      await openPlan()
      await typeTotal('1010000')
      // The draft was the version in effect: their Awards save starts the next one and leaves the budget as it was.
      draft = { ...draft, version: draft.version + 1 }
      serverHolds('fp-opened')
      view.rerender(page())
      await save()
      expect(saveSection).toHaveBeenCalledTimes(1)
      expect(screen.queryByLabelText('Total')).toBeNull()
    })

    it('says to save again, and keeps the typing, when the change that got in first was to another section', async () => {
      const view = render(page())
      await openPlan()
      await typeTotal('1010000')
      // Their Awards save started the next version; this screen still holds the one before it.
      saveSection.mockImplementation((_vars: unknown, on: { onError: (error: Error) => void }) =>
        on.onError(new AidWriteError('Version 4 is not the rules draft any more', 409))
      )
      await save()
      // The write's own refetch reads their version: the budget in it is the one that was opened.
      draft = { ...draft, version: draft.version + 1 }
      serverHolds('fp-opened')
      view.rerender(page())
      expect(
        screen.getByText(
          'Not saved yet: someone else changed another section first. Your typing is kept: press Save again.'
        )
      ).toBeInTheDocument()
      expect(screen.queryByText(/Cancel, then Edit Plan…/)).toBeNull()
      expect(screen.getByLabelText('Total')).toHaveValue('1010000')
      await save()
      expect(screen.queryByLabelText('Total')).toBeNull()
    })

    it('asks to start over when that change started a new version of the budget itself', async () => {
      const view = render(page())
      await openPlan()
      await typeTotal('1010000')
      saveSection.mockImplementation((_vars: unknown, on: { onError: (error: Error) => void }) =>
        on.onError(new AidWriteError('Version 4 is not the rules draft any more', 409))
      )
      await save()
      const theirs = budgetDraft('1000000', '80', 'fp-theirs')
      draft = { ...theirs, version: theirs.version + 1 }
      view.rerender(page())
      expect(
        screen.getByText(
          'Someone else changed the rules draft. Nothing was saved: Cancel, then Edit Plan… again to see their change.'
        )
      ).toBeInTheDocument()
    })

    it("keeps the plan and its pools as opened when someone else's change arrives", async () => {
      const view = render(page())
      await openPlan()
      const theirs = budgetDraft('1000000', '90', 'fp-theirs')
      draft = {
        ...theirs,
        document: {
          ...theirs.document,
          budget: {
            total: '2000000',
            pools: { pool_c: { label: 'Pool C', share_pct: '100' } },
          },
        },
      }
      view.rerender(page())
      expect(screen.getByLabelText('Pool A')).toHaveValue('90')
      expect(screen.queryByLabelText('Pool C')).toBeNull()
      // Nothing was typed, so nothing is new against the plan that was opened, and no card previews a move.
      expect(screen.getByRole('button', { name: 'Save to Rules Draft' })).toBeDisabled()
      expect(document.querySelectorAll('[data-moved]')).toHaveLength(0)
    })

    it('still locks the Total when an approval locks it while the plan is open', async () => {
      const view = render(page())
      await openPlan()
      expect(screen.getByLabelText('Total')).not.toHaveAttribute('readonly')
      draft = { ...draft, budget_total_locked: true }
      view.rerender(page())
      expect(screen.getByLabelText('Total')).toHaveAttribute('readonly')
    })

    it("closes when the season changes, so no season's figures reach another's draft", async () => {
      const view = render(page())
      await openPlan()
      await typeTotal('1010000')
      year = 2026
      draft = budgetDraft('770000', '70', 'fp-2026')
      view.rerender(page())
      expect(screen.queryByLabelText('Total')).toBeNull()
      expect(screen.queryByText('preview')).toBeNull()
      await openPlan()
      expect(screen.getByLabelText('Total')).toHaveValue('770000')
    })
  })

  it('draws a pool past its share as an amber pill on its card, with no Edit Plan… of its own', () => {
    granted = FINANCE
    read = { data: poolOverShare(), isLoading: false, error: null }
    renderAt('/aid/season/rounds-budget')
    const card = screen.getByTestId('pool-card-pool_b')
    expect(within(card).getByText('over its share')).toBeInTheDocument()
    expect(within(card).queryByRole('button')).toBeNull()
  })

  it('keeps Edit Plan… enabled after a posted round locks the budget total (owner 10-06 (b))', () => {
    granted = FINANCE
    draft = { ...rulesDraft(), budget_total_locked: true }
    renderAt('/aid/season/rounds-budget')
    expect(
      within(screen.getByTestId('budget-head')).getByRole('button', { name: 'Edit Plan…' })
    ).toBeEnabled()
  })

  it('downloads every pool, round and the total whatever is folded', async () => {
    vi.useRealTimers()
    render(
      <MemoryRouter initialEntries={['/aid/season/rounds-budget']}>
        <RoundsBudgetCsv />
      </MemoryRouter>
    )
    await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }))
    const [content, name] = download.mock.calls[0] ?? ['', '']
    expect(name).toBe('camperships-season-rounds-budget-2027.csv')
    const lines = content.split('\n')
    // the Reports CSVs' heading block: its name, then season and as-of, then a blank line, then the header
    expect(lines[0]).toBe('Rounds & budget')
    expect(lines[1]).toMatch(/^"Season 2027 · As of .+ \(live\)"$/)
    expect(lines[2]).toBe('')
    expect(lines[3]).toBe(
      'Pool,Round,Share %,Allocated,Committed,Posted,Accepted,Needs an offer,Needs an offer requests,Pending approval,Pending approval requests,Remaining'
    )
    // and an absolute Link line, like every other CSV
    expect(lines.at(-1)).toMatch(/^Link,http/)
  })

  it.each([
    [2025, '', /^"Season 2025 · closed, shown as history · As of [A-Z][^()]+"$/],
    [2025, '?as_of=2025-05-01', /^"Season 2025 · closed, shown as history · As of May 1, 2025"$/],
    [2026, '', /^"Season 2026 · As of .+ \(live\)"$/],
  ])('heads the CSV of %i%s as the band does (CSD-2)', async (season, query, words) => {
    vi.useRealTimers()
    year = season
    render(
      <MemoryRouter initialEntries={[`/aid/season/rounds-budget${query}`]}>
        <RoundsBudgetCsv />
      </MemoryRouter>
    )
    await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }))
    expect(download.mock.calls[0]?.[0].split('\n')[1]).toMatch(words)
  })

  it("loading reads QueryGuard's words; a failed refetch keeps the figures", () => {
    read = { data: undefined, isLoading: true, error: null }
    renderAt('/aid/season/rounds-budget')
    expect(screen.getByText(/Loading Rounds & budget/)).toBeInTheDocument()
    cleanup()
    read = { data: BUDGET, isLoading: false, error: new Error('Failed to load Rounds & budget') }
    renderAt('/aid/season/rounds-budget')
    expect(screen.queryByText(/Failed to load/)).toBeNull()
    expect(screen.getByTestId('budget-head')).toBeInTheDocument()
  })
})

describe('the fold lines carry what the table, strip and notes did (spec §5.2 F)', () => {
  it("shows the strip's counts under Where each round stands, each opening its rows (D153)", () => {
    renderAt('/aid/season/rounds-budget?open=lines:stands')
    const lines = screen.getByTestId('fold-lines')
    expect(within(lines).getByRole('link', { name: '340 fam · 367 req' })).toHaveAttribute(
      'href',
      '/aid/requests?posted=1&year=2027'
    )
    expect(within(lines).queryByText(/awaiting sync|not reconciled/)).toBeNull()
  })

  it('on a past date opens no queue view from the strip, and keeps the date on Posted', () => {
    read = { data: pastBudgetUnmasked(), isLoading: false, error: null }
    renderAt('/aid/season/rounds-budget?open=lines:stands&as_of=2027-03-15')
    const round1 = document.querySelector('[data-stands-round="1"]')
    if (!(round1 instanceof HTMLElement)) throw new Error('no Round 1 line')
    expect(within(round1).getByText('3 fam · 3 req')).toBeInTheDocument()
    expect(within(round1).queryByRole('link', { name: '3 fam · 3 req' })).toBeNull()
    expect(within(round1).getByRole('link', { name: '340 fam · 367 req' })).toBeInTheDocument()
  })

  it('shows below the line: outside grants, decision types outside the budget, held requests', () => {
    renderAt('/aid/season/rounds-budget?open=lines:below')
    expect(keys('data-below-line')).toEqual([
      'grants',
      'grants_off_requests',
      'outside_type:outside',
      'held',
    ])
    expect(below('grants')).toHaveTextContent('Outside grants on requests')
    expect(within(below('grants')).getByText('14 fam · 16 req')).toBeInTheDocument()
    expect(within(below('grants')).getByText('$44,300')).toBeInTheDocument()
    expect(within(below('held')).getByRole('link', { name: '7 fam · 10 req' })).toHaveAttribute(
      'href',
      '/aid/requests?view=holds&year=2027'
    )
  })

  it('shows CampMinder aid on no request as families only, titled, opening in place (D170; owner Q4-A)', () => {
    const data = structuredClone(BUDGET)
    data.total.below.campminder_aid_off_requests = { amount: 3750, families: 4 }
    read = { data, isLoading: false, error: null }
    renderAt('/aid/season/rounds-budget?open=lines:below')
    expect(keys('data-below-line')).toEqual([
      'grants',
      'grants_off_requests',
      'campminder_off_requests',
      'outside_type:outside',
      'held',
    ])
    const row = below('campminder_off_requests')
    // The label is the fold toggle now (Q4-A), titled as the label was.
    expect(
      within(row).getByRole('button', { name: /CampMinder aid on no request/ })
    ).toHaveAttribute('title', expect.stringContaining('not in Committed or Remaining'))
    expect(within(row).getByText('4 fam')).toBeInTheDocument()
    expect(within(row).getByText('$3,750')).toBeInTheDocument()
    expect(within(row).getByText('posted in CampMinder, on no request')).toHaveAttribute(
      'title',
      expect.stringContaining('every season from 2027')
    )
    // Q4-A: the line opens in place (a caret), and Of it links to Form intake filtered to the families it counts.
    expect(
      within(row).getByRole('button', { name: /CampMinder aid on no request/ })
    ).toHaveAttribute('aria-expanded', 'false')
    expect(within(row).getByRole('link', { name: 'Form intake ›' })).toHaveAttribute(
      'href',
      '/aid/requests/intake?show=all&cmaid=1&year=2027'
    )
    expect(screen.getByTestId('fold-lines')).toHaveTextContent(
      '10 held requests · CampMinder aid on no request $3,750'
    )
  })

  it('keeps the cents of CampMinder aid on no request, as the lines it opens onto do; the other lines stay whole', () => {
    const data = structuredClone(BUDGET)
    data.total.below.campminder_aid_off_requests = { amount: 3750.4, families: 4 }
    data.total.below.outside_grants = 44300.4
    read = { data, isLoading: false, error: null }
    renderAt('/aid/season/rounds-budget?open=lines:below')
    expect(within(below('campminder_off_requests')).getByText('$3,750.40')).toBeInTheDocument()
    expect(within(below('grants')).getByText('$44,300')).toBeInTheDocument()
  })

  it('opens the CampMinder-aid line in place onto its families, the open state in the URL (owner Q4-A)', async () => {
    const data = structuredClone(BUDGET)
    data.total.below.campminder_aid_off_requests = { amount: 3750, families: 4 }
    read = { data, isLoading: false, error: null }
    renderAt('/aid/season/rounds-budget?open=lines:below')
    expect(screen.queryByTestId('aid-on-no-request-panel')).toBeNull()
    await userEvent.click(
      within(below('campminder_off_requests')).getByRole('button', {
        name: /CampMinder aid on no request/,
      })
    )
    const panel = screen.getByTestId('aid-on-no-request-panel')
    // The very next row, one cell across the table (rule 23), never a modal.
    const fold = panel.closest('tr[data-aid-fold-panel]') as HTMLElement
    expect(fold.previousElementSibling).toBe(below('campminder_off_requests'))
    expect(fold.querySelector('td')).toHaveAttribute('colspan', '4')
    expect(screen.getByTestId('where')).toHaveTextContent('below%3Acampminder_off_requests')
    await userEvent.click(
      within(below('campminder_off_requests')).getByRole('button', {
        name: /CampMinder aid on no request/,
      })
    )
    expect(screen.queryByTestId('aid-on-no-request-panel')).toBeNull()
  })

  it("opens the CampMinder-aid line onto the selected pool's lines only (?pool=)", async () => {
    const data = structuredClone(BUDGET)
    data.total.below.campminder_aid_off_requests = { amount: 3750, families: 4 }
    for (const p of data.pools) p.below.campminder_aid_off_requests = { amount: 3750, families: 4 }
    read = { data, isLoading: false, error: null }
    const pool = data.pools.find((p) => p.pool !== '')!.pool
    renderAt(
      `/aid/season/rounds-budget?open=lines:below,below:campminder_off_requests&pool=${pool}`
    )
    expect(screen.getByTestId('aid-on-no-request-panel')).toHaveAttribute('data-pool', pool)
    cleanup()
    renderAt('/aid/season/rounds-budget?open=lines:below,below:campminder_off_requests')
    expect(screen.getByTestId('aid-on-no-request-panel')).toHaveAttribute('data-pool', 'all')
  })

  it('titles Shown, not counted, with the outside fund qualified and Held showing "—" for its unknown amount (rounds-7, m3)', () => {
    renderAt('/aid/season/rounds-budget?open=lines:below')
    const table = within(screen.getByTestId('fold-lines')).getAllByRole('table')[0]!
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent)
    ).toEqual(['Line', 'Families · requests', 'Amount', 'Of it'])
    expect(
      within(below('outside_type:outside')).getByText(
        "Funded outside the budget (outside the camp's budget)"
      )
    ).toBeInTheDocument()
    expect(within(below('outside_type:outside')).getByText('$21,840 posted')).toBeInTheDocument()
    expect(within(below('held')).getByText('—')).toBeInTheDocument()
    expect(within(below('held')).getByText('amount unknown until resolved')).toBeInTheDocument()
  })

  it('scopes below the line to one pool', () => {
    renderAt('/aid/season/rounds-budget?pool=pool_b&open=lines:below')
    expect(keys('data-below-line')).toEqual(['grants', 'held'])
  })

  it("shows each pool's Round 2 asks under Demand still to come, without the old heading", () => {
    renderAt('/aid/season/rounds-budget?open=lines:demand')
    const asks = document.querySelector('[data-demand-line="pool_a:round2_asks"]')
    if (!(asks instanceof HTMLElement)) throw new Error('no Round 2 asks line')
    expect(within(asks).getByRole('link', { name: '30 fam · 31 req' })).toHaveAttribute(
      'href',
      '/aid/requests?lens=appeals&pool=pool_a&live=1&year=2027'
    )
    expect(screen.queryByText(/asks, shown, never counted in Remaining/)).toBeNull()
  })

  it('draws the Demand totals as two bold green-band rows, No pool described, closed by default (rounds-8, m4)', () => {
    renderAt('/aid/season/rounds-budget')
    expect(document.querySelector('[data-fold-line="demand"] table')).toBeNull()
    cleanup()
    renderAt('/aid/season/rounds-budget?open=lines:demand')
    const totals = [...document.querySelectorAll('[data-total]')]
    expect(totals.map((r) => r.querySelector('td')?.textContent)).toEqual([
      'Total · Round 2 asks so far',
      'Total · Round 1 unmet ask',
    ])
    expect(totals[0]?.querySelector('td')?.className).toMatch(/font-bold/)
    cleanup()
    // a No pool that holds some demand says what it is
    read = {
      data: {
        ...BUDGET,
        pools: BUDGET.pools.map((p) =>
          p.pool === ''
            ? {
                ...p,
                demand: {
                  ...p.demand,
                  round1_unmet: 8000,
                  round1_unmet_requests: { families: 3, requests: 3 },
                },
              }
            : p
        ),
      },
      isLoading: false,
      error: null,
    }
    renderAt('/aid/season/rounds-budget?open=lines:demand')
    expect(screen.getByText('requests with no program yet')).toBeInTheDocument()
  })

  it('keeps the drill links on Round 2 request counts and Held counts in Demand (rounds-m3)', () => {
    renderAt('/aid/season/rounds-budget?open=lines:demand')
    const asks = document.querySelector('[data-demand-line="pool_a:round2_asks"]')
    if (!(asks instanceof HTMLElement)) throw new Error('no Round 2 asks line')
    expect(within(asks).getAllByRole('link').length).toBe(2)
    expect(
      within(asks)
        .getAllByRole('link')
        .map((a) => a.getAttribute('href'))
    ).toContain('/aid/requests?view=holds&pool=pool_a&year=2027')
  })

  it('shows the budget by decision type under its own heading only, and none when the read has no lines', () => {
    renderAt('/aid/season/rounds-budget?open=lines:types')
    expect(screen.getAllByText('In the budget, by decision type')).toHaveLength(1)
    expect(keys('data-type-line')).toEqual(['type:standard', 'type:appeal', 'type:none'])
    cleanup()
    read = {
      data: { ...BUDGET, pools: BUDGET.pools.map((p) => ({ ...p, decision_types: [] })) },
      isLoading: false,
      error: null,
    }
    renderAt('/aid/season/rounds-budget?pool=pool_b')
    expect(screen.queryByRole('button', { name: /In the budget, by decision type/ })).toBeNull()
  })

  it('says when no approved rules price the season yet, in a pill, not a banner', () => {
    read = { data: { ...BUDGET, rules_version: null }, isLoading: false, error: null }
    renderAt('/aid/season/rounds-budget')
    expect(screen.getByText('no approved rules: nothing allocated yet')).toBeInTheDocument()
  })

  it('reads "—" for what a past date leaves empty', () => {
    read = { data: pastBudget(), isLoading: false, error: null }
    renderAt('/aid/season/rounds-budget?as_of=2027-03-15')
    expect(screen.getByText(/past date: exact figures only/)).toBeInTheDocument()
  })

  // Owner ruling 2026-12-10 (G7-04 d): a past date's Needs an offer count is the earlier one, and says so, in note 4's
  // words rather than a second header line (owner: it pushed the tables down).
  const NOTE_SENTENCE = 'On a past date, Needs an offer is not rebuilt for that date.'
  const sixNotes = () =>
    [1, 2, 3, 4, 5, 6].map((n) => ({
      n,
      text: n === 4 ? 'Needs an offer: still to be offered.' : `Note ${n}.`,
    }))

  it('adds no header line under Needs an offer; note 4 carries the sentence on a past date', () => {
    notes = sixNotes()
    read = { data: pastBudgetUnmasked(), isLoading: false, error: null }
    renderAt('/aid/season/rounds-budget?as_of=2027-03-15')
    const head = within(screen.getByTestId('rounds-table')).getByText(/^Needs an offer/)
    expect(head.closest('th')).toHaveTextContent(/^Needs an offer\s*\d*$/)
    expect(screen.getByText(new RegExp(NOTE_SENTENCE.replace(/\./g, '\\.')))).toBeInTheDocument()
    notes = []
  })

  it('adds no header line to Where each round stands either; its summary keeps the inline words', () => {
    read = { data: pastBudgetUnmasked(), isLoading: false, error: null }
    renderAt('/aid/season/rounds-budget?as_of=2027-03-15')
    const lines = screen.getByTestId('fold-lines')
    const table = within(lines).getAllByRole('table')[0]!
    const head = within(table)
      .getByText(/^Needs an offer/)
      .closest('th') as HTMLElement
    expect(head).toHaveTextContent(/^Needs an offer$/)
    expect(within(table).queryByText('not rebuilt for that date')).toBeNull()
    expect(
      within(lines).getByText(/needs an offer \d+ req, not rebuilt for that date ·/)
    ).toBeInTheDocument()
  })

  it("puts the label in the CSV's heading block on a past read that names it, and only there", async () => {
    vi.useRealTimers()
    read = { data: pastBudgetUnmasked(), isLoading: false, error: null }
    const csv = async (path: string) => {
      download.mockReset()
      render(
        <MemoryRouter initialEntries={[path]}>
          <RoundsBudgetCsv />
        </MemoryRouter>
      )
      await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }))
      cleanup()
      return (download.mock.calls[0]?.[0] ?? '').split('\n')
    }
    const past = await csv('/aid/season/rounds-budget?as_of=2027-03-15')
    // the note follows the season line, before the blank line and the header
    expect(past.slice(2, 4)).toEqual(['Needs an offer requests: not rebuilt for that date', ''])
    read = { data: BUDGET, isLoading: false, error: null }
    expect(await csv('/aid/season/rounds-budget')).not.toContain(
      'Needs an offer requests: not rebuilt for that date'
    )
  })

  it('does not add the sentence on a past read that does not name that figure, nor on a live read', () => {
    notes = sixNotes()
    read = { data: { ...pastBudgetUnmasked(), not_rebuilt: [] }, isLoading: false, error: null }
    renderAt('/aid/season/rounds-budget?as_of=2027-03-15')
    expect(screen.queryByText(/not rebuilt for that date/)).toBeNull()
    cleanup()
    read = { data: BUDGET, isLoading: false, error: null }
    renderAt('/aid/season/rounds-budget')
    expect(screen.queryByText(/not rebuilt for that date/)).toBeNull()
    notes = []
  })

  it('keeps a past date on "All Pools ›", from an unknown pool', () => {
    renderAt('/aid/season/rounds-budget?pool=pool_zz&as_of=2027-03-15')
    expect(screen.getByRole('link', { name: 'All Pools ›' })).toHaveAttribute(
      'href',
      '/aid/season/rounds-budget?year=2027&as_of=2027-03-15'
    )
  })
})

describe('the shots against the mock (10-10)', () => {
  it('indents each round under its pool by 24px and keeps the cell from wrapping (mock td.ind)', () => {
    renderAt('/aid/season/rounds-budget')
    const td = document.querySelector('tr[data-ledger="round"] td')
    expect(td).toHaveClass('pl-6', 'whitespace-nowrap')
  })

  it('pins each caret to the left of its 12/14px box, so a gap sits before the title (buttons centre text)', () => {
    renderAt('/aid/season/rounds-budget')
    const poolCaret = screen.getByRole('button', { name: /Pool A/ }).querySelector('span')
    // 20px line on the 10px caret, as the mock's .cf-tg inherits: the pool row stands 33px against a round's 31
    expect(poolCaret).toHaveClass('text-left', 'leading-5')
    const sectionCaret = within(screen.getByTestId('fold-lines'))
      .getByRole('button', { name: /Where each round stands/ })
      .querySelector('span')
    expect(sectionCaret).toHaveClass('text-left')
  })

  it("raises a section's note mark straight after its title, inside the title's run (mock: title then S(6))", () => {
    renderAt('/aid/season/rounds-budget')
    const section = document.querySelector('[data-fold-line="below"]') as HTMLElement
    const button = within(section).getByRole('button', { name: /Shown, not counted/ })
    const mark = within(section).getByText('6')
    expect(mark.tagName).toBe('SUP')
    expect(mark.parentElement).toBe(button.parentElement)
    expect(mark.parentElement).toHaveClass('text-[13.5px]')
    expect(mark.parentElement).not.toHaveClass('flex')
  })

  it('lets the four lower tables size their columns to the content, as the mock does (no fixed widths)', () => {
    renderAt('/aid/season/rounds-budget?open=lines:stands,lines:below,lines:demand,lines:types')
    const lines = screen.getByTestId('fold-lines')
    expect(within(lines).getAllByRole('table')).toHaveLength(4)
    expect([...lines.querySelectorAll('th')].filter((th) => th.style.width !== '')).toEqual([])
  })

  it("indents Demand's lines 24px under their pool (mock td.ind)", () => {
    renderAt('/aid/season/rounds-budget?open=lines:demand')
    const cell = screen.getAllByText('Round 2 asks so far')[0]!.closest('td')
    expect(cell).toHaveClass('pl-6')
    expect(cell).not.toHaveClass('pl-7')
  })

  it("on a one-pool page leads each pool-scoped summary with the pool's name (mock ?scope=tbm)", () => {
    renderAt('/aid/season/rounds-budget?pool=pool_b')
    const summary = (key: string) =>
      (document.querySelector(`[data-fold-line="${key}"]`) as HTMLElement).querySelector(
        'span[title]'
      )
    expect(summary('below')).toHaveTextContent(/^Pool B · outside grants \$3,100 · 1 held request$/)
    expect(summary('demand')).toHaveTextContent(/^Pool B · Round 2 asks so far/)
    expect(summary('types')).toHaveTextContent(/^Pool B · /)
  })

  it('bolds the second term in the Committed, Posted and Needs an offer notes, as the mock does', () => {
    notes = [
      {
        n: 2,
        term: 'Committed',
        text: 'Committed: Posted + Needs an offer. Accepted sits inside Posted.',
      },
      {
        n: 3,
        term: 'Posted',
        text: 'Posted: locked. Not yet confirmed: the part not in CampMinder.',
      },
      {
        n: 4,
        term: 'Needs an offer',
        text: 'Needs an offer: decided. Pending approval: a Round 3 above $300.',
      },
    ]
    renderAt('/aid/season/rounds-budget')
    const bold = [...document.querySelectorAll('ol li b')].map((b) => b.textContent)
    expect(bold).toEqual([
      'Committed:',
      'Accepted',
      'Posted:',
      'Not yet confirmed:',
      'Needs an offer:',
      'Pending approval:',
    ])
  })
})

describe('a season whose awards were never recorded by request (owner 232)', () => {
  beforeEach(() => {
    year = 2025
    read = { data: unrecordedBudget(), isLoading: false, error: null }
  })
  afterEach(() => {
    year = 2027
  })

  it('draws a dash for every figure of what was given, never $0, and links Year over year', () => {
    renderAt('/aid/season/rounds-budget?year=2025&open=lines:stands,lines:demand')
    const foot = document.querySelector('[data-ledger="foot"]') as HTMLElement
    expect([...foot.querySelectorAll('td')].slice(1).map((td) => td.textContent)).toEqual(
      Array.from({ length: 6 }, () => '—')
    )
    const demand = screen.getByTestId('forward-demand')
    expect(demand).not.toHaveTextContent('$')
    expect(screen.queryByText(/\$0/)).toBeNull()
    const line = screen.getByTestId('awards-not-recorded')
    expect(within(line).getByRole('link', { name: 'Year over year ›' })).toHaveAttribute(
      'href',
      '/aid/reports/year-over-year?year=2025'
    )
  })

  it('draws a dash for Held: a decision nobody recorded is not one that waits (owner 267)', () => {
    renderAt('/aid/season/rounds-budget?year=2025&open=lines:stands,lines:below')
    for (const round of ['1', '2', '3']) {
      const row = document.querySelector(`[data-stands-round="${round}"]`) as HTMLElement
      expect(row.querySelectorAll('td')[4]?.textContent).toBe('—')
    }
    const held = document.querySelector('[data-below-line="held"]') as HTMLElement
    const cells = [...held.querySelectorAll('td')]
    expect(cells.map((td) => td.textContent)).toEqual(['Held requests', '—', '—', ''])
    expect(cells[2]).not.toHaveAttribute('title')
  })

  it('says so in the CSV too', async () => {
    render(
      <MemoryRouter>
        <RoundsBudgetCsv />
      </MemoryRouter>
    )
    download.mockClear()
    await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }))
    expect(download.mock.calls[0]?.[0]).toContain(
      "Awards for 2025 weren't recorded request by request"
    )
  })

  it('says nothing on a season with awards', () => {
    read = { data: BUDGET, isLoading: false, error: null }
    renderAt('/aid/season/rounds-budget')
    expect(screen.queryByTestId('awards-not-recorded')).toBeNull()
  })
})
