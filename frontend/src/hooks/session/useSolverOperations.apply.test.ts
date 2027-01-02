/** Saving a finished solver run: a failed save is a failure, a skipped camper is named, and the board refreshes. */
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { toast } from '../../kit/toast'
import { solverService } from '../../services/solver'
import { queryKeys } from '../../utils/queryKeys'
import { useSolverOperations } from './useSolverOperations'

vi.mock('react-hot-toast', () => ({
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}))

const NOBODY_MOVED = 'Saving the solver results failed — nobody was moved'
const UNCONFIRMED =
  'Saving the solver results: the save could not be confirmed. Check the board before trying again.'
const BOARD_KEYS = [
  ['campers', '1000001'],
  ['bunks', '1000001'],
  queryKeys.bunkSocialGraph(7, 1000001, 2026, 'scn-1'),
  queryKeys.satisfactionPrefix(),
  queryKeys.postCheckPrefix(),
]

const CANCELLED = "This session was cancelled, so its board can't be changed."

const SKIPPED = [
  { person_cm_id: 101, name: 'Pilar Birdsong', reason: 'not enrolled in this session' },
  { person_cm_id: 102, name: 'Tariq Castellanos', reason: 'cabin G-9 was not found' },
]

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
const saved = (skipped: unknown[] = []) => json(200, { message: 'Applied', applied: 3, skipped })

let client: QueryClient
let answer: () => Promise<Response>

function solver() {
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children)
  return renderHook(
    () =>
      useSolverOperations({
        selectedSession: '1000001',
        currentYear: 2026,
        currentScenario: { id: 'scn-1', name: 'Draft' },
        scenarios: [],
        fetchWithAuth: () => answer(),
        respectLocks: true,
        lockedBunkCmIds: [],
      }),
    { wrapper }
  ).result
}

async function run(result: ReturnType<typeof solver>) {
  let outcome: Awaited<ReturnType<typeof result.current.handleRunSolver>> | undefined
  await act(async () => {
    outcome = await result.current.handleRunSolver(60)
  })
  return outcome
}

const staleKeys = () =>
  BOARD_KEYS.filter((queryKey) => client.getQueryState(queryKey)?.isInvalidated === true)

beforeEach(() => {
  client = new QueryClient()
  for (const queryKey of BOARD_KEYS) client.setQueryData(queryKey, [])
  answer = () => Promise.resolve(saved())
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(solverService, 'runSolver').mockResolvedValue({
    id: 'run-1',
    status: 'completed',
    results: { stats: { satisfied_request_count: 5, total_requests: 6 } },
  } as never)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

describe('saving the results', () => {
  it('reports a refused save as a failure, and refreshes the board', async () => {
    answer = () => Promise.resolve(json(409, { detail: 'Someone else changed this.' }))
    const result = solver()

    expect(await run(result)).toEqual({
      success: false,
      saveFailed: true,
      errorMessage: NOBODY_MOVED,
    })
    expect(staleKeys()).toEqual(BOARD_KEYS)
    expect(result.current.isApplyingResults).toBe(false)
  })

  it('says why when the session was cancelled while the solver ran', async () => {
    answer = () => Promise.resolve(json(404, { detail: CANCELLED }))
    expect(await run(solver())).toMatchObject({ saveFailed: true, errorMessage: CANCELLED })
  })

  it.each([
    ['the server lost PocketBase', () => Promise.resolve(json(504, { detail: 'Unknown.' }))],
    ['the proxy answered', () => Promise.resolve(new Response('Bad gateway', { status: 502 }))],
    ['no answer came', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the reply was cut off', () => Promise.resolve(new Response('{"mess', { status: 200 }))],
  ])('does not claim nobody moved when %s', async (_case, reply) => {
    answer = reply
    expect(await run(solver())).toEqual({
      success: false,
      saveFailed: true,
      errorMessage: UNCONFIRMED,
    })
    expect(staleKeys()).toEqual(BOARD_KEYS)
  })

  it('saves as soon as the solver is done, without asking, before it reports', async () => {
    const ask = vi.spyOn(window, 'confirm').mockReturnValue(false)
    const wait = vi.spyOn(window, 'setTimeout')
    const save = vi.spyOn(solverService, 'applySolverResults')
    expect(await run(solver())).toMatchObject({ success: true })
    expect(save).toHaveBeenCalledExactlyOnceWith('run-1', expect.any(Function))
    expect(staleKeys()).toEqual(BOARD_KEYS)
    expect(ask).not.toHaveBeenCalled()
    expect(wait).not.toHaveBeenCalled()
    expect(toast.error).not.toHaveBeenCalled()
  })

  it('hands back every camper the save skipped', async () => {
    answer = () => Promise.resolve(saved(SKIPPED))
    expect(await run(solver())).toMatchObject({
      success: true,
      skipped: SKIPPED,
    })
  })
})

describe("clearing the scenario from the board's own button", () => {
  it('says why when the session was cancelled', async () => {
    answer = () => Promise.resolve(json(404, { detail: CANCELLED }))
    const result = solver()
    await act(() => result.current.handleClearAssignments())
    expect(toast.error).toHaveBeenCalledExactlyOnceWith(CANCELLED)
  })

  it('refreshes the board after a failure too, because part of the clear may have landed', async () => {
    answer = () => Promise.resolve(json(500, { detail: 'Internal error' }))
    const result = solver()
    await act(() => result.current.handleClearAssignments())

    expect(toast.error).toHaveBeenCalledWith('Failed to clear assignments')
    expect(toast.success).not.toHaveBeenCalled()
    expect(staleKeys()).toEqual(BOARD_KEYS)
  })
})
