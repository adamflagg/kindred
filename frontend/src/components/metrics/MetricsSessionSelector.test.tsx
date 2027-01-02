/**
 * Tests for MetricsSessionSelector component: the Who picker and the Length picker (two pickers, owner 2026-12-22).
 *
 * PR 4: presets are headings with their sessions under them, one option per row (pick 2B), drawn
 * with the kit Picker's heading level plus a session count (board 5, option i). Every row ticks (#3513, look 1), and
 * the list shows them all instead of about ten (board 7), because staff tick several.
 */
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { MetricsSessionSelector } from './MetricsSessionSelector'
import type { MetricsSessionContextType } from '../../hooks/useMetricsSession'
import { picked, pickNamed } from '../../test/pickedContext'
import type { AnalyticsPick } from '../../utils/analyticsPick'
import { setSessionNames } from '../../utils/sessionNameBook'

const mockSetPick = vi.fn()

const baseMockContext = {
  isLoading: false,
  ...picked(''),
  setPick: mockSetPick,
  sessions: [],
  campSessions: [
    {
      cm_id: 1001,
      name: 'Session 1',
      session_type: 'main' as const,
      start_date: '2026-06-15',
      end_date: '2026-06-29',
    },
  ],
  questSessions: [],
  teenSessions: [
    {
      cm_id: 2001,
      name: 'SCIT 2026',
      session_type: 'scit' as const,
      start_date: '2026-08-01',
      end_date: '2026-08-14',
    },
    {
      cm_id: 2002,
      name: 'TLI 2026',
      session_type: 'tli' as const,
      start_date: '2026-08-10',
      end_date: '2026-08-24',
    },
  ],
  hasScit: true,
  hasTli: true,
  durationGroups: new Map([
    [
      '1-week',
      [
        {
          cm_id: 1001,
          name: 'Session 1',
          session_type: 'main',
          start_date: '2026-06-15',
          end_date: '2026-06-21',
        },
      ],
    ],
  ]) as MetricsSessionContextType['durationGroups'],
  expandedRetention: false,
  setExpandedRetention: vi.fn(),
  compareYear: null,
  setCompareYear: vi.fn(),
  isComparing: false,
  sessionsRun: undefined,
  sessionsRunLoading: false,
  sessionsRunError: null,
  retrySessionsRun: vi.fn(),
  includeTeenPipeline: false,
  setIncludeTeenPipeline: vi.fn(),
  scopeHasTeens: false,
} satisfies MetricsSessionContextType

vi.mock('../../hooks/useMetricsSession', () => ({
  useMetricsSession: vi.fn(),
}))

import { useMetricsSession } from '../../hooks/useMetricsSession'

const mockUseMetricsSession = vi.mocked(useMetricsSession)

beforeEach(() => {
  vi.clearAllMocks()
  giveContext()
})

/** The context with these fields, and the pick they name. */
const giveContext = (over: Partial<MetricsSessionContextType> = {}) => {
  const context = { ...baseMockContext, ...over }
  mockUseMetricsSession.mockReturnValue({ ...context, pick: over.pick ?? pickNamed(context) })
}
/** What the row's box shows: ✓ ticked, – some of what it covers. */
const tickOf = (row: HTMLElement) => {
  const box = within(row).getByTestId<HTMLInputElement>('tick')
  return box.checked ? '✓' : box.indeterminate ? '–' : ''
}
/** A row's own words, without its tick. */
const wordsOf = (row: HTMLElement) => row.textContent ?? ''
const rows = () => screen.getAllByRole('option').map(wordsOf)
const row = (name: string) => {
  const found = screen.getAllByRole('option').find((o) => wordsOf(o) === name)
  if (!found) throw new Error(`no row ${name}`)
  return found
}
/** A click beside the list closes it. */
const beside = () => document.body
const ticked = () =>
  screen.getAllByRole('option').flatMap((o) => (tickOf(o) === '✓' ? wordsOf(o) : []))
const picks = (some: Partial<AnalyticsPick>) => ({ groups: [], sessions: [], lengths: [], ...some })

const whoButton = () => screen.getByRole('button', { name: /^Sessions/ })
const lengthButton = () => screen.getByRole('button', { name: /^Length/ })

describe('MetricsSessionSelector — the Who picker: presets as headings (2B, 5i)', () => {
  const open = async () => {
    const user = userEvent.setup()
    render(<MetricsSessionSelector comparesWith={2025} />)
    await user.click(whoButton())
    return user
  }

  it('lists All Summer, then each preset as a heading with its sessions under it, and no lengths', async () => {
    await open()
    expect(rows()).toEqual([
      'All Summer',
      'At Camp1',
      'Session 1',
      'Quests0',
      'Teens2',
      'SCIT',
      'TLI',
    ])
    expect(ticked()).toEqual(['At Camp1', 'Session 1'])
    expect(screen.queryByText('By Duration')).not.toBeInTheDocument()
  })

  it('draws the presets as bold headings and their sessions indented', async () => {
    await open()
    for (const h of ['At Camp1', 'Quests0', 'Teens2']) expect(row(h)).toHaveClass('font-bold')
    expect(row('Session 1').style.paddingLeft).toBe('40px')
    expect(row('SCIT').style.paddingLeft).toBe('40px')
  })

  it('opens as tall as its rows, as far as the window goes', async () => {
    await open()
    expect(screen.getByRole('listbox')).toHaveClass('max-h-[min(620px,calc(100vh-150px))]')
  })

  it.each([
    ['another group', 'Teens2', picks({ groups: ['scit', 'tli'] })],
    ['a teen program', 'SCIT', picks({ groups: ['scit'] })],
  ])('a click on At Camp clears it, and one more picks %s', async (_n, name, pick) => {
    const user = await open()
    await user.click(row('At Camp1'))
    expect(ticked()).toEqual([])
    await user.click(row(name))
    await user.click(beside())
    expect(mockSetPick).toHaveBeenCalledExactlyOnceWith(pick)
  })

  it('from All Summer, a click on it clears every group, and one more picks a single session', async () => {
    const [first] = baseMockContext.campSessions
    giveContext({
      viewMode: 'all',
      campSessions: [first, { ...first, cm_id: 1002, name: 'Session 2' }],
    } as Partial<MetricsSessionContextType>)
    const user = await open()
    expect(ticked()).toHaveLength(rows().length)
    await user.click(row('All Summer'))
    expect(ticked()).toEqual([])
    await user.click(row('Session 2'))
    await user.click(beside())
    expect(mockSetPick).toHaveBeenCalledExactlyOnceWith(picks({ sessions: [1002] }))
  })

  it('keeps the pick when the list closes with nothing ticked', async () => {
    const user = await open()
    await user.click(row('At Camp1'))
    expect(whoButton()).toHaveTextContent(/^At Camp$/)
    await user.click(beside())
    expect(mockSetPick).not.toHaveBeenCalled()
  })

  it('keeps the length when At Camp is cleared and ticked again', async () => {
    giveContext({ selectedDuration: '1-week' })
    const user = await open()
    await user.click(row('At Camp1'))
    await user.click(row('At Camp1'))
    await user.click(beside())
    expect(mockSetPick).not.toHaveBeenCalled()
  })

  it('clicking rows adds them and takes them away, and the page follows when the list closes', async () => {
    const user = await open()
    await user.click(row('Teens2'))
    await user.click(row('TLI'))
    expect(whoButton()).toHaveTextContent('At Camp, SCIT')
    expect(mockSetPick).not.toHaveBeenCalled()
    await user.click(beside())
    expect(mockSetPick).toHaveBeenCalledExactlyOnceWith(picks({ groups: ['camp', 'scit'] }))
  })

  it('a camp session and a quest are picked together', async () => {
    const quest = { ...baseMockContext.campSessions[0], cm_id: 1101, name: 'River Quest' }
    giveContext({
      questSessions: [{ ...quest, session_type: 'quest' }] as MetricsSessionContextType['sessions'],
      ...{ selectedSessionCmId: 1001 },
    })
    const user = await open()
    await user.click(row('River Quest'))
    await user.click(beside())
    // Each is all its group has this season, so both read as the group
    expect(mockSetPick).toHaveBeenCalledExactlyOnceWith(picks({ groups: ['camp', 'quests'] }))
  })

  it('keeps the calendar icon and the retention tour hook on the Who picker', () => {
    const { container } = render(<MetricsSessionSelector comparesWith={2025} />)
    expect(container.querySelector('[data-tour="retention-session-selector"] svg')).not.toBeNull()
    expect(container.querySelector('[data-tour="metrics-length-selector"]')).not.toBeNull()
  })

  it('draws both pickers compact, in the Analytics face', () => {
    render(<MetricsSessionSelector comparesWith={2025} />)
    for (const b of [whoButton(), lengthButton()]) {
      expect(b).toHaveClass('listbox-button', 'text-sm')
      expect(b).not.toHaveClass('min-w-[180px]')
    }
  })

  describe('sessions staff gave a short name', () => {
    const given = (cm_id: number, name: string, session_type: string, short_name: string) => ({
      ...{ year: 2026, cm_id, name, session_type, parent_id: 0, short_name, tiny_name: '' },
    })
    const dates = { year: 2026, start_date: '2026-06-15', end_date: '2026-06-29' }
    const [first, quest] = [
      { ...dates, cm_id: 1001, name: 'Session 1', session_type: 'main' as const },
      { ...dates, cm_id: 1002, name: 'Quest H20', session_type: 'quest' as const },
    ]
    afterEach(() => setSessionNames([]))

    it('are listed and shown by it, and a pick still goes by the CampMinder number', async () => {
      setSessionNames([
        given(1001, 'Session 1', 'main', 'First Session'),
        given(1002, 'Quest H20', 'quest', 'River Quest'),
      ])
      giveContext({
        campSessions: [first],
        questSessions: [quest, { ...quest, cm_id: 1003, name: 'Ridge Quest' }],
        ...{ selectedSessionCmId: 1001, selectedSession: first },
      })
      const user = await open()
      expect(whoButton()).toHaveTextContent(/^First Session$/)
      expect(row('First Session')).toBeInTheDocument()
      expect(rows().join()).not.toMatch(/Session 1|Quest H20/)
      await user.click(row('First Session'))
      await user.click(row('River Quest'))
      await user.click(beside())
      expect(mockSetPick).toHaveBeenCalledExactlyOnceWith(picks({ sessions: [1002] }))
    })
  })

  describe('with no teen programs this season', () => {
    beforeEach(() => {
      giveContext({
        hasScit: false,
        hasTli: false,
        teenSessions: [],
      })
    })

    it('has no Teens heading and no SCIT or TLI', async () => {
      await open()
      expect(rows().join()).not.toContain('Teens')
      expect(rows()).not.toContain('SCIT')
      expect(rows()).not.toContain('TLI')
    })
  })

  describe('display label', () => {
    it.each([
      [{ selectedTeenType: 'scit' as const }, 'SCIT'],
      [{ selectedTeenType: 'tli' as const }, 'TLI'],
      [{ viewMode: 'teens' as const, selectedTeenType: null }, 'Teens'],
      [{ viewMode: 'all' as const }, 'All Summer'],
      [{ viewMode: 'quests' as const }, 'Quests'],
      // a length is At Camp's: the Who picker reads At Camp, the Length picker the length
      [{ selectedDuration: '2-week' as const }, 'At Camp'],
      // a saved link that names a view beside a length counts At Camp, and the face says so
      [{ selectedDuration: '2-week' as const, viewMode: 'quests' as const }, 'At Camp'],
    ])('reads %o as "%s"', (over, label) => {
      giveContext(over)
      render(<MetricsSessionSelector comparesWith={2025} />)
      expect(whoButton()).toHaveTextContent(new RegExp(`^${label}$`))
    })
  })
})

describe('MetricsSessionSelector — the Length picker', () => {
  const openLength = async (over: Partial<MetricsSessionContextType> = {}, year = 2025) => {
    giveContext(over)
    const user = userEvent.setup()
    render(<MetricsSessionSelector comparesWith={year} />)
    await user.click(lengthButton())
    return user
  }

  it('reads All lengths with At Camp, and lists the lengths a live camp session runs', async () => {
    await openLength()
    expect(lengthButton()).toHaveTextContent('All lengths')
    expect(rows()).toEqual(['All lengths', '1 Week'])
    expect(ticked()).toEqual(['All lengths', '1 Week'])
  })

  it('says how each pick compares, in muted lines inside the open list', async () => {
    await openLength({}, 2026)
    expect(screen.getByText('Each session compares with its own match in 2026')).toBeInTheDocument()
    expect(
      screen.getByText('Compares with every 2026 session of the same length')
    ).toBeInTheDocument()
  })

  it('names the year the page compares with, whatever it is', async () => {
    await openLength({}, 2023)
    expect(screen.getByText('Each session compares with its own match in 2023')).toBeInTheDocument()
    expect(
      screen.getByText('Compares with every 2023 session of the same length')
    ).toBeInTheDocument()
  })

  it('opens from its right edge', async () => {
    await openLength()
    expect(screen.getByRole('listbox')).toHaveClass('right-0')
  })

  const twoLengths: MetricsSessionContextType['durationGroups'] = new Map(
    baseMockContext.durationGroups
  ).set('2-week', baseMockContext.campSessions)

  it('a click on All lengths clears them, and one more picks a length', async () => {
    const user = await openLength({ durationGroups: twoLengths })
    await user.click(row('All lengths'))
    expect(ticked()).toEqual([])
    await user.click(row('1 Week'))
    await user.click(beside())
    expect(mockSetPick).toHaveBeenCalledExactlyOnceWith(
      picks({ groups: ['camp'], lengths: ['1-week'] })
    )
  })

  it('picking All lengths while a length is picked goes back to At Camp', async () => {
    const user = await openLength({ selectedDuration: '1-week', durationGroups: twoLengths })
    expect(lengthButton()).toHaveTextContent('1 Week')
    await user.click(row('All lengths'))
    await user.click(beside())
    expect(mockSetPick).toHaveBeenCalledExactlyOnceWith(picks({ groups: ['camp'] }))
  })

  it.each([
    ['All Summer', { viewMode: 'all' as const }],
    ['Quests', { viewMode: 'quests' as const }],
    ['Teens', { viewMode: 'teens' as const }],
    ['a teen program', { selectedTeenType: 'scit' as const }],
  ])('is greyed and reads "Length: At Camp only" with %s picked', (_n, over) => {
    giveContext(over)
    render(
      <MetricsSessionSelector
        comparesWith={2025}
        length={{ shown: true, reason: 'At Camp only' }}
      />
    )
    expect(lengthButton()).toBeDisabled()
    expect(lengthButton()).toHaveTextContent('Length: At Camp only')
  })

  it("is greyed and reads the session's own length with one session picked", () => {
    render(
      <MetricsSessionSelector comparesWith={2025} length={{ shown: true, reason: '2 weeks' }} />
    )
    expect(lengthButton()).toBeDisabled()
    expect(lengthButton()).toHaveTextContent('Length: 2 weeks')
  })

  it('is greyed while sessions load', () => {
    giveContext({ isLoading: true })
    render(<MetricsSessionSelector comparesWith={2025} />)
    expect(lengthButton()).toBeDisabled()
  })

  it('a saved link to a length no camp session runs keeps it, listed and picked, in both pickers', async () => {
    await openLength({ selectedDuration: '2.5-week' })
    expect(screen.getByRole('button', { name: /^Sessions/, hidden: true })).toHaveTextContent(
      /^At Camp$/
    )
    expect(lengthButton()).toHaveTextContent('2.5 Week')
    expect(ticked()).toContain('2.5 Week')
  })
})

describe('MetricsSessionSelector — not used on this page (4B)', () => {
  it('is one disabled face that reads both pickers, and says so', () => {
    render(<MetricsSessionSelector notUsedHere comparesWith={2025} />)
    expect(screen.getAllByRole('button')).toHaveLength(1)
    expect(whoButton()).toBeDisabled()
    expect(whoButton()).toHaveTextContent('At Camp · not used here')
  })

  it('reads the length too when one is picked', () => {
    giveContext({ selectedDuration: '3-week' })
    render(<MetricsSessionSelector notUsedHere comparesWith={2025} />)
    expect(whoButton()).toHaveTextContent('At Camp · 3 Week · not used here')
  })
})

describe('MetricsSessionSelector — lengths skip retired sessions', () => {
  const session = (cm_id: number, retired_at: string) => ({
    cm_id,
    name: `S${String(cm_id)}`,
    session_type: 'main' as const,
    start_date: '2026-06-15',
    end_date: '2026-06-29',
    retired_at,
  })
  const lengths = async (over: Partial<MetricsSessionContextType>) => {
    giveContext(over)
    const user = userEvent.setup()
    render(<MetricsSessionSelector comparesWith={2025} />)
    await user.click(lengthButton())
    return rows()
  }

  it('drops a length whose sessions are all retired and keeps one with a live session', async () => {
    const listed = await lengths({
      durationGroups: new Map([
        ['1-week', [session(1, '2026-11-03 00:00:00.000Z')]],
        ['2-week', [session(2, ''), session(3, '2026-11-03 00:00:00.000Z')]],
      ]) as unknown as MetricsSessionContextType['durationGroups'],
    })
    expect(listed).not.toContain('1 Week')
    expect(listed).toContain('2 Week')
  })

  it('keeps the picked length listed even when all its sessions are retired', async () => {
    const listed = await lengths({
      selectedDuration: '1-week',
      durationGroups: new Map([
        ['1-week', [session(1, '2026-11-03 00:00:00.000Z')]],
      ]) as unknown as MetricsSessionContextType['durationGroups'],
    })
    expect(listed.join()).toContain('1 Week')
  })
})

describe('MetricsSessionSelector — a retired session does not keep its length listed', () => {
  it('drops a length of retired sessions even while one of its sessions is selected', async () => {
    const retired = {
      cm_id: 1,
      name: 'S1',
      session_type: 'main' as const,
      start_date: '2026-06-15',
      end_date: '2026-06-29',
      retired_at: '2026-11-03 00:00:00.000Z',
    }
    giveContext({
      selectedSessionCmId: 1,
      durationGroups: new Map([
        ['2-week', [retired]],
      ]) as unknown as MetricsSessionContextType['durationGroups'],
    })
    const user = userEvent.setup()
    render(<MetricsSessionSelector comparesWith={2025} length={{ shown: true, reason: null }} />)
    await user.click(lengthButton())
    expect(rows()).not.toContain('2 Week')
  })

  it('says nothing about a season to compare with on a page that spans seasons', async () => {
    const user = userEvent.setup()
    render(<MetricsSessionSelector comparesWith={null} />)
    await user.click(lengthButton())
    expect(screen.queryByText(/compares with/i)).not.toBeInTheDocument()
  })
})

describe('MetricsSessionSelector — a length counts camp sessions only', () => {
  const of = (cm_id: number, session_type: string) => ({
    cm_id,
    name: `S${String(cm_id)}`,
    session_type,
    start_date: '2026-06-15',
    end_date: '2026-07-05',
    retired_at: '',
  })
  const context = {
    durationGroups: new Map([
      ['3-week', [of(1, 'main'), of(2, 'scit')]],
      ['4-week+', [of(3, 'tli')]],
    ]) as unknown as MetricsSessionContextType['durationGroups'],
  }
  const names = async (over: Partial<MetricsSessionContextType>) => {
    giveContext({ ...context, ...over })
    const user = userEvent.setup()
    render(<MetricsSessionSelector comparesWith={2025} />)
    await user.click(lengthButton())
    return rows()
  }

  it('leaves out a length only teen programs run', async () => {
    const listed = await names({})
    expect(listed).toContain('3 Week')
    expect(listed).not.toContain('4 Week+')
  })

  it('lists it while it is the one picked', async () => {
    expect((await names({ selectedDuration: '4-week+' })).join()).toContain('4 Week+')
  })
})

describe('MetricsSessionSelector — selection stays listed (teens)', () => {
  const RETIRED = '2026-11-03 00:00:00.000Z'
  const allTeensRetired = baseMockContext.teenSessions.map((t) => ({ ...t, retired_at: RETIRED }))

  async function openWith(overrides: Partial<MetricsSessionContextType>) {
    giveContext({
      teenSessions: allTeensRetired,
      ...overrides,
    })
    const user = userEvent.setup()
    render(<MetricsSessionSelector comparesWith={2025} />)
    await user.click(whoButton())
  }

  it('hides Teens when every teen session is retired and nothing teen is selected', async () => {
    await openWith({})
    expect(rows().join()).not.toContain('Teens')
    expect(rows()).not.toContain('SCIT')
  })

  it('keeps the selected teen type listed when all its sessions are retired', async () => {
    await openWith({ selectedTeenType: 'scit' })
    expect(screen.getByRole('option', { name: /^Teens/ })).toBeInTheDocument()
    expect(rows()).toContain('SCIT')
    expect(rows()).not.toContain('TLI')
  })

  it('keeps the Teens heading while the Teens view is open and all teen sessions are retired', async () => {
    await openWith({ viewMode: 'teens' })
    expect(screen.getByRole('option', { name: /^Teens/ })).toBeInTheDocument()
  })
})
