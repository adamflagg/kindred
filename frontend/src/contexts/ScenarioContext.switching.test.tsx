/**
 * Changing session, weekend or season keeps every choice of scenario, however slowly the next list arrives.
 * The real provider, list hook and browser storage, over a PocketBase whose answers the test hands out.
 */
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { beforeEach, expect, it, vi } from 'vitest'

const lists = vi.hoisted(() => new Map<string, PromiseWithResolvers<unknown[]>>())
const update = vi.hoisted(() => vi.fn())
const createRequest = vi.hoisted(() => vi.fn())
const season = vi.hoisted(() => ({ year: 2026 }))

function list(session: number, year = season.year) {
  const key = `${session}:${year}`
  const entry = lists.get(key) ?? Promise.withResolvers<unknown[]>()
  lists.set(key, entry)
  return entry
}

vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: () => ({
      getFullList: ({ filter }: { filter: string }) => {
        const [, session, year] = /^session\.cm_id = (\d+) && year = (\d+)\b/.exec(filter) ?? []
        return session ? list(Number(session), Number(year)).promise : Promise.resolve([])
      },
      update,
    }),
  },
  getCurrentUser: () => ({ id: 'u1' }),
}))
vi.mock('./AuthContext', () => ({ useAuth: () => ({ isLoading: false }) }))
vi.mock('../hooks/useApiWithAuth', () => ({ useApiWithAuth: () => ({ fetchWithAuth: vi.fn() }) }))
vi.mock('../hooks/useCurrentYear', () => ({ useYear: () => season.year }))
vi.mock('../services/scenariosApi', () => ({
  createScenario: createRequest,
  clearScenario: vi.fn(),
}))

const { ScenarioProvider } = await import('./ScenarioContext')
const { useScenario } = await import('../hooks/useScenario')
const { SCENARIO_STORAGE_KEY } = await import('../utils/scenarioStorage')

const A = 1001
const B = 1002
const row = (id: string, session: number, year = 2026) => ({
  id,
  name: id,
  session: `pb-${session}`,
  year,
  is_active: true,
  expand: { session: { cm_id: session } },
})

let store: Record<string, string>
const stored = () => JSON.parse(store[SCENARIO_STORAGE_KEY] ?? '{}') as Record<string, string>
const remember = (choices: Record<string, string>) => {
  store[SCENARIO_STORAGE_KEY] = JSON.stringify(choices)
}

beforeEach(() => {
  lists.clear()
  vi.clearAllMocks()
  season.year = 2026
  store = {}
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => {
      store[key] = value
    },
  })
})

/** The provider plus every scenario it ever showed as open, in order. */
function open() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const shown: Array<string | null> = []
  const { result, rerender } = renderHook(
    () => {
      const scenario = useScenario()
      shown.push(scenario.currentScenario?.id ?? null)
      return scenario
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>
          <ScenarioProvider>{children}</ScenarioProvider>
        </QueryClientProvider>
      ),
    }
  )
  return {
    shown,
    result,
    current: () => result.current.currentScenario?.id ?? null,
    go: (session: number) => act(() => result.current.loadScenarios(session)),
    showSeason: (year: number) => {
      season.year = year
      rerender()
    },
    arrive: async (session: number, rows: unknown[], year?: number) => {
      list(session, year).resolve(rows)
      await waitFor(() => expect(result.current.isLoading).toBe(false))
    },
  }
}

it("opens the next session's own scenario once its slow list arrives, and never the last one's", async () => {
  remember({ '2026:1001': 'alpha', '2026:1002': 'beta' })
  const board = open()
  await board.go(A)
  await board.arrive(A, [row('alpha', A)])
  await waitFor(() => expect(board.current()).toBe('alpha'))

  board.shown.length = 0
  await board.go(B)
  expect(board.current()).toBeNull()
  expect(stored()).toEqual({ '2026:1001': 'alpha', '2026:1002': 'beta' })

  await board.arrive(B, [row('beta', B)])
  await waitFor(() => expect(board.current()).toBe('beta'))
  expect(board.shown).not.toContain('alpha')
  expect(stored()).toEqual({ '2026:1001': 'alpha', '2026:1002': 'beta' })
})

it('keeps both choices when staff come back before the other list has loaded', async () => {
  remember({ '2026:1001': 'alpha', '2026:1002': 'beta' })
  const board = open()
  await board.go(A)
  await board.arrive(A, [row('alpha', A)])
  await waitFor(() => expect(board.current()).toBe('alpha'))

  await board.go(B)
  await board.go(A)
  expect(board.current()).toBe('alpha')

  await board.go(B)
  await board.arrive(B, [row('beta', B)])
  await waitFor(() => expect(board.current()).toBe('beta'))
  expect(stored()).toEqual({ '2026:1001': 'alpha', '2026:1002': 'beta' })
})

it('comes back to the scenario after a look at last season, where the session has the same id', async () => {
  const board = open()
  await board.go(A)
  await board.arrive(A, [row('alpha', A)])
  act(() => board.result.current.selectScenario('alpha'))

  board.showSeason(2025)
  expect(board.current()).toBeNull()
  await board.arrive(A, [row('last-summer', A, 2025)], 2025)
  expect(board.current()).toBeNull()

  board.showSeason(2026)
  expect(board.current()).toBe('alpha')
  expect(stored()).toEqual({ '2026:1001': 'alpha' })
})

it('reads a choice saved before seasons were kept apart, and files it under its season', async () => {
  remember({ '1001': 'alpha' })
  const board = open()
  await board.go(A)
  await board.arrive(A, [row('alpha', A)])

  await waitFor(() => expect(board.current()).toBe('alpha'))
  expect(stored()).toEqual({ '2026:1001': 'alpha' })
})

it("leaves an old choice alone when this season's list does not have it", async () => {
  remember({ '1001': 'last-summer' })
  const board = open()
  await board.go(A)
  await board.arrive(A, [row('alpha', A)])

  expect(board.current()).toBeNull()
  expect(stored()).toEqual({ '1001': 'last-summer' })
})

it('leaves the stored choice alone when the list cannot be read', async () => {
  remember({ '2026:1001': 'alpha', '2026:1002': 'beta' })
  const board = open()
  await board.go(A)
  await board.arrive(A, [row('alpha', A)])
  await waitFor(() => expect(board.current()).toBe('alpha'))

  await board.go(B)
  await act(async () => {
    list(B).reject(new Error('down'))
    await list(B).promise.catch(() => undefined)
  })
  await waitFor(() => expect(board.result.current.error).toBe('down'))
  expect(stored()).toEqual({ '2026:1001': 'alpha', '2026:1002': 'beta' })
})

it('leaves the stored choice alone when the list is empty, as it is while previewing a role that cannot see it', async () => {
  remember({ '2026:1001': 'alpha' })
  const board = open()
  await board.go(A)
  await board.arrive(A, [])

  expect(board.current()).toBeNull()
  expect(stored()).toEqual({ '2026:1001': 'alpha' })
})

it('a scenario that finishes copying after staff moved on opens in its own session only', async () => {
  const copy = Promise.withResolvers<unknown>()
  createRequest.mockReturnValue(copy.promise)
  const board = open()
  await board.go(B)
  await board.arrive(B, [row('beta', B)])
  act(() => board.result.current.selectScenario('beta'))
  await board.go(A)
  await board.arrive(A, [])
  let created: Promise<unknown> = Promise.resolve()
  act(() => {
    created = board.result.current.createScenario('alpha', A, 2026)
  })

  await board.go(B)
  await act(async () => {
    copy.resolve({ id: 'alpha', name: 'alpha', session_cm_id: A, is_active: true })
    await created
  })
  expect(board.current()).toBe('beta')
  expect(stored()).toEqual({ '2026:1002': 'beta', '2026:1001': 'alpha' })

  // The list kept from before the copy does not have it yet. Only the fresh one counts.
  lists.delete(`${A}:2026`)
  await board.go(A)
  expect(board.current()).toBe('alpha')
  await board.arrive(A, [row('alpha', A)])
  await waitFor(() => expect(board.result.current.scenarios).toHaveLength(1))
  expect(board.current()).toBe('alpha')
})

it('goes back to CampMinder when the scenario is gone from a fresh list', async () => {
  remember({ '2026:1001': 'deleted' })
  const board = open()
  await board.go(A)
  await board.arrive(A, [row('alpha', A)])

  await waitFor(() => expect(stored()).toEqual({}))
  expect(board.current()).toBeNull()
})

it('stays in a scenario that is renamed, even if the answer leaves its session out', async () => {
  remember({ '2026:1001': 'alpha' })
  const board = open()
  await board.go(A)
  await board.arrive(A, [row('alpha', A)])
  await waitFor(() => expect(board.current()).toBe('alpha'))

  update.mockResolvedValue({ ...row('alpha', A), name: 'Alpha, final', expand: undefined })
  await act(() => board.result.current.updateScenario('alpha', { name: 'Alpha, final' }))

  expect(board.result.current.currentScenario).toMatchObject({
    id: 'alpha',
    name: 'Alpha, final',
    session_cm_id: A,
  })
})

it('stays on CampMinder in a session where staff chose it', async () => {
  remember({ '2026:1001': 'alpha' })
  const board = open()
  await board.go(A)
  await board.arrive(A, [row('alpha', A)])
  await waitFor(() => expect(board.current()).toBe('alpha'))
  act(() => board.result.current.selectScenario(null))

  await board.go(B)
  await board.go(A)
  expect(board.current()).toBeNull()
  expect(stored()).toEqual({})
})
