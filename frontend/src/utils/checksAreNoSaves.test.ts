/**
 * A check or preview is sent as a POST but writes nothing, so losing one to a sign-out must not say a change may
 * be lost. Each call below runs for real through fetchWithAuth and meets the 401 of an ended sign-in.
 */
import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearServerCache, planEdit, saveRows } from '../hooks/lineage/lineageCalls'
import { useApiWithAuth } from '../hooks/useApiWithAuth'
import {
  decideAidRound3,
  evaluateAidScenario,
  fitAidScenario,
  freezeAidScenarioSeason,
  placeAidLine,
  previewAidAwardType,
  previewAidEdit,
  previewAidPlacement,
  saveAidScenarioDraft,
  setAidAwardType,
} from '../services/camperships/aidApi'
import { debugService } from '../services/debug'
import { pipelineDebugService } from '../services/pipelineDebug'
import { postRunSweep, solverService } from '../services/solver'
import { CHECKS_SENT_AS_POST, noteUnsavedChange, takeUnsavedChange } from './loginRedirect'

vi.mock('./loginRedirect', async (original) => ({
  ...(await original<typeof import('./loginRedirect')>()),
  goToLogin: vi.fn(),
}))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: null, isLoading: false }) }))

type Fetch = ReturnType<typeof useApiWithAuth>['fetchWithAuth']
type Call = readonly [what: string, send: (fetchWithAuth: Fetch) => Promise<unknown>]

const id = 'abcdefghij12345'
// What is sent does not matter here: the server refuses it before reading it.
const body = {} as never

const CHECKS: readonly Call[] = [
  ["the board's validation", (f) => solverService.validateBunking('101', 2026, id, f)],
  ["the solver's pre-check", (f) => solverService.preValidateRequests(101, 2026, f)],
  ['the parse results', (f) => debugService.getParseResultsBatch([id], f)],
  ['the parse comparison', (f) => debugService.getParseResultsBatchDual([id], f)],
  ['the award preview', (f) => previewAidEdit(f, id, body)],
  ['the award type preview', (f) => previewAidAwardType(f, id, body)],
  ['the placement preview', (f) => previewAidPlacement(f, 2026, 7, body)],
  ['fit to budget', (f) => fitAidScenario(f, 2026, body)],
]

// The saves nearest to those checks, the runs that leave something behind, and the two POSTs that
// store nothing but go out first for a change staff made: cut off there, the change is never sent.
const SAVES: readonly Call[] = [
  ['a session link, planned first', (f) => planEdit(f, body)],
  [
    "a scenario's typed figure, priced before it is recorded",
    (f) => evaluateAidScenario(f, 2026, body),
  ],
  ['a solver run', (f) => solverService.runSolver('101', 2026, id, f)],
  ['a solver sweep', (f) => postRunSweep(f, body)],
  ['applying a solver run', (f) => solverService.applySolverResults(id, f)],
  ['clearing a scenario', (f) => solverService.clearScenarioAssignments(id, 2026, f)],
  ['a parse, which stores its answer', (f) => debugService.parsePhase1Only(body, f)],
  ['a rerun, which stores its trace', (f) => pipelineDebugService.runFromPhase('phase2', body, f)],
  ['a full trace', (f) => pipelineDebugService.runFullTrace(body, f)],
  ['an award type', (f) => setAidAwardType(f, id, body)],
  ['a Round 3 approval', (f) => decideAidRound3(f, id, body)],
  ['a placement', (f) => placeAidLine(f, 2026, 7, body)],
  ["a scenario's frozen season", (f) => freezeAidScenarioSeason(f, 2026)],
  ["a scenario's draft", (f) => saveAidScenarioDraft(f, 2026, body)],
  ['a session link', (f) => saveRows(f, body)],
  ["clearing the server's saved answers", (f) => clearServerCache(f)],
]

describe('a request cut off by the sign-in ending', () => {
  const sent: string[] = []

  beforeEach(() => {
    window.sessionStorage.clear()
    sent.length = 0
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string) => {
        sent.push(url)
        return Promise.resolve(new Response('{}', { status: 401 }))
      })
    )
  })

  const cutOff = async (send: Call[1]) => {
    const { result } = renderHook(() => useApiWithAuth())
    await send(result.current.fetchWithAuth).catch(() => null)
    expect(sent).toHaveLength(1)
  }

  it.each(CHECKS)('was no change: %s', async (_what, send) => {
    await cutOff(send)
    expect(takeUnsavedChange()).toBe(false)
  })

  it.each(SAVES)('may have been a change: %s', async (_what, send) => {
    await cutOff(send)
    expect(takeUnsavedChange()).toBe(true)
  })

  it('is a change until its address is named, and named only for a POST', () => {
    noteUnsavedChange('POST', '/api/something-new/preview')
    expect(takeUnsavedChange()).toBe(true)
    noteUnsavedChange('PUT', '/api/validate-bunking')
    expect(takeUnsavedChange()).toBe(true)
  })

  it('still counts a save when a check is cut off after it', async () => {
    noteUnsavedChange('PATCH')
    await cutOff((f) => solverService.validateBunking('101', 2026, id, f))
    expect(takeUnsavedChange()).toBe(true)
  })

  // Naming another check takes a row above, so nobody names one by accident.
  it('names each check above once, and nothing else', async () => {
    const named: string[] = []
    for (const [, send] of CHECKS) {
      sent.length = 0
      await cutOff(send)
      named.push(
        ...CHECKS_SENT_AS_POST.filter((check) => sent.some((url) => check.test(url))).map(String)
      )
    }
    expect(named.sort()).toEqual(CHECKS_SENT_AS_POST.map(String).sort())
  })
})
