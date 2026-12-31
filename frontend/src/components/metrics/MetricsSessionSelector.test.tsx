/**
 * Tests for MetricsSessionSelector component: the Who picker and the Length picker (two pickers, owner 2026-12-22).
 *
 * PR 4: presets are headings with their sessions under them, one option per row (pick 2B), drawn
 * with the kit Picker's heading level plus a session count (board 5, option i). The list is
 * about ten rows tall (board 7): ten 26px kit rows plus the list's 8px padding, so 270px.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { MetricsSessionSelector } from './MetricsSessionSelector'
import type { MetricsSessionContextType } from '../../hooks/useMetricsSession'
import { setSessionNames } from '../../utils/sessionNameBook'

const mockSetViewMode = vi.fn()
const mockSetSelectedSessionCmId = vi.fn()
const mockSetSelectedDuration = vi.fn()
const mockSetSelectedTeenType = vi.fn()

const baseMockContext = {
  selectedSessionCmId: null,
  selectedSession: undefined,
  selectedDuration: null,
  isLoading: false,
  viewMode: 'sessions' as const,
  setViewMode: mockSetViewMode,
  setSelectedSessionCmId: mockSetSelectedSessionCmId,
  setSelectedDuration: mockSetSelectedDuration,
  clearSession: vi.fn(),
  activeSessionTypes: ['main', 'embedded'],
  sessionTypesParam: 'main,embedded',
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
  selectedTeenType: null as 'scit' | 'tli' | null,
  setSelectedTeenType: mockSetSelectedTeenType,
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
  durationParam: undefined,
  filterOptions: {} as MetricsSessionContextType['filterOptions'],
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
  mockUseMetricsSession.mockReturnValue(baseMockContext)
})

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
    const names = screen.getAllByRole('option').map((o) => o.textContent)
    expect(names).toEqual([
      'All Summer',
      '✓At Camp1',
      'Session 1',
      'Quests0',
      'Teens2',
      'SCIT',
      'TLI',
    ])
    expect(screen.queryByText('By Duration')).not.toBeInTheDocument()
  })

  it('draws the presets as bold headings and their sessions indented', async () => {
    await open()
    for (const h of ['At Camp', 'Quests', 'Teens']) {
      expect(screen.getByRole('option', { name: new RegExp(`^✓?${h}`) })).toHaveClass('font-bold')
    }
    expect(screen.getByRole('option', { name: 'Session 1' }).style.paddingLeft).toBe('34px')
    expect(screen.getByRole('option', { name: 'SCIT' }).style.paddingLeft).toBe('34px')
  })

  it('opens about ten rows tall', async () => {
    await open()
    expect(screen.getByRole('listbox')).toHaveClass('max-h-[270px]')
  })

  it('clicking a heading picks the preset', async () => {
    const user = await open()
    await user.click(screen.getByRole('option', { name: /^Teens/ }))
    expect(mockSetViewMode).toHaveBeenCalledWith('teens')
  })

  it('clicking "SCIT" calls setSelectedTeenType("scit")', async () => {
    const user = await open()
    await user.click(screen.getByRole('option', { name: 'SCIT' }))
    expect(mockSetSelectedTeenType).toHaveBeenCalledWith('scit')
  })

  it('clicking a session picks it', async () => {
    const user = await open()
    await user.click(screen.getByRole('option', { name: 'Session 1' }))
    expect(mockSetSelectedSessionCmId).toHaveBeenCalledWith(1001)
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
      mockUseMetricsSession.mockReturnValue({
        ...baseMockContext,
        ...{ campSessions: [first], questSessions: [quest] },
        ...{ selectedSessionCmId: 1001, selectedSession: first },
      })
      const user = await open()
      expect(whoButton()).toHaveTextContent(/^First Session$/)
      expect(screen.getByRole('option', { name: /First Session/ })).toBeInTheDocument()
      expect(screen.queryByRole('option', { name: /Session 1|Quest H20/ })).toBeNull()
      await user.click(screen.getByRole('option', { name: 'River Quest' }))
      expect(mockSetSelectedSessionCmId).toHaveBeenCalledWith(1002)
    })
  })

  describe('with no teen programs this season', () => {
    beforeEach(() => {
      mockUseMetricsSession.mockReturnValue({
        ...baseMockContext,
        hasScit: false,
        hasTli: false,
        teenSessions: [],
      })
    })

    it('has no Teens heading and no SCIT or TLI', async () => {
      await open()
      expect(screen.queryByRole('option', { name: /^Teens/ })).not.toBeInTheDocument()
      expect(screen.queryByRole('option', { name: 'SCIT' })).not.toBeInTheDocument()
      expect(screen.queryByRole('option', { name: 'TLI' })).not.toBeInTheDocument()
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
      mockUseMetricsSession.mockReturnValue({ ...baseMockContext, ...over })
      render(<MetricsSessionSelector comparesWith={2025} />)
      expect(whoButton()).toHaveTextContent(new RegExp(`^${label}$`))
    })
  })
})

describe('MetricsSessionSelector — the Length picker', () => {
  const openLength = async (over: Partial<MetricsSessionContextType> = {}, year = 2025) => {
    mockUseMetricsSession.mockReturnValue({ ...baseMockContext, ...over })
    const user = userEvent.setup()
    render(<MetricsSessionSelector comparesWith={year} />)
    await user.click(lengthButton())
    return user
  }

  it('reads All lengths with At Camp, and lists the lengths a live camp session runs', async () => {
    await openLength()
    expect(lengthButton()).toHaveTextContent('All lengths')
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      '✓All lengths',
      '1 Week',
    ])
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

  it('picking a length calls setSelectedDuration', async () => {
    const user = await openLength()
    await user.click(screen.getByRole('option', { name: '1 Week' }))
    expect(mockSetSelectedDuration).toHaveBeenCalledWith('1-week')
  })

  it('picking All lengths while a length is picked goes back to At Camp (view=sessions, no duration)', async () => {
    const user = await openLength({ selectedDuration: '1-week' })
    expect(lengthButton()).toHaveTextContent('1 Week')
    await user.click(screen.getByRole('option', { name: 'All lengths' }))
    expect(mockSetViewMode).toHaveBeenCalledWith('sessions')
    expect(mockSetSelectedDuration).not.toHaveBeenCalled()
  })

  it.each([
    ['All Summer', { viewMode: 'all' as const }],
    ['Quests', { viewMode: 'quests' as const }],
    ['Teens', { viewMode: 'teens' as const }],
    ['a teen program', { selectedTeenType: 'scit' as const }],
  ])('is greyed and reads "Length: At Camp only" with %s picked', (_n, over) => {
    mockUseMetricsSession.mockReturnValue({ ...baseMockContext, ...over })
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
    mockUseMetricsSession.mockReturnValue({ ...baseMockContext, isLoading: true })
    render(<MetricsSessionSelector comparesWith={2025} />)
    expect(lengthButton()).toBeDisabled()
  })

  it('a saved link to a length no camp session runs keeps it, listed and picked, in both pickers', async () => {
    await openLength({ selectedDuration: '2.5-week' })
    expect(screen.getByRole('button', { name: /^Sessions/, hidden: true })).toHaveTextContent(
      /^At Camp$/
    )
    expect(lengthButton()).toHaveTextContent('2.5 Week')
    expect(screen.getByRole('option', { name: /2\.5 Week/ })).toHaveTextContent('✓')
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
    mockUseMetricsSession.mockReturnValue({ ...baseMockContext, selectedDuration: '3-week' })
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
    mockUseMetricsSession.mockReturnValue({ ...baseMockContext, ...over })
    const user = userEvent.setup()
    render(<MetricsSessionSelector comparesWith={2025} />)
    await user.click(lengthButton())
    return screen.getAllByRole('option').map((o) => o.textContent)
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
    mockUseMetricsSession.mockReturnValue({
      ...baseMockContext,
      selectedSessionCmId: 1,
      durationGroups: new Map([
        ['2-week', [retired]],
      ]) as unknown as MetricsSessionContextType['durationGroups'],
    })
    const user = userEvent.setup()
    render(<MetricsSessionSelector comparesWith={2025} length={{ shown: true, reason: null }} />)
    await user.click(lengthButton())
    expect(screen.queryByRole('option', { name: '2 Week' })).not.toBeInTheDocument()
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
    ...baseMockContext,
    durationGroups: new Map([
      ['3-week', [of(1, 'main'), of(2, 'scit')]],
      ['4-week+', [of(3, 'tli')]],
    ]) as unknown as MetricsSessionContextType['durationGroups'],
  }
  const names = async (over: Partial<MetricsSessionContextType>) => {
    mockUseMetricsSession.mockReturnValue({ ...context, ...over })
    const user = userEvent.setup()
    render(<MetricsSessionSelector comparesWith={2025} />)
    await user.click(lengthButton())
    return screen.getAllByRole('option').map((o) => o.textContent)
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
    mockUseMetricsSession.mockReturnValue({
      ...baseMockContext,
      teenSessions: allTeensRetired,
      ...overrides,
    })
    const user = userEvent.setup()
    render(<MetricsSessionSelector comparesWith={2025} />)
    await user.click(whoButton())
  }

  it('hides Teens when every teen session is retired and nothing teen is selected', async () => {
    await openWith({})
    expect(screen.queryByRole('option', { name: /^Teens/ })).not.toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'SCIT' })).not.toBeInTheDocument()
  })

  it('keeps the selected teen type listed when all its sessions are retired', async () => {
    await openWith({ selectedTeenType: 'scit' })
    expect(screen.getByRole('option', { name: /^Teens/ })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: 'SCIT' })).toBeInTheDocument()
    expect(screen.queryByRole('option', { name: 'TLI' })).not.toBeInTheDocument()
  })

  it('keeps the Teens heading while the Teens view is open and all teen sessions are retired', async () => {
    await openWith({ viewMode: 'teens' })
    expect(screen.getByRole('option', { name: /^Teens/ })).toBeInTheDocument()
  })
})
