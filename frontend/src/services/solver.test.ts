/**
 * Tests for solverService poll-budget behavior.
 *
 * Bug: pollSolverStatus had a hardcoded 60-attempt cap that fires at ~60s
 * regardless of the requested solver time_limit, and runSolver did not
 * thread the requested time_limit through to the poller. A user-selected
 * 300s solve therefore always threw "Solver timeout - took longer than
 * expected" even when the backend was still healthily working and
 * ultimately succeeded.
 *
 * Fix: derive the poll budget from the requested time_limit so a 5m solve
 * gets 5m + buffer of patience, and have runSolver pass timeLimit through.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { POLL_BUFFER_SECONDS, solverService } from './solver'

const POLL_INTERVAL_MS = 1000
const TEST_SESSION_ID = '1000001'

function jsonResponse(body: unknown) {
  return {
    ok: true,
    json: () => Promise.resolve(body),
    text: () => Promise.resolve(''),
  } as Response
}

function pendingResponse() {
  return jsonResponse({ status: 'pending' })
}

function completedResponse() {
  return jsonResponse({
    status: 'completed',
    session_id: TEST_SESSION_ID,
    started_at: '2026-05-06T21:07:12.000Z',
    completed_at: '2026-05-06T21:12:12.000Z',
    results: { stats: { status: 'FEASIBLE' } },
  })
}

async function advancePolls(count: number) {
  for (let i = 0; i < count; i++) {
    await vi.advanceTimersByTimeAsync(POLL_INTERVAL_MS)
  }
}

describe('solverService.runSolver poll budget', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('does not give up at 60s when timeLimit is 300s and backend completes at ~200s', async () => {
    let runIdReturned = false
    let pollCount = 0

    const fetchWithAuth = vi.fn(async (url: string) => {
      // First call: POST /api/solver/run -> returns run_id
      if (!runIdReturned) {
        runIdReturned = true
        return jsonResponse({ run_id: 'run-toc-1' })
      }
      // Subsequent calls: GET /api/solver/run/<id> -> pending until 200th poll
      expect(url).toContain('/api/solver/run/run-toc-1')
      pollCount += 1
      if (pollCount < 200) return pendingResponse()
      return completedResponse()
    })

    const promise = solverService.runSolver(TEST_SESSION_ID, 2026, null, fetchWithAuth, 300)
    await advancePolls(205)
    const result = await promise

    expect(result.status).toBe('completed')
    expect(pollCount).toBeGreaterThanOrEqual(200)
  })

  it('still throws when backend hangs longer than timeLimit + POLL_BUFFER_SECONDS', async () => {
    let runIdReturned = false

    const fetchWithAuth = vi.fn(async () => {
      if (!runIdReturned) {
        runIdReturned = true
        return jsonResponse({ run_id: 'run-hang' })
      }
      return pendingResponse()
    })

    const timeLimit = 30
    const promise = solverService.runSolver(TEST_SESSION_ID, 2026, null, fetchWithAuth, timeLimit)
    // Attach the rejection assertion before advancing timers so we don't race
    // the pre-emptive `.catch` suppressor against the assertion.
    const rejection = expect(promise).rejects.toThrow(/timeout/i)

    // Advance well past timeLimit + buffer to guarantee the throw fires.
    await advancePolls(timeLimit + POLL_BUFFER_SECONDS + 10)

    await rejection
  })
})

describe('solverService.pollSolverStatus', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('returns immediately when first poll already shows completed', async () => {
    const fetchWithAuth = vi.fn(async () => completedResponse())

    const result = await solverService.pollSolverStatus('run-1', fetchWithAuth, 300)

    expect(result.status).toBe('completed')
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
  })

  it('surfaces break_glass_used and overflow_used from a completed run', async () => {
    // Stream D: the break-glass signal must flow through the completed-run
    // mapper, mirroring overflow_used (Stream C). Without it the UI always sees
    // break_glass_used === undefined for successful runs retrieved via polling.
    const fetchWithAuth = vi.fn(async () =>
      jsonResponse({
        status: 'completed',
        session_id: TEST_SESSION_ID,
        started_at: '2026-05-06T21:07:12.000Z',
        completed_at: '2026-05-06T21:12:12.000Z',
        results: { stats: { status: 'FEASIBLE' } },
        overflow_used: 2,
        break_glass_used: true,
      })
    )

    const result = await solverService.pollSolverStatus('run-bg', fetchWithAuth, 300)

    expect(result.status).toBe('completed')
    expect(result.overflow_used).toBe(2)
    expect(result.break_glass_used).toBe(true)
  })
})

describe('pollSolverStatus diagnostics (#1638)', () => {
  it('returns a failed run carrying structured diagnostics instead of throwing', async () => {
    const failedBody = {
      status: 'failed',
      session_id: '1000001',
      error_message: 'Solver failed to find a solution',
      infeasibility_cause: 'The parent_paramount constraint is causing infeasibility',
      localization: {
        approach: 'singleton',
        candidate_count: 2,
        campers: [{ cm_id: 1000001, name: 'Emma Johnson', grade: 5, gender: 'F' }],
        notes: 'x',
      },
      impossibility_report: { total_impossible: 0, affected_campers: 0, flat: [] },
    }
    const fetchWithAuth = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => failedBody,
    })

    const run = await solverService.pollSolverStatus('run-1', fetchWithAuth, 60)

    expect(run.status).toBe('failed')
    expect(run.error_message).toBe('Solver failed to find a solution')
    expect(run.diagnostics?.infeasibilityCause).toContain('parent_paramount')
    expect(run.diagnostics?.localization?.campers[0]?.name).toBe('Emma Johnson')
    expect(run.diagnostics?.impossibilityReport?.total_impossible).toBe(0)
  })
})

describe('a poll that got no answer about the run', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const answered = (status: number) =>
    ({ ok: false, status, text: () => Promise.resolve('{"detail":"x"}') }) as Response

  const polls = () =>
    vi.fn<(url: string, options?: RequestInit) => Promise<Response>>(async () =>
      completedResponse()
    )

  it.each([
    ['502', () => Promise.resolve(answered(502))],
    ['503', () => Promise.resolve(answered(503))],
    ['504', () => Promise.resolve(answered(504))],
    ['a dropped connection', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('asks again after %s, and the run is not given up', async (_name, miss) => {
    const fetchWithAuth = polls()
      .mockImplementationOnce(miss)
      .mockImplementationOnce(miss)
      .mockResolvedValueOnce(pendingResponse())
      .mockImplementationOnce(miss)

    const run = solverService.pollSolverStatus('run-1', fetchWithAuth, 60)
    run.catch(() => undefined)
    await advancePolls(5)

    expect((await run).status).toBe('completed')
    expect(fetchWithAuth).toHaveBeenCalledTimes(5)
  })

  it.each([403, 404, 500])('stops at once at a %i, with its status', async (status) => {
    const fetchWithAuth = polls().mockResolvedValue(answered(status))

    await expect(solverService.pollSolverStatus('run-1', fetchWithAuth, 60)).rejects.toMatchObject({
      status,
    })
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
  })

  it('says what went wrong when the server stays away for the whole wait', async () => {
    const fetchWithAuth = polls().mockResolvedValue(answered(502))

    const run = solverService.pollSolverStatus('run-1', fetchWithAuth, 1)
    const rejection = expect(run).rejects.toMatchObject({ status: 502 })
    await advancePolls(1 + POLL_BUFFER_SECONDS + 1)
    await rejection

    expect(fetchWithAuth).toHaveBeenCalledTimes(1 + POLL_BUFFER_SECONDS)
  })

  it('gives up by the clock when each failure is slow to come', async () => {
    const slowMs = 5000
    const fetchWithAuth = polls().mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, slowMs))
      return answered(503)
    })

    const run = solverService.pollSolverStatus('run-1', fetchWithAuth, 60)
    const ended = vi.fn()
    run.catch(ended)
    await vi.advanceTimersByTimeAsync((60 + POLL_BUFFER_SECONDS) * 1000 + slowMs + POLL_INTERVAL_MS)

    expect(ended).toHaveBeenCalledWith(expect.objectContaining({ status: 503 }))
  })

  it('never starts a second run', async () => {
    const fetchWithAuth = polls()
      .mockResolvedValueOnce(jsonResponse({ run_id: 'run-1' }))
      .mockResolvedValueOnce(answered(502))

    const run = solverService.runSolver(TEST_SESSION_ID, 2026, null, fetchWithAuth, 60)
    run.catch(() => undefined)
    await advancePolls(3)

    expect((await run).status).toBe('completed')
    expect(
      fetchWithAuth.mock.calls.filter(([, options]) => options?.method === 'POST')
    ).toHaveLength(1)
  })

  it('does not send the run again when starting it failed', async () => {
    const fetchWithAuth = polls().mockResolvedValue(answered(502))

    await expect(
      solverService.runSolver(TEST_SESSION_ID, 2026, null, fetchWithAuth, 60)
    ).rejects.toThrow('Solver API error')
    expect(fetchWithAuth).toHaveBeenCalledTimes(1)
  })
})

describe('a pair left as it is', () => {
  const pair = { sessionCmId: 1000001, year: 2026, campers: [12, 11] }
  const answer = (status: number, body: unknown = null) =>
    vi.fn().mockResolvedValue(new Response(body === null ? null : JSON.stringify(body), { status }))

  it('is saved with what it said', async () => {
    const fetchWithAuth = answer(200, { by: 'Robin Thistlewood', day: '2026-06-03' })
    const left = await solverService.leavePair({ ...pair, said: 'abc' }, fetchWithAuth)
    expect(left).toEqual({ by: 'Robin Thistlewood', day: '2026-06-03' })
    const [url, options] = fetchWithAuth.mock.calls[0] as [string, RequestInit]
    expect([url, options.method]).toEqual(['/api/solver/left-pairs', 'PUT'])
    expect(JSON.parse(options.body as string)).toEqual({
      session_cm_id: 1000001,
      year: 2026,
      camper_cm_ids: [12, 11],
      said: 'abc',
    })
  })

  it('is taken back', async () => {
    const fetchWithAuth = answer(204)
    await solverService.undoLeavePair(pair, fetchWithAuth)
    expect(fetchWithAuth).toHaveBeenCalledExactlyOnceWith(
      '/api/solver/left-pairs?session_cm_id=1000001&year=2026&camper_cm_ids=12&camper_cm_ids=11',
      { method: 'DELETE' }
    )
  })

  it('fails loudly', async () => {
    await expect(
      solverService.leavePair({ ...pair, said: 'abc' }, answer(500, { detail: 'x' }))
    ).rejects.toThrow()
    await expect(solverService.undoLeavePair(pair, answer(403, { detail: 'x' }))).rejects.toThrow()
  })
})
