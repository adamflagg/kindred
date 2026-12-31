/** A picked session the season on screen did not run is said, never quietly dropped (#3513). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { describe, expect, it, vi } from 'vitest'
import { picked } from '../../test/pickedContext'
import type { MetricsSession } from '../../hooks/useMetricsSessions'
import { queryKeys } from '../../utils/queryKeys'
import { LengthNotRunLine, NotRunLine } from './NotRunLine'

const context = vi.hoisted(() => ({
  search: '',
  notRun: [] as number[],
  compareYear: 2025 as number | null,
}))
vi.mock('../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({
    ...picked(context.search),
    notRun: context.notRun,
    compareYear: context.compareYear,
  }),
}))

// 2026 ran a 2-week and a 2.5-week camp session, 2025 a 2-week one and a 2.5-week teen program
const ran = (session_type: string, days: number) => ({
  session_type,
  start_date: '2026-07-01',
  end_date: `2026-07-${String(days).padStart(2, '0')}`,
})
const RAN: Record<number, unknown[]> = {
  2026: [ran('main', 14), ran('main', 18)],
  2025: [ran('main', 14), ran('scit', 18)],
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

describe('LengthNotRunLine', () => {
  const at = (path: string, search: string, compareYear: number | null = 2025) => {
    Object.assign(context, { search, compareYear })
    return render(
      <MemoryRouter initialEntries={[path]}>
        <LengthNotRunLine />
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
})
