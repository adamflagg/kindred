/** Every Analytics read asks for all that is picked (#3513), and for one pick exactly as before. */
/* eslint-disable react-hooks/rules-of-hooks -- each read is called inside renderHook */
import { renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { createWrapper } from '../test/testUtils'
import type { OneOrMore, PickedSessions } from '../utils/analyticsPick'
import { useDay1 } from './useDay1'
import { useDrilldownAttendees } from './useDrilldownAttendees'
import { useForecast } from './useForecast'
import {
  metricsFilter,
  useCancellationMetrics,
  useHistoricalTrends,
  useRegistrationMetrics,
  useRetentionMetrics,
  useWaitlistMetrics,
} from './useMetrics'
import { useRetentionTrends } from './useRetentionTrends'
import { useSessionAvailability } from './useSessionAvailability'
import { useTodayRecent, useTodaySessions } from './useToday'
import { useVelocity } from './useVelocity'

const fetchWithAuth = vi.fn()
vi.mock('./useApiWithAuth', () => ({
  useApiWithAuth: () => ({ fetchWithAuth, isAuthLoading: false }),
}))
vi.mock('./useMetricsSession', () => ({
  useMetricsSession: () => ({ includeTeenPipeline: false }),
}))
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ isLoading: false }) }))

interface Pick {
  sessionCmId?: PickedSessions
  duration?: OneOrMore<string>
}
const TYPES = 'main,embedded,ag,quest'
const READS: Record<string, (pick: Pick) => unknown> = {
  registration: (p) => useRegistrationMetrics(2027, metricsFilter({ sessionTypes: TYPES, ...p })),
  retention: (p) => useRetentionMetrics(2026, 2027, metricsFilter({ sessionTypes: TYPES, ...p })),
  historical: (p) => useHistoricalTrends(metricsFilter({ sessionTypes: TYPES, ...p })),
  waitlist: (p) => useWaitlistMetrics(2027, metricsFilter({ sessionTypes: TYPES, ...p })),
  cancellations: (p) => useCancellationMetrics(2027, metricsFilter({ sessionTypes: TYPES, ...p })),
  'retention-trends': (p) => useRetentionTrends(2027, metricsFilter({ sessionTypes: TYPES, ...p })),
  'today/sessions': (p) => useTodaySessions(2027, metricsFilter({ sessionTypes: TYPES, ...p })),
  'today/recent': (p) => useTodayRecent(2027, metricsFilter({ sessionTypes: TYPES, ...p })),
  day1: (p) => useDay1(2027, TYPES, p),
  forecast: (p) => useForecast(2027, { sessionTypes: TYPES, ...p }),
  velocity: (p) => useVelocity(2027, { sessionTypes: TYPES, ...p }),
  'session-availability': (p) => useSessionAvailability(2027, TYPES, p.sessionCmId, p.duration),
  drilldown: (p) =>
    useDrilldownAttendees({
      year: 2027,
      filter: { type: 'gender', value: 'F', label: 'Girls' },
      ...p,
    }),
}

async function askedFor(read: (pick: Pick) => unknown, pick: Pick): Promise<URLSearchParams> {
  renderHook(() => read(pick), { wrapper: createWrapper() })
  await waitFor(() => expect(fetchWithAuth).toHaveBeenCalled())
  return new URL(String(fetchWithAuth.mock.lastCall?.[0]), 'http://localhost').searchParams
}

describe.each(Object.entries(READS))('%s', (_name, read) => {
  beforeEach(() => {
    fetchWithAuth.mockReset()
    fetchWithAuth.mockResolvedValue({ ok: true, json: async () => ({}) })
  })

  it('asks for every session, and the kinds picked whole beside them', async () => {
    const asked = await askedFor(read, { sessionCmId: [1002, 1004, 'quest', 'scit'] })
    expect(asked.getAll('session_cm_id')).toEqual(['1002', '1004'])
    expect(asked.getAll('whole_types')).toEqual(['quest,scit'])
    expect(asked.has('duration')).toBe(false)
  })

  it('asks for every length', async () => {
    const asked = await askedFor(read, { duration: ['2-week', '3-week'] })
    expect(asked.getAll('duration')).toEqual(['2-week', '3-week'])
    expect(asked.has('session_cm_id')).toBe(false)
  })

  it('asks for one session as before', async () => {
    const asked = await askedFor(read, { sessionCmId: 1002 })
    expect(asked.getAll('session_cm_id')).toEqual(['1002'])
    expect(asked.has('whole_types')).toBe(false)
  })
})
