/**
 * Tests for transform utility functions
 */
import { describe, it, expect, vi } from 'vitest'
import { toAppCamper, buildCampersFromData, createLookupMaps } from './transforms'
import {
  Collections,
  CampSessionsSessionTypeOptions,
  AttendeesStatusOptions,
} from '../types/pocketbase-types'
import type {
  PersonsResponse,
  AttendeesResponse,
  BunkAssignmentsResponse,
  BunksResponse,
  CampSessionsResponse,
} from '../types/pocketbase-types'

// Mock calculateAge to avoid date dependencies
vi.mock('./ageCalculator', () => ({
  calculateAge: vi.fn((birthdate: string) => {
    // Simple mock: return 10.05 for any birthdate
    if (birthdate === '2015-01-15') return 10.0
    if (birthdate === '2014-06-15') return 10.06
    return 10.05
  }),
}))

// Helper to create minimal mock responses
// PocketBase types use Required<...Record> so we cast partial mocks
const createMockPerson = (overrides: Partial<PersonsResponse> = {}): PersonsResponse =>
  ({
    id: 'person-1',
    cm_id: 12345,
    is_camper: true,
    collectionId: 'coll-persons',
    collectionName: Collections.Persons,
    created: '2024-01-01',
    updated: '2024-01-01',
    ...overrides,
  }) as PersonsResponse

const createMockAttendee = (overrides: Partial<AttendeesResponse> = {}): AttendeesResponse =>
  ({
    id: 'attendee-1',
    person: 'person-1',
    session: 'session-1',
    year: 2025,
    collectionId: 'coll-attendees',
    collectionName: Collections.Attendees,
    created: '2024-01-01',
    updated: '2024-01-01',
    ...overrides,
  }) as AttendeesResponse

const createMockBunk = (overrides: Partial<BunksResponse> = {}): BunksResponse =>
  ({
    id: 'bunk-1',
    cm_id: 100,
    name: 'B-1',
    gender: 'M',
    year: 2025,
    collectionId: 'coll-bunks',
    collectionName: Collections.Bunks,
    created: '2024-01-01',
    updated: '2024-01-01',
    ...overrides,
  }) as BunksResponse

const createMockSession = (overrides: Partial<CampSessionsResponse> = {}): CampSessionsResponse =>
  ({
    id: 'session-1',
    cm_id: 1001,
    name: 'Session 2',
    session_type: CampSessionsSessionTypeOptions.main,
    start_date: '2025-06-15',
    end_date: '2025-07-01',
    year: 2025,
    parent_id: 0,
    collectionId: 'coll-sessions',
    collectionName: Collections.CampSessions,
    created: '2024-01-01',
    updated: '2024-01-01',
    ...overrides,
  }) as CampSessionsResponse

const createMockAssignment = (
  overrides: Partial<BunkAssignmentsResponse> = {}
): BunkAssignmentsResponse =>
  ({
    id: 'assign-1',
    person: 'p1',
    bunk: 'b1',
    session: 's1',
    year: 2025,
    cm_id: 1,
    bunk_plan: '',
    collectionId: 'coll-assignments',
    collectionName: Collections.BunkAssignments,
    created: '',
    updated: '',
    ...overrides,
  }) as BunkAssignmentsResponse

describe('toAppCamper', () => {
  const mockPerson = createMockPerson({
    first_name: 'John',
    last_name: 'Doe',
    preferred_name: 'Johnny',
    birthdate: '2015-01-15',
    grade: 5,
    gender: 'M',
    years_at_camp: 3,
    school: 'Test Elementary',
    gender_pronoun_name: 'he/him',
    gender_identity_id: 1,
    gender_identity_name: 'Boy/Man',
    gender_identity_write_in: '',
    gender_pronoun_id: 1,
    gender_pronoun_write_in: '',
    household_id: 100,
  })

  const mockAttendee = createMockAttendee()
  const mockBunk = createMockBunk()
  const mockSession = createMockSession()

  it('should transform person and attendee to Camper', () => {
    const camper = toAppCamper(mockPerson, mockAttendee, null, null, null)

    expect(camper.person_cm_id).toBe(12345)
    expect(camper.first_name).toBe('John')
    expect(camper.last_name).toBe('Doe')
    expect(camper.preferred_name).toBe('Johnny')
    expect(camper.grade).toBe(5)
    expect(camper.gender).toBe('M')
    expect(camper.years_at_camp).toBe(3)
    expect(camper.school).toBe('Test Elementary')
    expect(camper.pronouns).toBe('he/him')
  })

  // kindred#2779: the board panel's header displays `grade_name`.
  it('carries grade_name through', () => {
    const camper = toAppCamper(
      createMockPerson({ grade: -1, grade_name: 'Pre-K' }),
      mockAttendee,
      null,
      null,
      null
    )
    expect(camper.grade_name).toBe('Pre-K')
  })

  it('should include bunk info when provided', () => {
    const camper = toAppCamper(mockPerson, mockAttendee, null, mockBunk, null)

    expect(camper.assigned_bunk).toBe('bunk-1')
    expect(camper.assigned_bunk_cm_id).toBe(100)
  })

  it('should include session cm_id when provided', () => {
    const camper = toAppCamper(mockPerson, mockAttendee, null, null, mockSession)

    expect(camper.session_cm_id).toBe(1001)
    expect(camper.id).toBe('12345:1001')
  })

  it('should handle missing optional fields', () => {
    const minimalPerson = createMockPerson({ cm_id: 99999 })

    const camper = toAppCamper(minimalPerson, mockAttendee, null, null, null)

    expect(camper.first_name).toBe('')
    expect(camper.last_name).toBe('')
    expect(camper.preferred_name).toBe('')
    expect(camper.age).toBe(0)
    expect(camper.grade).toBe(0)
    expect(camper.gender).toBe('NB')
    expect(camper.years_at_camp).toBe(0)
  })

  it('should include gender identity fields when present', () => {
    const camper = toAppCamper(mockPerson, mockAttendee, null, null, null)

    expect(camper.gender_identity_id).toBe(1)
    expect(camper.gender_identity_name).toBe('Boy/Man')
    expect(camper.gender_pronoun_id).toBe(1)
    expect(camper.gender_pronoun_name).toBe('he/him')
    expect(camper.household_id).toBe(100)
  })

  it('populates attendee_status from attendee record', () => {
    const person = createMockPerson({ first_name: 'Emma', last_name: 'Johnson' })
    const attendee = createMockAttendee({ status: AttendeesStatusOptions.waitlisted })
    const camper = toAppCamper(person, attendee)
    expect(camper.attendee_status).toBe('waitlisted')
  })

  it('populates attendee_status as enrolled for enrolled attendee', () => {
    const person = createMockPerson({ first_name: 'Liam', last_name: 'Garcia' })
    const attendee = createMockAttendee({ status: AttendeesStatusOptions.enrolled })
    const camper = toAppCamper(person, attendee)
    expect(camper.attendee_status).toBe('enrolled')
  })

  it('should set expand property with session and bunk', () => {
    const camper = toAppCamper(mockPerson, mockAttendee, null, mockBunk, mockSession)

    expect(camper.expand?.session).toBe(mockSession)
    expect(camper.expand?.assigned_bunk).toBe(mockBunk)
  })

  describe('normalized school field', () => {
    it('should prefer normalized_school over raw school', () => {
      const person = createMockPerson({
        school: 'RIVERSIDE ELEMENTARY',
        normalized_school: 'Riverside Elementary',
      })
      const camper = toAppCamper(person, createMockAttendee())
      expect(camper.school).toBe('Riverside Elementary')
    })

    it('should fall back to raw school when normalized_school is empty', () => {
      const person = createMockPerson({
        school: 'Oak Valley Middle',
        normalized_school: '',
      })
      const camper = toAppCamper(person, createMockAttendee())
      expect(camper.school).toBe('Oak Valley Middle')
    })

    it('should fall back to raw school when normalized_school is not set', () => {
      const person = createMockPerson({
        school: 'Hillcrest High',
      })
      const camper = toAppCamper(person, createMockAttendee())
      expect(camper.school).toBe('Hillcrest High')
    })

    it('should omit a school typed as "n/a"', () => {
      const person = createMockPerson({ school: 'n/a', normalized_school: '' })
      const camper = toAppCamper(person, createMockAttendee())
      expect(camper.school).toBeUndefined()
    })

    it('should omit school when neither normalized nor raw exists', () => {
      const person = createMockPerson({ school: '', normalized_school: '' })
      const camper = toAppCamper(person, createMockAttendee())
      expect(camper.school).toBeUndefined()
    })
  })
})

describe('createLookupMaps', () => {
  it('should create empty maps when no data provided', () => {
    const maps = createLookupMaps({})

    expect(maps.assignments.size).toBe(0)
    expect(maps.bunks.size).toBe(0)
  })

  it('should create bunk map by cm_id', () => {
    const bunks: BunksResponse[] = [
      createMockBunk({ id: 'b1', cm_id: 100, name: 'B-1' }),
      createMockBunk({ id: 'b2', cm_id: 101, name: 'B-2' }),
    ]

    const maps = createLookupMaps({ bunks })

    expect(maps.bunks.size).toBe(2)
    expect(maps.bunks.get(100)?.name).toBe('B-1')
    expect(maps.bunks.get(101)?.name).toBe('B-2')
  })

  it('should create assignment map by person cm_id', () => {
    const assignments = [
      {
        ...createMockAssignment({ id: 'a1' }),
        expand: {
          person: createMockPerson({ id: 'p1', cm_id: 12345 }),
        },
      },
    ] as Array<BunkAssignmentsResponse<{ person?: PersonsResponse }>>

    const maps = createLookupMaps({ assignments })

    expect(maps.assignments.size).toBe(1)
    expect(maps.assignments.get(12345)?.id).toBe('a1')
  })

  it('should skip assignments without expanded person', () => {
    const assignments = [createMockAssignment({ id: 'a1' })] as Array<
      BunkAssignmentsResponse<{ person?: PersonsResponse }>
    >

    const maps = createLookupMaps({ assignments })

    expect(maps.assignments.size).toBe(0)
  })
})

describe('buildCampersFromData', () => {
  it('should build campers from attendees with expanded person', () => {
    const attendees = [
      {
        ...createMockAttendee({ id: 'a1' }),
        expand: {
          person: createMockPerson({
            id: 'p1',
            cm_id: 12345,
            first_name: 'John',
            last_name: 'Doe',
          }),
          session: createMockSession({
            id: 's1',
            cm_id: 1001,
            name: 'Session 2',
          }),
        },
      },
    ] as Array<
      AttendeesResponse<{
        person?: PersonsResponse
        session?: CampSessionsResponse
      }>
    >

    const campers = buildCampersFromData(attendees, new Map(), new Map())

    expect(campers).toHaveLength(1)
    expect(campers[0]?.first_name).toBe('John')
    expect(campers[0]?.last_name).toBe('Doe')
    expect(campers[0]?.session_cm_id).toBe(1001)
  })

  it('should skip non-camper persons', () => {
    const attendees = [
      {
        ...createMockAttendee({ id: 'a1' }),
        expand: {
          person: createMockPerson({
            id: 'p1',
            cm_id: 12345,
            first_name: 'Staff',
            last_name: 'Member',
            is_camper: false,
          }),
        },
      },
    ] as Array<AttendeesResponse<{ person?: PersonsResponse }>>

    const campers = buildCampersFromData(attendees, new Map(), new Map())

    expect(campers).toHaveLength(0)
  })

  it('should skip attendees without person', () => {
    const attendees = [
      {
        ...createMockAttendee({ id: 'a1' }),
        expand: {},
      },
    ] as Array<AttendeesResponse<{ person?: PersonsResponse }>>

    const campers = buildCampersFromData(attendees, new Map(), new Map())

    expect(campers).toHaveLength(0)
  })

  it('should include bunk from assignment map', () => {
    const attendees = [
      {
        ...createMockAttendee({ id: 'a1' }),
        expand: {
          person: createMockPerson({
            id: 'p1',
            cm_id: 12345,
            first_name: 'John',
          }),
        },
      },
    ] as Array<AttendeesResponse<{ person?: PersonsResponse }>>

    const bunk = createMockBunk({ id: 'b1', cm_id: 100, name: 'B-1' })

    const assignment = {
      ...createMockAssignment({ id: 'assign-1' }),
      expand: { bunk },
    } as BunkAssignmentsResponse<{ bunk?: BunksResponse }>

    const assignments = new Map<number, BunkAssignmentsResponse<{ bunk?: BunksResponse }>>([
      [12345, assignment],
    ])

    const campers = buildCampersFromData(attendees, assignments, new Map())

    expect(campers).toHaveLength(1)
    expect(campers[0]?.assigned_bunk).toBe('b1')
    expect(campers[0]?.assigned_bunk_cm_id).toBe(100)
  })
})

describe('cabins of a camper in two sessions', () => {
  const pilar = createMockPerson({ id: 'p1', cm_id: 12345, first_name: 'Pilar' })
  const g1 = createMockBunk({ id: 'b1', cm_id: 101, name: 'G-1' })
  const g2 = createMockBunk({ id: 'b2', cm_id: 102, name: 'G-2' })
  const enrolledIn = (...sessions: string[]) =>
    sessions.map((session) => ({
      ...createMockAttendee({ id: `att-${session}`, session }),
      expand: { person: pilar, session: createMockSession({ id: session }) },
    })) as Parameters<typeof buildCampersFromData>[0]
  const sleepsIn = (session: string, bunk: BunksResponse) =>
    ({
      ...createMockAssignment({ id: `asg-${session}`, session, bunk: bunk.id }),
      expand: { person: pilar, bunk },
    }) as BunkAssignmentsResponse<{ person?: PersonsResponse; bunk?: BunksResponse }>
  const cabins = (
    attendees: ReturnType<typeof enrolledIn>,
    assignments: Array<ReturnType<typeof sleepsIn>>
  ) => {
    const maps = createLookupMaps({ assignments })
    return buildCampersFromData(
      attendees,
      maps.assignments,
      maps.bunks,
      maps.assignmentsByEnrollment
    ).map((c) => c.expand?.assigned_bunk?.name)
  }

  it('gives each enrollment its own cabin', () => {
    expect(cabins(enrolledIn('s2a', 's3a'), [sleepsIn('s2a', g1), sleepsIn('s3a', g2)])).toEqual([
      'G-1',
      'G-2',
    ])
  })

  it('leaves an enrollment without a cabin unassigned when another one owns the cabin', () => {
    expect(cabins(enrolledIn('s2a', 's3a'), [sleepsIn('s3a', g2)])).toEqual([undefined, 'G-2'])
  })

  // A few past-season cabin rows sit on a session the camper is not enrolled in.
  it('keeps the cabin a camper has when none of their enrollments has one of its own', () => {
    expect(cabins(enrolledIn('s2a'), [sleepsIn('s3a', g2)])).toEqual(['G-2'])
    expect(cabins(enrolledIn('s2a', 's4a'), [sleepsIn('s3a', g2)])).toEqual(['G-2', 'G-2'])
  })
})
