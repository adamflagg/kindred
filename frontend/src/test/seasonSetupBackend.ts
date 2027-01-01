/**
 * A small stand-in for what Manage › Registration reads and writes: PocketBase's `camp_sessions` and `config`, and the
 * season-facts endpoint. It keeps what is written, so a test sees the card after the refetch, not only the call.
 *
 * It imports nothing from the app, because `vi.mock` factories load it (an app import here could wait on the mock that
 * is loading it). `renderSeasonSetup.tsx` holds the half that renders.
 */
import { vi } from 'vitest'

type Row = Record<string, unknown>

export interface FactsPrice {
  cm_id: number
  price: number | null
  family_rate_standard: number | null
  family_rate_infant: number | null
  not_running: boolean
  placeholder: boolean
  cancelled: boolean
  inherits_from: number | null
}
export interface Facts {
  application_deadline: string | null
  locked: boolean
  prices: FactsPrice[]
}

export const factsPrice = (
  cm_id: number,
  price: number | null = null,
  extra: Partial<FactsPrice> = {}
): FactsPrice => ({
  cm_id,
  price,
  family_rate_standard: null,
  family_rate_infant: null,
  not_running: false,
  placeholder: false,
  cancelled: false,
  inherits_from: null,
  ...extra,
})

export const configRow = (
  category: string,
  year: number,
  config_key: string,
  value: unknown,
  id = `${category}_${String(year)}_${config_key}`
) => ({ id, category, subcategory: String(year), config_key, value })

/** One session's boxes as `/session-names` answers them. */
export interface NamesRow {
  cm_id: number
  name: string
  session_type: string
  short_name: string
  tiny_name: string
  named_as: string
}

const EMPTY: Facts = { application_deadline: null, locked: false, prices: [] }
export const backend: {
  sessions: Row[]
  config: Row[]
  facts: Record<number, Facts>
  names: Record<number, NamesRow[]>
} = { sessions: [], config: [], facts: {}, names: {} }

export const jsonResponse = (status: number, body: unknown): Response =>
  ({ ok: status < 400, status, json: () => Promise.resolve(body) }) as Response

function read(collection: string, filter: string): Row[] {
  if (collection === 'camp_sessions') {
    const year = Number(/year = (\d+)/.exec(filter)?.[1])
    return backend.sessions.filter((s) => s['year'] === year)
  }
  const part = (field: string, op = '=') => new RegExp(`${field} ${op} "([^"]*)"`).exec(filter)?.[1]
  const only = part('config_key')
  const not = part('config_key', '!=')
  return backend.config.filter(
    (c) =>
      c['category'] === part('category') &&
      c['subcategory'] === part('subcategory') &&
      (only === undefined || c['config_key'] === only) &&
      (not === undefined || c['config_key'] !== not)
  )
}

export const getFullList = vi.fn()
export const create = vi.fn()
export const update = vi.fn()
export const fetchWithAuth = vi.fn()

/** The season's boxes; a save writes both names of each session it lists, for the name CampMinder has now. */
function answerNames(year: number, init?: RequestInit): Response {
  const names = (backend.names[year] ??= [])
  if (init?.method !== 'PUT') return jsonResponse(200, { year, names: structuredClone(names) })
  const saved = (JSON.parse(init.body as string) as { names: Array<Partial<NamesRow>> }).names
  backend.names[year] = names.map((n) => {
    const own = saved.find((s) => s.cm_id === n.cm_id)
    return own === undefined ? n : { ...n, ...own, named_as: '' }
  })
  return jsonResponse(204, undefined)
}

function answer(url: string, init?: RequestInit): Response {
  const year = Number(/season-facts\/(\d+)/.exec(url)?.[1])
  if (url.endsWith('/session-names')) return answerNames(year, init)
  const facts = (backend.facts[year] ??= { ...EMPTY })
  if (init?.method === 'PUT') {
    const body = JSON.parse(init.body as string) as {
      prices?: Array<Partial<FactsPrice> & { cm_id: number }>
      application_deadline?: string | null
    }
    for (const p of body.prices ?? []) {
      const held = facts.prices.find((x) => x.cm_id === p.cm_id)
      if (held === undefined) facts.prices.push(factsPrice(p.cm_id, null, p))
      else Object.assign(held, p)
    }
    if (body.application_deadline !== undefined)
      facts.application_deadline = body.application_deadline
  }
  return jsonResponse(200, { year, ...structuredClone(facts) })
}

/** Every mock back to the plain backend, holding nothing. Call it in `beforeEach`, then fill `backend`. */
export function resetBackend() {
  backend.sessions = []
  backend.config = []
  backend.facts = {}
  backend.names = {}
  let created = 0
  getFullList
    .mockReset()
    .mockImplementation((collection: string, o?: { filter?: string }) =>
      Promise.resolve(structuredClone(read(collection, o?.filter ?? '')))
    )
  create.mockReset().mockImplementation((payload: Row) => {
    created += 1
    const row = { id: `new_${String(created)}`, ...payload }
    backend.config.push(row)
    return Promise.resolve(row)
  })
  update.mockReset().mockImplementation((id: string, payload: Row) => {
    // A new object, never a change in place: tests share their fixtures.
    backend.config = backend.config.map((c) => (c['id'] === id ? { ...c, ...payload } : c))
    return Promise.resolve({ id, ...payload })
  })
  fetchWithAuth
    .mockReset()
    .mockImplementation((url: string, init?: RequestInit) => Promise.resolve(answer(url, init)))
}

/** A PUT whose URL ends so is refused with the server's sentence; everything else answers as before. */
export function refusePut(urlEnd: string, status: number, detail: string) {
  fetchWithAuth.mockImplementation((url: string, init?: RequestInit) =>
    Promise.resolve(
      init?.method === 'PUT' && url.endsWith(urlEnd)
        ? jsonResponse(status, { detail })
        : answer(url, init)
    )
  )
}

/** Where every season-facts PUT went, in order: "2027/session-prices". */
export const putPaths = () =>
  fetchWithAuth.mock.calls
    .filter((c) => (c[1] as RequestInit | undefined)?.method === 'PUT')
    .map((c) => String(c[0]).replace('/api/season-facts/', ''))

/** The bodies of every session-prices PUT, in order. */
export const pricePuts = () =>
  fetchWithAuth.mock.calls
    .filter(
      (c) =>
        (c[1] as RequestInit | undefined)?.method === 'PUT' &&
        String(c[0]).endsWith('/session-prices')
    )
    .map(
      (c) =>
        (JSON.parse((c[1] as RequestInit).body as string) as { prices: Array<Partial<FactsPrice>> })
          .prices
    )

/** The names every session-names PUT sent, in order. */
export const namePuts = () =>
  fetchWithAuth.mock.calls
    .filter(
      (c) =>
        (c[1] as RequestInit | undefined)?.method === 'PUT' &&
        String(c[0]).endsWith('/session-names')
    )
    .map((c) => (JSON.parse((c[1] as RequestInit).body as string) as { names: unknown[] }).names)

/** Every config row written, created or updated. */
export const configWrites = (): Row[] => [
  ...create.mock.calls.map((c) => c[0] as Row),
  ...update.mock.calls.map((c) => c[1] as Row),
]

// What the `vi.mock` factories return.
export const pocketbaseMock = {
  pb: {
    authStore: { token: '' },
    autoCancellation: vi.fn(),
    collection: (name: string) => ({
      getFullList: (...args: unknown[]) => getFullList(name, ...args) as unknown,
      create,
      update,
    }),
  },
}
export const apiMock = {
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true, isAuthLoading: false }),
}
export const authMock = { useAuth: () => ({ user: { id: '1' }, isLoading: false }) }
