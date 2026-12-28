/**
 * The compared season: it is off while it equals the season on screen, and with it on the context lists the
 * sessions each season ran in the page's scope, so a session with nobody in one season still has its match.
 */
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { MetricsSessionProvider } from './MetricsSessionContext'
import { CurrentYearContext, type CurrentYearContextType } from '../hooks/useCurrentYear'
import { useMetricsSession } from '../hooks/useMetricsSession'

interface ListState {
  data: unknown[] | undefined
  isPlaceholderData?: boolean
  error?: Error
  refetch?: () => void
}
const lists = vi.hoisted((): { byYear: Record<number, unknown> } => ({ byYear: {} }))
vi.mock('../hooks/useMetricsSessions', () => ({
  useMetricsSessions: (year: number) => lists.byYear[year] ?? { data: undefined },
}))
vi.mock('../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../test/lineageFixtures')
  const lineages = loadedLineages()
  return { useSessionLineages: () => lineages }
})

const session = (cm_id: number, session_type: string, days = 14, retired_at = '') => ({
  cm_id,
  name: `Session ${String(cm_id)}`,
  session_type,
  start_date: '2026-06-01',
  end_date: `2026-06-${String(days).padStart(2, '0')}`,
  retired_at,
})
const setList = (year: number, state: ListState) => (lists.byYear[year] = state)

let season = 2027
const open = (search: string) => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[`/analytics/registration${search}`]}>
      <CurrentYearContext
        value={
          { currentYear: season, setCurrentYear: vi.fn() } as unknown as CurrentYearContextType
        }
      >
        <MetricsSessionProvider>{children}</MetricsSessionProvider>
      </CurrentYearContext>
    </MemoryRouter>
  )
  return renderHook(() => useMetricsSession(), { wrapper })
}
const ids = (rows: ReadonlyArray<{ cm_id: number }> | undefined) => rows?.map((r) => r.cm_id)

beforeEach(() => {
  season = 2027
  lists.byYear = {}
  setList(2027, {
    data: [
      session(1, 'main'),
      session(2, 'embedded', 7),
      session(3, 'quest'),
      session(4, 'scit'),
      session(5, 'main', 14, '2026-12-01'),
    ],
  })
  setList(2026, { data: [session(1, 'main'), session(4, 'scit'), session(6, 'main', 21)] })
})

describe('the compared season is the season on screen', () => {
  it('reads as no comparison, and going back to the first season brings it back', () => {
    const view = open('?compare=2026')
    expect(view.result.current.compareYear).toBe(2026)
    expect(view.result.current.isComparing).toBe(true)

    season = 2026
    view.rerender()
    expect(view.result.current.compareYear).toBeNull()
    expect(view.result.current.isComparing).toBe(false)

    season = 2027
    view.rerender()
    expect(view.result.current.compareYear).toBe(2026)
  })
})

describe('sessionsRun: the sessions each season ran in the scope on screen', () => {
  it('holds the types on screen and leaves out a session CampMinder no longer has', () => {
    const { sessionsRun } = open('?compare=2026').result.current
    expect(ids(sessionsRun?.current)).toEqual([1, 2])
    expect(ids(sessionsRun?.prior)).toEqual([1, 6])
    expect(sessionsRun?.byLength).toBe(false)
  })

  it('follows a picked length in both seasons', () => {
    const { sessionsRun } = open('?compare=2026&duration=2-week').result.current
    expect(ids(sessionsRun?.current)).toEqual([1])
    expect(ids(sessionsRun?.prior)).toEqual([1])
    expect(sessionsRun?.byLength).toBe(true)
  })

  it('holds the picked session alone this season', () => {
    const { sessionsRun } = open('?compare=2026&session=2').result.current
    expect(ids(sessionsRun?.current)).toEqual([2])
    expect(ids(sessionsRun?.prior)).toEqual([1, 6])
  })

  it('is empty-handed with no comparison, and waits for nothing', () => {
    const context = open('').result.current
    expect(context.sessionsRun).toBeUndefined()
    expect(context.sessionsRunLoading).toBe(false)
    expect(context.sessionsRunError).toBeNull()
  })

  it('is loading until the compared season has its list, then not', () => {
    setList(2026, { data: undefined })
    expect(open('?compare=2026').result.current.sessionsRunLoading).toBe(true)
    setList(2026, { data: [session(1, 'main')] })
    expect(open('?compare=2026').result.current.sessionsRunLoading).toBe(false)
  })

  it('says when a list failed, and asks for that one again', () => {
    const error = new Error('no list')
    const failed = vi.fn()
    const fine = vi.fn()
    setList(2027, { data: [session(1, 'main')], refetch: fine })
    setList(2026, { data: undefined, error, refetch: failed })
    const context = open('?compare=2026').result.current
    expect(context.sessionsRunError).toBe(error)
    expect(context.sessionsRunLoading).toBe(false)
    context.retrySessionsRun()
    expect(failed).toHaveBeenCalledOnce()
    expect(fine).not.toHaveBeenCalled()
  })

  it('keeps a list it has when a later refresh of it fails', () => {
    setList(2026, { data: [session(1, 'main')], error: new Error('no list') })
    const context = open('?compare=2026').result.current
    expect(ids(context.sessionsRun?.prior)).toEqual([1])
    expect(context.sessionsRunError).toBeNull()
  })

  it.each([2027, 2026])("waits while %i's list is still the season before it", (year) => {
    setList(year, { data: [session(1, 'main')], isPlaceholderData: true })
    const context = open('?compare=2026').result.current
    expect(context.sessionsRun).toBeUndefined()
    expect(context.sessionsRunLoading).toBe(true)
  })
})
