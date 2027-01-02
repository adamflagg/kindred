/** The camper panel on a scenario: the cabin it names and the marks it gives are both the scenario's. */
import type { ComponentProps, ReactElement, ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import CamperDetailsPanel from './CamperDetailsPanel'
import { BunkRequestProvider } from '../providers/BunkRequestProvider'
import CamperPopout from '../pages/CamperPopout'
import { emptyCamperSatisfaction } from '../types/satisfaction'

const PILAR = 1000001
const EMMA = 1000002
const person = (cm_id: number, first_name: string, last_name: string) => ({
  id: `p${String(cm_id)}`,
  cm_id,
  first_name,
  last_name,
  grade: 6,
  household_id: 5,
  year: 2026,
})
const pilar = person(PILAR, 'Pilar', 'Birdsong')
const emma = person(EMMA, 'Emma', 'Johnson')

interface SessionRow {
  id: string
  cm_id: number
  name: string
  session_type: string
  parent_id: number
  year: number
}
const session = (
  cm_id: number,
  name: string,
  session_type = 'main',
  parent_id = 0
): SessionRow => ({
  id: `s${String(cm_id)}`,
  cm_id,
  name,
  session_type,
  parent_id,
  year: 2026,
})
const SESSION_2 = session(1002, 'Session 2')
const SESSION_3 = session(1003, 'Session 3')
const AG_2 = session(1020, 'All-Gender Cabin-Session 2 (7th - 9th grades)', 'ag', 1002)
const QUEST = session(1030, 'Session 2 Quest', 'quest', 1002)

const world = vi.hoisted(() => ({
  enrolled: [] as unknown[],
  sessions: [] as unknown[],
  unmet: false,
  live: {},
  scenarioRows: [] as unknown[] | Promise<unknown[]>,
  scenarioDown: false,
  requests: [] as unknown[],
  openScenario: null as { id: string; session_cm_id: number } | null,
  asked: [] as string[],
  filters: [] as string[],
}))

const enrol = (...sessions: SessionRow[]) => {
  world.enrolled = sessions.map((s) => ({
    id: `a-${s.id}`,
    person_id: PILAR,
    session: s.id,
    status: 'enrolled',
    status_id: 2,
    expand: { person: pilar, session: s },
  }))
}
const cancelled = (s: SessionRow) => ({
  id: `a-${s.id}`,
  person_id: PILAR,
  session: s.id,
  status: 'cancelled',
  status_id: 4,
  expand: { person: pilar, session: s },
})
const placed = (s: SessionRow, name: string | null, cm_id = 7777) => ({
  id: `d-${s.id}`,
  session: s.id,
  expand: { session: s, ...(name !== null && { bunk: { name, cm_id } }) },
})
const friendRequest = (id: string, session_id: number) => ({
  id,
  requester_id: PILAR,
  requestee_id: EMMA,
  request_type: 'bunk_with',
  source_field: 'bunk_request_form',
  status: 'resolved',
  session_id,
  year: 2026,
  requested_person_name: 'Emma Johnson',
})

vi.mock('../lib/pocketbase', () => {
  const read = (name: string, filter = ''): Promise<unknown[]> => {
    switch (name) {
      case 'persons':
        return Promise.resolve(filter.includes(String(EMMA)) ? [emma] : [pilar])
      case 'attendees':
        return Promise.resolve(world.enrolled)
      case 'camp_sessions':
        return Promise.resolve(world.sessions)
      case 'bunk_assignments': {
        const cabin = Object.entries(world.live).find(([id]) => filter.includes(`"${id}"`))?.[1]
        return Promise.resolve(cabin ? [{ expand: { bunk: { name: cabin, cm_id: 1 } } }] : [])
      }
      case 'bunk_assignments_draft':
        world.filters.push(filter)
        return world.scenarioDown
          ? Promise.reject(new Error('read timed out'))
          : Promise.resolve(world.scenarioRows)
      case 'bunk_requests':
        return Promise.resolve(world.requests)
      default:
        return Promise.resolve([])
    }
  }
  return {
    pb: {
      filter: (raw: string, params: Record<string, unknown>) =>
        raw.replace(/\{:(\w+)\}/g, (_m, key: string) =>
          typeof params[key] === 'string' ? `"${params[key]}"` : String(params[key])
        ),
      collection: (name: string) => ({
        getFullList: (options?: { filter?: string }) => read(name, options?.filter),
        getList: async () => ({ items: await read(name), totalItems: 0 }),
      }),
    },
  }
})
vi.mock('../hooks/useCurrentYear', async (original) => ({
  ...(await original<object>()),
  useYear: () => 2026,
}))
vi.mock('../hooks/useScenario', async (original) => ({
  ...(await original<object>()),
  useScenario: () => ({ currentScenario: world.openScenario }),
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('../hooks/useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: (url: string) => {
      if (url.startsWith('/api/satisfaction')) world.asked.push(url)
      const her = emptyCamperSatisfaction(PILAR)
      her.counted_totals.material_parent.total = 1
      her.flags.parent_min_one_violation = true
      return Promise.resolve(Response.json({ campers: world.unmet ? { [PILAR]: her } : {} }))
    },
  }),
}))
vi.mock('../contexts/LockGroupContext', () => ({
  LockGroupProvider: ({ children }: { children: ReactNode }) => children,
  useLockGroupContext: () => ({
    isActionBarVisible: false,
    getCamperLockState: () => 'none',
    getCamperLockGroup: () => null,
  }),
}))

beforeEach(() => {
  enrol(SESSION_2)
  world.sessions = [SESSION_2, SESSION_3, AG_2, QUEST]
  world.unmet = false
  world.live = { s1002: 'Bunk Oak', s1020: 'Bunk Oak', s1003: 'Bunk Elm' }
  world.scenarioRows = []
  world.scenarioDown = false
  world.requests = []
  world.openScenario = null
  world.asked = []
  world.filters = []
})

const show = (ui: ReactElement, at = '/') =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[at]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  )
const openPanel = (props: Partial<ComponentProps<typeof CamperDetailsPanel>> = {}) =>
  show(
    <BunkRequestProvider sessionCmId={SESSION_2.cm_id}>
      <CamperDetailsPanel camperId={String(PILAR)} onClose={vi.fn()} {...props} />
    </BunkRequestProvider>
  )
const strip = async () => within(await screen.findByTestId('quick-stats-bar'))

describe("the board's camper panel", () => {
  const onBoard = (cabin: string | null) => ({
    openedFromSessionCmId: SESSION_2.cm_id,
    assignedBunkCmId: cabin === null ? null : 7777,
    assignedBunkName: cabin,
  })

  it.each([
    ['a camper of this session', [SESSION_2]],
    ['an all-gender camper', [AG_2]],
    ['a camper of two sessions', [SESSION_3, SESSION_2]],
  ])("names the board's cabin, not CampMinder's, for %s", async (_who, sessions) => {
    enrol(...sessions)
    openPanel(onBoard('Bunk Birch'))
    expect((await strip()).getByText(/Bunk Birch/)).toBeInTheDocument()
    expect((await strip()).queryByText(/Bunk Oak/)).toBeNull()
  })

  it('names no cabin for a camper the scenario has not placed', async () => {
    openPanel(onBoard(null))
    expect((await strip()).getByText('Session 2')).toBeInTheDocument()
    expect((await strip()).queryByText(/Bunk Oak|unassigned/)).toBeNull()
  })

  it('says "(unassigned)" for one in two sessions, as it does on CampMinder\'s board', async () => {
    enrol(SESSION_2, SESSION_3)
    openPanel(onBoard(null))
    expect((await strip()).getByText('(unassigned)')).toBeInTheDocument()
  })

  it('leaves a Quest without a cabin', async () => {
    enrol(QUEST)
    openPanel(onBoard('Bunk Birch'))
    expect((await strip()).queryByText(/Bunk Birch/)).toBeNull()
  })

  it("leaves the camper's other session its own cabin", async () => {
    enrol(SESSION_2, SESSION_3)
    openPanel({ assignedBunkCmId: 7777, assignedBunkName: 'Bunk Birch' })
    expect((await strip()).getByText(/Bunk Birch/)).toBeInTheDocument()
    expect((await strip()).getByText(/Bunk Elm/)).toBeInTheDocument()
  })
})

describe('a panel whose caller does not know the cabin (the graph windows, Requests, Check Bunking)', () => {
  beforeEach(() => {
    world.openScenario = { id: 'plan1', session_cm_id: SESSION_2.cm_id }
  })

  it.each([
    ['a camper of this session', SESSION_2],
    ['an all-gender camper', AG_2],
  ])("reads the scenario's cabin for %s", async (_who, its) => {
    enrol(its)
    world.scenarioRows = [placed(SESSION_3, 'Bunk Fir'), placed(its, 'Bunk Birch')]
    openPanel({ openedFromSessionCmId: its.cm_id })
    expect((await strip()).getByText('Bunk Birch')).toBeInTheDocument()
    expect((await strip()).queryByText('Bunk Oak')).toBeNull()
    expect(world.filters).toEqual([
      `scenario = "plan1" && person.cm_id = ${String(PILAR)} && year = 2026 && session.cancelled_at = ""`,
    ])
  })

  it('alerts by the all-gender cabin of a camper who cancelled the main session', async () => {
    enrol(AG_2)
    world.enrolled.push(cancelled(SESSION_2))
    world.scenarioRows = [placed(AG_2, 'Bunk Birch')]
    world.unmet = true
    openPanel({ openedFromSessionCmId: SESSION_2.cm_id })
    expect(await screen.findByText('1 parent request, none satisfied')).toBeInTheDocument()
  })

  it.each([
    ['has no row for her', []],
    ['has her row without a cabin', [placed(SESSION_2, null)]],
  ])('names no cabin when the scenario %s', async (_what, rows) => {
    world.scenarioRows = rows
    openPanel()
    expect((await strip()).getByText('Session 2')).toBeInTheDocument()
    expect((await strip()).queryByText('Bunk Oak')).toBeNull()
  })

  it("keeps CampMinder's cabin, and reads no scenario, where the open one is another session's", async () => {
    world.openScenario = { id: 'plan1', session_cm_id: SESSION_3.cm_id }
    openPanel()
    expect((await strip()).getByText('Bunk Oak')).toBeInTheDocument()
    expect(world.filters).toEqual([])
  })

  it("keeps CampMinder's cabin for a camper of another session, whom this scenario cannot hold", async () => {
    enrol(SESSION_3)
    openPanel({ openedFromSessionCmId: SESSION_2.cm_id })
    expect((await strip()).getByText('Bunk Elm')).toBeInTheDocument()
  })

  it("keeps it where that camper is opened as one of their own session's, from the friend graph", async () => {
    enrol(SESSION_3)
    world.scenarioDown = true
    openPanel({ openedFromSessionCmId: SESSION_3.cm_id })
    expect((await strip()).getByText('Bunk Elm')).toBeInTheDocument()
    expect(screen.queryByText(/Couldn't load/)).toBeNull()
  })

  it('says so when the cabin cannot be read, and never "(unassigned)" or the other cabin', async () => {
    enrol(SESSION_2, SESSION_3)
    world.scenarioDown = true
    openPanel({ openedFromSessionCmId: SESSION_2.cm_id })
    expect(await screen.findByText(/Couldn't load the scenario's cabin/)).toBeInTheDocument()
    expect((await strip()).queryByText(/Bunk Oak|unassigned/)).toBeNull()

    world.scenarioDown = false
    const answer = Promise.withResolvers<unknown[]>()
    world.scenarioRows = answer.promise
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(world.filters).toHaveLength(2))
    // The rest of the panel stays while it asks again, and still names no cabin.
    expect(screen.getByText(/Couldn't load the scenario's cabin/)).toBeInTheDocument()
    expect((await strip()).queryByText(/Bunk Oak|unassigned/)).toBeNull()
    answer.resolve([placed(SESSION_2, 'Bunk Birch')])
    await waitFor(async () => expect((await strip()).getByText(/Bunk Birch/)).toBeInTheDocument())
  })
})

describe("CampMinder's board, for a camper in two sessions", () => {
  const ALERT = '1 parent request, none satisfied'
  beforeEach(() => {
    enrol(SESSION_3, SESSION_2)
    world.unmet = true
  })

  it('alerts by the cabin of the session the marks are of', async () => {
    world.live = { s1002: 'Bunk Oak' }
    openPanel({ openedFromSessionCmId: SESSION_2.cm_id })
    expect(await screen.findByText(ALERT)).toBeInTheDocument()
  })

  it('does not alert by the cabin of the other one', async () => {
    world.live = { s1003: 'Bunk Elm' }
    openPanel({ openedFromSessionCmId: SESSION_2.cm_id })
    await strip()
    await waitFor(() => expect(world.asked).toHaveLength(1))
    expect(screen.queryByText(ALERT)).toBeNull()
  })
})

describe('the green strip of a camper who cancelled the main session for its all-gender one', () => {
  beforeEach(() => {
    enrol(AG_2)
    world.enrolled.push(cancelled(SESSION_2))
  })

  it("names their session and the all-gender cabin, on CampMinder's board", async () => {
    world.live = { s1020: 'Bunk Birch' }
    openPanel({ openedFromSessionCmId: SESSION_2.cm_id })
    expect((await strip()).getByText('Session 2')).toBeInTheDocument()
    expect((await strip()).getByText('Bunk Birch')).toBeInTheDocument()
    expect((await strip()).queryByText('C')).toBeNull()
  })

  it('does on a scenario too, beside another session they are in', async () => {
    enrol(AG_2, SESSION_3)
    world.enrolled.push(cancelled(SESSION_2))
    world.scenarioRows = [placed(AG_2, 'Bunk Birch')]
    world.openScenario = { id: 'plan1', session_cm_id: SESSION_2.cm_id }
    openPanel({ openedFromSessionCmId: SESSION_2.cm_id })
    const both = /Session 3\s+Bunk Elm.*Session 2\s+Bunk Birch/
    await waitFor(() => expect(screen.getByTestId('quick-stats-bar')).toHaveTextContent(both))
  })
})

describe("the camper window opened from Check Bunking's own window", () => {
  const openWindow = (query: string) =>
    show(
      <Routes>
        <Route path="/camper/:camperId/popout" element={<CamperPopout />} />
      </Routes>,
      `/camper/${String(PILAR)}/popout?session=1002${query}`
    )

  it('gives the marks and the cabin of the scenario in its address, which nothing there has opened', async () => {
    world.scenarioRows = [placed(SESSION_2, 'Bunk Birch')]
    openWindow('&scenario=plan1&year=2026')
    expect((await strip()).getByText('Bunk Birch')).toBeInTheDocument()
    expect(world.asked).toEqual(['/api/satisfaction?session=1002&year=2026&scenario=plan1'])
  })

  it("gives CampMinder's without one", async () => {
    openWindow('')
    expect((await strip()).getByText('Bunk Oak')).toBeInTheDocument()
    expect(world.asked).toEqual(['/api/satisfaction?session=1002&year=2026'])
  })
})

describe("a request filed for the camper's other session", () => {
  const onBoard = {
    openedFromSessionCmId: SESSION_2.cm_id,
    assignedBunkCmId: 7777,
    assignedBunkName: 'Bunk Birch',
    bunkCampers: [{ cmId: PILAR, grade: 6 }],
    getBunkForPerson: () => null,
  }

  it('is listed without a mark: this board does not hold that session', async () => {
    enrol(SESSION_2, SESSION_3)
    world.requests = [friendRequest('here', 1002), friendRequest('there', 1003)]
    openPanel(onBoard)
    expect(await screen.findAllByText('Emma Johnson')).toHaveLength(2)
    await waitFor(() => expect(screen.getAllByText('Unmet')).toHaveLength(1))
  })

  it('is listed without a mark also when no read knows that session', async () => {
    world.sessions = [SESSION_2, AG_2]
    enrol(SESSION_2)
    world.requests = [friendRequest('here', 1002), friendRequest('there', 1003)]
    openPanel(onBoard)
    expect(await screen.findAllByText('Emma Johnson')).toHaveLength(2)
    await waitFor(() => expect(screen.getAllByText('Unmet')).toHaveLength(1))
  })

  it('is neither listed nor counted while that session is marked cancelled', async () => {
    enrol(SESSION_2)
    world.requests = [friendRequest('here', 1002), friendRequest('there', 1003)]
    world.sessions = [SESSION_2, AG_2, { ...SESSION_3, cancelled_at: '2026-05-01 19:00:00.000Z' }]
    const { unmount } = openPanel(onBoard)
    const count = () => screen.getByRole('button', { name: /Bunking Preferences/ }).textContent
    expect(await screen.findAllByText('Emma Johnson')).toHaveLength(1)
    expect(count()).toContain('1')
    unmount()

    world.sessions = [SESSION_2, AG_2, { ...SESSION_3, cancelled_at: '' }]
    openPanel(onBoard)
    expect(await screen.findAllByText('Emma Johnson')).toHaveLength(2)
    expect(count()).toContain('2')
  })

  it("is marked when it is the board's own all-gender session", async () => {
    enrol(AG_2)
    world.requests = [friendRequest('ag', 1020)]
    openPanel(onBoard)
    expect(await screen.findByText('Unmet')).toBeInTheDocument()
  })

  it('is marked when it is an all-gender session CampMinder gave no main session', async () => {
    const orphan = { ...AG_2, parent_id: 0 }
    world.sessions = [SESSION_2, SESSION_3, orphan]
    enrol(orphan)
    world.requests = [friendRequest('ag', 1020), friendRequest('there', 1003)]
    openPanel(onBoard)
    expect(await screen.findAllByText('Emma Johnson')).toHaveLength(2)
    await waitFor(() => expect(screen.getAllByText('Unmet')).toHaveLength(1))
  })
})
