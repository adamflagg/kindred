/**
 * useSiblings — the Household (adult) and Siblings (child) rules.
 * Owner rulings 2026-09-22: enrolled only; adults see every household member,
 * adults included; children never see a parent; no grade filter.
 */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useSiblings } from './useSiblings'

const mockPersons = vi.fn()
const mockAttendees = vi.fn()
const mockAssignments = vi.fn()
const mockSessions = vi.fn()
vi.mock('../../lib/pocketbase', () => ({
  pb: {
    collection: vi.fn((name: string) => {
      if (name === 'persons') return { getFullList: mockPersons }
      if (name === 'attendees') return { getFullList: mockAttendees }
      if (name === 'camp_sessions') return { getFullList: mockSessions }
      if (name === 'bunk_assignments') return { getFullList: mockAssignments }
      throw new Error(`Unexpected collection: ${name}`)
    }),
  },
}))

function wrapper({ children }: { children: ReactNode }) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={qc}>{children}</QueryClientProvider>
}

const member = (cmId: number, extra: Record<string, unknown> = {}) => ({
  id: `p${String(cmId)}`,
  cm_id: cmId,
  first_name: 'Sam',
  last_name: 'Johnson',
  grade: 0,
  ...extra,
})
const enrolment = (sessionName: string, sessionType: string, startDate = '2026-06-01') => ({
  status: 'enrolled',
  expand: {
    session: {
      id: `s-${sessionName}`,
      cm_id: 1,
      name: sessionName,
      session_type: sessionType,
      start_date: startDate,
    },
  },
})

beforeEach(() => {
  vi.clearAllMocks()
  mockAssignments.mockResolvedValue([])
  mockSessions.mockResolvedValue([])
})

describe('useSiblings', () => {
  it('reads every household member — no grade filter (it hid 236 family-camp preschoolers)', async () => {
    mockPersons.mockResolvedValue([])
    renderHook(() => useSiblings(555, 3000001, 2026), { wrapper })
    await waitFor(() => expect(mockPersons).toHaveBeenCalled())
    const filter = String(mockPersons.mock.calls[0]?.[0]?.filter ?? '')
    expect(filter).toContain('household_id = 555')
    expect(filter).not.toContain('grade')
  })

  it("a child's enrollment check is kid programs only, enrolled only", async () => {
    mockPersons.mockResolvedValue([member(3000002, { grade: 0 })])
    mockAttendees.mockResolvedValue([enrolment('Family Camp 1', 'family')])
    const { result } = renderHook(() => useSiblings(555, 3000001, 2026, 'child'), { wrapper })
    await waitFor(() => expect(result.current.siblings).toHaveLength(1))
    const filter = String(mockAttendees.mock.calls[0]?.[0]?.filter ?? '')
    expect(filter).toContain('status_id = 2')
    expect(filter).toContain('retired_at = ""') // NG-02: a retired row reads as deleted
    expect(filter).toContain('session.cancelled_at = ""')
    expect(filter).toContain('session.session_type = "family"')
    expect(filter).toContain('session.session_type = "tli"')
    expect(filter).not.toContain('"adult"')
  })

  it("an adult's enrollment check includes adult programs", async () => {
    mockPersons.mockResolvedValue([member(3000002, { grade: 0 })])
    mockAttendees.mockResolvedValue([enrolment("Men's Weekend", 'adult')])
    const { result } = renderHook(() => useSiblings(555, 3000001, 2026, 'adult'), { wrapper })
    await waitFor(() => expect(result.current.siblings).toHaveLength(1))
    expect(String(mockAttendees.mock.calls[0]?.[0]?.filter ?? '')).toContain(
      'session.session_type = "adult"'
    )
  })

  it('drops a member with no qualifying enrollment', async () => {
    mockPersons.mockResolvedValue([member(3000002)])
    mockAttendees.mockResolvedValue([])
    const { result } = renderHook(() => useSiblings(555, 3000001, 2026, 'child'), { wrapper })
    await waitFor(() => expect(mockAttendees).toHaveBeenCalled())
    expect(result.current.siblings).toEqual([])
  })

  it('lists every program a member is in', async () => {
    mockPersons.mockResolvedValue([member(3000002, { grade: 4 })])
    mockAttendees.mockResolvedValue([
      enrolment('Session 2a', 'embedded'),
      enrolment('Family Camp 1', 'family'),
    ])
    const { result } = renderHook(() => useSiblings(555, 3000001, 2026, 'child'), { wrapper })
    await waitFor(() => expect(result.current.siblings).toHaveLength(1))
    expect(result.current.siblings[0]?.additionalSessions).toHaveLength(1)
  })

  // Owner, 2026-12-23 (#2790): decided on the record's parent_id, never from the words in the cabin's name.
  describe('an all-gender cabin reads as its parent session', () => {
    const CABIN = 'All-Gender Cabin-Session 2 (7th & 8th grades)'
    const cabin = {
      status: 'enrolled',
      expand: {
        session: {
          id: 's-ag',
          cm_id: 1000201,
          parent_id: 1000200,
          name: CABIN,
          session_type: 'ag',
          start_date: '2026-06-01',
        },
      },
    }
    const read = async () => {
      mockPersons.mockResolvedValue([member(3000002, { grade: 7 })])
      const { result } = renderHook(() => useSiblings(555, 3000001, 2026, 'child'), { wrapper })
      await waitFor(() => expect(result.current.siblings).toHaveLength(1))
      return result.current.siblings[0]
    }

    it('as the first session, with the cabin still looked up on its own session', async () => {
      mockAttendees.mockResolvedValue([cabin])
      mockSessions.mockResolvedValue([{ year: 2026, cm_id: 1000200, name: 'Second Session' }])
      mockAssignments.mockResolvedValue([{ expand: { bunk: { name: 'AG-7' } } }])
      const sibling = await read()
      expect(sibling?.session?.name).toBe('Second Session')
      expect(sibling?.bunkName).toBe('AG-7')
      expect(String(mockAssignments.mock.calls[0]?.[0]?.filter)).toContain('session = "s-ag"')
    })

    it('as a second session too', async () => {
      mockAttendees.mockResolvedValue([enrolment('Session 1', 'main', '2026-05-01'), cabin])
      mockSessions.mockResolvedValue([{ year: 2026, cm_id: 1000200, name: 'Second Session' }])
      expect((await read())?.additionalSessions?.map((s) => s.name)).toEqual(['Second Session'])
    })

    it('keeps its own name when the parent cannot be read, and asks nothing for a member with no cabin', async () => {
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
      mockAttendees.mockResolvedValue([cabin])
      mockSessions.mockRejectedValue(new Error('down'))
      expect((await read())?.session?.name).toBe(CABIN)
      error.mockRestore()

      mockSessions.mockClear()
      mockAttendees.mockResolvedValue([enrolment('Session 1', 'main')])
      await read()
      expect(mockSessions).not.toHaveBeenCalled()
    })
  })

  // Owner ruling 2026-09-24: a past year's sibling age is read at the
  // member's earliest SUMMER-camp session start that year (owner decision on
  // the PR #2818 review) — an earlier spring family weekend does not count
  // while there is a summer session; with none, any enrolled start does.
  it("carries the member's earliest summer-camp session start", async () => {
    mockPersons.mockResolvedValue([member(3000002, { grade: 4 })])
    mockAttendees.mockResolvedValue([
      enrolment('Session 2', 'main', '2025-07-06 07:00:00.000Z'),
      enrolment('Family Camp 1', 'family', '2025-05-23 07:00:00.000Z'),
    ])
    const { result } = renderHook(() => useSiblings(555, 3000001, 2025, 'child'), { wrapper })
    await waitFor(() => expect(result.current.siblings).toHaveLength(1))
    expect(result.current.siblings[0]?.session?.name).toBe('Session 2')
    expect(result.current.siblings[0]?.earliestSessionStart).toBe('2025-07-06 07:00:00.000Z')
  })

  it('falls back to the earliest enrolled start with no summer session', async () => {
    mockPersons.mockResolvedValue([member(3000002, { grade: 0 })])
    mockAttendees.mockResolvedValue([
      enrolment('Family Camp 2', 'family', '2025-08-15 07:00:00.000Z'),
      enrolment('Family Camp 1', 'family', '2025-05-23 07:00:00.000Z'),
    ])
    const { result } = renderHook(() => useSiblings(555, 3000001, 2025, 'child'), { wrapper })
    await waitFor(() => expect(result.current.siblings).toHaveLength(1))
    expect(result.current.siblings[0]?.earliestSessionStart).toBe('2025-05-23 07:00:00.000Z')
  })

  it("never shows a family-camp member's day group as a cabin — no bunk lookup for family camp", async () => {
    mockPersons.mockResolvedValue([member(3000002, { grade: 0 })])
    mockAttendees.mockResolvedValue([enrolment('Family Camp 1', 'family')])
    mockAssignments.mockResolvedValue([{ expand: { bunk: { name: 'Day Group B' } } }])
    const { result } = renderHook(() => useSiblings(555, 3000001, 2026, 'child'), { wrapper })
    await waitFor(() => expect(result.current.siblings).toHaveLength(1))
    expect(result.current.siblings[0]?.bunkName).toBeNull()
    expect(mockAssignments).not.toHaveBeenCalled()
  })

  it('no bunk lookup when the primary program is an adult program', async () => {
    mockPersons.mockResolvedValue([member(3000002, { grade: 0 })])
    mockAttendees.mockResolvedValue([enrolment("Women's Weekend", 'adult')])
    mockAssignments.mockResolvedValue([{ expand: { bunk: { name: 'Day Group B' } } }])
    const { result } = renderHook(() => useSiblings(555, 3000001, 2026, 'adult'), { wrapper })
    await waitFor(() => expect(result.current.siblings).toHaveLength(1))
    expect(result.current.siblings[0]?.bunkName).toBeNull()
    expect(mockAssignments).not.toHaveBeenCalled()
  })

  // kindred#3213: an Adult Reg (family_adult) guest has no cabin until their
  // attribution is built with the 2027 Family Camp lodging work.
  it('no bunk lookup when the primary program is an Adult Reg session', async () => {
    mockPersons.mockResolvedValue([member(3000002, { grade: 0 })])
    mockAttendees.mockResolvedValue([enrolment('Adult Reg: Family Camp 1', 'family_adult')])
    mockAssignments.mockResolvedValue([{ expand: { bunk: { name: 'Day Group B' } } }])
    const { result } = renderHook(() => useSiblings(555, 3000001, 2026, 'adult'), { wrapper })
    await waitFor(() => expect(result.current.siblings).toHaveLength(1))
    expect(result.current.siblings[0]?.bunkName).toBeNull()
    expect(mockAssignments).not.toHaveBeenCalled()
  })

  // Owner ruling 2026-09-22 (late, Q9): a teen program's CampMinder "bunk" is
  // a program group ("SCIT A", "TLI") and a Quest's is a trip name — never a
  // cabin. Both sibling surfaces (the record's SiblingsPanel and the board
  // modal's sibling rows) read this hook, so neither may show one.
  it.each([
    ['TLI', 'tli', 'TLI'],
    ['SCIT', 'scit', 'SCIT A'],
    ['Quest', 'quest', 'Trip Name'],
  ])(
    'no bunk lookup when the primary program is %s — its bunk is not a cabin',
    async (name, sessionType, groupName) => {
      mockPersons.mockResolvedValue([member(3000002, { grade: 11 })])
      mockAttendees.mockResolvedValue([enrolment(name, sessionType)])
      mockAssignments.mockResolvedValue([{ expand: { bunk: { name: groupName } } }])
      const { result } = renderHook(() => useSiblings(555, 3000001, 2026, 'child'), { wrapper })
      await waitFor(() => expect(result.current.siblings).toHaveLength(1))
      expect(result.current.siblings[0]?.bunkName).toBeNull()
      expect(mockAssignments).not.toHaveBeenCalled()
    }
  )

  it('still looks up the cabin for a summer primary program', async () => {
    mockPersons.mockResolvedValue([member(3000002, { grade: 4 })])
    mockAttendees.mockResolvedValue([enrolment('Session 2', 'main')])
    mockAssignments.mockResolvedValue([{ expand: { bunk: { name: 'B-3' } } }])
    const { result } = renderHook(() => useSiblings(555, 3000001, 2026, 'child'), { wrapper })
    await waitFor(() => expect(result.current.siblings).toHaveLength(1))
    expect(result.current.siblings[0]?.bunkName).toBe('B-3')
  })

  // Shown as "No siblings found", a failed read is a wrong answer.
  it.each([
    ['the household', mockPersons],
    ["a member's enrollment", mockAttendees],
    ["a member's cabin", mockAssignments],
  ])('reports a failed read of %s', async (_what, read) => {
    mockPersons.mockResolvedValue([member(3000002)])
    mockAttendees.mockResolvedValue([enrolment('Session 2', 'main')])
    read.mockRejectedValue(new Error('read timed out'))
    const { result } = renderHook(() => useSiblings(555, 3000001, 2026, 'child'), { wrapper })
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(result.current.error?.message).toBe('read timed out')
  })

  it('keeps the list, with no error, when only a later refresh fails', async () => {
    mockPersons.mockResolvedValue([member(3000002)])
    mockAttendees.mockResolvedValue([enrolment('Session 2', 'main')])
    const { result } = renderHook(() => useSiblings(555, 3000001, 2026, 'child'), { wrapper })
    await waitFor(() => expect(result.current.siblings).toHaveLength(1))
    mockPersons.mockRejectedValue(new Error('read timed out'))
    await act(() => result.current.refetch())
    expect(mockPersons).toHaveBeenCalledTimes(2)
    expect(result.current.siblings).toHaveLength(1)
    expect(result.current.error).toBeNull()
  })

  describe('primary program among non-summer types is deterministic', () => {
    const rows = () => [
      enrolment('TLI', 'tli', '2026-07-10'),
      enrolment('Family Camp 2', 'family', '2026-08-20'),
      enrolment('Family Camp 1', 'family', '2026-05-15'),
    ]
    it.each([
      ['as returned', (r: ReturnType<typeof rows>) => r],
      ['reversed', (r: ReturnType<typeof rows>) => [...r].reverse()],
      ['rotated', (r: ReturnType<typeof rows>) => [...r.slice(1), ...r.slice(0, 1)]],
    ])('earliest start date wins (%s)', async (_label, order) => {
      mockPersons.mockResolvedValue([member(3000002, { grade: 0 })])
      mockAttendees.mockResolvedValue(order(rows()))
      const { result } = renderHook(() => useSiblings(555, 3000001, 2026, 'child'), { wrapper })
      await waitFor(() => expect(result.current.siblings).toHaveLength(1))
      expect(result.current.siblings[0]?.session?.name).toBe('Family Camp 1')
      expect(result.current.siblings[0]?.additionalSessions?.map((s) => s.name)).toEqual([
        'TLI',
        'Family Camp 2',
      ])
    })

    it.each([
      ['as returned', false],
      ['reversed', true],
    ])('same start date breaks by name (%s)', async (_label, reverse) => {
      const same = [
        enrolment('Family Camp B', 'family', '2026-05-15'),
        enrolment('Family Camp A', 'family', '2026-05-15'),
      ]
      mockPersons.mockResolvedValue([member(3000002, { grade: 0 })])
      mockAttendees.mockResolvedValue(reverse ? [...same].reverse() : same)
      const { result } = renderHook(() => useSiblings(555, 3000001, 2026, 'child'), { wrapper })
      await waitFor(() => expect(result.current.siblings).toHaveLength(1))
      expect(result.current.siblings[0]?.session?.name).toBe('Family Camp A')
    })

    it('a summer program still outranks an earlier non-summer one', async () => {
      mockPersons.mockResolvedValue([member(3000002, { grade: 4 })])
      mockAttendees.mockResolvedValue([
        enrolment('Family Camp 1', 'family', '2026-05-15'),
        enrolment('Session 3', 'main', '2026-07-20'),
      ])
      const { result } = renderHook(() => useSiblings(555, 3000001, 2026, 'child'), { wrapper })
      await waitFor(() => expect(result.current.siblings).toHaveLength(1))
      expect(result.current.siblings[0]?.session?.name).toBe('Session 3')
    })
  })
})
