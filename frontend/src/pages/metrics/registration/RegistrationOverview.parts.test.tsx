/**
 * Registration › Overview with a session picked that is one part of a split, or that continues a merge: every
 * figure on the page counts every part together, as Analytics › Today does, and the page says which sessions.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import RegistrationOverview from './RegistrationOverview'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useDrilldown } from '../../../hooks/useDrilldown'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { useOverviewPairs } from '../../../hooks/useOverviewPairs'
import { picked } from '../../../test/pickedContext'
import type { MetricsSession } from '../../../hooks/useMetricsSessions'
import { downloadCsv } from '../../../utils/csvExport'
import { setSessionNames } from '../../../utils/sessionNameBook'

const session = (session_cm_id: number, session_name: string, count: number) => ({
  session_cm_id,
  session_name,
  session_type: 'main',
  count,
  capacity: 60,
  utilization: (count / 60) * 100,
})
const metrics = (year: number, total_enrolled: number, by_session: object[]) => ({
  year,
  total_enrolled,
  total_waitlisted: 4,
  total_cancelled: 3,
  by_gender: [],
  by_grade: [],
  by_session,
  by_years_at_camp: [],
  new_vs_returning: {
    new_count: 10,
    returning_count: 20,
    new_percentage: 33,
    returning_percentage: 67,
  },
})
const NAMES: Record<number, string> = {
  1000002: 'Session 2',
  1000031: 'Session 3 North',
  1000032: 'Session 3 South',
  1000060: 'Session 6',
}

vi.mock('../../../utils/csvExport', async (original) => ({
  ...(await original<typeof import('../../../utils/csvExport')>()),
  downloadCsv: vi.fn(),
}))
vi.mock('../../../hooks/useWaitingForApproval', () => ({ useWaitingForApproval: () => null }))
vi.mock('../../../hooks/useSessionLineages', async () => {
  const { lineageMap, loadedLineages } = await import('../../../test/lineageFixtures')
  const map = lineageMap([
    { year: 2026, cm_id: 1000002 },
    { year: 2025, cm_id: 1000002 },
    { year: 2026, cm_id: 1000031, key: 'SUM:three', role: 'part' },
    { year: 2026, cm_id: 1000032, key: 'SUM:three', role: 'part' },
    { year: 2025, cm_id: 1000003, key: 'SUM:three' },
    { year: 2026, cm_id: 1000060, key: 'SUM:six' },
    { year: 2025, cm_id: 1000061, key: 'SUM:six', role: 'part' },
    { year: 2025, cm_id: 1000062, key: 'SUM:six', role: 'part' },
  ])
  return { useSessionLineages: () => loadedLineages(map) }
})
vi.mock('../../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: vi.fn(),
}))
vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: vi.fn(() => ({ currentYear: 2026 })),
}))
vi.mock('../../../hooks/useDrilldown', () => ({
  useDrilldown: vi.fn(() => ({ setFilter: vi.fn(), drilldownModal: null })),
}))
vi.mock('../../../hooks/useMetricsSession', () => ({ useMetricsSession: vi.fn() }))
vi.mock('../../../hooks/useOverviewPairs', () => ({ useOverviewPairs: vi.fn() }))

const SESSIONS = Object.entries(NAMES).map(
  ([id, name]) => ({ cm_id: Number(id), name, session_type: 'main', year: 2026 }) as MetricsSession
)

function show(
  pick: number | null,
  primary: object,
  comparison: object | null,
  pairs?: object[],
  pairsFor = 2025,
  length?: string,
  search?: string
) {
  vi.mocked(useOverviewPairs).mockReturnValue({
    data: pairs && { year: 2026, prior_year: pairsFor, pairs },
  } as unknown as ReturnType<typeof useOverviewPairs>)
  vi.mocked(useMetricsSession).mockReturnValue({
    selectedSessionCmId: pick,
    sessions: SESSIONS,
    activeSessionTypes: ['main', 'embedded', 'ag'],
    compareYear: comparison && 2025,
    isComparing: comparison !== null,
    durationParam: length,
    filterOptions: pick === null ? {} : { sessionCmId: pick },
    ...(search === undefined ? {} : picked(search, SESSIONS)),
  } as unknown as ReturnType<typeof useMetricsSession>)
  vi.mocked(useComparisonRegistrationData).mockReturnValue({
    primary: { data: primary, isLoading: false, error: null },
    comparison: comparison && { data: comparison },
    isComparing: comparison !== null,
  } as unknown as ReturnType<typeof useComparisonRegistrationData>)
  render(<RegistrationOverview />)
}

const enrolledCard = () =>
  screen.getByText('Total Enrolled', { selector: 'p' }).closest('.card-lodge') as HTMLElement
const cells = (name: string) =>
  within(
    screen
      .getAllByRole('row')
      .find((r) => r.firstElementChild?.textContent.startsWith(name)) as HTMLElement
  )
    .getAllByRole('cell')
    .map((c) => c.textContent)
const asked = () => vi.mocked(useComparisonRegistrationData).mock.lastCall?.[2]
const listed = () => vi.mocked(useDrilldown).mock.lastCall?.[0]

const PARTS = [session(1000031, 'Session 3 North', 48), session(1000032, 'Session 3 South', 40)]
const THREE = metrics(2025, 89, [session(1000003, 'Session 3', 89)])

describe('RegistrationOverview with one part of a split picked', () => {
  beforeEach(() => vi.clearAllMocks())

  it.each([1000031, 1000032])('counts and names every part, whichever is picked (%i)', (pick) => {
    show(pick, metrics(2026, 84, PARTS), THREE)
    expect(asked()).toEqual({ sessionCmId: pick, statuses: 'enrolled', allParts: true })
    expect(listed()).toMatchObject({
      sessionCmId: pick,
      allParts: true,
      countedTogether: 'Session 3 North and Session 3 South',
    })
    expect(enrolledCard()).toHaveTextContent('In Session 3 North and Session 3 South')
  })

  it("Session Details sets the parts together against last year's session, as the card does", () => {
    show(1000032, metrics(2026, 84, PARTS), THREE)
    expect(cells('Session 3 North').slice(-2)).toEqual(['89', '−584 together with Session 3 South'])
    expect(cells('Session 3 South').slice(-2)).toEqual(['—', 'counted with Session 3 North'])
    expect(cells('Total placements').slice(-2)).toEqual(['89', '−584 compared'])
  })

  it('tells the parts apart with Compare off too', () => {
    show(1000032, metrics(2026, 84, PARTS), null)
    expect(cells('Session 3 North')[1]).toBe('48')
    expect(cells('Session 3 South')[1]).toBe('40')
  })

  it('a merge counts a camper who held both halves once, in the card and the table', () => {
    show(
      1000060,
      metrics(2026, 50, [session(1000060, 'Session 6', 50)]),
      metrics(2025, 50, [
        session(1000061, 'Session 6 East', 50),
        session(1000062, 'Session 6 West', 50),
      ])
    )
    expect(cells('Session 6').slice(-2)).toEqual(['50', '0'])
    expect(cells('Total placements').slice(-2)).toEqual(['50', '0'])
    expect(enrolledCard()).toHaveTextContent('In selected session')
    expect(listed()?.countedTogether).toBeUndefined()
  })
})

describe('RegistrationOverview when the split and merged sessions could not be read', () => {
  const words = /Which sessions split, merged or were added since 2025 could not be loaded/
  const fails = (comparison: object | null, read: object = { error: new Error('timed out') }) => {
    const refetch = vi.fn()
    show(null, metrics(2026, 84, PARTS), comparison, undefined, 2025)
    vi.mocked(useOverviewPairs).mockReturnValue({
      data: undefined,
      isFetched: true,
      refetch,
      ...read,
    } as unknown as ReturnType<typeof useOverviewPairs>)
    cleanup()
    render(<RegistrationOverview />)
    return refetch
  }

  it('keeps the page, says so over both session tables and asks again from either', () => {
    const refetch = fails(THREE)
    expect(enrolledCard()).toHaveTextContent('84')
    const lines = screen.getAllByText(words)
    expect(lines).toHaveLength(2)
    for (const line of lines) {
      expect(line).toHaveTextContent('so no session is compared with 2025.')
      fireEvent.click(within(line).getByRole('button', { name: 'Try again' }))
    }
    expect(refetch).toHaveBeenCalledTimes(2)
    const upper = screen.getByText('Session Enrollment Comparison')
    expect(lines[0]?.compareDocumentPosition(upper)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('neither table shows a change, NEW, GONE or a last-year figure for a session', () => {
    fails(THREE)
    const tables = [
      screen.getByText('Session Enrollment Comparison').closest('.card-lodge') as HTMLElement,
      screen.getByText('Total placements').closest('table') as HTMLElement,
    ]
    for (const table of tables) {
      const rows = within(table).getAllByRole('row').slice(1)
      const read = rows.map((r) =>
        within(r)
          .getAllByRole('cell')
          .map((c) => c.textContent)
      )
      expect(read.map((r) => r.slice(-2))).toEqual(rows.map(() => ['—', '—']))
      expect(read.map((r) => r[1])).toEqual(expect.arrayContaining(['48', '40']))
      expect(table).not.toHaveTextContent(/NEW|GONE|not offered|89/)
    }
  })

  // A read with no answer yet loses its error while it is asked again, and is handed the last comparison's answer
  it.each([
    ['nothing', undefined],
    ["another season's answer", { year: 2026, prior_year: 2024, pairs: [] }],
  ])('compares nothing while Try again waits, with %s to show meanwhile', (_, data) => {
    fails(THREE, { data, error: null })
    expect(screen.getAllByText(words)).toHaveLength(2)
    expect(screen.getByText('Loading 2025…')).toBeInTheDocument()
    expect(cells('Session 3 North').slice(-2)).toEqual(['—', '—'])
    expect(cells('Total placements').slice(-2)).toEqual(['—', '—'])
    expect(screen.queryByText(/^(NEW|GONE)$/)).toBeNull()
  })

  it("says so in both tables' files too, where the columns are blank", () => {
    fails(THREE)
    const files = screen.getAllByRole('button', { name: /CSV/ })
    for (const title of ['Session Enrollment Comparison', 'Session Details']) {
      const card = screen.getByText(title).closest('.card-lodge') as HTMLElement
      const button = within(card).getByRole('button', { name: /CSV/ })
      expect(files).toContain(button)
      fireEvent.click(button)
      const file = vi.mocked(downloadCsv).mock.calls.at(-1)![0]
      expect(file).toMatch(/Session 3 North,48,.*,$/m)
      expect(file).toMatch(words)
    }
  })

  it('is silent with nothing to compare', () => {
    fails(null)
    expect(screen.queryByText(words)).toBeNull()
  })
})

describe('RegistrationOverview keeps its other figures', () => {
  beforeEach(() => vi.clearAllMocks())

  it('a plain link reads as before', () => {
    const row = session(1000002, 'Session 2', 30)
    show(1000002, metrics(2026, 29, [row]), metrics(2025, 26, [{ ...row, count: 27 }]))
    expect(cells('Session 2').slice(-2)).toEqual(['27', '+3'])
    expect(enrolledCard()).toHaveTextContent('In selected session')
  })

  it('with no session picked it asks for nothing new and, until the pairs arrive, pairs each session by itself', () => {
    show(null, metrics(2026, 84, PARTS), THREE)
    expect(asked()).not.toHaveProperty('allParts')
    expect(listed()?.allParts).toBeUndefined()
    expect(cells('Total placements').slice(-2)).toEqual(['89', '−1'])
    expect(screen.getAllByRole('row').some((r) => r.textContent.endsWith('89−41'))).toBe(true)
    expect(screen.queryByText(/together with|counted with/)).toBeNull()
  })
})

describe('RegistrationOverview with no session picked, sessions a split or a merge links', () => {
  beforeEach(() => vi.clearAllMocks())

  const pairs = [
    {
      session_cm_id: 1000031,
      prior: 84,
      compared_enrolled: 80,
      split_with: ['Session 3 South'],
    },
    {
      session_cm_id: 1000032,
      prior: null,
      compared_enrolled: null,
      lead_session_cm_id: 1000031,
      split_with: ['Session 3 North'],
    },
    { session_cm_id: 1000060, prior: 68, compared_enrolled: null, split_with: null },
  ]
  const current = metrics(2026, 150, [...PARTS, session(1000060, 'Session 6', 38)])
  const prior = metrics(2025, 150, [
    session(1000003, 'Session 3', 84),
    session(1000061, 'Session 6 East', 50),
    session(1000062, 'Session 6 West', 39),
  ])

  // The page also has a session comparison table: read the Session Details one
  const detail = (name: string) => {
    const table = screen.getByText('Total placements').closest('table') as HTMLElement
    const row = within(table)
      .getAllByRole('row')
      .find((r) => r.firstElementChild?.textContent.startsWith(name)) as HTMLElement
    return within(row)
      .getAllByRole('cell')
      .map((c) => c.textContent)
  }

  it("reads a split and a merge in Today's words and figures", () => {
    show(null, current, prior, pairs)
    expect(detail('Session 3 North').slice(-2)).toEqual([
      '84',
      '−480 together with Session 3 South',
    ])
    expect(detail('Session 3 South').slice(-2)).toEqual(['—', 'counted with Session 3 North'])
    expect(detail('Session 6').slice(-2)).toEqual(['68', '−30'])
  })

  it('several sessions picked read as a group does, with every part of a split named (#3513)', () => {
    show(null, current, prior, pairs, 2025, undefined, '?session=1000031,1000060')
    expect(asked()).toEqual({
      sessionTypes: 'main,embedded,ag,quest',
      sessionCmId: [1000031, 1000060],
      statuses: 'enrolled',
      allParts: true,
    })
    const every = 'Session 3 North + Session 3 South + Session 6'
    expect(listed()).toMatchObject({ sessionCmId: [1000031, 1000060], countedTogether: every })
    expect(enrolledCard()).toHaveTextContent(`In ${every}`)
    expect(useOverviewPairs).toHaveBeenLastCalledWith(2026, 2025, true)
    expect(detail('Session 3 North').slice(-2)).toEqual([
      '84',
      '−480 together with Session 3 South',
    ])
    expect(detail('Session 6').slice(-2)).toEqual(['68', '−30'])
    expect(screen.getByText('Session Enrollment Comparison')).toBeInTheDocument()
  })

  it('asks for the pairs only with no session picked and a comparison on', () => {
    show(null, current, prior, pairs)
    expect(useOverviewPairs).toHaveBeenLastCalledWith(2026, 2025, true)
    vi.clearAllMocks()
    show(1000031, metrics(2026, 84, PARTS), THREE)
    expect(useOverviewPairs).toHaveBeenLastCalledWith(2026, 2025, false)
  })

  it("does not apply another season's pairs, which a changed comparison keeps until the new ones load", () => {
    show(null, current, prior, pairs, 2024)
    expect(detail('Session 6').slice(-2)).toEqual(['89', '−51'])
  })

  it('adds nothing in with a length picked: the session beside it is another length', () => {
    show(null, current, prior, pairs, 2025, '3-week')
    expect(useOverviewPairs).toHaveBeenLastCalledWith(2026, 2025, false)
    expect(detail('Session 6').slice(-2)).toEqual(['89', '−51'])
    expect(screen.queryByText(/together with|counted with/)).toBeNull()
  })

  it('does not apply the pairs to a picked session, which the cards decide', () => {
    show(1000032, metrics(2026, 84, PARTS), THREE, pairs)
    expect(cells('Session 3 North').slice(-2)).toEqual(['89', '−584 together with Session 3 South'])
  })

  it('the Session Enrollment Comparison agrees with Session Details, and its bars name the parts in full', () => {
    show(null, current, prior, pairs)
    const table = screen
      .getByText('Session Enrollment Comparison')
      .closest('.overflow-hidden') as HTMLElement
    const row = (name: string) =>
      within(table)
        .getAllByRole('row')
        .find((r) => r.firstElementChild?.textContent.startsWith(name)) as HTMLElement
    expect(row('Session 3 North')).toHaveTextContent('80 together with Session 3 South')
    expect(row('Session 3 North')).toHaveTextContent('−4(−4.8%)')
    expect(row('Session 3 South')).toHaveTextContent('counted with Session 3 North')
    expect(row('Session 3 South')).not.toHaveTextContent('NEW')
    expect(row('Session 6')).toHaveTextContent('−30')
    expect(screen.queryAllByText('Session 3 North').length).toBeGreaterThan(1)
  })
})

describe('RegistrationOverview with a picked session staff gave a short name', () => {
  const given = (year: number, cm_id: number, name: string, short_name: string) => ({
    ...{ year, cm_id, name, session_type: 'main', parent_id: 0, short_name, tiny_name: '' },
  })
  afterEach(() => setSessionNames([]))

  it('names every part of a split by its own', () => {
    setSessionNames([given(2026, 1000032, 'Session 3 South', 'South Three')])
    show(1000031, metrics(2026, 80, PARTS), null)
    expect(enrolledCard()).toHaveTextContent('In Session 3 North and South Three')
  })

  it('and the line under the comparison names both seasons’ sessions', () => {
    setSessionNames([
      given(2026, 1000002, 'Session 2', 'Second Session'),
      given(2025, 1000021, 'Session 2a', 'Mini Two'),
    ])
    show(1000002, metrics(2026, 70, [session(1000002, 'Session 2', 70)]), {
      ...metrics(2025, 61, [session(1000002, 'Session 2', 61)]),
      added_in: [{ name: 'Session 2a', prior: 14, folded: true }],
      prior_basis: 'final',
    })
    expect(screen.getByText(/^To compare fairly,/)).toHaveTextContent(
      '2025’s Second Session also counts Mini Two (14)'
    )
  })
})

describe('RegistrationOverview with a session picked that last year ran others inside', () => {
  const two = {
    ...metrics(2025, 61, [session(1000002, 'Session 2', 61)]),
    added_in: [
      { name: 'Session 2a', prior: 14, folded: true },
      { name: 'Starter Camp 2', prior: 10, folded: true },
    ],
    prior_basis: 'final',
  }

  it('names what was added in, and Session Details compares one row with the figure the card shows', () => {
    show(1000002, metrics(2026, 70, [session(1000002, 'Session 2', 70)]), two)
    expect(screen.getByText(/^To compare fairly,/)).toHaveTextContent(
      'To compare fairly, 2025’s Session 2 also counts Session 2a (14) and Starter Camp 2 (10). They ran during the same dates and aren’t offered in 2026.'
    )
    expect(enrolledCard()).toHaveTextContent('+9 vs 2025')
    expect(cells('Session 2').slice(-2)).toEqual(['61', '+9'])
    expect(screen.queryByText(/not offered in/)).not.toBeInTheDocument()
  })

  it('says nothing of it when nothing was added in', () => {
    show(1000002, metrics(2026, 70, [session(1000002, 'Session 2', 70)]), { ...two, added_in: [] })
    expect(screen.queryByText(/^Added in/)).not.toBeInTheDocument()
  })
})
