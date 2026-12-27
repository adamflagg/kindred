/**
 * The scenario-vs-CampMinder compare modal (kindred#2478 §5).
 *
 * What is pinned here is what the rulings actually decided: the families in
 * groups whose headings count them, both sides named over their columns
 * (owner, 2026-12-26), the count split (§5.4), the matches folded away, the
 * write-in section arriving verbatim from `preview_push`, the footer naming
 * the mirror and its age, and — the one that is easiest to lose later —
 * that the screen carries NO action of any kind (§5.6).
 *
 * Fictional families and invented unit names throughout
 * (scripts/dev/verify-no-hardcoded-lodging.sh scans tests too).
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type { CompareParty, LodgingUnitRow, ScenarioCompare } from '../../types/lodging'
import { ScenarioCompareModal } from './ScenarioCompareModal'

const mockFetchWithAuth = vi.fn()
/** Flipped by the auth-gate test; every other test runs with auth settled. */
let mockIsAuthLoading = false
vi.mock('../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: mockFetchWithAuth,
    isAuthenticated: true,
    get isAuthLoading() {
      return mockIsAuthLoading
    },
  }),
}))

const mockSyncStatus = vi.fn()
vi.mock('../../hooks/useSyncStatusAPI', () => ({
  useSyncStatusAPI: () => mockSyncStatus() as unknown,
}))

/**
 * The board's own roster payload, which the modal reads for the registry it
 * names placements from. A PLAIN MODULE VARIABLE rather than a `vi.fn()`: the
 * describe blocks below each call `vi.clearAllMocks()`, and a default set with
 * `mockReturnValue` in one block is not obviously safe from another's reset.
 * `undefined` is the resting state -- no units, so every test that predates
 * this reads the server's own labels, exactly as it did before.
 */
let mockRosterUnits: LodgingUnitRow[] | undefined
vi.mock('../../hooks/useWeekendRoster', () => ({
  useWeekendRoster: () => ({
    data: mockRosterUnits === undefined ? undefined : { units: mockRosterUnits },
  }),
}))

function unitRow(over: Partial<LodgingUnitRow> & Pick<LodgingUnitRow, 'code' | 'name'>) {
  return { unit_id: over.code, is_active: true, ...over } as LodgingUnitRow
}

function ok(body: unknown) {
  return { ok: true, status: 200, json: () => Promise.resolve(body) }
}

const COMPARE: ScenarioCompare = {
  year: 2026,
  session_cm_id: 1309001,
  scenario: 'scn_1',
  session_name: 'Family Weekend One',
  counts: { match: 2, both_unassigned: 1, conflict: 1, add: 1, remove: 1 },
  parties: [
    {
      grain: 'household',
      household_cm_id: 101,
      person_cm_id: 0,
      display_name: 'The Johnson Family',
      cls: 'match',
      both_unassigned: false,
      scenario_unit_label: 'Alpha 1',
      scenario_unit_codes: ['alpha-1'],
      mirror_unit_label: 'Alpha 1',
      mirror_unit_codes: ['alpha-1'],
    },
    {
      grain: 'household',
      household_cm_id: 102,
      person_cm_id: 0,
      display_name: 'The Garcia Family',
      cls: 'match',
      both_unassigned: false,
      scenario_unit_label: 'Alpha 2',
      scenario_unit_codes: ['alpha-2'],
      mirror_unit_label: 'Alpha 2',
      mirror_unit_codes: ['alpha-2'],
    },
    {
      grain: 'household',
      household_cm_id: 103,
      person_cm_id: 0,
      display_name: 'The Chen Family',
      cls: 'match',
      both_unassigned: true,
      scenario_unit_label: '',
      scenario_unit_codes: [],
      mirror_unit_label: '',
      mirror_unit_codes: [],
    },
    {
      grain: 'household',
      household_cm_id: 104,
      person_cm_id: 0,
      display_name: 'The Okafor Family',
      children: [
        { person_cm_id: 941, display_name: 'Rowan Okafor', last_name: 'Okafor', age: 9.4 },
        { person_cm_id: 942, display_name: 'Wren Okafor', last_name: 'Okafor', age: 6.1 },
      ],
      cls: 'conflict',
      both_unassigned: false,
      scenario_unit_label: 'Beta 1 + Beta 2',
      scenario_unit_codes: ['beta-1', 'beta-2'],
      mirror_unit_label: 'Beta 1',
      mirror_unit_codes: ['beta-1'],
    },
    {
      grain: 'household',
      household_cm_id: 105,
      person_cm_id: 0,
      display_name: 'The Novak Family',
      cls: 'add',
      both_unassigned: false,
      scenario_unit_label: 'Beta 3',
      scenario_unit_codes: ['beta-3'],
      mirror_unit_label: '',
      mirror_unit_codes: [],
    },
    {
      grain: 'household',
      household_cm_id: 106,
      person_cm_id: 0,
      display_name: 'The Ferraro Family',
      cls: 'remove',
      both_unassigned: false,
      scenario_unit_label: '',
      scenario_unit_codes: [],
      mirror_unit_label: 'Alpha 3',
      mirror_unit_codes: ['alpha-3'],
    },
  ],
  write_ins: [
    {
      key: 'gamma-1',
      label: 'Gamma 1',
      cls: 'add',
      live: [],
      draft: [
        {
          unit_id: 'g1',
          unit_code: 'gamma-1',
          unit_name: 'Gamma 1',
          occupant_name: 'Abara',
          note: '',
          party_size: 4,
        },
      ],
    },
    {
      key: 'gamma-2',
      label: 'Gamma 2',
      cls: 'match',
      live: [
        {
          unit_id: 'g2',
          unit_code: 'gamma-2',
          unit_name: 'Gamma 2',
          occupant_name: 'Delacroix',
          note: '',
          party_size: null,
        },
      ],
      draft: [
        {
          unit_id: 'g2',
          unit_code: 'gamma-2',
          unit_name: 'Gamma 2',
          occupant_name: 'Delacroix',
          note: '',
          party_size: null,
        },
      ],
    },
  ],
}

/** The differing rows as text, indexed rather than element-indexed —
 * `noUncheckedIndexedAccess` makes `rows[0]` an `HTMLElement | undefined`, and
 * the assertions here are about what each row SAYS anyway. */
async function differenceRows(): Promise<string[]> {
  const rows = await screen.findAllByTestId('compare-difference-row')
  return rows.map((row) => row.textContent)
}

/** The words over the columns, and a group's heading. */
const heading = async (testId: string) =>
  within(await screen.findByTestId(testId)).getByRole('heading').textContent
const openTheSame = async (group = 'compare-group-match') =>
  userEvent.click(within(await screen.findByTestId(group)).getByRole('button'))
/** A row, cell by cell: who, in this plan, in CampMinder. */
const cellsOf = (row: HTMLElement) => [...row.children].map((cell) => cell.textContent)
const matchRows = async () => {
  await openTheSame()
  return (await screen.findAllByTestId('compare-match-row')).map(cellsOf)
}
const differenceCells = async () =>
  (await screen.findAllByTestId('compare-difference-row')).map(cellsOf)

function renderModal(compare: ScenarioCompare | Error = COMPARE, sessionType?: string) {
  if (compare instanceof Error) mockFetchWithAuth.mockRejectedValue(compare)
  else mockFetchWithAuth.mockResolvedValue(ok(compare))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <ScenarioCompareModal
        year={2026}
        sessionCmId={1309001}
        scenario="scn_1"
        isOpen
        onClose={vi.fn()}
        sessionType={sessionType}
      />
    </QueryClientProvider>
  )
}

describe('ScenarioCompareModal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockSyncStatus.mockReturnValue({
      data: { lodging_assignments: { status: 'success', end_time: new Date().toISOString() } },
    })
  })

  it('says a failed read inside the dialog, with no second box', async () => {
    renderModal(new Error('timeout'))
    const failed = await screen.findByText(/Failed to load comparison data/)
    expect(failed.closest('[data-kit-state="error"]')).not.toHaveClass('border')
  })

  it('counts both-unassigned apart from a placed match', async () => {
    // §5.4. 54 matches that are 37 placed-identically plus 17 both-unassigned
    // are two different kinds of agreement, and one number over the pair hides
    // a scenario nobody has worked.
    renderModal()
    expect(await heading('compare-group-match')).toBe(
      '3The same in both2 in the same cabin, 1 with no cabin in either'
    )
  })

  it('says no more than the count when everybody who matches has a cabin', async () => {
    renderModal({
      ...COMPARE,
      parties: (COMPARE.parties ?? []).filter((p) => p.both_unassigned !== true),
    })
    expect(await heading('compare-group-match')).toBe('2The same in both')
  })

  it('counts each kind of difference in its own heading, in one order', async () => {
    renderModal()
    await screen.findAllByTestId('compare-difference-row')
    const groups = screen.getAllByTestId(/^compare-group-/).map((g) => g.dataset['testid'])
    expect(groups).toEqual([
      'compare-group-conflict',
      'compare-group-add',
      'compare-group-remove',
      'compare-group-match',
    ])
    expect(await heading('compare-group-conflict')).toBe('1Different cabin')
    expect(await heading('compare-group-add')).toBe('1Only in this plan')
    expect(await heading('compare-group-remove')).toBe('1Only in CampMinder')
  })

  it('leaves out a kind nobody is in', async () => {
    renderModal({ ...COMPARE, parties: (COMPARE.parties ?? []).filter((p) => p.cls !== 'add') })
    await screen.findAllByTestId('compare-difference-row')
    expect(screen.queryByTestId('compare-group-add')).toBeNull()
  })

  it('names both sides over their columns, and lists each family under its kind', async () => {
    renderModal()
    const conflict = await screen.findByTestId('compare-group-conflict')
    const head = screen.getAllByText('In this plan')[0]?.parentElement as HTMLElement
    expect(cellsOf(head)).toEqual(['', 'In this plan', 'In CampMinder'])
    // Named by its children, as the board names it: the mailing title is the
    // fallback, not the label. The naming rule has its own describe block below.
    expect(within(conflict).getAllByTestId('compare-difference-row').map(cellsOf)).toEqual([
      ['Wren (6) · Rowan (9) Okafor', 'Beta 1 + Beta 2', 'Beta 1'],
    ])
    expect(await differenceCells()).toHaveLength(3)
  })

  it('renders a multi-room difference as a difference, not a match', async () => {
    // Owner ruling §5.2: the comparison is on the exact unit set. `Beta 1 +
    // Beta 2` against `Beta 1` is a conflict, and its group must say so.
    renderModal()
    const conflict = await screen.findByTestId('compare-group-conflict')
    expect(within(conflict).getByText('Wren (6) · Rowan (9) Okafor')).toBeInTheDocument()
  })

  it('keeps the matching families behind a disclosure', async () => {
    renderModal()
    await screen.findAllByTestId('compare-difference-row')
    expect(screen.queryByText('The Johnson Family')).not.toBeInTheDocument()

    await openTheSame()
    expect(screen.getByText('The Johnson Family')).toBeInTheDocument()
    expect(screen.getByText('The Chen Family')).toBeInTheDocument()
  })

  it('renders the write-in section from the preview_push classification', async () => {
    // Both buildings come from the same classifier the Push Write-Ins screen
    // uses. Gamma 1 (`add`) shows at rest; Gamma 2 (`match`) sits behind the
    // disclosure, mirroring the family half — asserted in its own test below.
    renderModal()
    const writeIns = await screen.findByTestId('compare-write-ins')
    expect(within(writeIns).getByText('Gamma 1')).toBeInTheDocument()
    expect(await heading('compare-write-in-group-match')).toBe('1The same in both')
  })

  it('names the mirror and its age in the footer', async () => {
    // §5.4's honesty requirement: without the age statement staff read a
    // stale diff as a live one.
    renderModal({ ...COMPARE, mirror_synced_at: new Date().toISOString() })
    const footer = await screen.findByTestId('compare-footer')
    expect(footer).toHaveTextContent(/CampMinder mirror/i)
    expect(footer).toHaveTextContent(/less than a minute ago/i)
  })

  it('says the mirror age is unknown rather than implying freshness', async () => {
    renderModal({ ...COMPARE, mirror_synced_at: '' })
    const footer = await screen.findByTestId('compare-footer')
    expect(footer).toHaveTextContent(/CampMinder mirror/i)
    expect(footer).toHaveTextContent(/unknown/i)
  })

  it('takes the age from the comparison, never from a second sync-status read', async () => {
    // THE FOOTER MAY NOT OVERSTATE FRESHNESS. The age used to come from an
    // independent `useSyncStatusAPI` read, which polls every 3 s while a sync
    // runs and refetches on window focus, while the comparison itself does
    // neither (`refetchOnWindowFocus` is false app-wide). A
    // `lodging_assignments` transform landing with the modal open therefore
    // walked the footer forward under a diff built from the rows BEFORE it --
    // the one guard §5.4 rests on, claiming the mirror was newer than the
    // data it described.
    //
    // The sync status here is deliberately fresher than the payload: if the
    // second read ever comes back, this reads "less than a minute ago".
    mockSyncStatus.mockReturnValue({
      data: { lodging_assignments: { status: 'success', end_time: new Date().toISOString() } },
    })

    renderModal({
      ...COMPARE,
      mirror_synced_at: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
    })

    const footer = await screen.findByTestId('compare-footer')
    expect(footer).toHaveTextContent(/about 3 hours ago/i)
    expect(footer).not.toHaveTextContent(/less than a minute ago/i)
    // Not merely unused — not read at all. The endpoint is gone from this
    // modal, so a reviewer re-adding it fails here rather than at a footer
    // that only misreports during a sync.
    expect(mockSyncStatus).not.toHaveBeenCalled()
  })

  it('offers no action on any row — it reports and nothing more', async () => {
    // §5.6, and the assertion most worth keeping: acting on `remove` would
    // mean writing TOWARD the mirror, which lodging_write_service.py forbids
    // outright. The only controls this screen may carry are the disclosure
    // and the modal's own close.
    renderModal()
    await screen.findAllByTestId('compare-difference-row')
    const labels = screen
      .getAllByRole('button')
      .map((b) => b.textContent + (b.getAttribute('aria-label') ?? ''))
    expect(labels.join(' | ')).not.toMatch(/take|keep|apply|push|accept|overwrite|revert/i)
  })

  it('asks the server again on every open rather than serving the first answer', async () => {
    // The modal stays mounted across opens (`ui/Modal`'s exit fade needs
    // that), so the app's 30-minute default would keep showing the first
    // open's comparison. Same divergence, and same reason, as
    // PushWriteInsModal's.
    mockFetchWithAuth.mockResolvedValue(ok(COMPARE))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const view = render(
      <QueryClientProvider client={client}>
        <ScenarioCompareModal
          year={2026}
          sessionCmId={1309001}
          scenario="scn_1"
          isOpen
          onClose={vi.fn()}
        />
      </QueryClientProvider>
    )
    await screen.findAllByTestId('compare-difference-row')
    expect(mockFetchWithAuth).toHaveBeenCalledTimes(1)

    view.rerender(
      <QueryClientProvider client={client}>
        <ScenarioCompareModal
          year={2026}
          sessionCmId={1309001}
          scenario="scn_1"
          isOpen={false}
          onClose={vi.fn()}
        />
      </QueryClientProvider>
    )
    view.rerender(
      <QueryClientProvider client={client}>
        <ScenarioCompareModal
          year={2026}
          sessionCmId={1309001}
          scenario="scn_1"
          isOpen
          onClose={vi.fn()}
        />
      </QueryClientProvider>
    )
    await waitFor(() => {
      expect(mockFetchWithAuth).toHaveBeenCalledTimes(2)
    })
  })

  it('says so plainly when every family agrees', async () => {
    renderModal({
      ...COMPARE,
      counts: { match: 2, both_unassigned: 1, conflict: 0, add: 0, remove: 0 },
      parties: (COMPARE.parties ?? []).filter((p) => p.cls === 'match'),
      write_ins: [],
    })
    expect(await screen.findByText(/every family is in the same place/i)).toBeInTheDocument()
    expect(screen.queryAllByTestId('compare-difference-row')).toHaveLength(0)
  })

  it('keys two unresolved households apart instead of collapsing them', async () => {
    // 🚨 §5.5's landmine, reaching the screen: the roster service emits
    // `household_cm_id = 0` for a household whose record failed to resolve.
    // Keyed on the id alone React reconciles both into one row and one
    // family is shown the other's cabin.
    renderModal({
      ...COMPARE,
      counts: { match: 0, both_unassigned: 0, conflict: 0, add: 1, remove: 1 },
      parties: [
        {
          grain: 'household',
          household_cm_id: 0,
          person_cm_id: 0,
          display_name: 'The Vasquez Family',
          cls: 'add',
          both_unassigned: false,
          scenario_unit_label: 'Alpha 1',
          scenario_unit_codes: ['alpha-1'],
          mirror_unit_label: '',
          mirror_unit_codes: [],
        },
        {
          grain: 'household',
          household_cm_id: 0,
          person_cm_id: 0,
          display_name: 'The Lindqvist Family',
          cls: 'remove',
          both_unassigned: false,
          scenario_unit_label: '',
          scenario_unit_codes: [],
          mirror_unit_label: 'Beta 1',
          mirror_unit_codes: ['beta-1'],
        },
      ],
      write_ins: [],
    })
    // React renders duplicate-keyed siblings on a first mount and only WARNS,
    // so counting rows cannot catch this — the warning is the observable.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const rows = await differenceRows()
    expect(rows).toHaveLength(2)
    expect(rows.join(' | ')).toContain('The Vasquez Family')
    expect(rows.join(' | ')).toContain('The Lindqvist Family')
    expect(consoleError.mock.calls.flat().join(' ')).not.toMatch(/two children with the same key/i)
    consoleError.mockRestore()
  })
})

describe('ScenarioCompareModal — a family is named by its children, as the board names it', () => {
  it("leads with the children's run, not CampMinder's mailing title", async () => {
    renderModal()
    const rows = await differenceRows()
    // `childrenRun`'s own grammar, shared with FamilyCard's bold line: youngest
    // first, whole-year ages, the surname lifted out once when every child
    // shares it. Asserted through the row text so a drift in that helper is
    // caught here rather than silently rendering a second vocabulary.
    expect(rows.some((row) => row.includes('Wren (6) · Rowan (9) Okafor'))).toBe(true)
    expect(rows.some((row) => row.includes('The Okafor Family'))).toBe(false)
  })

  it('falls back to the household name for a party with no children on file', async () => {
    renderModal()
    const rows = await differenceRows()
    // The Novak Family carries no `children`, exactly as an adult-grain guest
    // would, so the mailing title is all there is to show.
    expect(rows.some((row) => row.includes('The Novak Family'))).toBe(true)
  })

  it('scrolls the family list inside the dialog, leaving the footer put', async () => {
    // A real weekend ran to a list taller than the viewport, so the OVERLAY
    // scrolled -- taking the blurred backdrop with it (`ui/Modal` fixes its
    // half). Here the body owns its overflow, which also keeps the footer's
    // "compared against the mirror, last synced X" on screen: the modal's own
    // docstring calls that line load-bearing, and a footer you have to scroll
    // to find is a footer staff do not read.
    renderModal()
    await screen.findAllByTestId('compare-difference-row')
    const region = screen.getByTestId('compare-scroll')
    expect(region.className).toMatch(/overflow-y-auto/)
    expect(region.className).toMatch(/max-h-/)
    // The footer sits OUTSIDE it, or it scrolls away too.
    expect(region.querySelector('[data-testid="compare-footer"]')).toBeNull()
  })
})

describe('ScenarioCompareModal — the protected query waits for auth', () => {
  afterEach(() => {
    mockIsAuthLoading = false
  })

  it('does not fetch while AuthContext is still loading', async () => {
    // `frontend/CLAUDE.md`: "useAuth().isLoading first. Always check isLoading
    // before making authenticated API calls." `useApiWithAuth` reads
    // `pb.authStore.token` at CALL time, so a query that fires mid-restore
    // sends no Authorization header, and `/api/lodging/compare` is permission
    // -gated — the 401 handler then clears auth and bounces the user to
    // /login from a modal they just opened.
    mockIsAuthLoading = true
    mockFetchWithAuth.mockResolvedValue(ok(COMPARE))
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={client}>
        <ScenarioCompareModal
          isOpen={true}
          onClose={() => {}}
          year={2026}
          sessionCmId={1309001}
          scenario="scn_1"
        />
      </QueryClientProvider>
    )
    await Promise.resolve()
    expect(mockFetchWithAuth).not.toHaveBeenCalled()
  })
})

describe('ScenarioCompareModal — the write-in half mirrors the family half', () => {
  const writeInRows = async () =>
    (await screen.findAllByTestId('compare-write-in-row')).map(cellsOf)

  it('says who each side has in the cabin, under its own two columns', async () => {
    // A cabin name on its own says nothing: "Gamma 1, only in this plan" does
    // not tell you WHO the scenario put there.
    renderModal()
    const writeIns = await screen.findByTestId('compare-write-ins')
    const head = within(writeIns).getByText('In this plan').parentElement as HTMLElement
    expect(cellsOf(head)).toEqual(['Write-ins, by cabin', 'In this plan', 'In CampMinder'])
    expect(await writeInRows()).toEqual([['Gamma 1', 'Abara (4)', 'nobody']])
    expect(await heading('compare-write-in-group-add')).toBe('1Only in this plan')
  })

  it('puts two different write-ins in one cabin side by side', async () => {
    const [abara, delacroix] = COMPARE.write_ins ?? []
    renderModal({
      ...COMPARE,
      write_ins: [
        { ...abara!, cls: 'conflict', live: delacroix!.live! },
        { ...delacroix!, key: 'gamma-3', label: 'Gamma 3', cls: 'remove', draft: [] },
      ],
    })
    expect(await writeInRows()).toEqual([
      ['Gamma 1', 'Abara (4)', 'Delacroix'],
      ['Gamma 3', 'nobody', 'Delacroix'],
    ])
    expect(await heading('compare-write-in-group-conflict')).toBe('1Different write-in')
    expect(await heading('compare-write-in-group-remove')).toBe('1Only in CampMinder')
  })

  it('says what differs when both sides have the same name in the cabin', async () => {
    const [abara] = COMPARE.write_ins ?? []
    const guest = abara!.draft![0]!
    renderModal({
      ...COMPARE,
      write_ins: [
        {
          ...abara!,
          cls: 'conflict',
          draft: [{ ...guest, note: 'Arrives Saturday' }],
          live: [{ ...guest, write_in_key: 'jot-1' }],
        },
        // The size is always in the line, so it is not said twice.
        {
          ...abara!,
          key: 'gamma-3',
          label: 'Gamma 3',
          cls: 'conflict',
          draft: [guest],
          live: [{ ...guest, party_size: 2 }],
        },
      ],
    })
    expect(await writeInRows()).toEqual([
      [
        'Gamma 1',
        'Abara (4) note: Arrives Saturday, no Jotform',
        'Abara (4) no note, Jotform linked',
      ],
      ['Gamma 3', 'Abara (4)', 'Abara (2)'],
    ])
  })

  it('folds MATCHING write-ins away, and stays quiet about a size nobody typed', async () => {
    // Gamma 2 matches; Gamma 1 does not. `party_size: null` is "occupies
    // wholesale, never zero" (kindred#2540), so the name renders BARE.
    renderModal()
    expect((await writeInRows()).flat()).not.toContain('Gamma 2')
    await openTheSame('compare-write-in-group-match')
    expect(await writeInRows()).toContainEqual(['Gamma 2', 'Delacroix', 'Delacroix'])
  })
})

describe('ScenarioCompareModal — a side with nobody says so', () => {
  // This block stands on its own rather than borrowing the first describe's
  // beforeEach: a sibling block that leans on a neighbour's mock setup passes
  // in a full run and dies under `vitest -t`, which is exactly how a mutation
  // check gets a green it did not earn.
  beforeEach(() => {
    vi.clearAllMocks()
    mockSyncStatus.mockReturnValue({
      data: { lodging_assignments: { status: 'success', end_time: new Date().toISOString() } },
    })
  })

  it('says "no cabin" on the side that placed nobody', async () => {
    renderModal()
    expect(await differenceCells()).toEqual([
      ['Wren (6) · Rowan (9) Okafor', 'Beta 1 + Beta 2', 'Beta 1'],
      ['The Novak Family', 'Beta 3', 'no cabin'],
      ['The Ferraro Family', 'no cabin', 'Alpha 3'],
    ])
  })

  it('says it on both sides of a family neither side placed', async () => {
    // The other half of `match` (§5.4): the row must SAY that agreement, not
    // go blank.
    renderModal()
    expect(await matchRows()).toEqual([
      ['The Johnson Family', 'Alpha 1', 'Alpha 1'],
      ['The Garcia Family', 'Alpha 2', 'Alpha 2'],
      ['The Chen Family', 'no cabin', 'no cabin'],
    ])
  })
})

describe('ScenarioCompareModal — a placement is named the way the board draws it', () => {
  /**
   * A house and its two rooms, at whichever draw level the test wants. Owner
   * ruling, 2026-08-28: "take the board's state label ... if staff splits
   * [a house] on the board and reopens the modal, it should reflect the board
   * state. right now board is the authority." The bracket stands in for the
   * real house the ruling named -- `verify-no-hardcoded-lodging.sh` scans
   * tests too, so the fixture invents one.
   */
  function deltaHouse(combined: boolean): LodgingUnitRow[] {
    return [
      unitRow({
        code: 'delta-house',
        name: 'Delta House',
        is_container: true,
        is_combined: combined,
      }),
      unitRow({ code: 'delta-1', name: 'Delta 1', parent_code: 'delta-house' }),
      unitRow({ code: 'delta-2', name: 'Delta 2', parent_code: 'delta-house' }),
    ]
  }

  /** One family, placed on the whole house in the plan and nowhere in CampMinder. */
  const WHOLE_HOUSE: ScenarioCompare = {
    ...COMPARE,
    counts: { match: 0, both_unassigned: 0, conflict: 0, add: 1, remove: 0 },
    parties: [
      {
        grain: 'household',
        household_cm_id: 201,
        person_cm_id: 0,
        display_name: 'The Adeyemi Family',
        cls: 'add',
        both_unassigned: false,
        scenario_unit_label: 'Delta 1 + Delta 2',
        scenario_unit_codes: ['delta-1', 'delta-2'],
        mirror_unit_label: '',
        mirror_unit_codes: [],
      },
    ],
    write_ins: [],
  }

  beforeEach(() => {
    vi.clearAllMocks()
    mockSyncStatus.mockReturnValue({
      data: { lodging_assignments: { status: 'success', end_time: new Date().toISOString() } },
    })
  })

  afterEach(() => {
    mockRosterUnits = undefined
  })

  it('names a whole combined house by the house, as the board heads its card', async () => {
    // The owner's report. `unit_name` joins the rooms because the assignment
    // row names two units, but the board draws ONE card headed `Delta House` and
    // rolls both rooms onto it -- so the modal was showing staff a placement
    // spelled a way the board never spells it.
    mockRosterUnits = deltaHouse(true)
    renderModal(WHOLE_HOUSE)
    const rows = await differenceRows()
    expect(rows.some((t) => t.includes('Delta House'))).toBe(true)
    expect(rows.some((t) => t.includes('Delta 1'))).toBe(false)
  })

  it('follows the board when staff split the house', async () => {
    // The half that makes this the BOARD'S label rather than a prettier one of
    // our own: split the card and the rooms are two cards again, so the same
    // placement must read as two rooms again.
    mockRosterUnits = deltaHouse(false)
    renderModal(WHOLE_HOUSE)
    const rows = await differenceRows()
    expect(rows.some((t) => t.includes('Delta 1 + Delta 2'))).toBe(true)
  })

  it("keeps the roster's own label when the board's registry is not loaded", async () => {
    // The modal reads the board's payload out of the SAME query key the board
    // renders from, so in the page it is a cache hit -- but a cold open, or a
    // code the registry has never heard of, must still name the cabin rather
    // than render a blank where one belongs.
    mockRosterUnits = undefined
    renderModal(WHOLE_HOUSE)
    const rows = await differenceRows()
    expect(rows.some((t) => t.includes('Delta 1 + Delta 2'))).toBe(true)
  })

  it('still says no cabin for the side that holds nobody', async () => {
    // An `add` has an empty mirror side, and "" there means UNPLACED -- it must
    // say so, never read as a name the board failed to supply.
    mockRosterUnits = deltaHouse(true)
    renderModal(WHOLE_HOUSE)
    expect(await differenceCells()).toEqual([['The Adeyemi Family', 'Delta House', 'no cabin']])
  })

  /**
   * The collision the roll-up creates. CampMinder holds the family in ONE room
   * and the plan holds them in the whole combined house -- a real difference in
   * how much of the building they have, so a `conflict` -- but both sides roll
   * up to the one card the board draws, so the row read
   * `Delta House -> Delta House · Different cabin`.
   *
   * ⚠️ THE PARTIAL CASE, deliberately, and it is the only shape the server can
   * still send here. A house against its COMPLETE room set used to arrive as a
   * conflict too; `compare_placements` compares the rooms each side occupies
   * since 2026-09-01, so that one is a `match` now and never reaches this list.
   * Written as a partial so the fixture stays a payload the API can produce.
   */
  const OKAFOR_CONFLICT: CompareParty = {
    grain: 'household',
    household_cm_id: 301,
    person_cm_id: 0,
    display_name: 'The Okafor Family',
    cls: 'conflict',
    both_unassigned: false,
    scenario_unit_label: 'Delta House',
    scenario_unit_codes: ['delta-house'],
    mirror_unit_label: 'Delta 1',
    mirror_unit_codes: ['delta-1'],
  }

  const COLLIDING: ScenarioCompare = {
    ...COMPARE,
    counts: { match: 1, both_unassigned: 0, conflict: 1, add: 0, remove: 0 },
    parties: [
      OKAFOR_CONFLICT,
      {
        grain: 'household',
        household_cm_id: 302,
        person_cm_id: 0,
        display_name: 'The Adeyemi Family',
        cls: 'match',
        both_unassigned: false,
        scenario_unit_label: 'Delta 1 + Delta 2',
        scenario_unit_codes: ['delta-1', 'delta-2'],
        mirror_unit_label: 'Delta 1 + Delta 2',
        mirror_unit_codes: ['delta-1', 'delta-2'],
      },
    ],
    write_ins: [],
  }

  it('spells out the rooms when both sides roll up to the same card', async () => {
    mockRosterUnits = deltaHouse(true)
    renderModal(COLLIDING)
    expect(await differenceCells()).toEqual([
      ['The Okafor Family', 'Delta House', 'Delta House (Delta 1)'],
    ])
  })

  it('leaves the side that named the house alone', async () => {
    // Only the half that needs explaining gets it. The scenario named the
    // house, the board draws the house, and `Delta House (Delta House)` would
    // be noise on the side that never disagreed with its own label.
    mockRosterUnits = deltaHouse(true)
    renderModal(COLLIDING)
    const rows = await differenceRows()
    const okafor = rows.find((t) => t.includes('The Okafor Family')) ?? ''
    expect(okafor).not.toContain('(Delta House)')
  })

  it('gives BOTH sides the detail when both of them need it', async () => {
    // Two different rooms of one combined house is the symmetric case: neither
    // label explains itself, so neither is left bare.
    mockRosterUnits = deltaHouse(true)
    renderModal({
      ...COLLIDING,
      counts: { match: 0, both_unassigned: 0, conflict: 1, add: 0, remove: 0 },
      parties: [
        {
          ...OKAFOR_CONFLICT,
          scenario_unit_label: 'Delta 1',
          scenario_unit_codes: ['delta-1'],
          mirror_unit_label: 'Delta 2',
          mirror_unit_codes: ['delta-2'],
        },
      ],
    })
    expect(await differenceCells()).toEqual([
      ['The Okafor Family', 'Delta House (Delta 1)', 'Delta House (Delta 2)'],
    ])
  })

  it('adds nothing to a conflict whose two labels already differ', async () => {
    // The guard that keeps this out of every other conflict row: two houses
    // named apart say what happened on their own, and a parenthetical there
    // would spend the common case on the rare one. Both sides WOULD have a
    // footnote to write -- each is a merged house named by its rooms -- so
    // this fails the moment the collision test stops gating it.
    mockRosterUnits = [
      ...deltaHouse(true),
      unitRow({ code: 'echo-house', name: 'Echo House', is_container: true, is_combined: true }),
      unitRow({ code: 'echo-1', name: 'Echo 1', parent_code: 'echo-house' }),
      unitRow({ code: 'echo-2', name: 'Echo 2', parent_code: 'echo-house' }),
    ]
    renderModal({
      ...COLLIDING,
      counts: { match: 0, both_unassigned: 0, conflict: 1, add: 0, remove: 0 },
      parties: [
        {
          ...OKAFOR_CONFLICT,
          scenario_unit_label: 'Delta 1 + Delta 2',
          scenario_unit_codes: ['delta-1', 'delta-2'],
          mirror_unit_label: 'Echo 1 + Echo 2',
          mirror_unit_codes: ['echo-1', 'echo-2'],
        },
      ],
    })
    expect(await differenceCells()).toEqual([['The Okafor Family', 'Delta House', 'Echo House']])
  })

  it('adds nothing to a match, whose label is the agreement', async () => {
    // A match says the same place on both sides. Its roster label differs from the board's here -- rooms against the house -- and
    // that difference is not a disagreement to explain.
    mockRosterUnits = deltaHouse(true)
    renderModal(COLLIDING)
    expect(await matchRows()).toEqual([['The Adeyemi Family', 'Delta House', 'Delta House']])
  })

  it('never says "no cabin" of a placement the board cannot name', async () => {
    // A container whose rooms have fallen out of the payload is placed but
    // undrawable (`boardLayout`'s invariant 2), so the board has no name for it.
    // The family HAS a cabin on both sides, so the words for nobody would be
    // false: a dash, and no stray ` (Delta House)` footnote.
    mockRosterUnits = [
      unitRow({ code: 'delta-house', name: 'Delta House', is_container: true, is_combined: false }),
    ]
    renderModal({
      ...COLLIDING,
      counts: { match: 0, both_unassigned: 0, conflict: 1, add: 0, remove: 0 },
      parties: [
        {
          ...OKAFOR_CONFLICT,
          scenario_unit_label: '',
          scenario_unit_codes: ['delta-house'],
          mirror_unit_label: '',
          mirror_unit_codes: ['larkspur-9'],
        },
      ],
    })
    expect(await differenceCells()).toEqual([['The Okafor Family', '—', '—']])
  })

  it('writes no empty parenthetical when the registry cannot name the units', async () => {
    // The rooms are in the payload but carry no name of their own, so the
    // footnote has nothing to say. It degrades to the bare label -- never to
    // `Delta House ()`, and never to the codes.
    mockRosterUnits = [
      unitRow({ code: 'delta-house', name: 'Delta House', is_container: true, is_combined: true }),
      unitRow({ code: 'delta-1', name: '', parent_code: 'delta-house' }),
      unitRow({ code: 'delta-2', name: '', parent_code: 'delta-house' }),
    ]
    renderModal({
      ...COLLIDING,
      counts: { match: 0, both_unassigned: 0, conflict: 1, add: 0, remove: 0 },
      parties: [{ ...OKAFOR_CONFLICT, mirror_unit_label: '' }],
    })
    expect(await differenceCells()).toEqual([['The Okafor Family', 'Delta House', 'Delta House']])
  })

  it("says nothing extra when the board's registry is not loaded", async () => {
    // Cold open: neither side is rolled up, so the roster's own labels stand
    // and they already differ. Nothing collides, nothing is spelled out.
    mockRosterUnits = undefined
    renderModal(COLLIDING)
    expect(await differenceCells()).toEqual([['The Okafor Family', 'Delta House', 'Delta 1']])
  })

  /**
   * THE ROW CLASS THIS PR CREATES, and the one no fixture covered. Since
   * `compare_placements` compares the rooms each side occupies (2026-09-01), the
   * server can emit a `match` whose two sides name DIFFERENT codes -- CampMinder
   * in the complete room set, the plan on the house above them. Every other
   * match fixture in this file names identical codes on both sides, so a match
   * whose two labels can disagree was never exercised.
   */
  const CROSS_GRAIN_MATCH: ScenarioCompare = {
    ...COMPARE,
    counts: { match: 1, both_unassigned: 0, conflict: 0, add: 0, remove: 0 },
    parties: [
      {
        grain: 'household',
        household_cm_id: 303,
        person_cm_id: 0,
        display_name: 'The Adeyemi Family',
        cls: 'match',
        both_unassigned: false,
        scenario_unit_label: 'Delta House',
        scenario_unit_codes: ['delta-house'],
        mirror_unit_label: 'Delta 1 + Delta 2',
        mirror_unit_codes: ['delta-1', 'delta-2'],
      },
    ],
    write_ins: [],
  }

  it('names a house-against-its-rooms match by the card the board draws, on both sides', async () => {
    // The registry is loaded, so the roll-up resolves BOTH sides to the one
    // card -- the container from above and its complete room set from below.
    // The rooms are the mirror's spelling of the SAME space; naming them here
    // would read as a second, different placement.
    mockRosterUnits = deltaHouse(true)
    renderModal(CROSS_GRAIN_MATCH)
    expect(await matchRows()).toEqual([['The Adeyemi Family', 'Delta House', 'Delta House']])
  })

  it('says the plan’s name on both sides when a cold open spells them differently', async () => {
    // No registry, so `sideLabel` falls back to each side's roster label and
    // they genuinely differ -- `Delta House` against `Delta 1 + Delta 2`, two
    // spellings of one space. The plan's is the half staff are working in, and
    // two names under "The same in both" would read as a disagreement.
    mockRosterUnits = undefined
    renderModal(CROSS_GRAIN_MATCH)
    expect(await matchRows()).toEqual([['The Adeyemi Family', 'Delta House', 'Delta House']])
  })
})

/** kindred#2768 (wording only): the session's type picks the noun, never a party's grain. */
describe('ScenarioCompareModal — the noun is the weekend’s', () => {
  const agreeing = (parties: number): ScenarioCompare => ({
    ...COMPARE,
    counts: { match: parties, both_unassigned: 0, conflict: 0, add: 0, remove: 0 },
    parties: Array.from({ length: parties }, (_, index) => ({
      grain: 'person' as const,
      household_cm_id: 0,
      person_cm_id: 1000011 + index,
      display_name: 'Liam Garcia',
      cls: 'match' as const,
      both_unassigned: false,
      scenario_unit_label: 'Alpha 1',
      scenario_unit_codes: ['alpha-1'],
      mirror_unit_label: 'Alpha 1',
      mirror_unit_codes: ['alpha-1'],
    })),
    write_ins: [],
  })

  it.each([
    ['adult', 1, 'guest'],
    ['adult', 2, 'guest'],
    // Person grain on a family weekend is an Adult Reg card: still "family".
    ['family', 1, 'family'],
    ['family', 2, 'family'],
  ])('on an %s session with %i matching', async (sessionType, count, one) => {
    renderModal(agreeing(count), sessionType)
    expect(
      await screen.findByText(`Every ${one} is in the same place in this plan and in CampMinder.`)
    ).toBeInTheDocument()
    expect(await heading('compare-group-match')).toBe(`${String(count)}The same in both`)
  })
})
