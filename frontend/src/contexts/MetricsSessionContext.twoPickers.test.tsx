/**
 * The two session pickers (Who, Length; owner 2026-12-22) ask for exactly what the one picker asked for: no number
 * moves. Every pick is driven through the real provider and the real pickers, and pinned on the URL it writes and on
 * the filter every page sends (`filterOptions`: session_types, session id, duration). The expectations are the old
 * single picker's, written out.
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, useLocation } from 'react-router'
import { describe, expect, it, vi } from 'vitest'

import { MetricsSessionProvider } from './MetricsSessionContext'
import { MetricsSessionSelector } from '../components/metrics/MetricsSessionSelector'
import { lengthScopeOf, metricsControls } from '../components/metrics/metricsControls'
import { useMetricsSession } from '../hooks/useMetricsSession'
import { CurrentYearContext, type CurrentYearContextType } from '../hooks/useCurrentYear'
import {
  AT_CAMP_TYPES,
  QUEST_SESSION_TYPES,
  SUMMER_CAMP_TYPES,
  TEEN_PROGRAM_TYPES,
} from '../utils/sessionTypePredicates'

vi.mock('../hooks/useSessionLineages', async () => {
  const { loadedLineages } = await import('../test/lineageFixtures')
  return { useSessionLineages: () => loadedLineages() }
})
const session = (
  cm_id: number,
  name: string,
  session_type: string,
  start: string,
  end: string
) => ({
  cm_id,
  name,
  session_type,
  start_date: start,
  end_date: end,
  retired_at: '',
})
vi.mock('../hooks/useMetricsSessions', () => ({
  useMetricsSessions: vi.fn(() => ({
    data: [
      session(1001, 'Session 2', 'main', '2026-06-20', '2026-07-10'), // 3 weeks
      session(1002, 'Session 3', 'main', '2026-07-12', '2026-07-25'), // 2 weeks
      session(1003, 'Session 3a', 'embedded', '2026-07-12', '2026-07-18'), // 1 week
      session(2001, 'Quest 1', 'quest', '2026-06-22', '2026-07-02'),
      session(3001, 'SCIT', 'scit', '2026-06-20', '2026-07-20'),
      session(3002, 'TLI', 'tli', '2026-06-20', '2026-07-20'),
    ],
    isLoading: false,
  })),
}))

function Row() {
  const s = useMetricsSession()
  const { pathname } = useLocation()
  const controls = metricsControls(pathname, {
    scopeHasTeens: true,
    emptyYear: null,
    lengthScope: lengthScopeOf(s),
  })
  return (
    <MetricsSessionSelector
      notUsedHere={!controls.pickerUsed}
      length={controls.length}
      comparesWith={2025}
    />
  )
}

function Probe() {
  const { search } = useLocation()
  const { filterOptions } = useMetricsSession()
  return (
    <>
      <span data-testid="search">{search}</span>
      <span data-testid="filter">{JSON.stringify(filterOptions)}</span>
    </>
  )
}

function renderAt(path: string) {
  const year: CurrentYearContextType = {
    currentYear: 2026,
    setCurrentYear: vi.fn(),
    availableYears: [2026, 2025],
    isTransitioning: false,
    isYearReady: true,
  }
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <MemoryRouter initialEntries={[path]}>
        <CurrentYearContext value={year}>
          <MetricsSessionProvider>
            <Probe />
            <Row />
          </MetricsSessionProvider>
        </CurrentYearContext>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

const who = () => screen.getByRole('button', { name: /^Sessions/, hidden: true })
const length = () => screen.getByRole('button', { name: /^Length/, hidden: true })
const search = () => screen.getByTestId('search').textContent
const filter = () => JSON.parse(screen.getByTestId('filter').textContent) as Record<string, unknown>
const types = (t: readonly string[]) => t.join(',')

/** What the row's box shows: ✓ ticked, – some of what it covers. */
const tickOf = (row: HTMLElement) => {
  const box = within(row).getByTestId<HTMLInputElement>('tick')
  return box.checked ? '✓' : box.indeterminate ? '–' : ''
}
/** A row's own words, without its tick. */
const wordsOf = (row: HTMLElement) => row.textContent ?? ''
/** Leave just this row (#3513), as staff do: clear the list with its first row, tick this one, close. */
async function pickOnly(button: HTMLElement, name: RegExp | string) {
  await userEvent.click(button)
  const rows = within(screen.getByRole('listbox')).getAllByRole('option')
  const [all] = rows
  const row = rows.find((o) =>
    typeof name === 'string' ? wordsOf(o) === name : name.test(wordsOf(o))
  )
  if (!all || !row) throw new Error(`no row ${String(name)}`)
  // Part ticked, the first click ticks everything and the second clears it
  if (tickOf(all) !== '✓') await userEvent.click(all)
  await userEvent.click(all)
  await userEvent.click(row)
  await userEvent.click(document.body)
}
const pickWho = (name: RegExp | string) => pickOnly(who(), name)
const pickLength = (name: RegExp | string) => pickOnly(length(), name)

describe('every pick writes the URL and sends the filter the single picker did', () => {
  it.each([
    [
      'All Summer',
      /^All Summer/,
      '?view=all',
      { sessionTypes: types([...SUMMER_CAMP_TYPES, ...TEEN_PROGRAM_TYPES]) },
    ],
    ['At Camp', /^At Camp/, '', { sessionTypes: types(AT_CAMP_TYPES) }],
    ['Quests', /^Quests/, '?view=quests', { sessionTypes: types(QUEST_SESSION_TYPES) }],
    ['Teens', /^Teens/, '?view=teens', { sessionTypes: types(TEEN_PROGRAM_TYPES) }],
    ['SCIT', 'SCIT', '?teen=scit', { sessionTypes: 'scit' }],
    ['TLI', 'TLI', '?teen=tli', { sessionTypes: 'tli' }],
    [
      'one session',
      'Session 3',
      '?session=1002',
      { sessionTypes: types(SUMMER_CAMP_TYPES), sessionCmId: 1002 },
    ],
    [
      'one embedded session',
      'Session 3a',
      '?session=1003',
      { sessionTypes: types(SUMMER_CAMP_TYPES), sessionCmId: 1003 },
    ],
  ])('Who: %s', async (_n, option, want, filterWant) => {
    // start from a length so every pick also proves it clears the length (At Camp is the pick a length is already in)
    renderAt(_n === 'At Camp' ? '/analytics/today?view=quests' : '/analytics/today?duration=3-week')
    await pickWho(option)
    expect(search()).toBe(want)
    expect(filter()).toEqual(filterWant)
  })

  it.each([
    ['1 Week', '1-week'],
    ['2 Week', '2-week'],
    ['3 Week', '3-week'],
  ])('Length: %s', async (name, duration) => {
    renderAt('/analytics/today')
    await pickLength(name)
    expect(search()).toBe(`?duration=${duration}`)
    expect(filter()).toEqual({ sessionTypes: types(AT_CAMP_TYPES), duration })
  })

  it('Length: All lengths goes back to At Camp', async () => {
    renderAt('/analytics/today?duration=3-week')
    await pickLength('All lengths')
    expect(search()).toBe('')
    expect(filter()).toEqual({ sessionTypes: types(AT_CAMP_TYPES) })
  })

  it('At Camp from At Camp + a length changes nothing (it is the same pick)', async () => {
    renderAt('/analytics/today?duration=3-week')
    expect(who()).toHaveTextContent(/^At Camp$/)
    await pickWho(/^At Camp/)
    expect(search()).toBe('?duration=3-week')
  })

  it('other query params ride along untouched', async () => {
    renderAt('/analytics/registration?compare=2025&year=2026')
    await pickLength('2 Week')
    expect(search()).toBe('?compare=2025&year=2026&duration=2-week')
    await pickWho(/^Quests/)
    expect(search()).toBe('?compare=2025&year=2026&view=quests')
  })
})

describe('the pickers agree, and never leave an empty page', () => {
  it('a length picked then another area clears the length and greys Length', async () => {
    renderAt('/analytics/today?duration=3-week')
    expect(length()).toHaveTextContent(/^3 Week$/)
    await pickWho(/^Quests/)
    expect(length()).toBeDisabled()
    expect(length()).toHaveTextContent('Length: At Camp only')
    expect(search()).toBe('?view=quests')
  })

  it('going back to At Camp gives All lengths', async () => {
    renderAt('/analytics/today?duration=3-week')
    await pickWho(/^Teens/)
    await pickWho(/^At Camp/)
    expect(length()).toHaveTextContent(/^All lengths$/)
    expect(length()).toBeEnabled()
    expect(search()).toBe('')
  })

  it("one camp session greys Length and reads that session's own length", async () => {
    renderAt('/analytics/today')
    await pickWho('Session 3')
    expect(length()).toBeDisabled()
    expect(length()).toHaveTextContent('Length: 2 weeks')
    await pickWho('Session 3a')
    expect(length()).toHaveTextContent('Length: 1 week')
  })

  it('a quest session and All Summer say At Camp only', async () => {
    renderAt('/analytics/today')
    await pickWho('Quest 1')
    expect(length()).toHaveTextContent('Length: At Camp only')
    await pickWho(/^All Summer/)
    expect(length()).toHaveTextContent('Length: At Camp only')
  })

  it('the lengths listed are the ones a live camp session runs, and the picked one', async () => {
    renderAt('/analytics/today?duration=2.5-week')
    await userEvent.click(length())
    expect(screen.getAllByRole('option').map((o) => `${tickOf(o)}${wordsOf(o)}`)).toEqual([
      '–All lengths',
      '1 Week',
      '2 Week',
      '✓2.5 Week',
      '3 Week',
    ])
  })
})

describe('a saved link that carries a length beside something else (what the pages do today)', () => {
  it.each([
    // the pages count a length as At Camp whatever view the link names: the filter says so, the pickers say so
    [
      '?view=quests&duration=3-week',
      'At Camp',
      '3 Week',
      { sessionTypes: types(AT_CAMP_TYPES), duration: '3-week' },
    ],
    [
      '?view=all&duration=3-week',
      'At Camp',
      '3 Week',
      { sessionTypes: types(AT_CAMP_TYPES), duration: '3-week' },
    ],
    [
      '?view=teens&duration=3-week',
      'At Camp',
      '3 Week',
      { sessionTypes: types(AT_CAMP_TYPES), duration: '3-week' },
    ],
  ])('%s', (url, whoFace, lengthFace, want) => {
    renderAt(`/analytics/today${url}`)
    expect(who()).toHaveTextContent(new RegExp(`^${whoFace}$`))
    expect(length()).toHaveTextContent(new RegExp(`^${lengthFace}$`))
    expect(filter()).toEqual(want)
  })

  it('a session beside a length is the session, and the request drops the length (metricsFilter)', () => {
    renderAt('/analytics/today?session=1002&duration=3-week')
    expect(who()).toHaveTextContent(/^Session 3$/)
    expect(length()).toBeDisabled()
    expect(length()).toHaveTextContent('Length: 2 weeks')
    expect(filter()).toEqual({ sessionTypes: types(SUMMER_CAMP_TYPES), sessionCmId: 1002 })
  })

  it('a teen program beside a length is the teen program, greyed', () => {
    renderAt('/analytics/today?teen=scit&duration=3-week')
    expect(who()).toHaveTextContent(/^SCIT$/)
    expect(length()).toBeDisabled()
    expect(length()).toHaveTextContent('Length: At Camp only')
  })

  it('a length no camp session runs stays picked in both pickers, with its message left to the page', () => {
    renderAt('/analytics/registration/overview?duration=4-week%2B')
    expect(who()).toHaveTextContent(/^At Camp$/)
    expect(length()).toHaveTextContent(/^4 Week\+$/)
    expect(filter()).toEqual({ sessionTypes: types(AT_CAMP_TYPES), duration: '4-week+' })
  })
})

describe('Bunk and Staff Analysis', () => {
  it('shows one greyed face that reads both pickers', () => {
    renderAt('/analytics/retention/bunks?duration=3-week')
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(who()).toBeDisabled()
    expect(who()).toHaveTextContent('At Camp · 3 Week · not used here')
  })
})
