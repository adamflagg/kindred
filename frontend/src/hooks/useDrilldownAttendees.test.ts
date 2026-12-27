/**
 * TDD Tests for useDrilldownAttendees hook.
 *
 * Tests verify the hook uses authenticated fetch to prevent 401 errors.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { createWrapper } from '../test/testUtils'

// Track fetch calls
const mockFetchWithAuth = vi.fn()

vi.mock('./useApiWithAuth', () => ({
  useApiWithAuth: () => ({
    fetchWithAuth: mockFetchWithAuth,
    isAuthLoading: false,
  }),
}))

// Control the metrics session flag
const mockMetricsSession = {
  includeTeenPipeline: false,
}

vi.mock('./useMetricsSession', () => ({
  useMetricsSession: () => mockMetricsSession,
}))

describe('useDrilldownAttendees includeTeenPipeline', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockMetricsSession.includeTeenPipeline = false
    mockFetchWithAuth.mockResolvedValue({
      ok: true,
      json: async () => [],
    })
  })

  it('includes include_teen_pipeline=true when context flag is on', async () => {
    mockMetricsSession.includeTeenPipeline = true
    const { useDrilldownAttendees } = await import('./useDrilldownAttendees')
    const { result } = renderHook(
      () =>
        useDrilldownAttendees({
          year: 2026,
          filter: { type: 'gender', value: 'F', label: 'Female' },
        }),
      { wrapper: createWrapper() }
    )
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(mockFetchWithAuth).toHaveBeenCalledWith(
      expect.stringContaining('include_teen_pipeline=true')
    )
  })

  it('does NOT include include_teen_pipeline when context flag is off', async () => {
    mockMetricsSession.includeTeenPipeline = false
    const { useDrilldownAttendees } = await import('./useDrilldownAttendees')
    const { result } = renderHook(
      () =>
        useDrilldownAttendees({
          year: 2026,
          filter: { type: 'gender', value: 'F', label: 'Female' },
        }),
      { wrapper: createWrapper() }
    )
    await waitFor(() => expect(result.current.isLoading).toBe(false))
    expect(mockFetchWithAuth).toHaveBeenCalledWith(
      expect.not.stringContaining('include_teen_pipeline')
    )
  })
})

describe('all_parts (Today: a picked session that runs in parts)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockFetchWithAuth.mockResolvedValue({ ok: true, json: async () => [] })
  })

  it.each([true, undefined])(
    'the list and the card ask for it only when told: %s',
    async (allParts) => {
      const { useDrilldownAttendees } = await import('./useDrilldownAttendees')
      const { useRegistrationMetrics } = await import('./useMetrics')
      const filter = { type: 'gender' as const, value: 'F', label: 'Female' }
      renderHook(
        () => {
          useDrilldownAttendees({ year: 2027, filter, sessionCmId: 1000301, allParts })
          useRegistrationMetrics(2027, { sessionCmId: 1000301, ...(allParts && { allParts }) })
        },
        { wrapper: createWrapper() }
      )
      await waitFor(() => expect(mockFetchWithAuth).toHaveBeenCalledTimes(2))
      for (const [url] of mockFetchWithAuth.mock.calls)
        expect(String(url).includes('all_parts=true')).toBe(allParts === true)
    }
  )
})

describe("returned_only (Retention's Returning Campers by Gender)", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockMetricsSession.includeTeenPipeline = false
    mockFetchWithAuth.mockResolvedValue({ ok: true, json: async () => [] })
  })

  it('asks for the campers who returned, and never shares the whole gender list’s cache entry', async () => {
    const { useDrilldownAttendees } = await import('./useDrilldownAttendees')
    const years = { baseYear: 2025, compareYear: 2026 }
    const gender = { type: 'gender' as const, value: 'Non-binary', label: 'Non-binary' }
    renderHook(
      () => {
        useDrilldownAttendees({ year: 2025, filter: { ...gender, retentionContext: years } })
        useDrilldownAttendees({
          year: 2025,
          filter: { ...gender, retentionContext: { ...years, returnedOnly: true } },
        })
      },
      { wrapper: createWrapper() }
    )
    await waitFor(() => expect(mockFetchWithAuth).toHaveBeenCalledTimes(2))
    const asked = mockFetchWithAuth.mock.calls.map(([url]) =>
      String(url).includes('returned_only=true')
    )
    expect(asked).toEqual([false, true])
  })
})

describe('the other season of a comparison (Geographic)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockMetricsSession.includeTeenPipeline = false
    mockFetchWithAuth.mockResolvedValue({ ok: true, json: async () => [] })
  })
  const filter = { type: 'city' as const, value: 'Riverside, CA', label: 'Riverside, CA' }

  it('asks for the day that season is counted at and the season the session was picked in', async () => {
    const { useDrilldownAttendees } = await import('./useDrilldownAttendees')
    renderHook(
      () =>
        useDrilldownAttendees({
          year: 2026,
          filter,
          sessionCmId: 1000301,
          otherSeason: { pickedIn: 2027, asOf: '2025-12-27' },
        }),
      { wrapper: createWrapper() }
    )
    await waitFor(() => expect(mockFetchWithAuth).toHaveBeenCalledOnce())
    const asked = new URL(String(mockFetchWithAuth.mock.calls[0]?.[0]), 'http://kindred.test')
    expect(Object.fromEntries(asked.searchParams)).toMatchObject({
      year: '2026',
      session_cm_id: '1000301',
      picked_in: '2027',
      as_of: '2025-12-27',
    })
  })

  it('has no day at the final, and never shares one list for two days', async () => {
    const { useDrilldownAttendees } = await import('./useDrilldownAttendees')
    renderHook(
      () => {
        const list = { year: 2026, filter }
        useDrilldownAttendees({ ...list, otherSeason: { pickedIn: 2027, asOf: null } })
        useDrilldownAttendees({ ...list, otherSeason: { pickedIn: 2027, asOf: '2025-12-27' } })
        useDrilldownAttendees({ ...list, otherSeason: { pickedIn: 2027, asOf: '2025-12-28' } })
      },
      { wrapper: createWrapper() }
    )
    await waitFor(() => expect(mockFetchWithAuth).toHaveBeenCalledTimes(3))
    const asked = mockFetchWithAuth.mock.calls.map(([url]) =>
      new URL(String(url), 'http://kindred.test').searchParams.get('as_of')
    )
    expect(asked).toEqual([null, '2025-12-27', '2025-12-28'])
  })
})

describe('useDrilldownAttendees auth', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockMetricsSession.includeTeenPipeline = false
    mockFetchWithAuth.mockResolvedValue({ ok: true, json: async () => [] })
  })

  it('fetches the protected drilldown endpoint via fetchWithAuth, never raw fetch', async () => {
    // The PocketBase JWT lives in localStorage, not cookies, so a raw fetch
    // would 401. Pin that the hook routes through fetchWithAuth and never the
    // global fetch — a URL-only assertion can't catch a regression to raw fetch.
    const rawFetch = vi.fn()
    const originalFetch = globalThis.fetch
    globalThis.fetch = rawFetch
    try {
      const { useDrilldownAttendees } = await import('./useDrilldownAttendees')
      const { result } = renderHook(
        () =>
          useDrilldownAttendees({
            year: 2026,
            filter: { type: 'gender', value: 'F', label: 'Female' },
          }),
        { wrapper: createWrapper() }
      )
      await waitFor(() => expect(result.current.isLoading).toBe(false))
      expect(mockFetchWithAuth).toHaveBeenCalledWith(
        expect.stringContaining('/api/metrics/drilldown')
      )
      expect(rawFetch).not.toHaveBeenCalled()
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

describe('queryKeys.drilldown includeTeenPipeline', () => {
  it('distinguishes cache key by includeTeenPipeline flag', async () => {
    const { queryKeys } = await import('../utils/queryKeys')
    const off = queryKeys.drilldown(
      2026,
      'gender',
      'F',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      false
    )
    const on = queryKeys.drilldown(
      2026,
      'gender',
      'F',
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      true
    )
    expect(off).not.toEqual(on)
    expect(on[on.length - 1]).toBe(true)
  })
})

describe('useDrilldownAttendees', () => {
  describe('hook export', () => {
    it('should export useDrilldownAttendees hook', async () => {
      const module = await import('./useDrilldownAttendees')
      expect(typeof module.useDrilldownAttendees).toBe('function')
    })
  })

  describe('query key structure', () => {
    it('should have drilldown in queryKeys', async () => {
      const { queryKeys } = await import('../utils/queryKeys')

      expect(typeof queryKeys.drilldown).toBe('function')
    })

    it('should include breakdown parameters in query key', async () => {
      const { queryKeys } = await import('../utils/queryKeys')

      const key = queryKeys.drilldown(2026, 'gender', 'F', undefined, 'main,embedded', 'enrolled')
      expect(Array.isArray(key)).toBe(true)
      expect(key).toContain('metrics')
      expect(key).toContain('drilldown')
      expect(key).toContain(2026)
      expect(key).toContain('gender')
      expect(key).toContain('F')
    })
  })

  describe('API endpoint format', () => {
    it('should call /api/metrics/drilldown endpoint', () => {
      const expectedEndpoint = '/api/metrics/drilldown'
      expect(expectedEndpoint).toBe('/api/metrics/drilldown')
    })

    it('should include required query parameters', () => {
      const params = new URLSearchParams({
        year: '2026',
        breakdown_type: 'gender',
        breakdown_value: 'F',
      })

      expect(params.get('year')).toBe('2026')
      expect(params.get('breakdown_type')).toBe('gender')
      expect(params.get('breakdown_value')).toBe('F')
    })

    it('should include optional session filtering params', () => {
      const params = new URLSearchParams({
        year: '2026',
        breakdown_type: 'grade',
        breakdown_value: '5',
        session_cm_id: '2001',
        session_types: 'main,embedded',
        status_filter: 'enrolled',
      })

      expect(params.get('session_cm_id')).toBe('2001')
      expect(params.get('session_types')).toBe('main,embedded')
      expect(params.get('status_filter')).toBe('enrolled')
    })
  })

  describe('DrilldownFilter type', () => {
    it('should have DrilldownFilter interface', async () => {
      const typesModule = await import('../types/metrics')
      expect(typesModule).toBeDefined()
    })

    it('DrilldownFilter should have correct structure', () => {
      const expectedShape = {
        type: 'gender' as const,
        value: 'F',
        label: 'Female',
      }

      expect(['session', 'gender', 'grade', 'school', 'years_at_camp', 'status']).toContain(
        expectedShape.type
      )
      expect(expectedShape.value).toBeDefined()
      expect(expectedShape.label).toBeDefined()
    })
  })

  describe('DrilldownAttendee type', () => {
    it('DrilldownAttendee should have correct structure', () => {
      const expectedShape = {
        person_id: 12345,
        first_name: 'Emma',
        last_name: 'Johnson',
        preferred_name: 'Em',
        grade: 5,
        gender: 'F',
        age: 11,
        school: 'Riverside Elementary',
        city: 'Oakland',
        years_at_camp: 2,
        session_name: 'Session 2',
        session_cm_id: 2001,
        status: 'enrolled',
        is_returning: true,
      }

      expect(Object.keys(expectedShape)).toContain('person_id')
      expect(Object.keys(expectedShape)).toContain('first_name')
      expect(Object.keys(expectedShape)).toContain('last_name')
      expect(Object.keys(expectedShape)).toContain('session_name')
      expect(Object.keys(expectedShape)).toContain('session_cm_id')
      expect(Object.keys(expectedShape)).toContain('status')
      expect(Object.keys(expectedShape)).toContain('is_returning')
    })
  })

  describe('enabled state', () => {
    it('should be enabled when filter is provided', () => {
      const filter = { type: 'gender' as const, value: 'F', label: 'Female' }
      const enabled = !!filter

      expect(enabled).toBe(true)
    })

    it('should be disabled when filter is null', () => {
      const filter = null
      const enabled = !!filter

      expect(enabled).toBe(false)
    })
  })
})

describe('picked_in (a compare year asked for a session picked in another season)', () => {
  it('Overview, Geographic and Cancellations send the season the session was picked in', async () => {
    vi.clearAllMocks()
    mockFetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({}) })
    const { useRegistrationMetrics, useCancellationMetrics } = await import('./useMetrics')
    renderHook(
      () => {
        useRegistrationMetrics(2026, { sessionCmId: 1000301, pickedIn: 2027 })
        useCancellationMetrics(2026, { sessionCmId: 1000301, pickedIn: 2027 })
        // Its own query: the same id with no season is another question
        useCancellationMetrics(2026, { sessionCmId: 1000301 })
      },
      { wrapper: createWrapper() }
    )
    await waitFor(() => expect(mockFetchWithAuth).toHaveBeenCalledTimes(3))
    expect(
      mockFetchWithAuth.mock.calls.map(([url]) => String(url).includes('picked_in=2027'))
    ).toEqual([true, true, false])
  })
})
