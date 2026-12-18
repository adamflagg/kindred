import { render as rtlRender, screen, waitFor, within } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter } from 'react-router'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import type { ApiAidRulesDraft, ApiAidValidationIssue } from '../../../../types/api-types'
import { ProgramsCostsCard, combinedStatus, type ProgramsCostsCardProps } from './ProgramsCostsCard'
import { ProgramsCostsEditor } from './ProgramsCostsEditor'
import { CATALOG, GROUPS, pcDoc, pricesOf } from './programsCostsFixtures'
import { priceWords, type ProgramsCostsDoc, type SeasonPrice } from './programsCostsModel'
import { rulesDraft } from './rulesFixtures'
import type { StatusWords } from './rulesModel'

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
const inRouter = (ui: ReactElement) => <MemoryRouter>{ui}</MemoryRouter>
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

  it('counts running sessions, not AG, and says the AG rule once', () => {
    render(<ProgramsCostsCard {...props()} />)
    const camp = screen.getByTestId('pc-group-camp_pool')
    expect(within(camp).getByText('· 5 running')).toBeInTheDocument()
    expect(
      within(camp).getByText("· 1 AG session uses its parent session's price")
    ).toBeInTheDocument()
  })

  // Owner 2026-10-10, "approved to combine SCIT": one row covering both when they read the same, "SCIT" with the
  // full CampMinder names on hover; side by side, by their full names, when their price differs.
  describe('SCIT', () => {
    const SPECIALIST = {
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

  it('folds Not running and Not open to aid, opening on a click', async () => {
    render(<ProgramsCostsCard {...props()} />)
    expect(screen.queryByText('Quest: Rivers')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /Not running \(1\)/ }))
    expect(screen.getByText('Quest: Rivers')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Not open to aid \(2\)/ }))
    expect(screen.getByText('Staff Week')).toBeInTheDocument()
  })

  it('says "newly" only on a session whose Not running flag changed, wherever it was drawn', async () => {
    const approved = pcDoc()
    approved.cost.not_running_session_cm_ids = [1000106, 1000901] // Staff Week: not open, and not running
    const draft = pcDoc()
    draft.cost.not_running_session_cm_ids = [1000106, 1000901, 1000104] // Starter Session newly
    draft.programs['summer']?.session_cm_ids?.push(1000901) // Staff Week moved into Camp, still not running
    if (draft.programs['not_aided']) draft.programs['not_aided'].session_cm_ids = []
    render(<ProgramsCostsCard {...props({ draftDoc: draft, approved: wrap(approved) })} />)
    await userEvent.click(screen.getByRole('button', { name: /Not running \(3\)/ }))
    expect(within(screen.getByTestId('pc-off-1000104')).getByText('newly')).toBeInTheDocument()
    expect(within(screen.getByTestId('pc-off-1000901')).queryByText('newly')).toBeNull()
    expect(within(screen.getByTestId('pc-off-1000106')).queryByText('newly')).toBeNull()
  })

  it('marks a session in no group red, with the line’s chip counting drawn rows only', async () => {
    const issues: ApiAidValidationIssue[] = [
      {
        section: 'programs',
        code: 'unmapped_session',
        severity: 'error',
        path: 'programs',
        message: 'New Session Nobody Placed is in no group, so it can’t get aid.',
        session_cm_ids: [1000902],
      },
      {
        section: 'programs',
        code: 'unmapped_session',
        severity: 'error',
        path: 'programs',
        message: 'AG Session 2 is in no group, so it can’t get aid.',
        session_cm_ids: [1000103],
      }, // an AG session: not drawn
    ]
    render(<ProgramsCostsCard {...props({ issues })} />)
    expect(screen.getByText('1 in no group')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: /Not open to aid/ }))
    expect(within(screen.getByTestId('pc-noopen-1000902')).getByText('in no group')).toHaveClass(
      /red/
    )
  })

  it('says infants are under 2 on the session’s first day: a fixed fact, not a setting', () => {
    render(<ProgramsCostsCard {...props()} />)
    expect(
      screen.getByText(/everyone but infants pays the fee, infants the infant fee/)
    ).toHaveTextContent('infants are under 2 on the session’s first day')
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
    // The Per person head names the two fees as Manage › Registration does (owner, round 5).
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

describe('ProgramsCostsEditor', () => {
  it('lists every session, never pre-checks Not running, and offers only reachable groups', async () => {
    mockSave()
    renderEditor({ cancelled: new Set([1000202]) })
    expect(
      screen
        .getAllByRole('checkbox', { checked: true })
        .map((c) => c.closest('[data-testid]')?.getAttribute('data-testid'))
    ).toEqual(['pc-row-1000106']) // the stored list only: the lodging board's flag is a tag, not a check
    // The white field-size picker, never a native select (§3, §24).
    expect(document.querySelector('select')).toBeNull()
    const group = within(screen.getByTestId('pc-row-1000202')).getByRole('button', {
      name: /^Group/,
    })
    expect(group).toHaveClass('h-[30px]')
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
    ).toHaveTextContent(/^Fee\s*\$480/)
    expect(
      within(screen.getByTestId('pc-row-1000202')).getByTestId('pc-price-i')
    ).toHaveTextContent(/^Infant fee\s*\$0/)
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
