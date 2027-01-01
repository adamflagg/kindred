import { cleanup, render as rtlRender, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { ApiAidRulesDraft, ApiAidValidationIssue } from '../../../../types/api-types'
import { ProgramsCostsCard, combinedStatus, type ProgramsCostsCardProps } from './ProgramsCostsCard'
import { ProgramsCostsEditor } from './ProgramsCostsEditor'
import { CATALOG, GROUPS, pcDoc, pricesOf } from './programsCostsFixtures'
import { SEASON, SEASON_GROUPS, SEASON_PRICES, seasonDoc } from './programsCostsSeasonFixtures'
import { priceWords, type ProgramsCostsDoc, type SeasonPrice } from './programsCostsModel'
import { rulesDraft } from './rulesFixtures'
import type { StatusWords } from './rulesModel'
import { storeSessionNames } from '../../../../test/sessionNames'

storeSessionNames()

// jsdom measures every height as 0: the flow is mocked to one column, as Task 10.3's last test pins for the real cut.
vi.mock('./useFlowColumns', () => ({
  useFlowColumns: () => ({
    ref: { current: null },
    cut: (heights: number[]) => [heights.map((_, index) => ({ index, continued: false }))],
  }),
}))

const writes = vi.hoisted(() => ({ send: vi.fn(), fresh: vi.fn() }))
vi.mock('../../../../hooks/camperships/useAidRulesWrites', () => ({
  useAidSaveRulesSections: () => ({ mutateAsync: writes.send, isPending: false }),
  useFreshAidRulesDraft: () => writes.fresh,
}))

// The card links to Manage › Registration, so every render sits in a router (the rerender keeps it).
const inRouter = (ui: ReactElement, at = '/') => (
  <MemoryRouter initialEntries={[at]}>{ui}</MemoryRouter>
)
function render(ui: ReactElement) {
  const out = rtlRender(inRouter(ui))
  return { ...out, rerender: (next: ReactElement) => out.rerender(inRouter(next)) }
}

const wrap = (d: ProgramsCostsDoc) => ({
  programs: d.programs,
  cost: d.cost,
  budget: { pools: d.pools },
})

interface Over extends Partial<ProgramsCostsCardProps> {
  draftDoc?: ProgramsCostsDoc
}

function props(over: Over = {}): ProgramsCostsCardProps {
  const { draftDoc, ...rest } = over
  return {
    document: wrap(draftDoc ?? pcDoc()),
    prices: pricesOf(draftDoc ?? pcDoc()),
    approved: wrap(pcDoc()),
    approvedVersion: 3,
    groups: GROUPS,
    sessions: CATALOG,
    cancelled: new Set<number>(),
    status: { pill: 'In effect', tone: 'emerald', meta: '', note: null },
    issues: [],
    canEdit: true,
    onEdit: vi.fn(),
    ...rest,
  }
}

describe('ProgramsCostsCard', () => {
  it('draws one card titled "Programs and costs" with its groups in pool order', () => {
    render(<ProgramsCostsCard {...props()} />)
    expect(screen.getByRole('heading', { name: 'Programs and costs' })).toBeInTheDocument()
    expect(screen.getAllByTestId('pc-group-name').map((n) => n.textContent)).toEqual([
      'Camp',
      'Weekends',
      'School',
    ])
  })

  it('counts running sessions, not AG, and says the AG rule once, in the word the card uses: fee', () => {
    render(<ProgramsCostsCard {...props()} />)
    const camp = screen.getByTestId('pc-group-camp_pool')
    expect(within(camp).getByText('· 5 running')).toBeInTheDocument()
    expect(
      within(camp).getByText("· AG sessions use their parent session's fee")
    ).toBeInTheDocument()
  })

  // Owner 2026-10-10, "approved to combine SCIT": one row covering both when they read the same, "SCIT" with the
  // full CampMinder names on hover; side by side, by their full names, when their price differs.
  describe('SCIT', () => {
    const SPECIALIST = {
      year: 2027,
      cmId: 1000108,
      name: 'Specialist In-Training',
      startDate: '2027-06-20',
      endDate: '',
      sortOrder: 6,
      type: 'scit',
      parentId: 0,
    }
    const scitDoc = (specialistPrice: string | null) => {
      const doc = pcDoc()
      doc.programs['summer']!.session_cm_ids = [...doc.programs['summer']!.session_cm_ids!, 1000108]
      doc.cost.tuition = { ...doc.cost.tuition, '1000107': '5400' }
      if (specialistPrice !== null) doc.cost.tuition['1000108'] = specialistPrice
      return doc
    }
    const scitProps = (price: string | null) => {
      const doc = scitDoc(price)
      return props({
        document: wrap(doc),
        prices: pricesOf(doc),
        approved: wrap(doc),
        sessions: [...CATALOG, SPECIALIST],
      })
    }

    it('draws one "SCIT" row covering both, the full names on hover, counted once', () => {
      render(<ProgramsCostsCard {...scitProps('5400')} />)
      const camp = within(screen.getByTestId('pc-group-camp_pool'))
      const row = camp.getByTestId('pc-row-1000107')
      expect(within(row).getByText('SCIT')).toHaveAttribute(
        'title',
        'Leader in Training + Specialist In-Training'
      )
      expect(within(row).getByText('both sessions')).toBeInTheDocument()
      expect(camp.queryByTestId('pc-row-1000108')).toBeNull()
      expect(camp.getByText('· 5 running')).toBeInTheDocument()
    })

    it('draws two rows side by side, by their full names, when their prices differ', () => {
      render(<ProgramsCostsCard {...scitProps(null)} />)
      const camp = within(screen.getByTestId('pc-group-camp_pool'))
      expect(camp.getByTestId('pc-row-1000107')).toHaveTextContent('Leader in Training')
      expect(camp.getByTestId('pc-row-1000108')).toHaveTextContent('Specialist In-Training')
      expect(camp.queryByText('SCIT')).toBeNull()
      const order = camp.getAllByTestId(/^pc-row-/).map((r) => r.dataset['testid'])
      expect(order.indexOf('pc-row-1000108')).toBe(order.indexOf('pc-row-1000107') + 1)
    })
  })

  it('labels sub-sections only in a mixed group, with Teen Programs', () => {
    render(<ProgramsCostsCard {...props()} />)
    const camp = within(screen.getByTestId('pc-group-camp_pool'))
    expect(camp.getAllByText('Teen Programs').length).toBeGreaterThan(0)
    expect(camp.getByText('At Camp')).toBeInTheDocument()
    expect(camp.queryByText('SCIT')).toBeNull()
    expect(within(screen.getByTestId('pc-group-weekend_pool')).queryByText('Other')).toBeNull()
  })

  it('shows whole dollars as stored, and "No fee yet"', () => {
    render(<ProgramsCostsCard {...props()} />)
    expect(within(screen.getByTestId('pc-row-1000101')).getByText('$6,000')).toBeInTheDocument()
    expect(within(screen.getByTestId('pc-row-1000202')).getAllByText('No fee yet')).toHaveLength(2)
  })

  it('marks a minimum-only program and a lodging-board cancellation', () => {
    render(<ProgramsCostsCard {...props({ cancelled: new Set([1000202]) })} />)
    expect(
      within(screen.getByTestId('pc-row-1000401')).getByText('minimum only')
    ).toBeInTheDocument()
    expect(
      within(screen.getByTestId('pc-row-1000202')).getByText('cancelled on the lodging board')
    ).toBeInTheDocument()
  })

  // Owner-approved mock 2026-12-21: both are named in view, nothing to open.
  it('names what is not running in the group’s line, and what is not open to aid under the groups', () => {
    render(<ProgramsCostsCard {...props()} />)
    const camp = within(screen.getByTestId('pc-group-camp_pool'))
    expect(camp.getByTestId('pc-not-running')).toHaveTextContent('· 1 not running: Quest: Rivers')
    expect(screen.getByTestId('pc-not-open')).toHaveTextContent('Not open to aid (1) Staff Week')
  })

  it('says "newly" only on a session whose Not running flag changed, wherever it was drawn', () => {
    const approved = pcDoc()
    approved.cost.not_running_session_cm_ids = [1000106, 1000901] // Staff Week: not open, and not running
    const draft = pcDoc()
    draft.cost.not_running_session_cm_ids = [1000106, 1000901, 1000104] // Starter Session newly
    draft.programs['summer']?.session_cm_ids?.push(1000901) // Staff Week moved into Camp, still not running
    if (draft.programs['not_aided']) draft.programs['not_aided'].session_cm_ids = []
    render(<ProgramsCostsCard {...props({ draftDoc: draft, approved: wrap(approved) })} />)
    expect(within(screen.getByTestId('pc-off-1000104')).getByText('newly')).toBeInTheDocument()
    expect(within(screen.getByTestId('pc-off-1000901')).queryByText('newly')).toBeNull()
    expect(within(screen.getByTestId('pc-off-1000106')).queryByText('newly')).toBeNull()
  })

  it('says which session has no group yet, whatever the issues say, and keeps it out of Not open to aid', () => {
    render(<ProgramsCostsCard {...props()} />)
    const ask = screen.getByTestId('pc-unfiled')
    expect(ask).toHaveTextContent('1 session has no group yet')
    expect(within(ask).getByText('New Session Nobody Placed')).toBeInTheDocument()
    expect(within(ask).queryByRole('button')).toBeNull() // read only: Edit… is where it is filed
    expect(screen.getByTestId('pc-not-open')).not.toHaveTextContent('New Session Nobody Placed')
  })

  it('says infants are under 2 on the session’s first day: a fixed fact, not a setting', () => {
    render(<ProgramsCostsCard {...props()} />)
    expect(screen.getByText(/^Everyone but infants pays the fee\./)).toHaveTextContent(
      'Infants are under 2 on the first day.'
    )
  })

  it('programs and costs shows prices read-only with a link', () => {
    // The document still holds 2026-style stored prices; the season record disagrees, and only it counts (#3048).
    const prices = [
      { cm_id: 1000101, price: 7000, family_rate_standard: null, family_rate_infant: null },
      { cm_id: 1000202, price: null, family_rate_standard: 480, family_rate_infant: 0 },
    ]
    render(<ProgramsCostsCard {...props({ prices })} />)
    expect(within(screen.getByTestId('pc-row-1000101')).getByText('$7,000')).toBeInTheDocument()
    expect(
      within(screen.getByTestId('pc-row-1000101')).queryByText(
        priceWords(pcDoc().cost.tuition?.['1000101'] ?? null)
      )
    ).toBeNull()
    expect(within(screen.getByTestId('pc-row-1000202')).getByText('$480')).toBeInTheDocument()
    expect(within(screen.getByTestId('pc-row-1000202')).getByText('$0')).toBeInTheDocument()
    // The weekend table's head names the two fees as Manage › Registration does (owner, round 5).
    expect(screen.getAllByText('Fee', { exact: true }).length).toBeGreaterThan(0)
    expect(screen.getAllByText('Infant fee', { exact: true }).length).toBeGreaterThan(0)
    expect(screen.queryByText('Standard', { exact: true })).toBeNull()
    expect(screen.queryByText('Infant', { exact: true })).toBeNull()
    // Blank on the record reads as no price, never the document's inert value.
    expect(within(screen.getByTestId('pc-row-1000104')).getByText('No fee yet')).toBeInTheDocument()
    expect(screen.queryByRole('textbox')).toBeNull()
    const link = within(screen.getByTestId('pc-prices-note')).getByRole('link', {
      name: /Manage › Registration/,
    })
    expect(link).toHaveAttribute('href', '/manage/registration')
    // A price is never a change since the version in effect: both sides read the one record.
    expect(screen.queryByTestId('changed-since')).toBeNull()
    expect(screen.queryByTestId('pc-change')).toBeNull()
  })

  it('says so when the season record cannot be read, never a quiet blank', () => {
    render(<ProgramsCostsCard {...props({ prices: undefined, pricesError: 'boom' })} />)
    expect(screen.getByTestId('pc-prices-note')).toHaveTextContent(
      "Couldn't load the season's fees: boom"
    )
  })
  it('while the season’s prices load, nothing reads as missing: no "No fee yet", no fee pills', () => {
    const issues: ApiAidValidationIssue[] = [
      {
        section: 'cost',
        code: 'tuition_missing',
        severity: 'warning',
        path: 'cost',
        message: 'Starter Session has no price.',
        session_cm_ids: [1000104],
      },
    ]
    const { rerender } = render(<ProgramsCostsCard {...props({ prices: undefined, issues })} />)
    expect(screen.queryByText('No fee yet')).toBeNull()
    expect(screen.queryByText(/with no fee|No fees yet/)).toBeNull()
    expect(screen.getByTestId('pc-prices-note')).toHaveTextContent(
      'Fees are on their way from the season record'
    )
    // Once loaded, the missing price and its pill show as before.
    rerender(<ProgramsCostsCard {...props({ prices: [], issues })} />)
    expect(screen.getAllByText('No fee yet').length).toBeGreaterThan(0)
    expect(screen.getByText(/with no fee|No fees yet/)).toBeInTheDocument()
  })

  it('lists a group move or a Not running flip under Changed since, one per line, and none for the registrar', () => {
    const draft = pcDoc()
    draft.cost.tuition = { ...draft.cost.tuition, '1000101': '6895' }
    if (draft.programs['teen']) draft.programs['teen'].budget_pool = 'school_pool'
    draft.cost.not_running_session_cm_ids = [1000106, 1000104]
    const { rerender } = render(<ProgramsCostsCard {...props({ draftDoc: draft })} />)
    const since = screen.getByTestId('changed-since')
    expect(since).toHaveTextContent(/^Changed since v3:/)
    const lines = within(since).getAllByRole('listitem')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toHaveTextContent('Winter Retreat: Camp School')
    expect(lines[1]).toHaveTextContent('Starter Session: not running')
    rerender(<ProgramsCostsCard {...props({ draftDoc: draft, approved: null })} />)
    expect(screen.queryByTestId('changed-since')).toBeNull()
    expect(screen.queryByTestId('pc-change')).toBeNull()
  })

  it('combines the two sections’ statuses: Draft beats In effect beats Locked', () => {
    const words = (pill: string): StatusWords => ({ pill, tone: 'muted', meta: '', note: null })
    expect(combinedStatus(words('In effect'), words('Draft · 2 changes')).pill).toBe(
      'Draft · 2 changes'
    )
    expect(combinedStatus(words('Locked'), words('In effect')).pill).toBe('In effect')
  })

  it('on a tie, keeps the words of the section with the newer stamp (spec §5.2 B)', () => {
    const words = (meta: string): StatusWords => ({
      pill: 'In effect',
      tone: 'emerald',
      meta,
      note: null,
    })
    const older = '2027-01-20T18:00:00Z'
    const newer = '2027-01-22T18:00:00Z'
    expect(
      combinedStatus(words('programs'), words('cost'), { programs: older, cost: newer }).meta
    ).toBe('cost')
    expect(
      combinedStatus(words('programs'), words('cost'), { programs: newer, cost: older }).meta
    ).toBe('programs')
    expect(combinedStatus(words('programs'), words('cost')).meta).toBe('programs') // no stamps: the first's
  })

  it('does not say "typed on the request": no program prices that way', () => {
    const doc = pcDoc()
    doc.programs['summer']!.cost_source = 'typed'
    render(<ProgramsCostsCard {...props({ draftDoc: doc })} />)
    expect(screen.queryAllByText(/typed on the request/)).toHaveLength(0)
  })
})

/** The rules draft as the editor opens on it: the fixture's programs and cost, each with a fingerprint. */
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

function mockSave() {
  writes.send.mockReset().mockResolvedValue(editDraft())
  writes.fresh.mockReset().mockImplementation(() => Promise.resolve(editDraft()))
  return writes.send
}

function renderEditor(
  over: {
    cancelled?: ReadonlySet<number>
    onDone?: () => void
    prices?: SeasonPrice[]
  } = {}
) {
  const editor = (
    <ProgramsCostsEditor
      draft={editDraft()}
      prices={over.prices ?? pricesOf(pcDoc())}
      groups={GROUPS}
      sessions={CATALOG}
      cancelled={over.cancelled ?? new Set<number>()}
      onDone={over.onDone ?? vi.fn()}
    />
  )
  return render(<ProgramsCostsCard {...props({ editor })} />)
}

/** The row of column headings that starts with `first`, by its own ink and its words'. */
const expectHeadingGrey = (first: string) => {
  const heads = screen.getAllByText(first, { selector: 'span' }).map((el) => el.parentElement)
  for (const head of heads) {
    expect(head).toHaveClass('text-table-head', 'text-xs', 'font-semibold')
    expect(head).not.toHaveClass('text-muted-foreground')
    for (const word of head?.children ?? []) expect(word).not.toHaveClass('text-muted-foreground')
  }
}

describe('ProgramsCostsEditor', () => {
  it("writes its column headings in the tables' heading grey", () => {
    mockSave()
    renderEditor()
    expectHeadingGrey('Off')
  })

  it('lists every session, never pre-checks Not running, and offers only reachable groups', async () => {
    mockSave()
    renderEditor({ cancelled: new Set([1000202]) })
    expect(
      screen
        .getAllByRole('checkbox', { checked: true })
        .map((c) => c.closest('[data-testid]')?.getAttribute('data-testid'))
    ).toEqual(['pc-row-1000106']) // the stored list only: the lodging board's flag is a tag, not a check
    // The white picker, never a native select (§3, §24).
    expect(document.querySelector('select')).toBeNull()
    const group = within(screen.getByTestId('pc-row-1000202')).getByRole('button', {
      name: /^Group/,
    })
    expect(group).toHaveClass('h-[26px]') // the approved mock's row picker
    await userEvent.click(group)
    expect(
      screen.getByRole('option', { name: 'School (no program prices this kind here)' })
    ).toHaveAttribute('aria-disabled', 'true')
  })

  it('keeps Save off until something is changed, then sends only the section it changed, with its fingerprint', async () => {
    const send = mockSave()
    renderEditor()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    await userEvent.click(within(screen.getByTestId('pc-row-1000102')).getByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith({
        base_version: 4,
        expected_fingerprints: { cost: 'fp-cost' }, // Not running only: programs keeps its approval (Review Focus 8)
        contents: {
          cost: expect.objectContaining({
            not_running_session_cm_ids: expect.arrayContaining([1000102, 1000106]),
          }),
        },
      })
    )
  })

  it('a save that only touched Not running leaves the stored prices alone, whatever the season record holds', async () => {
    const send = mockSave()
    const stored = editDraft().document.cost
    // The record disagrees with every stored price: the save must still carry the stored values through as they were.
    const prices = [
      { cm_id: 1000101, price: 9999, family_rate_standard: null, family_rate_infant: null },
      { cm_id: 1000202, price: null, family_rate_standard: 1, family_rate_infant: 2 },
    ]
    renderEditor({ prices })
    await userEvent.click(within(screen.getByTestId('pc-row-1000102')).getByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(send).toHaveBeenCalled())
    const sent = send.mock.calls[0]?.[0] as { contents: { cost: Record<string, unknown> } }
    expect(sent.contents.cost['tuition']).toEqual(stored.tuition)
    expect(sent.contents.cost['family_rates']).toEqual(stored.family_rates)
  })

  it('shows prices read-only in the editor: no box, the record’s figure, and the link', () => {
    mockSave()
    const prices = [
      { cm_id: 1000101, price: 7000, family_rate_standard: null, family_rate_infant: null },
      { cm_id: 1000202, price: null, family_rate_standard: 480, family_rate_infant: 0 },
    ]
    renderEditor({ prices })
    expect(screen.queryByLabelText('Tuition')).toBeNull()
    expect(screen.queryByLabelText('Fee')).toBeNull()
    expect(screen.queryByLabelText('Infant fee')).toBeNull()
    expect(
      within(screen.getByTestId('pc-row-1000101')).getByTestId('pc-price-t')
    ).toHaveTextContent('$7,000')
    expect(
      within(screen.getByTestId('pc-row-1000202')).getByTestId('pc-price-s')
    ).toHaveTextContent(/^\$480$/)
    expect(
      within(screen.getByTestId('pc-row-1000202')).getByTestId('pc-price-i')
    ).toHaveTextContent(/^\$0$/)
    expect(
      within(screen.getByTestId('pc-prices-note')).getByRole('link', {
        name: /Manage › Registration/,
      })
    ).toHaveAttribute('href', '/manage/registration')
  })
  it('sends both sections, with both fingerprints, when a group and a Not running flag change together', async () => {
    const send = mockSave()
    renderEditor()
    await userEvent.click(
      within(screen.getByTestId('pc-row-1000110')).getByRole('button', { name: /^Group/ })
    )
    await userEvent.click(screen.getByRole('option', { name: 'Not open to aid' }))
    await userEvent.click(within(screen.getByTestId('pc-row-1000102')).getByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          expected_fingerprints: { programs: 'fp-programs', cost: 'fp-cost' },
          contents: { programs: expect.any(Object), cost: expect.any(Object) },
        })
      )
    )
  })
  it('refuses, and keeps the typing, when the cost section changed since the editor opened', async () => {
    const send = mockSave()
    const theirs = editDraft()
    theirs.sections = theirs.sections.map((sec) =>
      sec.section === 'cost' ? { ...sec, fingerprint: 'fp-cost-theirs' } : sec
    )
    writes.fresh.mockImplementation(() => Promise.resolve(theirs))
    renderEditor()
    const box = within(screen.getByTestId('pc-row-1000102')).getByRole('checkbox')
    await userEvent.click(box)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/Someone else changed Programs and costs/)).toBeInTheDocument()
    expect(send).not.toHaveBeenCalled()
    expect(box).toBeChecked()
  })

  it('still refuses on a second Save after the refusal, though the cache now holds their draft', async () => {
    const send = mockSave()
    const theirs = editDraft()
    theirs.sections = theirs.sections.map((sec) =>
      sec.section === 'cost' ? { ...sec, fingerprint: 'fp-cost-theirs' } : sec
    )
    writes.fresh.mockImplementation(() => Promise.resolve(theirs))
    const editor = (draft: ApiAidRulesDraft) => (
      <ProgramsCostsEditor
        draft={draft}
        prices={pricesOf(pcDoc())}
        groups={GROUPS}
        sessions={CATALOG}
        cancelled={new Set<number>()}
        onDone={vi.fn()}
      />
    )
    const { rerender } = render(<ProgramsCostsCard {...props({ editor: editor(editDraft()) })} />)
    await userEvent.click(within(screen.getByTestId('pc-row-1000102')).getByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText(/Someone else changed Programs and costs/)
    // fetchFresh() wrote their draft into the cache the card reads: the prop is now theirs.
    rerender(<ProgramsCostsCard {...props({ editor: editor(theirs) })} />)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText(/Someone else changed Programs and costs/)).toBeInTheDocument()
    expect(send).not.toHaveBeenCalled()
  })

  it('keeps Save off when a checked box is unchecked again, so nothing is sent', async () => {
    const send = mockSave()
    renderEditor()
    const box = within(screen.getByTestId('pc-row-1000102')).getByRole('checkbox')
    await userEvent.click(box)
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
    await userEvent.click(box) // back to the stored value
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(send).not.toHaveBeenCalled()
  })
  it('shows a price of 5900 as $5,900 and 5900.5 as $5,900.50, read-only', () => {
    mockSave()
    renderEditor({
      prices: [
        { cm_id: 1000101, price: 5900, family_rate_standard: null, family_rate_infant: null },
        { cm_id: 1000102, price: 5900.5, family_rate_standard: null, family_rate_infant: null },
      ],
    })
    expect(
      within(screen.getByTestId('pc-row-1000101')).getByTestId('pc-price-t')
    ).toHaveTextContent('$5,900')
    expect(
      within(screen.getByTestId('pc-row-1000102')).getByTestId('pc-price-t')
    ).toHaveTextContent('$5,900.50')
  })
  it('puts Save, Cancel and the reason on one row (§24)', async () => {
    mockSave()
    renderEditor()
    const save = screen.getByRole('button', { name: 'Save' })
    const row = save.parentElement as HTMLElement
    expect(row).toHaveClass('flex-nowrap')
    expect(within(row).getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
    expect(within(row).getByText('Esc cancels')).toBeInTheDocument()
    // owner ruling 10-09: what is being edited rides this footer line, never a row above the boxes
    expect(
      within(row).getByText(/^Editing Programs and costs in the rules draft/)
    ).toBeInTheDocument()
  })

  it('Esc cancels', async () => {
    mockSave()
    const onDone = vi.fn()
    renderEditor({ onDone })
    await userEvent.keyboard('{Escape}')
    expect(onDone).toHaveBeenCalledWith(null)
  })
})

// ── The 2027-style season (owner 2026-12-21; docs/plans mock): weekends in a table, Adult Reg on its weekend, asks ──
describe('a season of weekends', () => {
  const seasonProps = (over: Partial<ProgramsCostsCardProps> = {}): ProgramsCostsCardProps => ({
    ...props(),
    document: wrap(seasonDoc()),
    approved: wrap(seasonDoc()),
    prices: SEASON_PRICES,
    groups: SEASON_GROUPS,
    sessions: SEASON,
    ...over,
  })
  const seasonDraft = (doc = seasonDoc()): ApiAidRulesDraft => {
    const base = editDraft()
    return {
      ...base,
      document: {
        ...base.document,
        programs: doc.programs,
        cost: doc.cost,
        budget: { ...base.document.budget, pools: doc.pools },
      },
    }
  }
  const edit = (doc = seasonDoc()) => {
    writes.send.mockReset().mockResolvedValue(seasonDraft(doc))
    writes.fresh.mockReset().mockImplementation(() => Promise.resolve(seasonDraft(doc)))
    const onDone = vi.fn()
    const page = render(
      <ProgramsCostsCard
        {...seasonProps({
          editor: (
            <ProgramsCostsEditor
              draft={seasonDraft(doc)}
              prices={SEASON_PRICES}
              groups={SEASON_GROUPS}
              sessions={SEASON}
              cancelled={new Set<number>()}
              onDone={onDone}
            />
          ),
        })}
      />
    )
    return { ...page, onDone }
  }
  const cells = (id: number) =>
    [...screen.getByTestId(`pc-row-${String(id)}`).children].map((c) => c.textContent)
  const weekends = () => within(screen.getByTestId('pc-group-weekend_pool'))

  it('reads one row per weekend, by number: stable name, this year’s, dates, fees, Adult Reg', () => {
    render(<ProgramsCostsCard {...seasonProps()} />)
    expect(cells(1002201)).toEqual([
      'Family Camp 1',
      'Memorial Day Weekend',
      'May 28–31',
      '$500',
      '$75',
      'same fee',
    ])
    expect(cells(1002401)).toEqual(["Women's Weekend", '', 'Oct 14–17', '$550', '—', '—'])
    expect(
      weekends()
        .getAllByTestId(/^pc-row-/)
        .map((r) => r.dataset['testid'])
    ).toEqual([
      'pc-row-1002201',
      'pc-row-1002202',
      'pc-row-1002204',
      'pc-row-1002309',
      'pc-row-1002401',
    ])
    expect(weekends().getByText('· 5 running')).toBeInTheDocument()
    expect(weekends().getByTestId('pc-not-running')).toHaveTextContent(
      '· 1 not running: Family Camp 3'
    )
  })

  it('shows an Adult Reg fee that differs, in amber, and one that matches no weekend on its own amber row', () => {
    render(<ProgramsCostsCard {...seasonProps()} />)
    const differs = within(screen.getByTestId('pc-row-1002202')).getByText('$450 on Manage')
    expect(differs).toHaveClass(/amber/)
    expect(within(screen.getByTestId('pc-row-1002202')).queryByText('same fee')).toBeNull()
    const alone = within(screen.getByTestId('pc-row-1002309'))
    expect(alone.getByText('matches no weekend')).toHaveClass(/amber/)
    expect(alone.getByText('$480')).toBeInTheDocument()
  })

  it("writes the weekends' column headings in the tables' heading grey, read and edited", () => {
    render(<ProgramsCostsCard {...seasonProps()} />)
    expectHeadingGrey("This year's name")
    cleanup()
    edit()
    expectHeadingGrey("This year's name")
  })

  it('while fees load, claims nothing about Adult Reg', () => {
    render(<ProgramsCostsCard {...seasonProps({ prices: undefined })} />)
    expect(screen.queryByText('same fee')).toBeNull()
    expect(cells(1002201).slice(3)).toEqual(['…', '…', '…'])
  })

  it('edits in the same rows: Off first, the group last, no fee box', () => {
    edit()
    const row = screen.getByTestId('pc-row-1002201')
    expect(row.children[0]).toHaveAttribute('type', 'checkbox')
    expect(row.lastElementChild?.querySelector('button')).toHaveAccessibleName(
      'Group: Weekend Programs'
    )
    expect(screen.queryByRole('textbox')).toBeNull()
    // Switched off: it stays in its place, struck through.
    expect(within(screen.getByTestId('pc-row-1002203')).getByText('Family Camp 3')).toHaveClass(
      'line-through'
    )
  })

  it('files an unfiled session with one click, and Save then sends it (the dead end is gone)', async () => {
    edit()
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    const ask = within(screen.getByTestId('pc-unfiled'))
    expect(ask.getByText('Winter Helpers Weekend')).toBeInTheDocument()
    expect(ask.getByText('Dec 17–19')).toBeInTheDocument()
    expect(ask.getByRole('button', { name: 'Group: Choose a group' })).toBeInTheDocument()
    await userEvent.click(ask.getByRole('button', { name: 'Not Open to Aid' }))
    expect(screen.queryByTestId('pc-unfiled')).toBeNull()
    expect(screen.getByTestId('pc-group-none')).toHaveTextContent('Winter Helpers Weekend')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(writes.send).toHaveBeenCalled())
    const sent = writes.send.mock.calls[0]?.[0] as {
      contents: { programs: ProgramsCostsDoc['programs'] }
    }
    expect(Object.keys(sent.contents)).toEqual(['programs'])
    expect(sent.contents.programs['not_aided']?.session_cm_ids).toContain(1002402)
  })

  it('files it in a group from the picker too', async () => {
    edit()
    const ask = within(screen.getByTestId('pc-unfiled'))
    await userEvent.click(ask.getByRole('button', { name: 'Group: Choose a group' }))
    await userEvent.click(screen.getByRole('option', { name: 'Weekend Programs' }))
    expect(weekends().getByTestId('pc-row-1002402')).toBeInTheDocument()
    expect(screen.queryByTestId('pc-unfiled')).toBeNull()
  })

  it('files it by mistake and can take that back, with nothing left to save', async () => {
    edit()
    await userEvent.click(
      within(screen.getByTestId('pc-unfiled')).getByRole('button', { name: 'Not Open to Aid' })
    )
    await userEvent.click(screen.getByRole('button', { name: /Not open to aid$/ }))
    const filed = within(screen.getByTestId('pc-row-1002402'))
    await userEvent.click(filed.getByRole('button', { name: 'Group: Not open to aid' }))
    await userEvent.click(screen.getByRole('option', { name: 'No group yet' }))
    expect(screen.getByTestId('pc-unfiled')).toHaveTextContent('Winter Helpers Weekend')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  })

  it('says a session with no group is not running, so nobody files it for nothing', () => {
    const doc = seasonDoc()
    doc.cost.not_running_session_cm_ids = [1002203, 1002303, 1002402]
    render(<ProgramsCostsCard {...seasonProps({ document: wrap(doc) })} />)
    expect(screen.getByTestId('pc-unfiled-1002402')).toHaveTextContent('not running')
  })

  it('marks an Adult Reg held apart from its weekend, and moving it back joins them again', async () => {
    const doc = seasonDoc()
    doc.programs['womens_weekend']!.session_cm_ids = [1002401, 1002301, 1002309]
    doc.programs['not_aided']!.session_cm_ids = [1002901, 1002902, 1002903, 1002302]
    edit(doc)
    await userEvent.click(screen.getByRole('button', { name: /Not open to aid$/ }))
    const apart = within(screen.getByTestId('pc-row-1002302'))
    expect(apart.getByText('apart from its weekend')).toHaveClass(/amber/)
    await userEvent.click(apart.getByRole('button', { name: 'Group: Not open to aid' }))
    await userEvent.click(screen.getByRole('option', { name: 'Weekend Programs' }))
    expect(screen.queryByTestId('pc-row-1002302')).toBeNull()
    expect(
      within(screen.getByTestId('pc-row-1002202')).getByText('$450 on Manage')
    ).toBeInTheDocument()
  })

  it('cannot offer Not Open to Aid when no closed program could hold it', () => {
    const doc = seasonDoc()
    delete doc.programs['not_aided']
    edit(doc)
    for (const b of screen.getAllByRole('button', { name: 'Not Open to Aid' }))
      expect(b).toBeDisabled()
  })

  it('edits SCIT as one row, both sessions changing together', async () => {
    edit()
    const row = within(screen.getByTestId('pc-row-1002103'))
    expect(row.getByText('SCIT')).toBeInTheDocument()
    expect(screen.queryByTestId('pc-row-1002104')).toBeNull()
    await userEvent.click(row.getByRole('checkbox'))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(writes.send).toHaveBeenCalled())
    const sent = writes.send.mock.calls[0]?.[0] as {
      contents: { cost: { not_running_session_cm_ids: number[] } }
    }
    expect(sent.contents.cost.not_running_session_cm_ids).toEqual([
      1002103, 1002104, 1002203, 1002303,
    ])
  })

  it('Esc in an open group list closes the list and keeps the editor and its typing', async () => {
    const { onDone } = edit()
    const off = () => within(screen.getByTestId('pc-row-1002201')).getByRole('checkbox')
    await userEvent.click(off())
    const lists = [
      within(screen.getByTestId('pc-row-1002202')).getByRole('button', { name: /^Group:/ }),
      within(screen.getByTestId('pc-unfiled')).getByRole('button', { name: /^Group:/ }),
    ]
    for (const list of lists) {
      await userEvent.click(list)
      expect(list).toHaveAttribute('aria-expanded', 'true')
      await userEvent.keyboard('{Escape}')
      expect(list).toHaveAttribute('aria-expanded', 'false')
      expect(onDone).not.toHaveBeenCalled()
      expect(off()).toBeChecked()
    }
    await userEvent.keyboard('{Escape}')
    expect(onDone).toHaveBeenCalledExactlyOnceWith(null)
  })

  it('counts the names in the Not open to aid line, a program with two class times once', () => {
    render(<ProgramsCostsCard {...seasonProps()} />)
    expect(screen.getByTestId('pc-not-open')).toHaveTextContent(
      'Not open to aid (2) Hebrew 1 · Crew Kids at Camp'
    )
  })

  it('counts the same while editing, and says how many rows an open fold holds when that is more', async () => {
    edit()
    const none = screen.getByTestId('pc-group-none')
    expect(none).toHaveTextContent('(2) Hebrew 1 · Crew Kids at Camp')
    await userEvent.click(screen.getByRole('button', { name: /Not open to aid$/ }))
    expect(none).toHaveTextContent('(2 names, 3 rows) Hebrew 1 · Crew Kids at Camp')
    await userEvent.click(screen.getByRole('button', { name: 'Not Open to Aid' }))
    expect(none).toHaveTextContent('(3 names, 4 rows)')
  })

  it('words one name as one', async () => {
    const doc = seasonDoc()
    doc.programs['not_aided']!.session_cm_ids = [1002901, 1002902]
    doc.programs['summer']!.session_cm_ids!.push(1002903)
    edit(doc)
    await userEvent.click(screen.getByRole('button', { name: /Not open to aid$/ }))
    expect(screen.getByTestId('pc-group-none')).toHaveTextContent('(1 name, 2 rows) Hebrew 1')
  })

  it('folds Not open to aid while editing, opening on a click', async () => {
    edit()
    expect(screen.queryByTestId('pc-row-1002901')).toBeNull()
    expect(screen.getByTestId('pc-group-none')).toHaveTextContent('Hebrew 1 · Crew Kids at Camp')
    await userEvent.click(screen.getByRole('button', { name: /Not open to aid/ }))
    expect(screen.getByTestId('pc-row-1002901')).toBeInTheDocument()
  })

  it('draws its rules in the border colour, never one the browser throws away (heavy dark lines)', () => {
    const { container } = edit()
    expect(container.innerHTML).not.toContain('var(--border)')
  })
})

it("links to Manage › Registration in the season the address names, for that season's fees", () => {
  rtlRender(inRouter(<ProgramsCostsCard {...props()} />, '/aid/season/rules?year=2026'))
  expect(screen.getByRole('link', { name: /Manage › Registration/ })).toHaveAttribute(
    'href',
    '/manage/registration?year=2026'
  )
})
