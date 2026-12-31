/** A picked session the season on screen did not run is said, never quietly dropped (#3513). */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { picked } from '../../test/pickedContext'
import type { MetricsSession } from '../../hooks/useMetricsSessions'
import { queryKeys } from '../../utils/queryKeys'
import { NotRunLine } from './NotRunLine'

const context = vi.hoisted(() => ({ search: '', notRun: [] as number[] }))
vi.mock('../../hooks/useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2026 }) }))
vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: () => ({ ...picked(context.search), notRun: context.notRun }),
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
