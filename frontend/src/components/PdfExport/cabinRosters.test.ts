import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { Camper } from '../../types/app-types'
import { displayCampMinderAge } from '../../utils/age'
import { getDisplayAgeForYear } from '../../utils/displayAge'
import { buildCabinRosters, fetchCabinRosters, type RosterRequestRow } from './cabinRosters'

const YEAR = 2025
const SESSION_START = '2025-07-04 07:00:00.000Z'

let nextId = 0
function camper(
  name: string,
  cabin: string | null,
  { cmId = ++nextId, grade = 5, birthdate = '2014-11-20' } = {}
): Camper {
  const space = name.indexOf(' ')
  return {
    id: `${String(cmId)}:1000001`,
    name,
    first_name: name.slice(0, space),
    last_name: name.slice(space + 1),
    age: 99.05, // The stored snapshot: never what the board shows.
    birthdate,
    grade,
    gender: 'F',
    session_cm_id: 1000001,
    person_cm_id: cmId,
    created: '',
    updated: '',
    expand: {
      session: { start_date: SESSION_START },
      assigned_bunk: cabin === null ? null : { name: cabin },
    },
  } as unknown as Camper
}

const request = (requester: Camper, over: Partial<RosterRequestRow>): RosterRequestRow => ({
  id: `req${String(++nextId)}`,
  requester_id: requester.person_cm_id,
  requestee_id: 0,
  request_type: 'bunk_with',
  source_field: 'bunk_request_form',
  source_fields: null,
  status: 'resolved',
  is_first_requested: false,
  age_preference_target: '',
  requested_person_name: '',
  disposition_reason: '',
  resolution_method: '',
  ...over,
})

const friend = (requester: Camper, target: Camper, over: Partial<RosterRequestRow> = {}) =>
  request(requester, {
    requestee_id: target.person_cm_id,
    requested_person_name: target.name,
    ...over,
  })

const build = (
  campers: Camper[],
  requests: RosterRequestRow[] = [],
  met: RosterRequestRow[] = []
) =>
  buildCabinRosters({
    campers,
    requests,
    met: new Map(requests.map((r) => [r.id, met.includes(r)])),
    year: YEAR,
  })

const lines = (requests: RosterRequestRow[], campers: Camper[], met: RosterRequestRow[] = []) =>
  build(campers, requests, met)[0]?.campers[0]?.requests.map((r) => `${r.text} | ${r.result}`)

describe('buildCabinRosters', () => {
  it('gives each cabin with campers one roster, cabins in name order and campers by last name', () => {
    const rosters = build([
      camper('Quiana Voss', 'G-10'),
      camper('Tamsin Kobayashi', 'G-2'),
      camper('Pilar Birdsong', 'G-2'),
      camper('Greta Nakagawa', null),
      camper('Shiloh Achterberg', 'AG-4'),
    ])
    expect(rosters.map((r) => [r.name, r.campers.map((c) => c.lastName)])).toEqual([
      ['AG-4', ['Achterberg']],
      ['G-2', ['Birdsong', 'Kobayashi']],
      ['G-10', ['Voss']],
    ])
  })

  it('shows the ages and grades the board shows, and the cabin summary from the same ages', () => {
    const young = camper('Pilar Birdsong', 'G-2', { birthdate: '2014-11-20', grade: 5 })
    const old = camper('Quiana Voss', 'G-2', { birthdate: '2013-08-01', grade: 6 })
    const roster = build([young, old])[0]
    const onTheBoard = (c: Camper) =>
      displayCampMinderAge(getDisplayAgeForYear(c, YEAR, SESSION_START) ?? 0)
    expect(roster?.campers.map((c) => [c.grade, c.age])).toEqual([
      ['5th', onTheBoard(young)],
      ['6th', onTheBoard(old)],
    ])
    expect(roster?.campers.map((c) => c.age)).toEqual(['10.07', '11.11'])
    expect(roster?.summary).toBe('2 of 12 beds · 5th and 6th grade · ages 10.07 to 11.11')
  })

  it('leaves a camper with no birthdate out of the ages, and says so in their row', () => {
    const noBirthdate = (name: string, cabin: string) => ({
      ...camper(name, cabin, { birthdate: '' }),
      age: 0, // How PocketBase stores a missing number.
    })
    const rosters = build([
      camper('Pilar Birdsong', 'G-1', { birthdate: '2014-11-20' }),
      noBirthdate('Greta Nakagawa', 'G-1'),
      camper('Quiana Voss', 'G-1', { birthdate: '2013-08-01' }),
      noBirthdate('Renata Fairweather', 'G-2'),
    ])
    expect(rosters.map((r) => r.summary)).toEqual([
      '3 of 12 beds · 5th grade · ages 10.07 to 11.11',
      '1 of 12 beds · 5th grade',
    ])
    expect(rosters[0]?.campers.map((c) => c.age)).toEqual(['10.07', 'No birthdate', '11.11'])
  })

  it('still counts a birthdate after the day shown as age 0, in the row and in the ages', () => {
    const [roster] = build([
      camper('Pilar Birdsong', 'G-1', { birthdate: '2014-11-20' }),
      camper('Quiana Voss', 'G-1', { birthdate: '2031-08-01' }),
    ])
    expect(roster?.campers.map((c) => c.age)).toEqual(['10.07', '0.00'])
    expect(roster?.summary).toContain('ages 0.00 to 10.07')
  })

  it('says whether each family request was met, and where the friend is when it was not', () => {
    const asker = camper('Pilar Birdsong', 'G-1')
    const together = camper('Quiana Voss', 'G-1')
    const elsewhere = camper('Greta Nakagawa', 'G-2')
    const unplaced = camper('Renata Fairweather', null)
    const yes = friend(asker, together)
    expect(
      lines(
        [friend(asker, unplaced), friend(asker, elsewhere, { is_first_requested: true }), yes],
        [asker, together, elsewhere, unplaced],
        [yes]
      )
    ).toEqual([
      'Greta Nakagawa | Not met, in G-2',
      'Quiana Voss | Met',
      'Renata Fairweather | Not met',
    ])
  })

  it('says why a request that never reached the solver has no answer', () => {
    const asker = camper('Pilar Birdsong', 'G-1')
    const typed = (over: Partial<RosterRequestRow>) => request(asker, over)
    expect(
      lines(
        [
          typed({ requested_person_name: 'Theo W', status: 'pending' }),
          typed({
            requested_person_name: 'Vera P',
            status: 'declined',
            disposition_reason: 'session_mismatch',
          }),
          typed({
            requested_person_name: 'Tariq C',
            status: 'declined',
            disposition_reason: 'boy_and_girl',
          }),
          // Staff said no: whatever reason the matching left behind is not theirs (#1447).
          typed({
            requested_person_name: 'Wren M',
            status: 'declined',
            disposition_reason: 'exact_match',
          }),
        ],
        [asker]
      )
    ).toEqual([
      "Tariq C | Can't be met: a boy and a girl",
      'Theo W | Waiting for review',
      "Vera P | Can't be met: in another session",
      'Wren M | Declined',
    ])
  })

  it('leaves out a camper the form only names until staff approve: it may be a keep-apart', () => {
    const asker = camper('Pilar Birdsong', 'G-1')
    const named = (name: string, over: Partial<RosterRequestRow>) =>
      friend(asker, camper(name, 'G-1'), { resolution_method: 'only_named', ...over })
    expect(
      lines(
        [
          named('Tariq C', { status: 'pending', disposition_reason: 'only_named' }),
          named('Theo W', { status: 'declined', disposition_reason: 'session_mismatch' }),
          named('Vera P', { status: 'resolved', disposition_reason: 'only_named' }),
        ],
        [asker]
      )
    ).toEqual(['Vera P | Not met'])
  })

  it('never prints a keep-apart, whoever asked for it', () => {
    const asker = camper('Pilar Birdsong', 'G-1')
    const other = camper('Quiana Voss', 'G-1')
    const rosters = build(
      [asker, other],
      [
        friend(asker, other, { request_type: 'not_bunk_with' }),
        friend(asker, other, {
          request_type: 'not_bunk_with',
          source_field: 'staff_not_bunk_with',
        }),
      ]
    )
    expect(rosters[0]?.campers[0]?.requests).toEqual([])
    // Every page says so, or the pages that did would mark the cabins that have one.
    expect(rosters[0]?.note).toBe(
      'No family requests to count in this cabin. Keep-apart requests are left off this page. Check Bunking lists any that were broken.'
    )
  })

  it('leaves out what staff asked for: the column is family requests', () => {
    const asker = camper('Pilar Birdsong', 'G-1')
    const other = camper('Quiana Voss', 'G-1')
    expect(
      lines([friend(asker, other, { source_field: 'bunking_notes' })], [asker, other])
    ).toEqual([])
  })

  it('has what the family told us, typed in by hand, and never whom to keep apart', () => {
    const asker = camper('Pilar Birdsong', 'G-1')
    const other = camper('Quiana Voss', 'G-1')
    const typedIn = friend(asker, other, { source_field: 'manual' })
    const apart = friend(asker, other, { source_field: 'manual', request_type: 'not_bunk_with' })
    expect(lines([typedIn, apart], [asker, other])).toHaveLength(1)
  })

  it("keeps a family's request that staff merged into one of their own", () => {
    const asker = camper('Pilar Birdsong', 'G-1')
    const other = camper('Quiana Voss', 'G-1')
    const merged = friend(asker, other, {
      source_field: 'bunking_notes',
      source_fields: ['bunking_notes', 'bunk_request_form'],
    })
    const preference = request(asker, {
      request_type: 'age_preference',
      age_preference_target: 'older',
      source_field: 'bunking_notes',
      source_fields: ['bunking_notes', 'socialize_with'],
    })
    expect(build([asker, other], [merged, preference], [merged])[0]?.campers[0]?.requests).toEqual([
      { text: 'Quiana Voss', result: 'Met', tone: 'met' },
      { text: 'Prefers older campers', result: 'Not met', tone: 'uncounted' },
    ])
  })

  it('counts who got at least one, in friend requests, and grays a preference that is not counted', () => {
    const [lucky, unlucky, waiting, none] = [
      camper('Pilar Birdsong', 'G-1'),
      camper('Quiana Voss', 'G-1'),
      camper('Greta Nakagawa', 'G-1'),
      camper('Renata Fairweather', 'G-1'),
    ]
    const met = friend(lucky, unlucky)
    const missed = friend(lucky, camper('Lucinda Santangelo', 'G-2'))
    const older = request(lucky, {
      request_type: 'age_preference',
      age_preference_target: 'older',
      source_field: 'socialize_with',
    })
    const roster = build(
      [lucky, unlucky, waiting, none],
      [
        older,
        met,
        missed,
        friend(unlucky, camper('Ingrid Kettleman', 'G-2')),
        friend(waiting, none, { status: 'pending' }),
      ],
      [met]
    )[0]
    expect(roster?.campers[0]?.requests).toEqual([
      { text: 'Lucinda Santangelo', result: 'Not met', tone: 'unmet' },
      { text: 'Quiana Voss', result: 'Met', tone: 'met' },
      { text: 'Prefers older campers', result: 'Not met', tone: 'uncounted' },
    ])
    expect(roster?.note).toBe(
      '1 of the 2 campers with a family request got at least one. The other 2 campers have none to count. Older or younger preferences, in gray, are not counted. Keep-apart requests are left off this page. Check Bunking lists any that were broken.'
    )
  })

  it('leaves a request with no answer out of the count: it was not checked, not missed', () => {
    const asker = camper('Pilar Birdsong', 'G-1')
    const other = camper('Quiana Voss', 'G-1')
    const roster = buildCabinRosters({
      campers: [asker, other],
      requests: [friend(asker, other)],
      met: new Map(),
      year: YEAR,
    })[0]
    expect(roster?.campers[0]?.requests).toEqual([
      { text: 'Quiana Voss', result: 'Not checked', tone: 'uncounted' },
    ])
    expect(roster?.note).toMatch(/^No family requests to count in this cabin\./)
  })

  it('counts an older or younger preference when it is all the form asked for', () => {
    const asker = camper('Pilar Birdsong', 'G-1')
    const younger = request(asker, {
      request_type: 'age_preference',
      age_preference_target: 'younger',
    })
    const roster = build([asker], [younger], [younger])[0]
    expect(roster?.campers[0]?.requests).toEqual([
      { text: 'Prefers younger campers', result: 'Met', tone: 'met' },
    ])
    expect(roster?.note).toMatch(/^1 of the 1 camper with a family request got at least one\. Keep/)
  })
})

const { reads } = vi.hoisted(() => ({
  reads: {
    sessions: vi.fn(),
    requests: vi.fn(),
    scenario: vi.fn(),
    campers: vi.fn(),
  },
}))
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: (name: string) => ({
      getFullList: name === 'camp_sessions' ? reads.sessions : reads.requests,
      getOne: reads.scenario,
    }),
  },
}))
vi.mock('../../utils/pocketbaseDataFetchers', () => ({ fetchCampersForSession: reads.campers }))

describe('fetchCabinRosters', () => {
  const fetchWithAuth = vi.fn()
  const input = { sessionCmId: 1000002, year: YEAR, scenarioId: 'scen00000000001', fetchWithAuth }

  beforeEach(() => {
    const asker = camper('Pilar Birdsong', 'G-1', { cmId: 501 })
    const allGender = camper('Shiloh Achterberg', 'AG-4', { cmId: 502 })
    reads.sessions.mockResolvedValue([
      { id: 'sess-main', cm_id: 1000002, name: 'Session 2', session_type: 'main', parent_id: 0 },
      { id: 'sess-ag', cm_id: 1000003, name: 'AG', session_type: 'ag', parent_id: 1000002 },
      {
        id: 'sess-2a',
        cm_id: 1000004,
        name: 'Session 2a',
        session_type: 'embedded',
        parent_id: 1000002,
      },
    ])
    reads.campers.mockImplementation((sessionId: string) =>
      Promise.resolve(sessionId === 'sess-main' ? [asker] : [allGender])
    )
    reads.requests.mockResolvedValue([{ ...friend(asker, allGender), id: 'req1' }])
    reads.scenario.mockResolvedValue({ name: 'Plan A' })
    fetchWithAuth.mockResolvedValue(
      new Response(
        JSON.stringify({
          campers: { 501: { per_request: [{ request_id: 'req1', satisfied: false }] } },
        })
      )
    )
  })

  it("reads the session's own cabins and its all-gender ones, in the plan being checked", async () => {
    const { plan, cabins } = await fetchCabinRosters(input)
    expect(plan).toBe('Plan A')
    expect(cabins.map((c) => c.name)).toEqual(['AG-4', 'G-1'])
    expect(cabins[1]?.campers[0]?.requests[0]?.result).toBe('Not met, in AG-4')
    expect(reads.campers.mock.calls).toEqual([
      ['sess-main', YEAR, 'scen00000000001'],
      ['sess-ag', YEAR, 'scen00000000001'],
    ])
    expect(fetchWithAuth.mock.calls[0]?.[0]).toBe(
      '/api/satisfaction?session=1000002&year=2025&scenario=scen00000000001'
    )
    const { filter } = reads.requests.mock.calls[0]?.[0] as { filter: string }
    expect(filter).toContain('(session_id = 1000002 || session_id = 1000003)')
    expect(filter).toContain('request_type != "not_bunk_with"')
  })

  it('says when the cabins were read, in camp time', async () => {
    vi.useFakeTimers({ now: new Date('2027-05-18T21:20:00Z') })
    try {
      expect((await fetchCabinRosters(input)).asOf).toBe('May 18, 2:20 PM')
    } finally {
      vi.useRealTimers()
    }
  })

  it('names CampMinder when no scenario is open', async () => {
    expect((await fetchCabinRosters({ ...input, scenarioId: undefined })).plan).toBe('CampMinder')
    expect(reads.scenario).not.toHaveBeenCalled()
  })

  it.each([
    ['campers', () => reads.campers.mockRejectedValue(new Error('down'))],
    ['requests', () => reads.requests.mockRejectedValue(new Error('down'))],
    ['results', () => fetchWithAuth.mockResolvedValue(new Response('', { status: 500 }))],
    ['session', () => reads.sessions.mockResolvedValue([])],
  ])('fails when the %s cannot be read, so a short roster never prints', async (_, fail) => {
    fail()
    await expect(fetchCabinRosters(input)).rejects.toThrow()
  })
})
