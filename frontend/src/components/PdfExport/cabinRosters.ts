import { boardYearSessionsQuery } from '../../hooks/session/boardYearSessions'
import { getAgSessions } from '../../hooks/session/useSessionHierarchy'
import { fetchSessionSatisfaction } from '../../hooks/useSessionSatisfaction'
import { formatDateLook } from '../../kit/dateFormats'
import { pb } from '../../lib/pocketbase'
import type { Camper } from '../../types/app-types'
import type { BunkRequestsResponse } from '../../types/pocketbase-types'
import { SourceField, type SourceFieldValue } from '../../types/sourceField'
import { displayCampMinderAge } from '../../utils/age'
import { DEFAULT_BUNK_CAPACITY } from '../../utils/capacityConstants'
import { ageText, shownAge } from '../../utils/displayAge'
import { formatGradeOrdinal } from '../../utils/gradeUtils'
import { fetchCampersForSession } from '../../utils/pocketbaseDataFetchers'
import { NOT_MERGED_AWAY } from '../../utils/bunkRequestFilters'

const REQUEST_FIELDS = [
  'id',
  'requester_id',
  'requestee_id',
  'request_type',
  'source_field',
  'source_fields',
  'status',
  'is_first_requested',
  'age_preference_target',
  'requested_person_name',
  'disposition_reason',
  'resolution_method',
] as const satisfies ReadonlyArray<keyof BunkRequestsResponse>

export type RosterRequestRow = Pick<BunkRequestsResponse, (typeof REQUEST_FIELDS)[number]>

export interface RosterRequest {
  text: string
  result: string
  /** `uncounted` prints gray: the note under the table leaves it out of its count. */
  tone: 'met' | 'unmet' | 'waiting' | 'uncounted'
}

export interface CabinRoster {
  name: string
  summary: string
  campers: Array<{
    id: string
    firstName: string
    lastName: string
    grade: string
    age: string
    requests: RosterRequest[]
  }>
  note: string
}

export interface CabinRosters {
  plan: string
  asOf: string
  cabins: CabinRoster[]
}

/**
 * Where the family asked for this, if they did. A request staff merged into one of their own keeps the staff source in
 * `source_field`, and the family's only in the `source_fields` list.
 */
function familySource(r: RosterRequestRow): SourceFieldValue | undefined {
  const all: unknown[] = [
    r.source_field,
    ...(Array.isArray(r.source_fields) ? r.source_fields : []),
  ]
  return [SourceField.BUNK_REQUEST_FORM, SourceField.MANUAL, SourceField.SOCIALIZE_WITH].find((s) =>
    all.includes(s)
  )
}

// The reasons matching gives for a decline. Any other reason on a declined request is a leftover from before staff
// declined it themselves (#1447), so those just say Declined.
const DECLINED_BECAUSE: Partial<Record<string, string>> = {
  session_mismatch: 'in another session',
  target_not_attending: 'not attending',
  target_not_enrolled: 'not enrolled',
  boy_and_girl: 'a boy and a girl',
}

// The page is the family's side only. Said on every page, whether or not this cabin has a keep-apart: a line on
// only the cabins that do would point at them.
const KEEP_APART_NOTE =
  'Keep-apart requests are left off this page. Check Bunking lists any that were broken.'

const byName = new Intl.Collator('en-US', { numeric: true }).compare
const inWords = new Intl.ListFormat('en-US', { type: 'conjunction' })

// A camper the form names without the AI making a request of it may be one to keep apart (only_named.py), so it is a
// request only once staff approve it. The reason can change later, this does not.
const isOnlyNamed = (r: RosterRequestRow) =>
  r.resolution_method === 'only_named' && r.status !== 'resolved'

const isAgePreference = (r: RosterRequestRow) => r.request_type === 'age_preference'

/** One roster per cabin with a camper in it, as the board has them. */
export function buildCabinRosters({
  campers,
  requests,
  met,
  year,
}: {
  campers: Camper[]
  requests: RosterRequestRow[]
  /** `/api/satisfaction`'s answer per request id. */
  met: ReadonlyMap<string, boolean>
  year: number
}): CabinRoster[] {
  const cabinOf = new Map<number, string>()
  const nameOf = new Map<number, string>()
  const placed = new Map<string, Camper[]>()
  for (const camper of campers) {
    nameOf.set(camper.person_cm_id, camper.name)
    const cabin = camper.expand?.assigned_bunk?.name
    if (!cabin) continue
    cabinOf.set(camper.person_cm_id, cabin)
    placed.set(cabin, [...(placed.get(cabin) ?? []), camper])
  }

  const requestsOf = new Map<number, RosterRequestRow[]>()
  for (const r of requests) {
    if (r.request_type === 'not_bunk_with' || isOnlyNamed(r) || !familySource(r)) continue
    requestsOf.set(r.requester_id, [...(requestsOf.get(r.requester_id) ?? []), r])
  }

  const targetOf = (r: RosterRequestRow) =>
    nameOf.get(r.requestee_id) ?? (r.requested_person_name || 'Unknown')

  const textOf = (r: RosterRequestRow) => {
    if (!isAgePreference(r)) return targetOf(r)
    return r.age_preference_target
      ? `Prefers ${r.age_preference_target} campers`
      : 'Older or younger, not clear which'
  }

  const resultOf = (r: RosterRequestRow): Omit<RosterRequest, 'text'> => {
    if (r.status === 'pending') return { result: 'Waiting for review', tone: 'waiting' }
    if (r.status === 'declined') {
      const why = DECLINED_BECAUSE[r.disposition_reason]
      return { result: why ? `Can't be met: ${why}` : 'Declined', tone: 'uncounted' }
    }
    const answer = met.get(r.id)
    if (answer === undefined) return { result: 'Not checked', tone: 'uncounted' }
    if (answer) return { result: 'Met', tone: 'met' }
    const where = isAgePreference(r) ? undefined : cabinOf.get(r.requestee_id)
    return { result: where ? `Not met, in ${where}` : 'Not met', tone: 'unmet' }
  }

  return [...placed]
    .sort(([a], [b]) => byName(a, b))
    .map(([name, inCabin]) => {
      // A camper with no birthdate has no age, so the range leaves them out, as the board's does.
      const ages = inCabin
        .map((c) => shownAge(c, year, c.expand?.session?.start_date))
        .filter((age) => age !== null)
      const [youngest, oldest] = [Math.min(...ages), Math.max(...ages)].map(displayCampMinderAge)
      const grades = [...new Set(inCabin.map((c) => c.grade))].sort((a, b) => a - b)

      const people = inCabin
        .toSorted(
          (a, b) =>
            byName(a.last_name ?? '', b.last_name ?? '') ||
            byName(a.first_name ?? '', b.first_name ?? '')
        )
        .map((camper) => {
          const theirs = (requestsOf.get(camper.person_cm_id) ?? []).toSorted(
            (a, b) =>
              Number(isAgePreference(a)) - Number(isAgePreference(b)) ||
              Number(b.is_first_requested) - Number(a.is_first_requested) ||
              byName(targetOf(a), targetOf(b))
          )
          // The server's rule (#1664): an older-or-younger answer counts only when it is the form's one real ask. One
          // difference: the server lets a keep-apart outrank it too. Here it still counts, because leaving it out
          // would point at a keep-apart the page doesn't print.
          const namedAFriend = theirs.some((r) => !isAgePreference(r) && r.status === 'resolved')
          const uncounted = theirs.filter(
            (r) =>
              isAgePreference(r) && (familySource(r) === SourceField.SOCIALIZE_WITH || namedAFriend)
          )
          const counted = theirs.filter(
            (r) => r.status === 'resolved' && met.has(r.id) && !uncounted.includes(r)
          )
          return { camper, theirs, uncounted, counted }
        })
      const asked = people.filter((p) => p.counted.length > 0)
      const gotOne = asked.filter((p) => p.counted.some((r) => met.get(r.id)))
      const others = people.length - asked.length

      return {
        name,
        summary: [
          `${String(inCabin.length)} of ${String(DEFAULT_BUNK_CAPACITY)} beds`,
          `${inWords.format(grades.map(formatGradeOrdinal))} grade`,
          ages.length > 0 &&
            (youngest === oldest
              ? `age ${youngest ?? ''}`
              : `ages ${youngest ?? ''} to ${oldest ?? ''}`),
        ]
          .filter(Boolean)
          .join(' · '),
        campers: people.map(({ camper, theirs, uncounted }) => ({
          id: camper.id,
          firstName: camper.first_name ?? '',
          lastName: camper.last_name ?? '',
          grade: formatGradeOrdinal(camper.grade),
          age: ageText(camper, year, camper.expand?.session?.start_date, displayCampMinderAge),
          requests: theirs.map((r) => ({
            text: textOf(r),
            ...resultOf(r),
            ...(uncounted.includes(r) && { tone: 'uncounted' as const }),
          })),
        })),
        note: [
          asked.length === 0
            ? 'No family requests to count in this cabin.'
            : `${String(gotOne.length)} of the ${String(asked.length)} ${asked.length === 1 ? 'camper' : 'campers'} with a family request got at least one.`,
          asked.length > 0 &&
            others > 0 &&
            `The other ${others === 1 ? 'camper has' : `${String(others)} campers have`} none to count.`,
          people.some((p) => p.uncounted.length > 0) &&
            'Older or younger preferences, in gray, are not counted.',
          KEEP_APART_NOTE,
        ]
          .filter(Boolean)
          .join(' '),
      }
    })
}

/**
 * The session's cabins at this moment, for the plan being checked. Read when Export PDF is clicked, not taken from
 * the board: the separate Check Bunking window has no board, and `useSessionSatisfaction` there would answer for
 * CampMinder's cabins instead of the scenario in the address. Any failed read rejects, so a PDF never prints with a
 * cabin or a request quietly missing.
 */
export async function fetchCabinRosters({
  sessionCmId,
  year,
  scenarioId,
  fetchWithAuth,
}: {
  sessionCmId: number
  year: number
  scenarioId?: string | undefined
  fetchWithAuth: (url: string) => Promise<Response>
}): Promise<CabinRosters> {
  const sessions = await boardYearSessionsQuery(year).queryFn()
  const session = sessions.find((s) => s.cm_id === sessionCmId)
  if (!session) throw new Error(`Session ${String(sessionCmId)} not found in ${String(year)}`)
  const covered = [session, ...getAgSessions(session, sessions, {}, false)]

  const [camperLists, requests, satisfaction, scenario] = await Promise.all([
    Promise.all(covered.map((s) => fetchCampersForSession(s.id, year, scenarioId))),
    pb.collection('bunk_requests').getFullList<RosterRequestRow>({
      filter: `(${covered.map((s) => `session_id = ${String(s.cm_id)}`).join(' || ')}) && year = ${String(year)} && request_type != "not_bunk_with" && ${NOT_MERGED_AWAY}`,
      fields: REQUEST_FIELDS.join(','),
    }),
    fetchSessionSatisfaction(fetchWithAuth, sessionCmId, year, scenarioId),
    scenarioId
      ? pb.collection('saved_scenarios').getOne<{ name: string }>(scenarioId, { fields: 'name' })
      : null,
  ])

  return {
    plan: scenario?.name ?? 'CampMinder',
    asOf: formatDateLook(new Date(), 'usMonthDayTime'),
    cabins: buildCabinRosters({
      campers: camperLists.flat(),
      requests,
      met: new Map(
        Object.values(satisfaction.campers).flatMap((c) =>
          c.per_request.map((p) => [p.request_id, p.satisfied] as const)
        )
      ),
      year,
    }),
  }
}
