/**
 * Geographic, Waitlist and Cancellations with Compare on, where camp cancelled a session in one of the two years
 * (owner, Jan 1, 2027): the page says both years leave it out, and so does every file made from it.
 */
import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useComparisonCancellationData } from '../../../hooks/useComparisonCancellationData'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useComparisonWaitlistData } from '../../../hooks/useComparisonWaitlistData'
import { useDrilldown } from '../../../hooks/useDrilldown'
import { nothingCancelled } from '../../../test/nothingCancelled'
import { downloadCsv } from '../../../utils/csvExport'
import CancellationAnalysis from './CancellationAnalysis'
import GeoAnalysis from './GeoAnalysis'
import WaitlistAnalysis from './WaitlistAnalysis'

vi.mock('../../../hooks/useComparisonCancellationData', () => ({
  useComparisonCancellationData: vi.fn(),
}))
vi.mock('../../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: vi.fn(),
}))
vi.mock('../../../hooks/useComparisonWaitlistData', () => ({ useComparisonWaitlistData: vi.fn() }))
vi.mock('../../../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../../../test/lineageFixtures')
  return { useSessionLineages: () => loadedLineages() }
})
vi.mock('../../../hooks/useGeoOverrideCoords', () => ({
  useGeoOverrideCoords: () => ({ data: {} }),
}))
vi.mock('../../../hooks/usePickedParts', () => ({ usePickedParts: () => null }))
vi.mock('../../../hooks/useAddedIn', () => ({ useAddedIn: () => [] }))
vi.mock('../../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
vi.mock('../../../hooks/useDrilldown', () => ({
  useDrilldown: vi.fn(() => ({ setFilter: vi.fn(), drilldownModal: null })),
}))
vi.mock('../../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    selectedSessionCmId: null,
    sessions: [],
    activeSessionTypes: ['main', 'embedded', 'ag'],
    compareYear: 2025,
    isComparing: true,
    durationParam: undefined,
    filterOptions: {},
  }),
}))
vi.mock('../../../utils/csvExport', async (original) => ({
  ...(await original<typeof import('../../../utils/csvExport')>()),
  downloadCsv: vi.fn(),
}))

const bySession = (count: number, year: number) => [
  {
    session_cm_id: year * 10,
    session_name: 'Session 2',
    session_type: 'main',
    count,
    enrolled_in: [],
    waitlisted: count,
    cancelled: count,
  },
]
const answer = (year: number, total: number) => ({
  year,
  prior_basis: 'final',
  total_enrolled: total,
  total_waitlisted: total,
  total_cancelled: total,
  by_city: [{ city: 'Riverside, CA', count: total, percentage: 100 }],
  by_school: [],
  by_synagogue: [],
  by_gender: [{ gender: 'F', count: total, percentage: 100 }],
  by_grade: [{ grade: 5, count: total, percentage: 100 }],
  by_session: bySession(total, year),
  by_status_reason: [],
  by_reason: [],
})
const query = (data: object) => ({
  data,
  isLoading: false,
  error: null,
  isPlaceholderData: false,
  isFetched: true,
  refetch: vi.fn(),
})
const both = {
  primary: query(answer(2026, 40)),
  comparison: query(answer(2025, 30)),
  isComparing: true,
  notCompared: {
    ...nothingCancelled.data,
    this_year: [{ cm_id: 1001, name: 'Taste of Camp', session_type: 'embedded', campers: null }],
  },
  whole: answer(2026, 52),
}

describe.each([
  ['Geographic', GeoAnalysis, useComparisonRegistrationData, '52 campers'],
  ['Waitlist', WaitlistAnalysis, useComparisonWaitlistData, '52 campers waitlisted'],
  ['Cancellations', CancellationAnalysis, useComparisonCancellationData, '52 campers cancelled'],
] as const)('%s beside a year with a cancelled session', (_page, Page, hook, total) => {
  const NOTE = `Not compared: Taste of Camp was cancelled in 2025, so both years leave it out here. With it, 2026 has ${total}.`

  it('says both years leave it out, in the files too, and its lists do the same', () => {
    vi.mocked(hook as typeof useComparisonRegistrationData).mockReturnValue(
      both as unknown as ReturnType<typeof useComparisonRegistrationData>
    )
    const { container } = render(<Page />)
    expect(container).toHaveTextContent(NOTE)
    expect(vi.mocked(useDrilldown).mock.lastCall?.[0]).toMatchObject({ year: 2026, beside: 2025 })
    fireEvent.click(screen.getAllByRole('button', { name: /CSV/ })[0]!)
    expect(vi.mocked(downloadCsv).mock.lastCall![0].split('\n').at(-1)).toBe(`"${NOTE}"`)
  })
})
