/**
 * Tests for useCamperCohorts hook.
 *
 * Verifies that the hook correctly counts same-session enrolled campers
 * by normalized school/congregation/city, excluding the current camper
 * and non-enrolled (cancelled/waitlisted) attendees.
 *
 * TDD: Tests written BEFORE implementation.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { createWrapper } from '../test/testUtils'
import { useCamperCohorts } from './useCamperCohorts'

// Mock pocketbase
const mockGetFullList = vi.fn()
vi.mock('../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn(() => ({
      getFullList: mockGetFullList,
    })),
  },
}))

// Fixture helpers
function makeAttendee(overrides: {
  id: string
  person_id: number
  status_id: number
  status?: string
  normalizedSchool?: string | null
  normalizedCongregation?: string | null
  normalizedCity?: string | null
  addressCity?: string | null
  addressState?: string | null
  gender?: string | null
  firstName?: string
  lastName?: string
  preferredName?: string | null
  grade?: number | null
  sessionType?: string
}) {
  return {
    id: overrides.id,
    person_id: overrides.person_id,
    status_id: overrides.status_id,
    // Mirror server enum: status_id 2 → 'enrolled' (other values → other strings)
    status: overrides.status ?? (overrides.status_id === 2 ? 'enrolled' : 'cancelled'),
    expand: {
      person: {
        cm_id: overrides.person_id,
        first_name: overrides.firstName ?? 'First',
        last_name: overrides.lastName ?? 'Last',
        preferred_name: overrides.preferredName ?? null,
        grade: overrides.grade ?? null,
        gender: overrides.gender ?? null,
        normalized_school: overrides.normalizedSchool ?? null,
        normalized_congregation: overrides.normalizedCongregation ?? null,
        normalized_city: overrides.normalizedCity ?? null,
        address_city: overrides.addressCity ?? null,
        address_state: overrides.addressState ?? null,
      },
      session: {
        session_type: overrides.sessionType ?? 'main',
      },
    },
  }
}

describe('useCamperCohorts', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('returns null cohorts when personCmId is null', () => {
    const { result } = renderHook(() => useCamperCohorts(null, 201, 2025), {
      wrapper: createWrapper(),
    })
    expect(result.current.cohorts).toBeNull()
    expect(result.current.isLoading).toBe(false)
  })

  it('returns null cohorts when sessionCmId is 0', () => {
    const { result } = renderHook(() => useCamperCohorts(1000001, 0, 2025), {
      wrapper: createWrapper(),
    })
    expect(result.current.cohorts).toBeNull()
    expect(result.current.isLoading).toBe(false)
  })

  it('skips retired attendee rows (NG-02): a retired camper is not a cohort peer', async () => {
    mockGetFullList.mockResolvedValue([])
    renderHook(() => useCamperCohorts(1000001, 201, 2025), { wrapper: createWrapper() })
    await waitFor(() => expect(mockGetFullList).toHaveBeenCalled())
    const arg = mockGetFullList.mock.calls[0]?.[0] as { filter?: string } | undefined
    expect(arg?.filter).toContain('retired_at = ""')
  })

  it('counts same-session enrolled campers sharing the same normalized_school', async () => {
    // Simulate: current camper (1000001) + 4 others at "Riverside Elementary" + 1 different school
    mockGetFullList.mockResolvedValue([
      // current camper — must be excluded
      makeAttendee({
        id: 'a1',
        person_id: 1000001,
        status_id: 2,
        normalizedSchool: 'Riverside Elementary',
      }),
      // same school, enrolled
      makeAttendee({
        id: 'a2',
        person_id: 1000002,
        status_id: 2,
        normalizedSchool: 'Riverside Elementary',
      }),
      makeAttendee({
        id: 'a3',
        person_id: 1000003,
        status_id: 2,
        normalizedSchool: 'Riverside Elementary',
      }),
      makeAttendee({
        id: 'a4',
        person_id: 1000004,
        status_id: 2,
        normalizedSchool: 'Riverside Elementary',
      }),
      makeAttendee({
        id: 'a5',
        person_id: 1000005,
        status_id: 2,
        normalizedSchool: 'Riverside Elementary',
      }),
      // different school
      makeAttendee({
        id: 'a6',
        person_id: 1000006,
        status_id: 2,
        normalizedSchool: 'Oak Valley Middle',
      }),
    ])

    const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.cohorts?.school).toMatchObject({
      label: 'Riverside Elementary',
      count: 4, // 5 total with same school - 1 (current camper) = 4
    })
  })

  it('excludes cancelled and waitlisted attendees from the count', async () => {
    mockGetFullList.mockResolvedValue([
      // current camper enrolled
      makeAttendee({
        id: 'a1',
        person_id: 1000001,
        status_id: 2,
        normalizedSchool: 'Hillcrest High',
      }),
      // enrolled — counts
      makeAttendee({
        id: 'a2',
        person_id: 1000002,
        status_id: 2,
        normalizedSchool: 'Hillcrest High',
      }),
      // cancelled — should NOT count
      makeAttendee({
        id: 'a3',
        person_id: 1000003,
        status_id: 4,
        normalizedSchool: 'Hillcrest High',
      }),
      // waitlisted — should NOT count
      makeAttendee({
        id: 'a4',
        person_id: 1000004,
        status_id: 3,
        normalizedSchool: 'Hillcrest High',
      }),
      // enrolled different school — should not appear in school count
      makeAttendee({
        id: 'a5',
        person_id: 1000005,
        status_id: 2,
        normalizedSchool: 'Oak Valley Middle',
      }),
    ])

    const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    // Only 1 enrolled non-self camper at Hillcrest High
    expect(result.current.cohorts?.school?.count).toBe(1)
  })

  it('excludes the current camper from the count (regression guard)', async () => {
    mockGetFullList.mockResolvedValue([
      makeAttendee({
        id: 'a1',
        person_id: 1000001,
        status_id: 2,
        normalizedSchool: 'Riverside Elementary',
      }),
      makeAttendee({
        id: 'a2',
        person_id: 1000002,
        status_id: 2,
        normalizedSchool: 'Riverside Elementary',
      }),
    ])

    const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    // count = 1, not 2 — self excluded
    expect(result.current.cohorts?.school?.count).toBe(1)
  })

  it('returns null for school cohort when current camper has no normalized_school', async () => {
    mockGetFullList.mockResolvedValue([
      // current camper has no school
      makeAttendee({ id: 'a1', person_id: 1000001, status_id: 2, normalizedSchool: null }),
      makeAttendee({
        id: 'a2',
        person_id: 1000002,
        status_id: 2,
        normalizedSchool: 'Riverside Elementary',
      }),
    ])

    const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.cohorts?.school).toBeNull()
  })

  it('non-AG session: excludes opposite-gender campers from school count', async () => {
    // Self is M in a 'main' (non-AG) session. F campers from same school must NOT count.
    mockGetFullList.mockResolvedValue([
      makeAttendee({
        id: 'a1',
        person_id: 1000001,
        status_id: 2,
        gender: 'M',
        normalizedSchool: 'Riverside Elementary',
        sessionType: 'main',
      }),
      // same gender, same school — counts
      makeAttendee({
        id: 'a2',
        person_id: 1000002,
        status_id: 2,
        gender: 'M',
        normalizedSchool: 'Riverside Elementary',
        sessionType: 'main',
      }),
      // opposite gender, same school — must NOT count
      makeAttendee({
        id: 'a3',
        person_id: 1000003,
        status_id: 2,
        gender: 'F',
        normalizedSchool: 'Riverside Elementary',
        sessionType: 'main',
      }),
      makeAttendee({
        id: 'a4',
        person_id: 1000004,
        status_id: 2,
        gender: 'F',
        normalizedSchool: 'Riverside Elementary',
        sessionType: 'main',
      }),
    ])

    const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    // Only 1 valid bunkmate (a2) — a3/a4 filtered out
    expect(result.current.cohorts?.school?.count).toBe(1)
    expect(result.current.cohorts?.school?.attendees).toHaveLength(1)
    expect(result.current.cohorts?.school?.attendees?.[0]?.personCmId).toBe(1000002)
  })

  it('AG session: includes all genders in cohort counts', async () => {
    mockGetFullList.mockResolvedValue([
      makeAttendee({
        id: 'a1',
        person_id: 1000001,
        status_id: 2,
        gender: 'M',
        normalizedSchool: 'Riverside Elementary',
        sessionType: 'ag',
      }),
      makeAttendee({
        id: 'a2',
        person_id: 1000002,
        status_id: 2,
        gender: 'M',
        normalizedSchool: 'Riverside Elementary',
        sessionType: 'ag',
      }),
      makeAttendee({
        id: 'a3',
        person_id: 1000003,
        status_id: 2,
        gender: 'F',
        normalizedSchool: 'Riverside Elementary',
        sessionType: 'ag',
      }),
    ])

    const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    // Both same-gender (a2) and opposite-gender (a3) counted in AG session
    expect(result.current.cohorts?.school?.count).toBe(2)
  })

  it('non-AG session, self has null gender: skips gender filter (treats as AG)', async () => {
    // When self has no gender on file, we cannot determine bunkability — fall
    // back to showing all matches (let the staffer judge) rather than silently
    // matching only other null-gender campers.
    mockGetFullList.mockResolvedValue([
      makeAttendee({
        id: 'a1',
        person_id: 1000001,
        status_id: 2,
        gender: null,
        normalizedSchool: 'Riverside Elementary',
        sessionType: 'main',
      }),
      makeAttendee({
        id: 'a2',
        person_id: 1000002,
        status_id: 2,
        gender: 'M',
        normalizedSchool: 'Riverside Elementary',
        sessionType: 'main',
      }),
      makeAttendee({
        id: 'a3',
        person_id: 1000003,
        status_id: 2,
        gender: 'F',
        normalizedSchool: 'Riverside Elementary',
        sessionType: 'main',
      }),
    ])

    const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    // Both genders surfaced — caller can see all candidates
    expect(result.current.cohorts?.school?.count).toBe(2)
    // Modal subtitle should reflect that the gender filter was skipped
    expect(result.current.cohorts?.allGenders).toBe(true)
  })

  it('non-AG session, self has known gender: allGenders=false (subtitle says "same gender")', async () => {
    mockGetFullList.mockResolvedValue([
      makeAttendee({
        id: 'a1',
        person_id: 1000001,
        status_id: 2,
        gender: 'F',
        normalizedSchool: 'Riverside Elementary',
        sessionType: 'main',
      }),
      makeAttendee({
        id: 'a2',
        person_id: 1000002,
        status_id: 2,
        gender: 'F',
        normalizedSchool: 'Riverside Elementary',
        sessionType: 'main',
      }),
    ])

    const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.cohorts?.allGenders).toBe(false)
  })

  it('AG session: allGenders=true (subtitle says "all genders")', async () => {
    mockGetFullList.mockResolvedValue([
      makeAttendee({
        id: 'a1',
        person_id: 1000001,
        status_id: 2,
        gender: 'F',
        normalizedSchool: 'Oak Valley Middle',
        sessionType: 'ag',
      }),
      makeAttendee({
        id: 'a2',
        person_id: 1000002,
        status_id: 2,
        gender: 'M',
        normalizedSchool: 'Oak Valley Middle',
        sessionType: 'ag',
      }),
    ])

    const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.cohorts?.allGenders).toBe(true)
  })

  it('embedded session: applies same-gender filter (non-AG)', async () => {
    mockGetFullList.mockResolvedValue([
      makeAttendee({
        id: 'a1',
        person_id: 1000001,
        status_id: 2,
        gender: 'F',
        normalizedSchool: 'Hillcrest High',
        sessionType: 'embedded',
      }),
      // same gender — counts
      makeAttendee({
        id: 'a2',
        person_id: 1000002,
        status_id: 2,
        gender: 'F',
        normalizedSchool: 'Hillcrest High',
        sessionType: 'embedded',
      }),
      // opposite gender — must NOT count
      makeAttendee({
        id: 'a3',
        person_id: 1000003,
        status_id: 2,
        gender: 'M',
        normalizedSchool: 'Hillcrest High',
        sessionType: 'embedded',
      }),
    ])

    const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    expect(result.current.cohorts?.school?.count).toBe(1)
  })

  it('returns matched attendee details (name, grade, gender) per cohort', async () => {
    mockGetFullList.mockResolvedValue([
      makeAttendee({
        id: 'a1',
        person_id: 1000001,
        status_id: 2,
        gender: 'M',
        firstName: 'Liam',
        lastName: 'Garcia',
        grade: 7,
        normalizedSchool: 'Oak Valley Middle',
        sessionType: 'main',
      }),
      makeAttendee({
        id: 'a2',
        person_id: 1000002,
        status_id: 2,
        gender: 'M',
        firstName: 'Samuel',
        lastName: 'Johnson',
        preferredName: 'Sam',
        grade: 7,
        normalizedSchool: 'Oak Valley Middle',
        sessionType: 'main',
      }),
    ])

    const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    const matched = result.current.cohorts?.school?.attendees ?? []
    expect(matched).toHaveLength(1)
    expect(matched[0]).toMatchObject({
      personCmId: 1000002,
      firstName: 'Samuel',
      lastName: 'Johnson',
      preferredName: 'Sam',
      grade: 7,
      gender: 'M',
    })
  })

  it('counts congregation and city cohorts independently', async () => {
    mockGetFullList.mockResolvedValue([
      makeAttendee({
        id: 'a1',
        person_id: 1000001,
        status_id: 2,
        normalizedSchool: 'Riverside Elementary',
        normalizedCongregation: 'Beth Shalom',
        normalizedCity: 'Springfield',
      }),
      makeAttendee({
        id: 'a2',
        person_id: 1000002,
        status_id: 2,
        normalizedSchool: 'Riverside Elementary',
        normalizedCongregation: 'Beth Shalom',
        normalizedCity: 'Springfield',
      }),
      makeAttendee({
        id: 'a3',
        person_id: 1000003,
        status_id: 2,
        normalizedSchool: 'Oak Valley Middle',
        normalizedCongregation: 'Beth Shalom',
        normalizedCity: 'Riverside',
      }),
    ])

    const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
      wrapper: createWrapper(),
    })

    await waitFor(() => expect(result.current.isLoading).toBe(false))

    // school: a2 matches, a3 doesn't → count 1
    expect(result.current.cohorts?.school).toMatchObject({
      label: 'Riverside Elementary',
      count: 1,
    })
    // congregation: a2 and a3 both match Beth Shalom → count 2
    expect(result.current.cohorts?.congregation).toMatchObject({ label: 'Beth Shalom', count: 2 })
    // city: only a2 matches Springfield → count 1
    expect(result.current.cohorts?.city).toMatchObject({ label: 'Springfield', count: 1 })
  })

  describe('city cohort uses personLocation (kindred#2755)', () => {
    it('falls back to composed address_city/address_state when normalized_city is blank', async () => {
      mockGetFullList.mockResolvedValue([
        makeAttendee({
          id: 'a1',
          person_id: 1000001,
          status_id: 2,
          addressCity: 'Oakland',
          addressState: 'CA',
        }),
        // same raw city/state, also no normalized_city yet — must still match
        makeAttendee({
          id: 'a2',
          person_id: 1000002,
          status_id: 2,
          addressCity: 'Oakland',
          addressState: 'CA',
        }),
        // different state — must not match
        makeAttendee({
          id: 'a3',
          person_id: 1000003,
          status_id: 2,
          addressCity: 'Oakland',
          addressState: 'OR',
        }),
      ])

      const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
        wrapper: createWrapper(),
      })

      await waitFor(() => expect(result.current.isLoading).toBe(false))

      expect(result.current.cohorts?.city).toMatchObject({ label: 'Oakland, CA', count: 1 })
    })

    it('matches a normalized self against a not-yet-normalized peer at the same place', async () => {
      // Self already ran through the geo-normalization sync; the peer's
      // record hasn't been touched yet but carries the same raw address
      // (same casing — personLocation composes raw columns verbatim, it
      // does not itself fix casing; that's normalized_city's job). Before
      // kindred#2755 the city cohort compared normalized_city directly, so
      // this pair would silently never match.
      mockGetFullList.mockResolvedValue([
        makeAttendee({
          id: 'a1',
          person_id: 1000001,
          status_id: 2,
          normalizedCity: 'Berkeley, CA',
        }),
        makeAttendee({
          id: 'a2',
          person_id: 1000002,
          status_id: 2,
          addressCity: 'Berkeley',
          addressState: 'CA',
        }),
      ])

      const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
        wrapper: createWrapper(),
      })

      await waitFor(() => expect(result.current.isLoading).toBe(false))

      expect(result.current.cohorts?.city).toMatchObject({ label: 'Berkeley, CA', count: 1 })
    })

    it('returns null for city cohort when self has neither normalized_city nor an address', async () => {
      mockGetFullList.mockResolvedValue([
        makeAttendee({ id: 'a1', person_id: 1000001, status_id: 2 }),
        makeAttendee({
          id: 'a2',
          person_id: 1000002,
          status_id: 2,
          addressCity: 'Oakland',
          addressState: 'CA',
        }),
      ])

      const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
        wrapper: createWrapper(),
      })

      await waitFor(() => expect(result.current.isLoading).toBe(false))

      expect(result.current.cohorts?.city).toBeNull()
    })

    it('does not treat a state-only address as a city (two "CA"s are not the same city)', async () => {
      // personLocation returns the bare state when there is no city at all.
      // That is fine for display but is not a city, so neither side may
      // form or join a city cohort on it.
      mockGetFullList.mockResolvedValue([
        makeAttendee({ id: 'a1', person_id: 1000001, status_id: 2, addressState: 'CA' }),
        makeAttendee({ id: 'a2', person_id: 1000002, status_id: 2, addressState: 'CA' }),
      ])

      const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
        wrapper: createWrapper(),
      })

      await waitFor(() => expect(result.current.isLoading).toBe(false))

      expect(result.current.cohorts?.city).toBeNull()
    })

    it('does not count a state-only peer toward a real city cohort', async () => {
      mockGetFullList.mockResolvedValue([
        makeAttendee({
          id: 'a1',
          person_id: 1000001,
          status_id: 2,
          addressCity: 'Oakland',
          addressState: 'CA',
        }),
        makeAttendee({ id: 'a2', person_id: 1000002, status_id: 2, addressState: 'CA' }),
      ])

      const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
        wrapper: createWrapper(),
      })

      await waitFor(() => expect(result.current.isLoading).toBe(false))

      expect(result.current.cohorts?.city).toMatchObject({ label: 'Oakland, CA', count: 0 })
    })
  })

  describe('attendee sort order', () => {
    it('sorts matched attendees by grade ascending, then first name ascending', async () => {
      // Self camper (1000001) is graded 5 at Riverside Elementary; matched
      // cohort spans grades 4–7 with two graders sharing grade 5 to verify
      // the first-name tiebreaker.
      mockGetFullList.mockResolvedValue([
        makeAttendee({
          id: 'self',
          person_id: 1000001,
          status_id: 2,
          firstName: 'Self',
          grade: 5,
          normalizedSchool: 'Riverside Elementary',
          sessionType: 'ag',
        }),
        makeAttendee({
          id: 'a1',
          person_id: 2000001,
          status_id: 2,
          firstName: 'Olivia',
          grade: 7,
          normalizedSchool: 'Riverside Elementary',
          sessionType: 'ag',
        }),
        makeAttendee({
          id: 'a2',
          person_id: 2000002,
          status_id: 2,
          firstName: 'Emma',
          grade: 5,
          normalizedSchool: 'Riverside Elementary',
          sessionType: 'ag',
        }),
        makeAttendee({
          id: 'a3',
          person_id: 2000003,
          status_id: 2,
          firstName: 'Liam',
          grade: 4,
          normalizedSchool: 'Riverside Elementary',
          sessionType: 'ag',
        }),
        makeAttendee({
          id: 'a4',
          person_id: 2000004,
          status_id: 2,
          firstName: 'Aiden',
          grade: 5,
          normalizedSchool: 'Riverside Elementary',
          sessionType: 'ag',
        }),
      ])

      const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
        wrapper: createWrapper(),
      })

      await waitFor(() => expect(result.current.isLoading).toBe(false))

      const ids = (result.current.cohorts?.school?.attendees ?? []).map((a) => a.personCmId)
      // grade 4 (Liam) → grade 5 (Aiden, Emma — alphabetical) → grade 7 (Olivia)
      expect(ids).toEqual([2000003, 2000004, 2000002, 2000001])
    })

    it('places ungraded campers at the bottom regardless of name', async () => {
      mockGetFullList.mockResolvedValue([
        makeAttendee({
          id: 'self',
          person_id: 1000001,
          status_id: 2,
          firstName: 'Self',
          grade: 6,
          normalizedSchool: 'Hillcrest High',
          sessionType: 'ag',
        }),
        makeAttendee({
          id: 'a1',
          person_id: 2000001,
          status_id: 2,
          firstName: 'Aaron', // alphabetically first BUT ungraded
          grade: null,
          normalizedSchool: 'Hillcrest High',
          sessionType: 'ag',
        }),
        makeAttendee({
          id: 'a2',
          person_id: 2000002,
          status_id: 2,
          firstName: 'Riley',
          grade: 8,
          normalizedSchool: 'Hillcrest High',
          sessionType: 'ag',
        }),
      ])

      const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
        wrapper: createWrapper(),
      })

      await waitFor(() => expect(result.current.isLoading).toBe(false))

      const ids = (result.current.cohorts?.school?.attendees ?? []).map((a) => a.personCmId)
      // Riley (grade 8) before Aaron (ungraded) — ungraded sinks despite name.
      expect(ids).toEqual([2000002, 2000001])
    })

    it('tiebreaks by first name when grades are equal (case-insensitive)', async () => {
      mockGetFullList.mockResolvedValue([
        makeAttendee({
          id: 'self',
          person_id: 1000001,
          status_id: 2,
          firstName: 'Self',
          grade: 3,
          normalizedSchool: 'Oak Valley Middle',
          sessionType: 'ag',
        }),
        makeAttendee({
          id: 'a1',
          person_id: 2000001,
          status_id: 2,
          firstName: 'beatrice', // lowercase — should still sort before 'Charlie'
          grade: 3,
          normalizedSchool: 'Oak Valley Middle',
          sessionType: 'ag',
        }),
        makeAttendee({
          id: 'a2',
          person_id: 2000002,
          status_id: 2,
          firstName: 'Charlie',
          grade: 3,
          normalizedSchool: 'Oak Valley Middle',
          sessionType: 'ag',
        }),
        makeAttendee({
          id: 'a3',
          person_id: 2000003,
          status_id: 2,
          firstName: 'Anna',
          grade: 3,
          normalizedSchool: 'Oak Valley Middle',
          sessionType: 'ag',
        }),
      ])

      const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
        wrapper: createWrapper(),
      })

      await waitFor(() => expect(result.current.isLoading).toBe(false))

      const ids = (result.current.cohorts?.school?.attendees ?? []).map((a) => a.personCmId)
      expect(ids).toEqual([2000003, 2000001, 2000002]) // Anna, beatrice, Charlie
    })
  })
})

describe('useCamperCohorts, "Other answer" (rulings 219 and 265)', () => {
  it('makes no congregation of families who each wrote something else', async () => {
    mockGetFullList.mockResolvedValue(
      [1000001, 2000001].map((person_id) =>
        makeAttendee({
          id: `a${String(person_id)}`,
          person_id,
          status_id: 2,
          normalizedSchool: 'Oak Valley Middle',
          normalizedCongregation: 'Other answer',
        })
      )
    )
    const { result } = renderHook(() => useCamperCohorts(1000001, 201, 2025), {
      wrapper: createWrapper(),
    })
    await waitFor(() => expect(result.current.cohorts?.school?.count).toBe(1))
    expect(result.current.cohorts?.congregation).toBeNull()
  })
})
