/** Made-up campers and requests for the Requests page's tests. */
import type { SessionCamperPerson } from '../hooks/useSessionCamperPersons'
import type { Req } from '../components/requests/model'

export const SESSION_ID = 2
export const YEAR = 2027

export function camper(
  cm_id: number,
  name: string,
  more: Partial<SessionCamperPerson> = {}
): SessionCamperPerson {
  const [first_name = '', ...rest] = name.split(' ')
  return {
    id: `p${String(cm_id)}`,
    cm_id,
    first_name,
    last_name: rest.join(' '),
    preferred_name: '',
    grade: 5,
    grade_name: '5th',
    gender: 'F',
    school: '',
    year: YEAR,
    session_cm_id: SESSION_ID,
    ...more,
  } as SessionCamperPerson
}

let made = 0
/** A name nobody was found for is kept under a number below 0 (`generate_unresolved_person_id`). */
const unmatched = (written: string) =>
  -1_000_000 - [...written.toLowerCase()].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 999_999, 7)

export function request(requester_id: number, more: Partial<Req> = {}): Req {
  made += 1
  return {
    id: `r${String(made)}`,
    requester_id,
    requestee_id: more.requested_person_name ? unmatched(more.requested_person_name) : 0,
    requested_person_name: '',
    request_type: 'bunk_with',
    age_preference_target: '',
    status: 'pending',
    disposition_reason: 'needs_review',
    confidence_score: 0.8,
    original_text: '',
    source_fragment: '',
    parse_notes: '',
    source_field: 'bunk_request_form',
    source_fields: ['bunk_request_form'],
    metadata: null,
    staff_touched: false,
    is_reciprocal: false,
    session_id: SESSION_ID,
    year: YEAR,
    merged_into: '',
    created: '2027-05-14 19:00:00.000Z',
    updated: '2027-05-30 19:00:00.000Z',
    ...more,
  } as unknown as Req
}

interface Stored {
  [field: string]: unknown
}
/** The campers as the page reads them: enrolled in the session, each with the person behind it. */
export const enrolled = (campers: readonly SessionCamperPerson[]): Stored[] =>
  campers.map((p) => ({
    id: `a${String(p.cm_id)}`,
    person_id: p.cm_id,
    year: p.year,
    status: 'enrolled',
    retired_at: '',
    expand: {
      person: p,
      session: { cm_id: p.session_cm_id, name: 'Session 2', start_date: '', cancelled_at: '' },
    },
  }))
/** The tables behind one session's Requests page. */
export const tables = (campers: readonly SessionCamperPerson[], requests: readonly Req[]) => ({
  attendees: enrolled(campers),
  persons: campers.map((p) => ({ ...p })),
  bunk_requests: requests.map((r) => ({ ...r })),
})
