import { beforeEach, describe, expect, it, vi } from 'vitest'

const getFullList = vi.hoisted(() => vi.fn())
const collection = vi.hoisted(() => vi.fn())
vi.mock('../lib/pocketbase', () => ({ pb: { collection } }))

import {
  buildUploadChanges,
  countUploadChanges,
  fetchUploadAnswers,
  fetchUploadedRequests,
  uploadTime,
  type UploadAnswer,
  type UploadedRequest,
} from './sessionUploadChanges'

const answer = (over: Partial<UploadAnswer> = {}): UploadAnswer => ({
  requester_cm_id: 1,
  requester_name: 'Emma Johnson',
  source_field: 'bunk_request_form',
  first_stored: '2027-05-18 21:00:05.000Z',
  ...over,
})

const request = (over: Partial<UploadedRequest> = {}): UploadedRequest => ({
  id: 'r1',
  requester_id: 1,
  requestee_id: 2,
  request_type: 'bunk_with',
  status: 'resolved',
  source_field: 'bunk_request_form',
  source_fields: ['bunk_request_form'],
  requested_person_name: 'Olivia Chen',
  age_preference_target: '',
  disposition_reason: '',
  ...over,
})

const listArgs = () => getFullList.mock.calls[0]?.[0] as Record<string, string>

beforeEach(() => {
  vi.clearAllMocks()
  collection.mockReturnValue({ getFullList })
})

describe('fetchUploadAnswers', () => {
  it('reads the run for every session on the board, and lists each answer once', async () => {
    const row = {
      requester_cm_id: 1,
      requester_name: 'Emma Johnson',
      source_field: 'bunk_request_form',
      expand: { original_request: { created: '2027-04-02 17:00:00.000Z' } },
    }
    // One answer naming two friends is two rows of the run; an erased answer has no record left.
    getFullList.mockResolvedValue([
      row,
      row,
      { requester_cm_id: 3, requester_name: 'Liam Garcia', source_field: 'socialize_with' },
    ])
    const answers = await fetchUploadAnswers('run-1', [1000001, 1000099])

    expect(collection).toHaveBeenCalledWith('debug_pipeline_summary')
    expect(listArgs()['filter']).toBe(
      'run_id = "run-1" && (session_cm_id = 1000001 || session_cm_id = 1000099)'
    )
    expect(answers).toEqual([
      answer({ first_stored: '2027-04-02 17:00:00.000Z' }),
      {
        requester_cm_id: 3,
        requester_name: 'Liam Garcia',
        source_field: 'socialize_with',
        first_stored: '',
      },
    ])
  })
})

describe('fetchUploadedRequests', () => {
  it("reads the season's live requests of those campers, in those sessions", async () => {
    getFullList.mockResolvedValue([])
    await fetchUploadedRequests(
      [answer(), answer({ requester_cm_id: 3 })],
      [1000001, 1000099],
      2027
    )

    expect(collection).toHaveBeenCalledWith('bunk_requests')
    const filter = listArgs()['filter']
    expect(filter).toContain('year = 2027')
    expect(filter).toContain('(session_id = 1000001 || session_id = 1000099)')
    expect(filter).toContain('(requester_id = 1 || requester_id = 3)')
    expect(filter).toContain('merged_into = ""')
    // Of the metadata, only which answers were folded in: the rest is the AI's reasoning.
    expect(
      listArgs()
        ['fields']?.split(',')
        .filter((f) => f.startsWith('metadata'))
    ).toEqual(['metadata.merged_sources.source_field'])
  })

  it('reads the whole session when the upload covers too many campers to name', async () => {
    getFullList.mockResolvedValue([])
    const many = Array.from({ length: 51 }, (_, i) => answer({ requester_cm_id: i + 1 }))
    await fetchUploadedRequests(many, [1000001], 2027)
    expect(listArgs()['filter']).not.toContain('requester_id')
  })

  it('reads nothing when the upload brought this session nothing', async () => {
    expect(await fetchUploadedRequests([], [1000001], 2027)).toEqual([])
    expect(collection).not.toHaveBeenCalled()
  })
})

describe('buildUploadChanges', () => {
  it('lists every request of an answer the upload read, and none of an answer it did not', () => {
    const changes = buildUploadChanges(
      [answer()],
      [
        request({ id: 'a' }),
        request({ id: 'b', requested_person_name: 'Liam Garcia' }),
        // Same camper, an answer this upload left alone.
        request({ id: 'c', source_field: 'socialize_with', source_fields: ['socialize_with'] }),
        // Another camper's old request.
        request({ id: 'd', requester_id: 9 }),
      ],
      null
    )
    expect(changes).toHaveLength(1)
    expect(changes[0]?.camperName).toBe('Emma Johnson')
    expect(changes[0]?.requests.map((r) => r.id)).toEqual(['a', 'b'])
  })

  it('keeps a request staff merged into one from another answer', () => {
    const changes = buildUploadChanges(
      [answer()],
      [
        request({
          source_field: 'bunking_notes',
          source_fields: ['bunking_notes', 'bunk_request_form'],
        }),
      ],
      null
    )
    expect(changes[0]?.requests).toHaveLength(1)
  })

  it('keeps a request the reader folded into one from another answer', () => {
    const [folded] = buildUploadChanges(
      [answer({ source_field: 'bunking_notes' })],
      [
        request({
          source_fields: null,
          metadata: {
            merged_sources: [
              { source_field: 'bunk_request_form' },
              { source_field: 'bunking_notes' },
            ],
          },
        }),
      ],
      null
    )
    expect(folded?.requests).toHaveLength(1)
  })

  it('leaves out a camper whose answer left no request', () => {
    expect(buildUploadChanges([answer()], [], null)).toEqual([])
  })

  it("puts the family's requests before staff's", () => {
    const changes = buildUploadChanges(
      [answer(), answer({ source_field: 'bunking_notes' })],
      [
        request({ id: 'staff', source_field: 'bunking_notes', source_fields: ['bunking_notes'] }),
        request({ id: 'family' }),
      ],
      null
    )
    expect(changes[0]?.requests.map((r) => r.id)).toEqual(['family', 'staff'])
  })

  it('marks a camper whose answer was already on file when the CSV was uploaded', () => {
    const uploadedAt = '2027-05-18T14:00:00-07:00'
    const changes = buildUploadChanges(
      [
        answer({ first_stored: '2027-04-02 17:00:00.000Z' }),
        answer({ requester_cm_id: 3, requester_name: 'Liam Garcia' }),
      ],
      [request(), request({ id: 'r2', requester_id: 3 })],
      uploadedAt
    )
    expect(changes.map((c) => [c.camperCmId, c.changedAnswer])).toEqual([
      [1, true],
      [3, false],
    ])
  })

  it('does not call an answer changed when the upload time is unknown or the answer is gone', () => {
    const old = answer({ first_stored: '2027-04-02 17:00:00.000Z' })
    expect(buildUploadChanges([old], [request()], null)[0]?.changedAnswer).toBe(false)
    const gone = answer({ first_stored: '' })
    const at = '2027-05-18T14:00:00-07:00'
    expect(buildUploadChanges([gone], [request()], at)[0]?.changedAnswer).toBe(false)
  })
})

describe('uploadTime', () => {
  const finished = '2027-05-18 21:05:00.000Z'

  it('is when the CSV was uploaded, when this run is the one that read it', () => {
    expect(uploadTime(finished, '2027-05-18T14:01:00-07:00')).toBe('2027-05-18T14:01:00-07:00')
  })

  it('is unknown when a later upload is on file: another season, or one that changed nothing', () => {
    expect(uploadTime(finished, '2027-06-02T09:00:00-07:00')).toBeNull()
  })

  it('is unknown when no upload is on file', () => {
    expect(uploadTime(finished, undefined)).toBeNull()
  })
})

describe('countUploadChanges', () => {
  it('counts requests, not campers, and the pending ones as needing review', () => {
    const changes = buildUploadChanges(
      [answer(), answer({ requester_cm_id: 3, requester_name: 'Liam Garcia' })],
      [
        request({ id: 'a' }),
        request({ id: 'b', status: 'declined' }),
        request({ id: 'c', status: 'pending' }),
        request({ id: 'd', requester_id: 3, status: 'pending' }),
      ],
      null
    )
    expect(countUploadChanges(changes)).toEqual({ total: 4, needReview: 2 })
  })

  it('is zero for no changes', () => {
    expect(countUploadChanges([])).toEqual({ total: 0, needReview: 0 })
  })
})
