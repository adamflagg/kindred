/**
 * What the last CSV upload brought one session: the "N new" button on the session board and the
 * "What's new" window behind it.
 *
 * Two reads. The upload's pipeline run says WHICH form answers it read: only answers it added or
 * changed, because an unchanged answer is not read again. The live `bunk_requests` say what those
 * answers hold NOW. The run's own summary rows are not listed: they never hold the older/younger
 * choice, mark both copies of a duplicated request as dropped, and miss every later staff decision.
 */
import { pb } from '../lib/pocketbase'
import { safeSourceFromField } from '../utils/sourceFromField'
import { NOT_MERGED_AWAY } from '../utils/bunkRequestFilters'

/** One form answer the upload read. */
export interface UploadAnswer {
  requester_cm_id: number
  requester_name: string
  source_field: string
  /** When an answer was first stored in this field; '' once the answer is gone. */
  first_stored: string
}

const REQUEST_FIELDS = [
  'id',
  'requester_id',
  'requestee_id',
  'request_type',
  'status',
  'source_field',
  'source_fields',
  'metadata.merged_sources.source_field',
  'requested_person_name',
  'age_preference_target',
  'disposition_reason',
] as const

export interface UploadedRequest {
  id: string
  requester_id: number
  requestee_id: number
  request_type: string
  status: string
  source_field: string
  /** Every field a request staff merged came from. */
  source_fields: string[] | null
  /** The same for a request the reader folded together itself: one friend named in two answers. */
  metadata?: { merged_sources?: Array<{ source_field: string }> } | null
  requested_person_name: string
  age_preference_target: string
  disposition_reason: string
}

/** One camper in the "What's new" window. */
export interface UploadChange {
  camperCmId: number
  camperName: string
  /** One of these answers was on file before the upload, so the upload changed it. */
  changedAnswer: boolean
  requests: UploadedRequest[]
}

export interface UploadChangeCounts {
  total: number
  needReview: number
}

/** Past this many campers, reading the whole session is cheaper than naming each one. */
const MAX_NAMED_CAMPERS = 50

const anyOf = (column: string, ids: readonly number[]) =>
  `(${ids.map((id) => `${column} = ${id}`).join(' || ')})`

export async function fetchUploadAnswers(
  runId: string,
  sessionCmIds: readonly number[]
): Promise<UploadAnswer[]> {
  const rows = await pb.collection('debug_pipeline_summary').getFullList<{
    requester_cm_id: number
    requester_name: string
    source_field: string
    expand?: { original_request?: { created: string } }
  }>({
    filter: `run_id = "${runId}" && ${anyOf('session_cm_id', sessionCmIds)}`,
    expand: 'original_request',
    fields: 'requester_cm_id,requester_name,source_field,expand.original_request.created',
    sort: 'id',
  })
  // The run holds a row per request, so an answer naming three friends is there three times.
  const answers = new Map<string, UploadAnswer>()
  for (const { expand, ...row } of rows) {
    answers.set(`${row.requester_cm_id}:${row.source_field}`, {
      ...row,
      first_stored: expand?.original_request?.created ?? '',
    })
  }
  return [...answers.values()]
}

export async function fetchUploadedRequests(
  answers: readonly UploadAnswer[],
  sessionCmIds: readonly number[],
  year: number
): Promise<UploadedRequest[]> {
  if (answers.length === 0) return []
  const campers = [...new Set(answers.map((a) => a.requester_cm_id))]
  const named = campers.length <= MAX_NAMED_CAMPERS ? ` && ${anyOf('requester_id', campers)}` : ''
  return pb.collection('bunk_requests').getFullList<UploadedRequest>({
    filter: `year = ${year} && ${anyOf('session_id', sessionCmIds)} && ${NOT_MERGED_AWAY}${named}`,
    fields: REQUEST_FIELDS.join(','),
    sort: '-is_first_requested,csv_position,id',
  })
}

const cameFrom = (request: UploadedRequest, answer: UploadAnswer) =>
  request.requester_id === answer.requester_cm_id &&
  (request.source_field === answer.source_field ||
    (request.source_fields ?? []).includes(answer.source_field) ||
    (request.metadata?.merged_sources ?? []).some((s) => s.source_field === answer.source_field))

const isStaffRequest = (request: UploadedRequest) =>
  safeSourceFromField(request.source_field) === 'staff'

/** The window's rows: each camper with every request of every answer the upload read. */
export function buildUploadChanges(
  answers: readonly UploadAnswer[],
  requests: readonly UploadedRequest[],
  uploadedAt: string | null
): UploadChange[] {
  const before = uploadedAt === null ? NaN : Date.parse(uploadedAt)
  const byCamper = new Map<number, UploadAnswer[]>()
  for (const answer of answers) {
    byCamper.set(answer.requester_cm_id, [...(byCamper.get(answer.requester_cm_id) ?? []), answer])
  }
  return [...byCamper].flatMap(([camperCmId, own]) => {
    const listed = requests.filter((r) => own.some((a) => cameFrom(r, a)))
    if (listed.length === 0) return []
    return {
      camperCmId,
      camperName: own[0]?.requester_name ?? '',
      // An unreadable date is NaN, which is before nothing.
      changedAnswer: own.some(
        (a) => Date.parse(a.first_stored) < before && listed.some((r) => cameFrom(r, a))
      ),
      requests: listed.toSorted((a, b) => Number(isStaffRequest(a)) - Number(isStaffRequest(b))),
    }
  })
}

/**
 * When the CSV behind a run was uploaded, or null when that is not on file. The app keeps the time
 * of the newest upload only, whatever its season, so one later than the run belongs to another
 * season's upload, one that changed nothing, or one still being read.
 */
export function uploadTime(
  runFinishedAt: string,
  newestUploadAt: string | undefined
): string | null {
  if (newestUploadAt === undefined) return null
  return Date.parse(newestUploadAt) <= Date.parse(runFinishedAt) ? newestUploadAt : null
}

export const needsReview = (request: UploadedRequest) => request.status === 'pending'

/** The button's numbers. The window counts the same rows. */
export function countUploadChanges(changes: readonly UploadChange[]): UploadChangeCounts {
  const requests = changes.flatMap((c) => c.requests)
  return { total: requests.length, needReview: requests.filter(needsReview).length }
}
