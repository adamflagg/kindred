/** Several sessions, groups or lengths picked at once (#3513): what the address holds and what the pages read. */
import type { ReactNode } from 'react'
import { act, renderHook, waitFor } from '@testing-library/react'
import { MemoryRouter, useLocation } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { MetricsSessionProvider } from './MetricsSessionContext'
import { CurrentYearContext, type CurrentYearContextType } from '../hooks/useCurrentYear'
import { useMetricsSession } from '../hooks/useMetricsSession'
import { useCsvFilename } from '../hooks/useCsvFilename'
import { lineageMap, loadedLineages } from '../test/lineageFixtures'

const state = vi.hoisted((): { byYear: Record<number, unknown>; lineages: unknown } => ({
  byYear: {},
  lineages: null,
}))
vi.mock('../hooks/useMetricsSessions', () => ({
  useMetricsSessions: (year: number) => state.byYear[year] ?? { data: undefined },
}))
vi.mock('../hooks/useSessionLineages', () => ({ useSessionLineages: () => state.lineages }))

const session = (cm_id: number, name: string, session_type: string, days = 14) => ({
  cm_id,
  name,
  session_type,
  start_date: '2027-06-01',
  end_date: `2027-06-${String(days).padStart(2, '0')}`,
  retired_at: '',
})
const YEARS: Record<number, unknown[]> = {
  2027: [
    session(1002, 'Session 2', 'main'),
    session(1003, 'Session 3', 'main', 21),
    session(1004, 'Session 4', 'main', 17),
    session(1101, 'River Quest', 'quest'),
    session(1102, 'Ridge Quest', 'quest'),
    session(1201, 'SCIT', 'scit', 27),
    session(1202, 'TLI', 'tli', 24),
  ],
  2026: [
    session(902, 'Session 2', 'main', 21),
    session(903, 'Session 3', 'main', 21),
    session(912, 'Session 2a', 'embedded', 7),
    session(1101, 'River Quest', 'quest'),
    session(901, 'SCIT', 'scit', 27),
  ],
}

let year = 2027
function open(search: string, path = '/analytics/registration') {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={[`${path}${search}`]}>
      <CurrentYearContext
        value={{ currentYear: year, setCurrentYear: vi.fn() } as unknown as CurrentYearContextType}
      >
        <MetricsSessionProvider>{children}</MetricsSessionProvider>
      </CurrentYearContext>
    </MemoryRouter>
  )
  const { result } = renderHook(
    () => ({ ...useMetricsSession(), at: useLocation(), file: useCsvFilename() }),
    { wrapper }
  )
  return {
    now: () => result.current,
    search: () => decodeURIComponent(result.current.at.search),
  }
}

beforeEach(() => {
  year = 2027
  state.byYear = {
    2027: { data: YEARS[2027] },
    2026: { data: YEARS[2026] },
  }
  state.lineages = loadedLineages(
    lineageMap([
      { year: 2026, cm_id: 902, key: 'L:2' },
      { year: 2027, cm_id: 1002, key: 'L:2' },
      { year: 2026, cm_id: 903, key: 'L:3' },
      { year: 2027, cm_id: 1003, key: 'L:3' },
      { year: 2027, cm_id: 1004, key: 'L:4' },
      { year: 2026, cm_id: 901, key: 'L:s', type: 'scit' },
      { year: 2027, cm_id: 1201, key: 'L:s', type: 'scit' },
      { year: 2026, cm_id: 1101, key: 'L:r', type: 'quest' },
      { year: 2027, cm_id: 1101, key: 'L:r', type: 'quest' },
    ])
  )
})

describe('a mix in the address', () => {
  it('sends the sessions with the whole kinds beside them, and is no single pick', () => {
    const { now } = open('?session=quests,1004,1002')
    expect(now().filterOptions).toEqual({
      sessionTypes: 'main,embedded,ag,quest',
      sessionCmId: [1002, 1004, 'quest'],
    })
    expect(now().pickedSessions).toEqual([1002, 1004, 'quest'])
    expect(now().selectedSessionCmId).toBeNull()
    expect(now().selectedSession).toBeUndefined()
    expect(now().viewMode).toBeNull()
    expect(now().several).toEqual({
      names: ['Session 2', 'Session 4', 'Quests'],
      left: 'other sessions not counted',
    })
  })

  it('sends whole groups by their types, and says what they leave out', () => {
    const { now } = open('?session=camp,quests')
    expect(now().filterOptions).toEqual({ sessionTypes: 'main,embedded,ag,quest' })
    expect(now().pickedSessions).toBeNull()
    expect(now().viewMode).toBeNull()
    expect(now().several).toEqual({ names: ['At Camp', 'Quests'], left: 'Teens not counted' })
  })

  it('sends several lengths, for At Camp', () => {
    const { now } = open('?duration=3-week,2-week')
    expect(now().filterOptions).toEqual({
      sessionTypes: 'main,embedded,ag',
      duration: ['2-week', '3-week'],
    })
    expect(now().selectedDuration).toBeNull()
    expect(now().pickedLengths).toEqual(['2-week', '3-week'])
    expect(now().several?.names).toEqual(['2 Week', '3 Week'])
  })

  it('is one pick when one value is in the address', () => {
    for (const [search, view] of [
      ['', 'sessions'],
      ['?view=all', 'all'],
      ['?view=quests', 'quests'],
      ['?view=teens', 'teens'],
      ['?session=1002', 'sessions'],
      ['?duration=2-week', 'sessions'],
      ['?teen=scit', 'sessions'],
    ] as const) {
      const { now } = open(search)
      expect(now().several, search).toBeNull()
      expect(now().viewMode, search).toBe(view)
    }
    expect(open('?session=1002').now().pickedSessions).toBe(1002)
    expect(open('?duration=2-week').now().filterOptions.duration).toBe('2-week')
  })

  it('reads a teen session in a mix as its program', () => {
    const { now } = open('?session=1002,1201')
    expect(now().filterOptions).toEqual({
      sessionTypes: 'main,embedded,ag,quest,scit',
      sessionCmId: [1002, 'scit'],
    })
  })

  it('writes what is picked over what was, and keeps the other settings', () => {
    const { now, search } = open('?year=2027&view=quests&compare=2026')
    act(() => now().setPick({ groups: ['tli'], sessions: [1004, 1002], lengths: [] }))
    expect(search()).toBe('?year=2027&compare=2026&session=tli,1002,1004')
  })
})

describe('the sessions each season ran, for a mix', () => {
  const ids = (rows: ReadonlyArray<{ cm_id: number }> | undefined) => rows?.map((r) => r.cm_id)

  it('holds the picked sessions and the whole kinds this season', () => {
    const { now } = open('?session=quests,1002&compare=2026')
    expect(ids(now().sessionsRun?.current)).toEqual([1002, 1101, 1102])
  })

  it('holds the sessions of each picked length in both seasons', () => {
    const { now } = open('?duration=2-week,3-week&compare=2026')
    expect(ids(now().sessionsRun?.current)).toEqual([1002, 1003])
    expect(ids(now().sessionsRun?.prior)).toEqual([902, 903])
    expect(now().sessionsRun?.byLength).toBe(true)
  })
})

describe('a mix from another season', () => {
  it('finds each session in the season on screen', async () => {
    const { search, now } = open('?session=903,902,quests&compare=2026')
    await waitFor(() => expect(search()).toBe('?compare=2026&session=quests,1002,1003'))
    expect(now().notRun).toEqual([])
  })

  it('says which one did not run there', async () => {
    year = 2026
    const { search, now } = open('?session=1002,1004')
    await waitFor(() => expect(search()).toBe('?session=902'))
    expect(now().notRun).toEqual([1004])
  })

  it('still says it once another setting of the page changes, until a new pick', async () => {
    year = 2026
    const { now } = open('?session=1002,1004')
    await waitFor(() => expect(now().notRun).toEqual([1004]))
    act(() => now().setCompareYear(2025))
    act(() => now().setIncludeTeenPipeline(true))
    expect(now().notRun).toEqual([1004])
    act(() => now().setPick({ groups: ['quests'], sessions: [], lengths: [] }))
    expect(now().notRun).toEqual([])
  })

  it('goes back to what the rest of the address says when none ran', async () => {
    year = 2026
    const { search, now } = open('?session=1004&view=quests')
    await waitFor(() => expect(search()).toBe('?view=quests'))
    expect(now().viewMode).toBe('quests')
    expect(now().notRun).toEqual([1004])
  })
})

describe('a downloaded file', () => {
  const nameOf = (search: string, path?: string) =>
    open(search, path)
      .now()
      .file(2027, 'Session Details')
      .replace(/-\d{4}-\d\d-\d\d\.csv$/, '')

  it('says what was picked', () => {
    expect(nameOf('')).toBe('2027-session-details-at-camp')
    expect(nameOf('?session=1002')).toBe('2027-session-details-session-2')
    expect(nameOf('?session=quests,1004,1002')).toBe(
      '2027-session-details-session-2-session-4-quests'
    )
    expect(nameOf('?duration=2-week,3-week')).toBe('2027-session-details-at-camp-2-week-3-week')
  })

  it('names four at most, then says how many more', () => {
    expect(nameOf('?session=1002,1003,1101,scit,tli')).toBe(
      '2027-session-details-session-2-session-3-river-quest-teens'
    )
    expect(nameOf('?session=1002,1003,1004,1101,scit')).toBe(
      '2027-session-details-session-2-session-3-session-4-and-2-more'
    )
  })

  it('says nothing where the page reads every cabin', () => {
    expect(nameOf('?session=1002', '/analytics/retention/bunks')).toBe('2027-session-details')
  })
})
