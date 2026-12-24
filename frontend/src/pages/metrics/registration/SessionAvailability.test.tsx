import { render, screen, waitFor, fireEvent, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router'
import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock fetch for API call
const mockFetch = vi.fn()
globalThis.fetch = mockFetch

// Mock useCurrentYear
vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: () => ({ currentYear: 2026 }),
}))

// Mock useMetricsSession
const mockUseMetricsSession = vi.fn()
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => mockUseMetricsSession(),
}))

// Mock pocketbase
vi.mock('../../../lib/pocketbase', () => ({
  pb: { authStore: { token: 'test-token' } },
}))

// Mock useApiWithAuth (useSessionAvailability uses fetchWithAuth which calls fetch internally)
vi.mock('../../../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: mockFetch,
    isAuthenticated: true,
  }),
}))

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  })
}

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = createTestQueryClient()
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  )
}

const waiting = (waitlisted = 0, byGrade: Record<number, number> = {}, persons: object[] = []) => ({
  waitlisted,
  waitlisted_by_grade: byGrade,
  waitlisted_persons: persons,
})
const side = (enrolled: number, ...waits: Parameters<typeof waiting>) => ({
  enrolled,
  ...waiting(...waits),
})

/** One session, open at 38 of 72 unless said otherwise. */
const session = (over: object = {}) => ({
  session_cm_id: 1001,
  session_name: 'Session 1',
  session_type: 'main',
  sort_order: 0,
  min_grade: 2,
  max_grade: 10,
  enrolled: 38,
  cabins_enrolled: 0,
  max: 72,
  max_missing: null,
  status: 'open',
  ...waiting(),
  girls: side(20),
  boys: side(18),
  ...over,
})
const agCabin = (over: object = {}) => ({
  session_cm_id: 2001,
  session_name: 'AG Session 2',
  parent_session_name: 'Session 2',
  min_grade: 4,
  max_grade: 10,
  enrolled: 10,
  max: 24,
  status: 'open',
  ...waiting(),
  ...over,
})
const teen = (over: object = {}) => ({
  session_cm_id: 0,
  session_name: 'SCIT',
  session_type: 'scit',
  min_grade: 12,
  max_grade: 12,
  enrolled: 45,
  max: 60,
  status: 'open',
  ...waiting(),
  ...over,
})
const TLI = teen({
  session_name: 'TLI',
  session_type: 'tli',
  min_grade: 11,
  max_grade: 11,
  enrolled: 47,
  max: 40,
  status: 'full',
})

const answer = (over: object = {}) => ({
  sessions: [],
  ag_sessions: [],
  teen_sessions: [],
  limited_threshold: 80,
  ...over,
})

const mockAvailabilityResponse = answer({
  sessions: [
    session({ session_name: 'Starter Camp', max_grade: 6 }),
    session({
      session_cm_id: 1002,
      session_name: 'Session 2',
      sort_order: 1,
      enrolled: 108,
      cabins_enrolled: 10,
      max: 108,
      status: 'full',
      ...waiting(3),
      girls: side(50, 3),
      boys: side(48),
    }),
  ],
  ag_sessions: [agCabin()],
})

const pick = (over: object = {}) => ({
  selectedSessionCmId: null,
  sessionTypesParam: 'main,embedded,ag,quest',
  activeSessionTypes: ['main', 'embedded', 'ag', 'quest'],
  durationParam: undefined,
  ...over,
})
const WITH_TEENS = pick({
  sessionTypesParam: 'main,embedded,ag,quest,scit,tli',
  activeSessionTypes: ['main', 'embedded', 'ag', 'quest', 'scit', 'tli'],
})

// Lazy-load the component after mocks are set up
const { default: SessionAvailability } = await import('./SessionAvailability')

/** Render an answer and wait for the matrix. The drill-down asks for its own list, so it gets an empty one. */
async function show(response: object) {
  mockFetch.mockImplementation(async (url: string) => ({
    ok: true,
    json: async () => (String(url).includes('/api/metrics/drilldown') ? [] : response),
  }))
  const view = renderWithProviders(<SessionAvailability />)
  await waitFor(() =>
    expect(document.querySelector('[data-tour="reg-availability-heatmap"]')).toBeInTheDocument()
  )
  return view
}
const rowOf = (name: string) => screen.getByRole('cell', { name }).closest('tr')!
const cellsOf = (name: string) => [...rowOf(name).querySelectorAll('td')].map((c) => c.textContent)
const headsOf = (name: string) =>
  [...rowOf(name).closest('table')!.querySelectorAll('thead tr:last-child th')].map((h) =>
    h.textContent.replace(/[↕↑↓]/, '')
  )
const drilldownCall = () =>
  mockFetch.mock.calls.map((c) => String(c[0])).find((u) => u.includes('/api/metrics/drilldown'))
/** The file's rows, as Copy writes them. */
async function copied() {
  const writeText = vi.fn(async (_text: string) => {})
  vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
  fireEvent.click(screen.getByRole('button', { name: /^copy/i }))
  await waitFor(() => expect(writeText).toHaveBeenCalled())
  vi.unstubAllGlobals()
  const [heads = [], ...rows] = writeText.mock.calls[0]![0].trim()
    .split('\n')
    .map((line) => line.split('\t'))
  return rows.map((row) => Object.fromEntries(heads.map((h, i) => [h, row[i]])))
}

const EMMA = { person_id: 1, first_name: 'Emma', last_name: 'Johnson', position: 1, grade: 3 }
const FIVE = [
  EMMA,
  { person_id: 2, first_name: 'Olivia', last_name: 'Chen', position: 2, grade: 4 },
  { person_id: 3, first_name: 'Sophia', last_name: 'Garcia', position: 3, grade: 4 },
  { person_id: 4, first_name: 'Mia', last_name: 'Williams', position: 4, grade: 6 },
  { person_id: 5, first_name: 'Ava', last_name: 'Davis', position: 5, grade: 4 },
]

describe('SessionAvailability', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockUseMetricsSession.mockReturnValue(pick())
  })

  it('renders loading state initially', () => {
    mockFetch.mockReturnValue(new Promise(() => {}))
    renderWithProviders(<SessionAvailability />)
    expect(screen.getByText(/loading/i)).toBeInTheDocument()
  })

  describe('one status per session (#2942, owner 2026-12-23)', () => {
    it('shows the session enrolled, its Max and the places left, then each gender by count alone', async () => {
      await show(mockAvailabilityResponse)
      expect(headsOf('Session 2').slice(0, 4)).toEqual(['Session', 'Enrolled', 'Max', 'Left'])
      expect(cellsOf('Session 2').slice(0, 4)).toEqual(['Session 2', '108', '108', '0'])
      expect(cellsOf('Starter Camp').slice(0, 4)).toEqual(['Starter Camp', '38', '72', '34'])
      // Girls, their waitlist, boys, theirs, and the all-gender cabins': together, the session's enrolled
      expect(headsOf('Session 2').slice(-5)).toEqual(['Girls', 'WL', 'Boys', 'WL', 'AG'])
      expect(cellsOf('Session 2').slice(-5)).toEqual(['50', '3', '48', '—', '10'])
    })

    it('colours every grade the session takes by the one status, whatever the split', async () => {
      await show(mockAvailabilityResponse)
      expect(rowOf('Session 2').querySelectorAll('td.bg-red-200')).toHaveLength(9)
      expect(rowOf('Session 2').querySelectorAll('td.bg-emerald-100')).toHaveLength(0)
      // Grades 2 to 6; the rest are not its grades
      expect(rowOf('Starter Camp').querySelectorAll('td.bg-emerald-100')).toHaveLength(5)
      expect(rowOf('Starter Camp').querySelectorAll('td.bg-neutral-200')).toHaveLength(4)
    })

    it('says how far over its Max a session is', async () => {
      await show(answer({ sessions: [session({ enrolled: 75, status: 'full' })] }))
      expect(cellsOf('Session 1').slice(1, 4)).toEqual(['75', '72', '3 over'])
    })

    it('says "Max not set", in no colour, while none is typed', async () => {
      await show(answer({ sessions: [session({ max: null, status: 'not_set' })] }))
      const row = rowOf('Session 1')
      expect(within(row).getByText('Max not set')).toBeInTheDocument()
      expect(
        row.querySelectorAll('td.bg-emerald-100, td.bg-amber-200, td.bg-red-200')
      ).toHaveLength(0)
    })

    it('names what has no Max when the others have theirs', async () => {
      await show(
        answer({
          sessions: [
            session({
              max: null,
              max_missing: ['All-Gender Cabin-Session 2 (7th & 8th grades)'],
              status: 'not_set',
            }),
          ],
        })
      )
      expect(within(rowOf('Session 1')).getByText('Max not set for AG 2 (7-8)')).toBeInTheDocument()
    })

    it('leaves the all-gender column out when no session has such a cabin', async () => {
      await show(answer({ sessions: [session()] }))
      expect(headsOf('Session 1').slice(-4)).toEqual(['Girls', 'WL', 'Boys', 'WL'])
    })

    it('shows a quest as one group, with no girls and boys', async () => {
      await show(
        answer({
          sessions: [
            session(),
            session({
              session_cm_id: 1009,
              session_name: 'Quest One',
              session_type: 'quest',
              enrolled: 9,
              max: 9,
              status: 'full',
              ...waiting(4, { 8: 4 }),
              girls: side(3, 1, { 8: 1 }),
              boys: side(6, 3, { 8: 3 }),
            }),
          ],
        })
      )
      expect(headsOf('Quest One').at(-1)).toBe('WL')
      expect(headsOf('Quest One')).not.toContain('Girls')
      expect(cellsOf('Quest One').slice(0, 4)).toEqual(['Quest One', '9', '9', '0'])
      expect(within(rowOf('Quest One')).getAllByText('4')).toHaveLength(2)
      expect(rowOf('Quest One').querySelectorAll('td.bg-red-200')).toHaveLength(9)
    })

    it('writes one row per session to the file, with each gender beside it', async () => {
      await show(
        answer({
          sessions: [
            session({
              ...waiting(5, { 4: 5 }),
              girls: side(20, 3, { 4: 3 }),
              boys: side(18, 2, { 4: 2 }),
            }),
          ],
          ag_sessions: [agCabin({ max: null, status: 'not_set' })],
          teen_sessions: [TLI],
        })
      )
      const [one, ag, tli, ...rest] = await copied()
      expect(rest).toEqual([])
      expect(one).toMatchObject({
        Session: 'Session 1',
        Group: 'Sessions',
        Status: 'open',
        Enrolled: '38',
        Max: '72',
        'Places left': '34',
        Waitlisted: '5',
        'Girls enrolled': '20',
        'Girls waitlisted': '3',
        'Boys enrolled': '18',
        'Boys waitlisted': '2',
        '4th status': 'open',
        '4th girls waitlisted': '3',
        '4th boys waitlisted': '2',
      })
      expect(ag).toMatchObject({
        Group: 'AG Sessions',
        Status: 'Max not set',
        Max: '',
        '2nd status': 'na',
      })
      expect(tli).toMatchObject({ Group: 'Teen Programs', Status: 'full', '11th status': 'full' })
    })
  })

  it('sorts the matrix by session name or a figure, and offers Copy and Download CSV', async () => {
    await show(mockAvailabilityResponse)
    expect(screen.getByRole('button', { name: /download csv/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^copy/i })).toBeInTheDocument()
    const first = () =>
      document.querySelector('[data-tour="reg-availability-heatmap"] tbody tr td')?.textContent
    expect(first()).toBe('Starter Camp')
    fireEvent.click(screen.getByRole('button', { name: /^Session/ }))
    expect(first()).toBe('Session 2')
    fireEvent.click(screen.getByRole('button', { name: /^Left/ }))
    expect(first()).toBe('Starter Camp')
  })

  it('renders one set of grade columns for a session', async () => {
    await show(answer({ sessions: [session()] }))
    expect(screen.getAllByText('2nd')).toHaveLength(1)
    expect(screen.getAllByText('10th')).toHaveLength(1)
  })

  it('renders AG sessions section', async () => {
    await show(mockAvailabilityResponse)
    expect(screen.getByText('AG Session 2')).toBeInTheDocument()
    expect(screen.getByText(/ag sessions/i)).toBeInTheDocument()
    expect(cellsOf('AG Session 2').slice(0, 4)).toEqual(['AG Session 2', '10', '24', '14'])
  })

  it('shortens raw AG cabin names to "AG Session N (grades)"', async () => {
    const raw = 'All-Gender Cabin-Session 2 (7th & 8th grades)'
    await show(answer({ ag_sessions: [agCabin({ session_name: raw })] }))
    expect(screen.getByText('AG Session 2 (7th & 8th)')).toBeInTheDocument()
    expect(screen.queryByText(raw)).not.toBeInTheDocument()
  })

  it('renders page title', async () => {
    await show(mockAvailabilityResponse)
    expect(screen.getByText(/session availability/i)).toBeInTheDocument()
  })

  it('renders color key/legend', async () => {
    await show(mockAvailabilityResponse)
    // Legend items — use exact text unique to the legend
    for (const label of [
      'Open Space',
      'Limited Space',
      'Full',
      'Max not set',
      'N/A',
      'Waitlisted (grade): G girls, B boys',
      'Waitlisted (total)',
    ])
      expect(screen.getByText(label)).toBeInTheDocument()
  })

  it('explains G and B only when a table splits girls and boys', async () => {
    await show(answer({ sessions: [], ag_sessions: [agCabin()] }))
    expect(screen.getByText('Waitlisted (grade)')).toBeInTheDocument()
    expect(screen.queryByText(/G girls, B boys/)).not.toBeInTheDocument()
  })

  it('passes session_types from metrics session context to API', async () => {
    mockUseMetricsSession.mockReturnValue(pick({ sessionTypesParam: 'main,embedded,ag' }))
    await show(mockAvailabilityResponse)
    expect(String(mockFetch.mock.calls[0]![0])).toContain('session_types=main%2Cembedded%2Cag')
  })

  it('passes session_cm_id from metrics session context to API', async () => {
    mockUseMetricsSession.mockReturnValue(pick({ selectedSessionCmId: 1001 }))
    await show(mockAvailabilityResponse)
    expect(String(mockFetch.mock.calls[0]![0])).toContain('session_cm_id=1001')
  })

  it('does not include session_cm_id when null', async () => {
    await show(mockAvailabilityResponse)
    expect(String(mockFetch.mock.calls[0]![0])).not.toContain('session_cm_id')
  })

  describe('waitlists', () => {
    const FULL = answer({
      sessions: [
        session({
          status: 'full',
          ...waiting(9, { 4: 4, 6: 5 }),
          girls: side(20, 8, { 4: 3, 6: 5 }, FIVE),
          boys: side(18, 1, { 4: 1 }),
        }),
      ],
    })
    const pill = (name: string) => screen.getByRole('button', { name })

    it('says in a grade cell how many girls and how many boys wait for that grade', async () => {
      await show(FULL)
      expect(cellsOf('Session 1').slice(4, 13)).toEqual([
        '',
        '',
        '3 G1 B',
        '',
        '5 G',
        '',
        '',
        '',
        '',
      ])
    })

    it('opens the girls, or the boys, waiting for that grade', async () => {
      await show(FULL)
      fireEvent.click(pill('1 B'))
      await waitFor(() => expect(drilldownCall()).toContain('breakdown_value=1001%3AM%3A4'))
    })

    it('renders dash in WL column when no waitlist', async () => {
      await show(answer({ sessions: [session()] }))
      expect(within(rowOf('Session 1')).getAllByText('—')).toHaveLength(2)
    })

    it('shows a tooltip on hover, and hides it on leave', async () => {
      await show(FULL)
      fireEvent.mouseEnter(pill('8'))
      expect(await screen.findByText(/8 girls waitlisted/)).toBeInTheDocument()
      expect(screen.getByText(/Emma J\./)).toBeInTheDocument()
      expect(screen.getByText(/\+ 3 more/)).toBeInTheDocument()
      fireEvent.mouseLeave(pill('8'))
      await waitFor(() => expect(screen.queryByText(/8 girls waitlisted/)).not.toBeInTheDocument())
    })

    it('clears the tooltip when a grade count is clicked', async () => {
      await show(FULL)
      fireEvent.mouseEnter(pill('3 G'))
      expect(await screen.findByText(/3 girls waitlisted \(4th\)/)).toBeInTheDocument()
      fireEvent.click(pill('3 G'))
      expect(screen.queryByText(/girls waitlisted/)).not.toBeInTheDocument()
    })

    // #2100-series: the pill is a real <button>, so Tab reaches it and Enter/Space open the drilldown.
    it('opens the drilldown via keyboard (Enter) on the WL pill', async () => {
      await show(FULL)
      pill('8').focus()
      await userEvent.keyboard('{Enter}')
      await waitFor(() => expect(drilldownCall()).toContain('breakdown_value=1001%3AF'))
    })

    it('opens the drilldown via keyboard (Space) on the AG WL pill', async () => {
      await show(answer({ ag_sessions: [agCabin(waiting(6))] }))
      pill('6').focus()
      await userEvent.keyboard(' ')
      await waitFor(() => expect(drilldownCall()).toContain('breakdown_value=2001%3A'))
    })

    it('teen WL pill drilldown keys off teen type, not session_cm_id=0', async () => {
      mockUseMetricsSession.mockReturnValue(WITH_TEENS)
      await show(answer({ teen_sessions: [teen(waiting(4))] }))
      fireEvent.click(pill('4'))
      await waitFor(() => {
        expect(drilldownCall()).toContain('breakdown_type=waitlist_teen_program')
        // value carries the teen type (scit), not the ambiguous session_cm_id=0
        expect(drilldownCall()).toContain('breakdown_value=scit')
      })
    })

    it('separates large waitlist counts in the grade cell and the WL pill (decision 43)', async () => {
      await show(answer({ sessions: [session({ girls: side(20, 1234, { 5: 1234 }) })] }))
      expect(screen.getByText('1,234 G')).toBeInTheDocument()
      expect(screen.getByText('1,234')).toBeInTheDocument()
    })
  })

  describe('teen programs', () => {
    beforeEach(() => {
      mockUseMetricsSession.mockReturnValue(WITH_TEENS)
    })

    it('renders Teen Programs section with SCIT and TLI rows', async () => {
      await show(answer({ teen_sessions: [teen(), TLI] }))
      expect(screen.getByText(/teen programs/i)).toBeInTheDocument()
      expect(cellsOf('SCIT').slice(0, 4)).toEqual(['SCIT', '45', '60', '15'])
      expect(cellsOf('TLI').slice(0, 4)).toEqual(['TLI', '47', '40', '7 over'])
    })

    it('teen table shows only 11th and 12th grade columns (not 2nd–10th)', async () => {
      await show(answer({ teen_sessions: [teen(), TLI] }))
      expect(screen.getByText('11th')).toBeInTheDocument()
      expect(screen.getByText('12th')).toBeInTheDocument()
      expect(screen.queryByText('2nd')).not.toBeInTheDocument()
      expect(screen.queryByText('10th')).not.toBeInTheDocument()
    })

    it('renders AG (wider) and Teen (narrower) sections side-by-side', async () => {
      await show(answer({ ag_sessions: [agCabin()], teen_sessions: [teen()] }))
      const agWrapper = screen.getByText(/ag sessions/i).closest('[data-section="ag"]')
      const teenWrapper = screen.getByText(/teen programs/i).closest('[data-section="teen"]')
      // AG is the wide 2/3 column, teen is the narrow 1/3 column
      expect(agWrapper).toHaveClass('lg:col-span-2')
      expect(teenWrapper).toHaveClass('lg:col-span-1')
      // ...and they live in the same grid row
      expect(agWrapper?.parentElement).toBe(teenWrapper?.parentElement)
    })

    it('AG section spans full width when there are no teen programs', async () => {
      await show(answer({ ag_sessions: [agCabin()] }))
      const agWrapper = screen.getByText(/ag sessions/i).closest('[data-section="ag"]')
      // No teen section present -> AG takes the full grid width, not 2/3.
      expect(agWrapper).toHaveClass('lg:col-span-3')
      expect(screen.queryByText(/teen programs/i)).not.toBeInTheDocument()
    })
  })
})
