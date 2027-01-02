/**
 * Switching season on a board whose session keeps its CampMinder id.
 *
 * CampMinder reuses session ids across years, so `/summer/session/2` names a different PocketBase
 * record in each season. Every board read keyed on the CampMinder id alone served the other
 * season's rows for the 30 minute staleTime, and SessionView passes `session.id` to the lock-group
 * writes.
 */
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { everyReadIn } from '../../test/everyReadIn'
import { useSessionBunks, useSessionCampers } from './useSessionData'
import { useSessionHierarchy } from './useSessionHierarchy'

const season = vi.hoisted(() => ({ year: 2027 }))

/** No all-gender child in either season: the bunk and camper keys then carry no season-bound id. */
const SESSIONS = [
  { id: 'pb-2026', cm_id: 1001, name: 'Session 2', session_type: 'main', year: 2026 },
  { id: 'pb-2027', cm_id: 1001, name: 'Session 2', session_type: 'main', year: 2027 },
]

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: ({ filter }: { filter: string }) => {
        const year = Number(/year = (\d+)/.exec(filter)?.[1])
        if (name === 'camp_sessions')
          return Promise.resolve(SESSIONS.filter((s) => s.year === year))
        if (name === 'bunk_plans') return Promise.resolve([{ bunk: `bunk-${String(year)}` }])
        if (name === 'bunks') {
          const id = /id = "([^"]+)"/.exec(filter)?.[1]
          return Promise.resolve([{ id, name: 'B-1' }])
        }
        return Promise.resolve([])
      },
    }),
  },
}))
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ isLoading: false }) }))
vi.mock('../useCurrentYear', () => ({ useYear: () => season.year }))
vi.mock('../../utils/pocketbaseDataFetchers', () => ({
  fetchCampersForSession: (_sessionId: string, year: number) =>
    Promise.resolve([{ id: `camper-${String(year)}` }]),
}))

async function renderBoard(path: string) {
  // The app's own staleTime (utils/queryClient.ts): what keeps the other season's entry fresh.
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30 * 60 * 1000 } },
  })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
    </QueryClientProvider>
  )
  const { result, rerender } = renderHook(
    () => {
      const location = useLocation()
      const [, , , sessionId, ...tab] = location.pathname.split('/')
      const hierarchy = useSessionHierarchy({ sessionId, tabPath: tab.join('/') })
      const shared = {
        selectedSession: hierarchy.selectedSession,
        agSessions: hierarchy.agSessions,
        currentYear: season.year,
      }
      const bunks = useSessionBunks({ ...shared, sessionCmId: hierarchy.session?.cm_id })
      const campers = useSessionCampers({ ...shared, scenarioId: undefined })
      return {
        url: location.pathname + location.search,
        sessionPbId: hierarchy.session?.id,
        bunkIds: bunks.data?.map((b) => b.id),
        camperIds: campers.data?.map((c) => c.id),
      }
    },
    { wrapper }
  )
  await everyReadIn(client)
  return {
    result,
    switchTo: async (year: number) => {
      act(() => {
        season.year = year
      })
      rerender()
      await everyReadIn(client)
    },
  }
}

function board(year: number) {
  return {
    sessionPbId: `pb-${String(year)}`,
    bunkIds: [`bunk-${String(year)}`],
    camperIds: [`camper-${String(year)}`],
  }
}

beforeEach(() => {
  season.year = 2027
})

describe('switching season on a session whose CampMinder id is reused', () => {
  it("holds the viewed season's session record, bunks and campers, there and back", async () => {
    const { result, switchTo } = await renderBoard('/summer/session/2/bunks')
    expect(result.current).toMatchObject(board(2027))

    for (const year of [2026, 2027]) {
      await switchTo(year)
      expect(result.current).toMatchObject(board(year))
    }
  })
})

describe('the redirects keep the linked season', () => {
  it('when the link names no tab', async () => {
    const { result } = await renderBoard('/summer/session/2?year=2027')
    expect(result.current.url).toBe('/summer/session/2/bunks?year=2027')
  })

  it('when the link is a CampMinder id with no tab', async () => {
    const { result } = await renderBoard('/summer/session/1001?year=2027')
    expect(result.current.url).toBe('/summer/session/2/bunks?year=2027')
  })

  it('and add no query to a link that has none', async () => {
    const { result } = await renderBoard('/summer/session/2')
    expect(result.current.url).toBe('/summer/session/2/bunks')
  })
})
