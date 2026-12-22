/**
 * The board follows a session's lineage: on a change of season, and for an address from another
 * season. The rules are pinned in utils/sessionForSeason.test.ts; this pins the URL and the record.
 */
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { MemoryRouter, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { lineageMap } from '../../test/lineageFixtures'
import { seasonIndex, type SeasonIndexState } from '../../utils/sessionForSeason'
import { useSessionHierarchy } from './useSessionHierarchy'

const season = vi.hoisted(() => ({ year: 2027 }))
const read = vi.hoisted((): { index: unknown; down: boolean } => ({
  index: 'loading',
  down: false,
}))

const SESSIONS = [
  {
    id: 'pb-a',
    year: 2026,
    cm_id: 1011,
    name: 'Taste of Camp 1',
    session_type: 'main',
    parent_id: 0,
  },
  { id: 'pb-b', year: 2026, cm_id: 1004, name: 'Session 3', session_type: 'main', parent_id: 0 },
  {
    id: 'pb-c',
    year: 2026,
    cm_id: 1005,
    name: 'Session 3a',
    session_type: 'embedded',
    parent_id: 1004,
  },
  { id: 'pb-d', year: 2026, cm_id: 1006, name: 'Session 4', session_type: 'main', parent_id: 0 },
  {
    id: 'pb-e',
    year: 2027,
    cm_id: 1001,
    name: 'Taste of Camp',
    session_type: 'main',
    parent_id: 0,
  },
  { id: 'pb-f', year: 2027, cm_id: 1004, name: 'Session 3', session_type: 'main', parent_id: 0 },
]
const INDEX: SeasonIndexState = seasonIndex(
  lineageMap(
    SESSIONS.map((s) => ({
      year: s.year,
      cm_id: s.cm_id,
      type: s.session_type,
      ...(s.name.startsWith('Taste') ? { key: 'TASTE' } : {}),
    }))
  ),
  SESSIONS
)

vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: ({ filter }: { filter: string }) => {
        if (read.down) return Promise.reject(new Error('down'))
        const year = Number(/year = (\d+)/.exec(filter)?.[1])
        return Promise.resolve(
          name === 'camp_sessions' ? SESSIONS.filter((s) => s.year === year) : []
        )
      },
    }),
  },
}))
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ isLoading: false }) }))
vi.mock('../useCurrentYear', () => ({ useYear: () => season.year }))
vi.mock('../useSeasonIndex', () => ({
  useSeasonIndex: () => ({ index: read.index, error: null, retry: vi.fn() }),
}))

function renderBoard(path: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
    </QueryClientProvider>
  )
  return renderHook(
    () => {
      const location = useLocation()
      const [, , , sessionId, ...tab] = location.pathname.split('/')
      const board = useSessionHierarchy({ sessionId, tabPath: tab.join('/') })
      return {
        url: location.pathname + location.search,
        record: board.session?.id,
        missing: board.missing?.status,
        retry: board.missing?.status === 'failed' ? board.missing.retry : undefined,
      }
    },
    { wrapper }
  )
}

beforeEach(() => {
  season.year = 2027
  read.index = INDEX
  read.down = false
})

describe('changing the season on the board', () => {
  it('lands on the renamed session, there and back, keeping the tab and the query', async () => {
    const { result, rerender } = renderBoard('/summer/session/taste/campers?year=2027&units=a')
    await waitFor(() => {
      expect(result.current.record).toBe('pb-e')
    })
    act(() => {
      season.year = 2026
    })
    rerender()
    await waitFor(() => {
      expect(result.current).toEqual({
        url: '/summer/session/taste-1/campers?year=2027&units=a',
        record: 'pb-a',
      })
    })
    act(() => {
      season.year = 2027
    })
    rerender()
    await waitFor(() => {
      expect(result.current).toMatchObject({ record: 'pb-e' })
      expect(result.current.url).toMatch(/^\/summer\/session\/taste\/campers\?/)
    })
  })

  it("lands on the parent's session for a part with none of its own", async () => {
    season.year = 2026
    const { result, rerender } = renderBoard('/summer/session/3a/bunks')
    await waitFor(() => {
      expect(result.current.record).toBe('pb-c')
    })
    act(() => {
      season.year = 2027
    })
    rerender()
    await waitFor(() => {
      expect(result.current).toMatchObject({ record: 'pb-f', url: '/summer/session/3/bunks' })
    })
  })

  it('says there is none, and leaves the address alone', async () => {
    season.year = 2026
    const { result, rerender } = renderBoard('/summer/session/4/bunks')
    await waitFor(() => {
      expect(result.current.record).toBe('pb-d')
    })
    act(() => {
      season.year = 2027
    })
    rerender()
    await waitFor(() => {
      expect(result.current.missing).toBe('none')
    })
    expect(result.current).toMatchObject({ record: undefined, url: '/summer/session/4/bunks' })
  })
})

describe('the season list itself', () => {
  it('is an error with a retry when it does not load, not a wait without end', async () => {
    read.down = true
    const { result } = renderBoard('/summer/session/3/bunks')
    await waitFor(() => {
      expect(result.current.missing).toBe('failed')
    })
    read.down = false
    act(() => {
      result.current.retry?.()
    })
    await waitFor(() => {
      expect(result.current.record).toBe('pb-f')
    })
  })
})

describe('opening an address from another season', () => {
  it('goes to its first tab in one step when it names none', async () => {
    const { result } = renderBoard('/summer/session/taste-1?year=2027')
    await waitFor(() => {
      expect(result.current.url).toBe('/summer/session/taste/bunks?year=2027')
    })
  })

  it('waits while the map loads', async () => {
    read.index = 'loading'
    const { result, rerender } = renderBoard('/summer/session/taste-1/bunks')
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(result.current.missing).toBe('loading')
    read.index = INDEX
    rerender()
    await waitFor(() => {
      expect(result.current.record).toBe('pb-e')
    })
  })
})
