/**
 * A summer session staff marked cancelled is in no list, picker or count of the Summer pages, and is there again when
 * the mark is taken off. PocketBase is a small stand-in that reads the filters these pages send; the server's own half
 * is tests/integration/pocketbase/test_cancelled_summer_session.py, on a real one.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { aidPicker } from '../test/aidPicker'
import { lineageMap } from '../test/lineageFixtures'
import { resolveSession, seasonIndex, SUMMER_ADDRESSES } from './sessionForSeason'

const YEAR = 2026
const GONE = 1000002
const GONE_AG = 1000012
const RUNS = 1000003
const MARKED_AT = '2026-05-01 19:00:00.000Z'

type Row = Record<string, unknown> & { expand?: { session?: Row } }
const db = vi.hoisted(() => ({
  marked: false,
  filters: [] as string[],
  tables: {} as Record<string, Record<string, unknown>[]>,
}))

/** The rows the filter keeps, as far as the year, the parent and the mark go. */
function read(table: string, filter = ''): Row[] {
  db.filters.push(`${table}: ${filter}`)
  const parent = /(?<!session\.)parent_id = (\d+)/.exec(filter)?.[1]
  const isMarked = (session: Row | undefined) =>
    db.marked && [GONE, GONE_AG].includes(Number(session?.['cm_id']))
  const hides = (session: Row | undefined, field: string) =>
    new RegExp(`(?<![.\\w])${field.replace('.', '\\.')}cancelled_at = ""`).test(filter) &&
    isMarked(session)
  return ((db.tables[table] ?? []) as Row[])
    .filter(
      (row) =>
        !(table === 'camp_sessions' && hides(row, '')) &&
        !hides(row.expand?.session, 'session.') &&
        (parent === undefined || row['parent_id'] === Number(parent))
    )
    .map((row) =>
      table === 'camp_sessions' && isMarked(row) ? { ...row, cancelled_at: MARKED_AT } : row
    )
}

const session = (cm_id: number, name: string, session_type = 'main', parent_id = 0): Row => ({
  id: `pb${cm_id}`,
  cm_id,
  name,
  session_type,
  parent_id,
  year: YEAR,
  start_date: `${YEAR}-07-0${cm_id % 10} 07:00:00.000Z`,
  end_date: `${YEAR}-07-2${cm_id % 10} 07:00:00.000Z`,
  retired_at: '',
})
const SESSIONS = [
  session(GONE, 'Session 2'),
  session(RUNS, 'Session 3'),
  session(GONE_AG, 'AG 2', 'ag', GONE),
]
const signUp = (cm_id: number, first_name: string, of: Row): Row => ({
  id: `a${cm_id}`,
  person: `p${cm_id}`,
  person_id: cm_id,
  session: of['id'],
  status: 'enrolled',
  expand: {
    session: of,
    person: { id: `p${cm_id}`, cm_id, first_name, last_name: 'Voss', gender: 'F', grade: 5 },
  } as Row['expand'] & object,
})

vi.mock('../lib/pocketbase', () => ({
  pb: {
    filter: (text: string) => text,
    collection: (table: string) => ({
      getFullList: (o?: { filter?: string }) => Promise.resolve(read(table, o?.filter)),
      getList: (_p: number, _n: number, o?: { filter?: string }) => {
        const items = read(table, o?.filter)
        return Promise.resolve({ items, totalItems: items.length })
      },
    }),
  },
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useCurrentYear', () => ({
  useYear: () => 2026,
  useCurrentYear: () => ({
    currentYear: 2026,
    setCurrentYear: vi.fn(),
    availableYears: [2026],
    isTransitioning: false,
    isYearReady: true,
  }),
}))
vi.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ hasPermission: () => true, hasAnyPermission: () => true }),
}))
const fetchWithAuth = (url: string) => {
  const filter = new URL(url, 'http://x').searchParams.get('filter') ?? ''
  const body = url.includes('camp_sessions')
    ? { items: read('camp_sessions', filter) }
    : { items: [], total: 0, counts: {} }
  return Promise.resolve(new Response(JSON.stringify(body)))
}
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../services/solver', () => ({
  solverService: {
    validateBunking: () => new Promise(() => {}),
    preValidateRequests: () => new Promise(() => {}),
  },
}))
vi.mock('../hooks/useSeasonIndex', () => ({
  useSeasonIndex: () => ({
    index: seasonIndex(
      lineageMap(SESSIONS.map((s) => ({ year: YEAR, cm_id: Number(s['cm_id']) }))),
      SESSIONS as never
    ),
    error: null,
    retry: vi.fn(),
  }),
}))

function app(children: ReactNode, path = '/') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
    </QueryClientProvider>
  )
}

/** What a hook's read holds, without and then with the mark. */
async function both<T>(hook: () => { data?: T | undefined; isFetching?: boolean }) {
  const answers: (T | undefined)[] = []
  for (const marked of [false, true]) {
    db.marked = marked
    const { result, unmount } = renderHook(hook, { wrapper: ({ children }) => app(children) })
    await waitFor(() => expect(result.current.data).toBeDefined())
    answers.push(result.current.data)
    unmount()
  }
  return answers
}

beforeEach(() => {
  db.marked = false
  db.filters = []
  const plan = (id: string, of: Row): Row => ({ id, name: id, expand: { session: of } })
  db.tables = {
    camp_sessions: SESSIONS,
    attendees: [
      signUp(2001, 'Quiana', SESSIONS[0]!),
      signUp(2002, 'Greta', SESSIONS[0]!),
      signUp(2003, 'Priya', SESSIONS[1]!),
    ],
    saved_scenarios: [plan('planGone', SESSIONS[0]!), plan('planRuns', SESSIONS[1]!)],
    bunk_plans: [{ id: 'bp', session: `pb${GONE_AG}`, bunk: 'b' }],
    bunk_requests: [{ id: 'r1' }],
  }
})

describe('the reads behind the Summer pages', () => {
  const names = (rows: readonly { name: string }[] | undefined) => (rows ?? []).map((r) => r.name)

  it('the board: its session, tabs and address', async () => {
    const { boardYearSessionsQuery } = await import('../hooks/session/boardYearSessions')
    const ask = async () => names(await boardYearSessionsQuery(YEAR).queryFn())
    expect(await ask()).toEqual(['Session 2', 'Session 3', 'AG 2'])
    db.marked = true
    expect(await ask()).toEqual(['Session 3'])
  })

  it('the pickers of Solver Debug and Pre-validate', async () => {
    const { useSessionList } = await import('../hooks/useSessionList')
    const [without, withMark] = await both(useSessionList)
    expect(names(without)).toContain('Session 2')
    expect(names(withMark)).not.toContain('Session 2')
    expect(names(withMark)).toContain('Session 3')
  })

  it('the plans, of the year and of one session', async () => {
    const { useScenarioList } = await import('../hooks/useScenarioList')
    const { useSavedScenarios } = await import('../hooks/useSavedScenarios')
    for (const hook of [useScenarioList, () => useSavedScenarios(undefined, YEAR)]) {
      const [without, withMark] = await both<{ name: string }[]>(hook)
      expect(names(without)).toEqual(['planGone', 'planRuns'])
      expect(names(withMark)).toEqual(['planRuns'])
    }
  })

  it('the all-gender part of a graph', async () => {
    const { useLinkedAgSessions } = await import('../hooks/useLinkedAgSessions')
    expect(await both(() => useLinkedAgSessions(GONE))).toEqual([[GONE_AG], []])
  })

  it('the campers a request can name, and who else is in the session', async () => {
    const { useSessionCamperPersons } = await import('../hooks/useSessionCamperPersons')
    const [without, withMark] = await both(() => useSessionCamperPersons(GONE, YEAR))
    expect(without?.map((c) => c.first_name)).toContain('Quiana')
    expect(withMark?.map((c) => c.first_name)).not.toContain('Quiana')

    const { useCamperCohorts } = await import('../hooks/useCamperCohorts')
    const attendees = () => db.filters.filter((f) => f.startsWith('attendees')).at(-1)
    renderHook(() => useCamperCohorts(2001, GONE, YEAR), {
      wrapper: ({ children }) => app(children),
    })
    await waitFor(() => expect(attendees()).toContain('session.cancelled_at = ""'))
  })

  it('what a forced run would undo', async () => {
    const { useStaffCorrectionCount } = await import('../hooks/useStaffCorrectionCount')
    const last = () => db.filters.filter((f) => f.startsWith('bunk_requests')).at(-1)
    const useCounted = () => useStaffCorrectionCount(true, YEAR, 'all', [])
    for (const marked of [false, true]) {
      db.marked = marked
      const { result, unmount } = renderHook(useCounted, {
        wrapper: ({ children }) => app(children),
      })
      await waitFor(() => expect(result.current.count).toBe(1))
      expect(last()).toContain(`session_id = ${RUNS}`)
      expect(last()?.includes(`session_id = ${GONE}`)).toBe(!marked)
      unmount()
    }
  })
})

describe('the pages', () => {
  /** Draws it without the mark, then with it: Session 2 is there, then not, while Session 3 stays. */
  async function losesSession2(page: () => ReactNode, open = () => {}) {
    for (const marked of [false, true]) {
      db.marked = marked
      render(app(page()))
      open()
      await waitFor(() => expect(screen.getAllByText(/Session 3/).length).toBeGreaterThan(0))
      expect(screen.queryAllByText(/Session 2/).length > 0).toBe(!marked)
      cleanup()
    }
  }

  it('Summer > Sessions', async () => {
    const { default: SessionList } = await import('../components/SessionList')
    await losesSession2(() => <SessionList />)
  })

  it('the session picker of Process requests', async () => {
    const { default: ProcessRequestOptions } =
      await import('../components/admin/ProcessRequestOptions')
    await losesSession2(
      () => (
        <ProcessRequestOptions isOpen onClose={vi.fn()} onSubmit={vi.fn()} isProcessing={false} />
      ),
      () => fireEvent.click(aidPicker('Session'))
    )
  })

  it('the session picker of Parse analysis', async () => {
    const { ParseAnalysisTab } = await import('../components/debug/ParseAnalysisTab')
    await losesSession2(
      () => <ParseAnalysisTab />,
      () => fireEvent.click(aidPicker('Session'))
    )
  })

  it('the Post-check window answers as for a session that does not exist', async () => {
    const { default: PostCheckPopout } = await import('../pages/PostCheckPopout')
    const open = async (segment: string) => {
      const { container } = render(
        app(
          <Routes>
            <Route path="/session/:sessionId/post-check" element={<PostCheckPopout />} />
          </Routes>,
          `/session/${segment}/post-check`
        )
      )
      await waitFor(() => expect(container.textContent).toMatch(/not found/i))
      const text = container.textContent
      cleanup()
      return text?.replace(segment, '…')
    }
    const missing = await open('no-such-session')
    db.marked = true
    expect(await open('2')).toBe(missing)
    expect(await open(String(GONE))).toBe(missing)
  })
})

describe("one camper's requests, of every session of the season", () => {
  const CAMPER = 2001
  const ask = (id: string, session_id: number, name: string, status = 'resolved'): Row => ({
    id,
    requester_id: CAMPER,
    requestee_id: 0,
    requested_person_name: name,
    request_type: 'bunk_with',
    source_field: 'bunk_request_form',
    status,
    session_id,
    year: YEAR,
  })
  beforeEach(() => {
    db.tables['bunk_requests'] = [
      ask('r1', GONE, 'Bianca Quesada'),
      ask('r2', GONE_AG, 'Katya Popescu', 'pending'),
      ask('r3', RUNS, 'Priya Greenhalgh'),
      ask('r4', 1000099, 'Leila Crowhurst'),
    ]
  })

  it("the camper's page", async () => {
    const { useAllBunkRequests } = await import('../hooks/camper/useAllBunkRequests')
    const ids = async () => {
      const { result, unmount } = renderHook(() => useAllBunkRequests(CAMPER, YEAR), {
        wrapper: ({ children }) => app(children),
      })
      await waitFor(() => expect(result.current.isLoading).toBe(false))
      const read = result.current.allBunkRequests.map((r) => r.id)
      unmount()
      return read
    }
    expect(await ids()).toEqual(['r1', 'r2', 'r3', 'r4'])
    db.marked = true
    // A session nobody marked stays, also one the year does not have.
    expect(await ids()).toEqual(['r3', 'r4'])
    db.marked = false
    expect(await ids()).toEqual(['r1', 'r2', 'r3', 'r4'])
  })

  it('the lines under an open row of the Requests page', async () => {
    const { CamperRequestSummary } = await import('../components/CamperRequestSummary')
    for (const marked of [false, true]) {
      db.marked = marked
      render(app(<CamperRequestSummary requesterCmId={CAMPER} year={YEAR} currentRequestId="r3" />))
      expect(await screen.findByText(/Priya Greenhalgh/)).toBeInTheDocument()
      expect(screen.queryAllByText(/Bianca Quesada|Katya Popescu/)).toHaveLength(marked ? 0 : 2)
      cleanup()
    }
  })

  it('the window with all of them, and its counts', async () => {
    const { AllCamperRequestsModal } = await import('../components/AllCamperRequestsModal')
    for (const marked of [false, true]) {
      db.marked = marked
      render(
        app(
          <AllCamperRequestsModal
            isOpen
            onClose={vi.fn()}
            requesterCmId={CAMPER}
            requesterName="Quiana Voss"
            year={YEAR}
            currentRequestId={null}
          />
        )
      )
      expect(await screen.findByText(/Priya Greenhalgh/)).toBeInTheDocument()
      expect(screen.queryAllByText(/Bianca Quesada|Katya Popescu/)).toHaveLength(marked ? 0 : 2)
      expect(screen.getByText(marked ? /^2 requests/ : /^4 requests/)).toBeInTheDocument()
      cleanup()
    }
  })
})

/** The address, by name or id, and coming from last year's: nothing opens, and nothing says why. */
describe("a cancelled session's own address", () => {
  const before: Row = { ...SESSIONS[0]!, year: YEAR - 1 }
  const every: Row[] = [...SESSIONS, before]
  const index = seasonIndex(
    lineageMap(every.map((s) => ({ year: Number(s['year']), cm_id: Number(s['cm_id']) }))),
    every as never
  )
  const ask = (segment: string, shown: unknown = null) =>
    resolveSession({
      segment,
      year: YEAR,
      sessions: [SESSIONS[1]!] as never,
      index,
      book: SUMMER_ADDRESSES,
      shown: shown as never,
    })

  it('opens nothing', () => {
    const unknown = { status: 'unknown' }
    expect(ask('no-such-session')).toEqual(unknown)
    expect(ask('2')).toEqual(unknown)
    expect(ask(String(GONE))).toEqual(unknown)
    expect(ask('2', { segment: '2', session: before, chosen: before })).toEqual(unknown)
  })
})
