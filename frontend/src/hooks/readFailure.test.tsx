/**
 * A read that the server refuses keeps the HTTP status on the error it throws, whatever wording it shows.
 * The app's retry rule (utils/queryRetry.ts) decides by that status, so a read that drops it is shown as failed
 * straight away while the server restarts, where every other read asks once more.
 */
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { render, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { SeasonRollForwardPanel } from '../components/admin/lodging/SeasonRollForwardPanel'
import { ParseAnalysisTab } from '../components/debug/ParseAnalysisTab'
import { fetchLatestDebugRun, fetchSyncStatusPayload } from '../services/csvPipelineStatus'
import { socialGraphService } from '../services/socialGraph'
import { solverService } from '../services/solver'
import { retryRead } from '../utils/queryRetry'
import { useLineageExplorer } from './lineage/useLineageExplorer'
import { useDay1 } from './useDay1'
import { useDeployedVersions } from './useDeployedVersions'
import { useDrilldownAttendees } from './useDrilldownAttendees'
import { useForecast } from './useForecast'
import {
  useAllCanonicals,
  useCanonicalSearch,
  useCanonicalSources,
  useGeoGaps,
  useGeoOverrides,
} from './useGeoData'
import {
  useCancellationMetrics,
  useHistoricalTrends,
  useRegistrationMetrics,
  useRetentionMetrics,
  useWaitlistMetrics,
} from './useMetrics'
import { useOriginalRequestsByCamper } from './useOriginalRequestsByCamper'
import { useOverviewPairs } from './useOverviewPairs'
import {
  useGroupedRequests,
  useParseResultsBatchDual,
  usePrompt,
  usePromptsList,
} from './useParseAnalysis'
import { usePermissionRegistry } from './usePermissionRegistry'
import { usePipelineRuns } from './usePipelineRuns'
import { usePipelineSummary } from './usePipelineSummary'
import { usePipelineTrace, usePipelineTracesByCamper } from './usePipelineTrace'
import { useRetentionTrends } from './useRetentionTrends'
import { useSearchPersons } from './useSearchPersons'
import { useSessionAvailability } from './useSessionAvailability'
import { useSessionLineageAudit } from './useSessionLineageAudit'
import { useSessionLineages } from './useSessionLineages'
import { useSessionList } from './useSessionList'
import { useSessionSatisfaction } from './useSessionSatisfaction'
import { useTodayRecent, useTodaySessions } from './useToday'
import { useVelocity } from './useVelocity'
import { useWeekOptions } from './useWeekOptions'

const fetchWithAuth = vi.fn<(url: string, options?: RequestInit) => Promise<Response>>()

vi.mock('./useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthenticated: true, isAuthLoading: false }),
}))
vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ user: { id: 'u1' }, isLoading: false }),
}))
vi.mock('./useCurrentYear', () => ({
  useYear: () => 2026,
  useCurrentYear: () => ({ currentYear: 2026 }),
}))
vi.mock('./useScenario', () => ({ useScenario: () => ({ currentScenario: null }) }))
vi.mock('./useMetricsSession', () => ({ useMetricsSession: () => ({}) }))
// The two reads that also ask PocketBase: that half answers.
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: () => ({ getFullList: () => Promise.resolve([]) }),
    send: () => Promise.resolve({}),
  },
}))

const REASON = 'the reason'
const BODY = JSON.stringify({ detail: REASON, error: REASON })
const read = (queryFn: () => Promise<unknown>) => () =>
  useQuery({ queryKey: ['readFailure'], queryFn })

const HOOKS: ReadonlyArray<
  readonly [string, () => unknown, string | ((status: number) => string)]
> = [
  ['retention', () => useRetentionMetrics(2025, 2026), REASON],
  ['registration', () => useRegistrationMetrics(2026), REASON],
  ['historical trends', () => useHistoricalTrends(), REASON],
  ['waitlist', () => useWaitlistMetrics(2026), REASON],
  ['cancellations', () => useCancellationMetrics(2026), REASON],
  ['retention trends', () => useRetentionTrends(2026), REASON],
  ['forecast', () => useForecast(2026, {}), REASON],
  ['forecast weeks', () => useWeekOptions(2026), 'Failed to fetch week options'],
  ['velocity', () => useVelocity(2026, {}), REASON],
  ['session availability', () => useSessionAvailability(2026), REASON],
  ['Day 1', () => useDay1(2026), REASON],
  ['Today sessions', () => useTodaySessions(2026, {}), REASON],
  ['Today sign-ups', () => useTodayRecent(2026, {}), REASON],
  ['Overview pairs', () => useOverviewPairs(2026, 2025, true), REASON],
  [
    'chart click-through',
    () => useDrilldownAttendees({ year: 2026, filter: { type: 'grade', value: '5', label: '5' } }),
    REASON,
  ],
  ['session lineages', () => useSessionLineages(), REASON],
  ['lineage explorer', () => useLineageExplorer(), REASON],
  ['lineage audit', () => useSessionLineageAudit(), (s) => `Session matching audit failed (${s})`],
  ['solver session list', () => useSessionList(), (s) => `enrolled counts: ${s}`],
  ['satisfaction', () => useSessionSatisfaction(1000001), (s) => `/api/satisfaction failed: ${s}`],
  [
    'permission registry',
    () => usePermissionRegistry(),
    (s) => `Permission registry failed (${s})`,
  ],
  ['api version', () => useDeployedVersions(), (s) => `Version request failed (${s})`],
  ['geo gaps', () => useGeoGaps('city', 2026), 'Failed to fetch geo gaps'],
  ['geo names', () => useAllCanonicals('city', 2026), 'Failed to fetch all canonicals'],
  ['geo search', () => useCanonicalSearch('city', 'oak', 2026), 'Failed to search canonicals'],
  [
    'geo sources',
    () => useCanonicalSources('city', 'Oakland', 2026, true),
    'Failed to fetch sources',
  ],
  ['geo overrides', () => useGeoOverrides('city', 2026), 'Failed to fetch overrides'],
  [
    'grouped requests',
    () => useGroupedRequests({ year: 2026 }),
    'Failed to fetch grouped requests',
  ],
  [
    'parse results',
    () => useParseResultsBatchDual(['r1']),
    'Failed to fetch dual parse results batch',
  ],
  ['prompts', () => usePromptsList(), 'Failed to fetch prompts list'],
  ['prompt', () => usePrompt('p1'), 'Failed to fetch prompt content'],
  ['pipeline runs', () => usePipelineRuns(), 'Failed to fetch pipeline runs'],
  ['pipeline summary', () => usePipelineSummary('run1'), 'Failed to fetch pipeline summary'],
  ['pipeline trace', () => usePipelineTrace('t1'), 'Failed to fetch pipeline trace'],
  ['camper traces', () => usePipelineTracesByCamper(2000001), 'Failed to fetch traces for camper'],
  ['person search', () => useSearchPersons('emma', 2026), 'Failed to search persons'],
  [
    'original requests by camper',
    () => useOriginalRequestsByCamper(2000001, 2026),
    'Failed to fetch original requests',
  ],
  ['sync status', read(() => fetchSyncStatusPayload(fetchWithAuth)), (s) => `sync status: ${s}`],
  ['last debug run', read(() => fetchLatestDebugRun(fetchWithAuth)), (s) => `debug runs: ${s}`],
  [
    'session graph',
    read(() => socialGraphService.getSessionSocialGraph(1000001, 2026, fetchWithAuth)),
    'Something went wrong on the server. Try again in a minute.',
  ],
  [
    'bunk graph',
    read(() => socialGraphService.getBunkSocialGraph(3000001, 1000001, 2026, fetchWithAuth)),
    'Something went wrong on the server. Try again in a minute.',
  ],
  [
    'Check Bunking',
    read(() => solverService.validateBunking('1000001', 2026, undefined, fetchWithAuth)),
    `Validation API error: ${BODY}`,
  ],
  [
    'pre-validate',
    read(() => solverService.preValidateRequests(1000001, 2026, fetchWithAuth)),
    `Pre-validation API error: ${BODY}`,
  ],
]

const PANELS: ReadonlyArray<readonly [string, ReactElement]> = [
  ['registry roll-forward preview', <SeasonRollForwardPanel key="roll" />],
  ['parse analysis sessions', <ParseAnalysisTab key="parse" />],
]

/** Renders `ui` against a server that answers every read with `status`; resolves with what failed and what was asked. */
async function failingWith(status: number, ui: ReactElement) {
  fetchWithAuth.mockImplementation(() => Promise.resolve(new Response(BODY, { status })))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: retryRead, retryDelay: 0 } },
  })
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>)
  await waitFor(() => {
    expect(fetchWithAuth).toHaveBeenCalled()
    expect(client.isFetching()).toBe(0)
  })
  const failed = client
    .getQueryCache()
    .getAll()
    .map((query) => query.state.error)
    .filter((error) => error !== null)
  const asked = new Map<string, number>()
  for (const [url] of fetchWithAuth.mock.calls) asked.set(url, (asked.get(url) ?? 0) + 1)
  return { failed, timesAsked: [...new Set(asked.values())] }
}

function Reader({ use }: { use: () => unknown }) {
  use()
  return null
}

beforeEach(() => {
  fetchWithAuth.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})

describe('a read the server refuses keeps the status', () => {
  it.each(HOOKS)('%s: asked again while the server is away', async (_name, use, wording) => {
    const { failed, timesAsked } = await failingWith(503, <Reader use={use} />)
    const message = typeof wording === 'string' ? wording : wording(503)
    expect(failed).toEqual([expect.objectContaining({ message, status: 503 })])
    expect(timesAsked).toEqual([2])
  })

  it.each(HOOKS)('%s: asked once when the server fails', async (_name, use, wording) => {
    const { failed, timesAsked } = await failingWith(500, <Reader use={use} />)
    const message = typeof wording === 'string' ? wording : wording(500)
    expect(failed).toEqual([expect.objectContaining({ message, status: 500 })])
    expect(timesAsked).toEqual([1])
  })

  it.each(PANELS)('%s: asked again while the server is away', async (_name, panel) => {
    const { failed, timesAsked } = await failingWith(503, panel)
    for (const error of failed) expect(error).toMatchObject({ status: 503 })
    expect(timesAsked).toEqual([2])
  })
})
