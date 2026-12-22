/**
 * Tests for MetricsSessionSelector component.
 *
 * PR 4: presets are headings with their sessions under them, one option per row (pick 2B), drawn
 * with the kit Picker's heading level plus a session count (board 5, option i). The list is
 * about ten rows tall (board 7): ten 26px kit rows plus the list's 8px padding, so 270px.
 */
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { MetricsSessionSelector } from './MetricsSessionSelector'
import type { MetricsSessionContextType } from '../../hooks/useMetricsSession'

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

describe('MetricsSessionSelector — presets as headings (2B, 5i)', () => {
  const open = async () => {
    const user = userEvent.setup()
    render(<MetricsSessionSelector />)
    await user.click(screen.getByRole('button'))
    return user
  }

  it('lists All Summer, then each preset as a heading with its sessions under it', async () => {
    await open()
    const names = screen.getAllByRole('option').map((o) => o.textContent)
    expect(names).toEqual([
      'All Summer',
      '✓At Camp1',
      'Session 1',
      '1 Week',
      'Quests0',
      'Teens2',
      'SCIT',
      'TLI',
    ])
  })

  it('puts the lengths under At Camp, after its sessions, each part under a plain label', async () => {
    await open()
    const labels = screen.getAllByText(/^By (session|length)$/)
    expect(labels.map((l) => l.textContent)).toEqual(['By session', 'By length'])
    for (const label of labels) expect(label).toHaveAttribute('role', 'presentation')
    expect(screen.queryByRole('option', { name: /^By / })).not.toBeInTheDocument()
    expect(screen.queryByText('By Duration')).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: '1 Week' }).style.paddingLeft).toBe('34px')
    // the first label heads At Camp's sessions, the second its lengths
    const order = [...screen.getByRole('listbox').children].map((c) => c.textContent)
    expect(order.indexOf('By session')).toBeLessThan(order.indexOf('Session 1'))
    expect(order.indexOf('Session 1')).toBeLessThan(order.indexOf('By length'))
    expect(order.indexOf('By length')).toBeLessThan(order.findIndex((t) => t?.startsWith('Quests')))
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
    const list = screen.getByRole('listbox')
    // Ten 26px kit rows (py-1 + 18px line) plus p-1, not max-h-96's ~14 rows nor the kit's 260px.
    expect(list).toHaveClass('max-h-[270px]')
    expect(list.className).not.toContain('max-h-96')
    expect(list.className).not.toContain('max-h-[260px]')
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

  it('clicking a length picks it', async () => {
    const user = await open()
    await user.click(screen.getByRole('option', { name: '1 Week' }))
    expect(mockSetSelectedDuration).toHaveBeenCalledWith('1-week')
  })

  it('keeps the Analytics button', () => {
    render(<MetricsSessionSelector />)
    expect(screen.getByRole('button')).toHaveClass('listbox-button', 'min-w-[180px]')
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

  describe('not used on this page (4B)', () => {
    it('is disabled and says so', () => {
      render(<MetricsSessionSelector notUsedHere />)
      const button = screen.getByRole('button')
      expect(button).toBeDisabled()
      expect(button).toHaveTextContent('At Camp · not used here')
    })
  })

  describe('display label', () => {
    it.each([
      [{ selectedTeenType: 'scit' as const }, 'SCIT'],
      [{ selectedTeenType: 'tli' as const }, 'TLI'],
      [{ viewMode: 'teens' as const, selectedTeenType: null }, 'Teens'],
      [{ selectedDuration: '2-week' as const }, 'At Camp · 2 Week'],
    ])('reads %o as "%s"', (over, label) => {
      mockUseMetricsSession.mockReturnValue({ ...baseMockContext, ...over })
      render(<MetricsSessionSelector />)
      expect(screen.getByRole('button')).toHaveTextContent(label)
    })
  })
})

describe('MetricsSessionSelector — duration entries skip retired sessions', () => {
  const session = (cm_id: number, retired_at: string) => ({
    cm_id,
    name: `S${String(cm_id)}`,
    session_type: 'main' as const,
    start_date: '2026-06-15',
    end_date: '2026-06-29',
    retired_at,
  })

  it('drops a duration whose sessions are all retired and keeps one with a live session', async () => {
    mockUseMetricsSession.mockReturnValue({
      ...baseMockContext,
      durationGroups: new Map([
        ['1-week', [session(1, '2026-11-03 00:00:00.000Z')]],
        ['2-week', [session(2, ''), session(3, '2026-11-03 00:00:00.000Z')]],
      ]) as unknown as MetricsSessionContextType['durationGroups'],
    })
    const user = userEvent.setup()
    render(<MetricsSessionSelector />)
    await user.click(screen.getByRole('button'))
    expect(screen.queryByRole('option', { name: '1 Week' })).not.toBeInTheDocument()
    expect(screen.getByRole('option', { name: '2 Week' })).toBeInTheDocument()
  })

  it('keeps the selected duration listed even when all its sessions are retired', async () => {
    mockUseMetricsSession.mockReturnValue({
      ...baseMockContext,
      selectedDuration: '1-week',
      durationGroups: new Map([
        ['1-week', [session(1, '2026-11-03 00:00:00.000Z')]],
      ]) as unknown as MetricsSessionContextType['durationGroups'],
    })
    const user = userEvent.setup()
    render(<MetricsSessionSelector />)
    await user.click(screen.getByRole('button'))
    expect(screen.getByRole('option', { name: /1 Week/ })).toBeInTheDocument()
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
    render(<MetricsSessionSelector />)
    await user.click(screen.getByRole('button'))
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

describe('MetricsSessionSelector — selection stays listed (teens, durations)', () => {
  const RETIRED = '2026-11-03 00:00:00.000Z'
  const allTeensRetired = baseMockContext.teenSessions.map((t) => ({ ...t, retired_at: RETIRED }))

  async function openWith(overrides: Partial<MetricsSessionContextType>) {
    mockUseMetricsSession.mockReturnValue({
      ...baseMockContext,
      teenSessions: allTeensRetired,
      ...overrides,
    })
    const user = userEvent.setup()
    render(<MetricsSessionSelector />)
    await user.click(screen.getByRole('button'))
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

  it('drops a duration of retired sessions even while one of its sessions is selected', async () => {
    const retired = {
      cm_id: 1,
      name: 'S1',
      session_type: 'main' as const,
      start_date: '2026-06-15',
      end_date: '2026-06-29',
      retired_at: RETIRED,
    }
    await openWith({
      selectedSessionCmId: 1,
      durationGroups: new Map([
        ['1-week', [retired]],
      ]) as unknown as MetricsSessionContextType['durationGroups'],
    })
    expect(screen.queryByRole('option', { name: '1 Week' })).not.toBeInTheDocument()
  })
})
