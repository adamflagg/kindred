/** A picked session the season on screen did not run is said, never quietly dropped (#3513). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { picked } from '../../test/pickedContext'
import type { MetricsSession } from '../../hooks/useMetricsSessions'
import { queryKeys } from '../../utils/queryKeys'
import { lineageMap, loadedLineages } from '../../test/lineageFixtures'
import { NotRunLine, PartNotRunLine } from './NotRunLine'

const context = vi.hoisted(() => ({
  search: '',
  notRun: [] as number[],
  compareYear: 2025,
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    ...picked(context.search, NOW),
    sessions: NOW,
    notRun: context.notRun,
    compareYear: context.compareYear,
  }),
}))

// Session 2 ran every season, Session 3 is new in 2026, Session 4 ran in 2024 too
vi.mock('../../hooks/useSessionLineages', () => ({
  useSessionLineages: () => loadedLineages(LINEAGES),
}))
const NOW = [902, 903, 904].map(
  (cm_id) =>
    ({ cm_id, name: `Session ${String(cm_id - 900)}`, session_type: 'main' }) as MetricsSession
)
const LINEAGES = lineageMap([
  ...[2023, 2024, 2025, 2026].map((year) => ({ year, cm_id: 902 })),
  { year: 2026, cm_id: 903 },
  ...[2024, 2026].map((year) => ({ year, cm_id: 904 })),
])

// 2026 ran a 2-week and a 2.5-week camp session, 2025 a 2-week one and a 2.5-week teen program, 2024 and 2023 a 2-week
const ran = (session_type: string, days: number) => ({
  session_type,
  start_date: '2026-07-01',
  end_date: `2026-07-${String(days).padStart(2, '0')}`,
})
const RAN: Record<number, unknown[]> = {
  2026: [ran('main', 14), ran('main', 18)],
  2025: [ran('main', 14), ran('scit', 18)],
  2024: [ran('main', 14)],
  2023: [ran('main', 14)],
}
vi.mock('../../hooks/useMetricsSessions', () => ({
  useMetricsSessions: (year: number) => ({ data: RAN[year] }),
}))

const session = (cm_id: number, name: string) =>
  ({ cm_id, name, session_type: 'main' }) as MetricsSession

function line(search: string, notRun: number[]) {
  Object.assign(context, { search, notRun })
  const client = new QueryClient()
  client.setQueryData(queryKeys.metricsSessions(2027), [
    session(1003, 'Session 3'),
    session(1004, 'Session 4'),
  ])
  return render(
    <QueryClientProvider client={client}>
      <NotRunLine />
    </QueryClientProvider>
  ).container.textContent
}

describe('NotRunLine', () => {
  it('names the session the season did not run, beside those it did', () => {
    expect(line('?session=902', [1003])).toBe(
      'Session 3 didn’t run in 2026, so it isn’t counted here.'
    )
    expect(line('?session=902', [1003, 1004])).toBe(
      'Session 3 and Session 4 didn’t run in 2026, so they aren’t counted here.'
    )
  })

  it('says what the page shows when no picked session is left', () => {
    expect(line('', [1003])).toBe('Session 3 didn’t run in 2026. This page shows At Camp.')
    expect(line('?view=quests', [1003, 1004])).toBe(
      'Session 3 and Session 4 didn’t run in 2026. This page shows Quests.'
    )
  })

  it('counts the ones it has no name for', () => {
    expect(line('?session=902', [77])).toBe(
      '1 picked session didn’t run in 2026, so it isn’t counted here.'
    )
    expect(line('?session=902', [77, 78, 1003])).toBe(
      'Session 3 and 2 other picked sessions didn’t run in 2026, so they aren’t counted here.'
    )
  })

  it('is not there when every picked session ran', () => {
    expect(line('?session=902', [])).toBe('')
  })
})

describe('PartNotRunLine', () => {
  const at = (path: string, search: string, compareYear: number | null = 2025) => {
    Object.assign(context, { search, compareYear })
    return render(
      <MemoryRouter initialEntries={[path]}>
        <PartNotRunLine />
      </MemoryRouter>
    ).container.textContent
  }
  const OVERVIEW = '/analytics/registration/overview'
  const BOTH = '?duration=2-week,2.5-week'

  it('says which of several lengths a season did not run', () => {
    expect(at(OVERVIEW, BOTH)).toBe('No camp session of 2.5 weeks in 2025.')
    expect(at('/analytics/retention', BOTH, null)).toBe('No camp session of 2.5 weeks in 2025.')
    expect(at(OVERVIEW, '?duration=2-week,3-week')).toBe(
      'No 3-week program in 2025. No 3-week program in 2026.'
    )
  })

  it('leaves it to the page with one length, with none that ran, or with no comparison', () => {
    expect(at(OVERVIEW, '?duration=2.5-week')).toBe('')
    expect(at(OVERVIEW, '?duration=1-week,3-week')).toBe('')
    expect(at(OVERVIEW, BOTH, null)).toBe('')
    expect(at(OVERVIEW, '')).toBe('')
  })

  it('leaves it to Today and Forecast, whose tables by length say it', () => {
    expect(at('/analytics/today', BOTH)).toBe('')
    expect(at('/analytics/registration/forecast', BOTH)).toBe('')
  })

  it('reads the seasons the page shows, not only last year', () => {
    const priors = (some: string) => `/analytics/trends/velocity?priors=${some}`
    expect(at(priors('2024'), BOTH)).toBe('No 2.5-week program in 2024.')
    expect(at(priors(''), BOTH)).toBe('')
    expect(at('/analytics/registration/day1', BOTH)).toBe(
      'No 2.5-week program in 2024. No camp session of 2.5 weeks in 2025.'
    )
    expect(at('/analytics/trends', BOTH)).toBe(
      'No 2.5-week program in 2023 or 2024. No camp session of 2.5 weeks in 2025.'
    )
  })

  it('never says a length did not run when a session CampMinder dropped ran it', () => {
    RAN[2024]?.push({ ...ran('main', 18), retired_at: '2026-12-01' })
    expect(at('/analytics/trends/velocity?priors=2024', BOTH)).toBe('')
    RAN[2024]?.pop()
  })

  it('names a picked session that has no match in an earlier season', () => {
    expect(at('/analytics/registration/geo', '?session=902,903')).toBe(
      'Session 3 didn’t run in 2025.'
    )
    expect(at('/analytics/registration/geo', '?session=902,903', null)).toBe('')
    expect(at('/analytics/trends', '?session=902,903,904')).toBe(
      'Session 3 didn’t run in 2023, 2024 or 2025. Session 4 didn’t run in 2023 or 2025.'
    )
    expect(at('/analytics/registration/geo', '?session=903,904')).toBe(
      'Session 3 and Session 4 didn’t run in 2025.'
    )
    expect(at('/analytics/retention', '?session=902,903')).toBe('Session 3 didn’t run in 2025.')
  })

  it('names a group picked beside it that did not run', () => {
    expect(at('/analytics/registration/geo', '?session=quests,902')).toBe(
      'Quests didn’t run in 2025.'
    )
    expect(at('/analytics/registration/geo', '?session=scit,902')).toBe('')
  })

  it('says nothing of a season the page has no Compare for', () => {
    expect(at('/analytics/registration/availability', BOTH)).toBe('')
  })

  it('leaves one session, and Today and Forecast, to their own words', () => {
    expect(at('/analytics/registration/geo', '?session=903')).toBe('')
    expect(at('/analytics/today', '?session=902,903')).toBe('')
  })
})
