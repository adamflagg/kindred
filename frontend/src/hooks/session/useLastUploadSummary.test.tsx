import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactNode } from 'react'

const auth = vi.hoisted(() => ({ isAuthLoading: false }))
vi.mock('../useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth: vi.fn(), isAuthLoading: auth.isAuthLoading }),
}))
const season = vi.hoisted(() => ({ year: 2027 }))
vi.mock('../useCurrentYear', () => ({ useYear: () => season.year }))
const newest = vi.hoisted(
  (): {
    uploadedAt: string | undefined
    otherSeason: string | undefined
    processing: string
  } => ({
    uploadedAt: undefined,
    otherSeason: undefined,
    processing: 'idle',
  })
)
vi.mock('../useSyncStatusAPI', () => ({
  useSyncStatusAPI: () => ({
    data: {
      process_requests: { status: newest.processing },
      ...(newest.uploadedAt && {
        _bunk_requests_uploads: {
          2027: { filename: 'requests.csv', uploaded_at: newest.uploadedAt },
          ...(newest.otherSeason && {
            2026: { filename: 'other.csv', uploaded_at: newest.otherSeason },
          }),
        },
      }),
    },
  }),
}))
vi.mock('../../services/csvPipelineStatus', async (importActual) => ({
  ...(await importActual<typeof import('../../services/csvPipelineStatus')>()),
  fetchLatestUploadRun: vi.fn(),
}))
vi.mock('../../services/sessionUploadChanges', async (importActual) => ({
  ...(await importActual<typeof import('../../services/sessionUploadChanges')>()),
  fetchUploadAnswers: vi.fn(),
  fetchUploadedRequests: vi.fn(),
}))

import { fetchLatestUploadRun } from '../../services/csvPipelineStatus'
import {
  fetchUploadAnswers,
  fetchUploadedRequests,
  type UploadAnswer,
  type UploadedRequest,
} from '../../services/sessionUploadChanges'
import { queryKeys } from '../../utils/queryKeys'
import { useSyncStatusAPI } from '../useSyncStatusAPI'
import { useLastUploadSummary } from './useLastUploadSummary'
import { useRefreshWhenRequestsRead } from './useRefreshWhenRequestsRead'

let client: QueryClient
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
)

const FINISHED = '2027-05-18 21:05:00.000Z'
const mockRun = (runId: string | null) =>
  vi.mocked(fetchLatestUploadRun).mockResolvedValue(
    runId === null
      ? null
      : {
          run_id: runId,
          created: FINISHED,
          status_breakdown: { resolved: 1, pending: 0, declined: 0 },
        }
  )
const answer = (requester_cm_id = 1): UploadAnswer => ({
  requester_cm_id,
  requester_name: 'Emma Johnson',
  source_field: 'bunk_request_form',
  first_stored: '2027-04-02 17:00:00.000Z',
})
const request = (id: string, status = 'resolved', requester_id = 1): UploadedRequest => ({
  id,
  requester_id,
  requestee_id: 2,
  request_type: 'bunk_with',
  status,
  source_field: 'bunk_request_form',
  source_fields: null,
  requested_person_name: 'Olivia Chen',
  age_preference_target: '',
  disposition_reason: '',
})
// The top bar is on every page, and it is what reads a board again after an upload.
const render = (session: number | undefined, ag: number[] = []) =>
  renderHook(
    () => {
      useRefreshWhenRequestsRead(useSyncStatusAPI().data?.process_requests)
      return useLastUploadSummary(session, ag)
    },
    { wrapper }
  )

beforeEach(() => {
  vi.clearAllMocks()
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  auth.isAuthLoading = false
  season.year = 2027
  newest.uploadedAt = undefined
  newest.otherSeason = undefined
  newest.processing = 'idle'
  vi.mocked(fetchUploadAnswers).mockResolvedValue([])
  vi.mocked(fetchUploadedRequests).mockResolvedValue([])
})

describe('useLastUploadSummary', () => {
  it('does not fetch while auth is still loading (frontend/CLAUDE.md auth gate)', async () => {
    auth.isAuthLoading = true
    mockRun('r1')
    const { result } = render(1000001)
    await Promise.resolve()
    expect(fetchLatestUploadRun).not.toHaveBeenCalled()
    expect(result.current.runId).toBeNull()
  })

  it('has nothing to show, and reads nothing more, when the season has no upload', async () => {
    mockRun(null)
    const { result } = render(1000001)
    await waitFor(() => expect(fetchLatestUploadRun).toHaveBeenCalled())
    expect(result.current).toMatchObject({ runId: null, session: null, changes: [] })
    expect(fetchUploadAnswers).not.toHaveBeenCalled()
  })

  it("reads the viewed season's upload, not the newest of any season", async () => {
    vi.mocked(fetchLatestUploadRun).mockImplementation((_fetch, year) =>
      Promise.resolve({
        run_id: `run-${year}`,
        created: FINISHED,
        status_breakdown: { resolved: 1, pending: 0, declined: 0 },
      })
    )
    const { result, rerender } = render(1000001)
    await waitFor(() => expect(result.current.runId).toBe('run-2027'))
    season.year = 2026
    rerender()
    await waitFor(() => expect(result.current.runId).toBe('run-2026'))
    expect(fetchUploadAnswers).toHaveBeenLastCalledWith('run-2026', [1000001])
  })

  it('counts the requests it hands the window, one per request', async () => {
    mockRun('r1')
    vi.mocked(fetchUploadAnswers).mockResolvedValue([answer()])
    vi.mocked(fetchUploadedRequests).mockResolvedValue([
      request('a'),
      request('b', 'declined'),
      request('c', 'pending'),
    ])
    const { result } = render(1000001)
    await waitFor(() => expect(result.current.session).toEqual({ total: 3, needReview: 1 }))
    expect(result.current.changes.flatMap((c) => c.requests)).toHaveLength(3)
    expect(fetchUploadedRequests).toHaveBeenCalledWith([answer()], [1000001], 2027)
  })

  it('reads the session and its AG sessions together', async () => {
    mockRun('r1')
    vi.mocked(fetchUploadAnswers).mockResolvedValue([answer()])
    render(1000001, [1000099])
    await waitFor(() =>
      expect(fetchUploadedRequests).toHaveBeenCalledWith([answer()], [1000001, 1000099], 2027)
    )
    expect(fetchUploadAnswers).toHaveBeenCalledWith('r1', [1000001, 1000099])
  })

  it('has no session count when the upload brought this session nothing', async () => {
    mockRun('r1')
    const { result } = render(1000001)
    await waitFor(() => expect(fetchUploadAnswers).toHaveBeenCalled())
    await waitFor(() => expect(result.current.runId).toBe('r1'))
    expect(result.current.session).toBeNull()
    expect(fetchUploadedRequests).not.toHaveBeenCalled()
  })

  it('reads no session rows before the session is known', async () => {
    mockRun('r3')
    const { result } = render(undefined)
    await waitFor(() => expect(result.current.runId).toBe('r3'))
    expect(fetchUploadAnswers).not.toHaveBeenCalled()
  })

  it('drops a request from the review count once staff decide it', async () => {
    mockRun('r1')
    vi.mocked(fetchUploadAnswers).mockResolvedValue([answer()])
    vi.mocked(fetchUploadedRequests).mockResolvedValue([request('a', 'pending')])
    const { result } = render(1000001)
    await waitFor(() => expect(result.current.session).toEqual({ total: 1, needReview: 1 }))
    vi.mocked(fetchUploadedRequests).mockResolvedValue([request('a', 'resolved')])
    void client.invalidateQueries({ queryKey: queryKeys.bunkRequestsPrefix() })
    await waitFor(() => expect(result.current.session).toEqual({ total: 1, needReview: 0 }))
  })

  it('shows a new upload on an open board as soon as its answers have been read', async () => {
    mockRun('r1')
    vi.mocked(fetchUploadAnswers).mockResolvedValue([answer()])
    vi.mocked(fetchUploadedRequests).mockResolvedValue([request('a')])
    newest.processing = 'running'
    const { result, rerender } = render(1000001)
    await waitFor(() => expect(result.current.session?.total).toBe(1))

    mockRun('r2')
    vi.mocked(fetchUploadedRequests).mockResolvedValue([request('a'), request('b')])
    newest.processing = 'success'
    rerender()
    await waitFor(() => expect(result.current.runId).toBe('r2'))
    await waitFor(() => expect(result.current.session?.total).toBe(2))
  })

  it('lists every camper of a run that was still being written at the first read', async () => {
    mockRun('r1')
    vi.mocked(fetchUploadAnswers).mockResolvedValue([answer(1)])
    // As the server answers: the requests of the campers it was asked for.
    vi.mocked(fetchUploadedRequests).mockImplementation((answers) =>
      Promise.resolve(
        answers.map((a) => request(`r${a.requester_cm_id}`, 'resolved', a.requester_cm_id))
      )
    )
    newest.processing = 'running'
    const { result, rerender } = render(1000001)
    await waitFor(() => expect(result.current.session?.total).toBe(1))

    vi.mocked(fetchUploadAnswers).mockResolvedValue([answer(1), answer(3)])
    newest.processing = 'success'
    rerender()
    await waitFor(() => expect(result.current.changes.map((c) => c.camperCmId)).toEqual([1, 3]))
  })

  describe('when the CSV was uploaded', () => {
    beforeEach(() => {
      mockRun('r1')
      vi.mocked(fetchUploadAnswers).mockResolvedValue([answer()])
      vi.mocked(fetchUploadedRequests).mockResolvedValue([request('a')])
    })

    it('is the time of the upload this run read, which tells a changed answer from a new one', async () => {
      newest.uploadedAt = '2027-05-18T14:01:00-07:00'
      const { result } = render(1000001)
      await waitFor(() => expect(result.current.changes).toHaveLength(1))
      expect(result.current.uploadedAt).toBe('2027-05-18T14:01:00-07:00')
      expect(result.current.changes[0]?.changedAnswer).toBe(true)
    })

    it("is still this season's when another season was uploaded since", async () => {
      newest.uploadedAt = '2027-05-18T14:01:00-07:00'
      newest.otherSeason = '2027-06-02T09:00:00-07:00'
      const { result } = render(1000001)
      await waitFor(() => expect(result.current.changes).toHaveLength(1))
      expect(result.current.uploadedAt).toBe('2027-05-18T14:01:00-07:00')
    })

    it('falls back to when the run finished, and marks no answer as changed', async () => {
      newest.uploadedAt = '2027-06-02T09:00:00-07:00'
      const { result } = render(1000001)
      await waitFor(() => expect(result.current.changes).toHaveLength(1))
      expect(result.current.uploadedAt).toBe(FINISHED)
      expect(result.current.changes[0]?.changedAnswer).toBe(false)
    })
  })
})
