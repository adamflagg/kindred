/**
 * Overview, Cancellations and Waitlist comparing two seasons: a session both seasons ran is one row, 0 on the side
 * where nobody is on it, and only a session one season did not run reads NEW, GONE or "not offered".
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import RegistrationOverview from './RegistrationOverview'
import CancellationAnalysis from './CancellationAnalysis'
import WaitlistAnalysis from './WaitlistAnalysis'
import { useComparisonCancellationData } from '../../../hooks/useComparisonCancellationData'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useComparisonWaitlistData } from '../../../hooks/useComparisonWaitlistData'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import type { SessionsRun } from '../../../utils/sessionPairing'

vi.mock('../../../hooks/useWaitingForApproval', () => ({ useWaitingForApproval: () => null }))
vi.mock('../../../hooks/useOverviewPairs', () => ({
  useOverviewPairs: () => ({ data: undefined }),
}))
// Kept: 1 (camp), 2 (camp), 5 (a teen program), 6 (camp, at another length in 2027). Only 2027: 3. Only 2026: 4.
vi.mock('../../../hooks/useSessionLineages', async () => {
  const { lineageMap, loadedLineages } = await import('../../../test/lineageFixtures')
  const lineages = loadedLineages(
    lineageMap([
      ...[1, 2, 3, 6].map((n) => ({ year: 2027, cm_id: 9100000 + n })),
      ...[1, 2, 4, 6].map((n) => ({ year: 2026, cm_id: 9100000 + n })),
      { year: 2027, cm_id: 9100005, type: 'scit' },
      { year: 2026, cm_id: 9100005, type: 'scit' },
    ])
  )
  return { useSessionLineages: () => lineages }
})
vi.mock('../../../hooks/useCurrentYear', () => ({
  useCurrentYear: vi.fn(() => ({ currentYear: 2027 })),
}))
vi.mock('../../../hooks/useDrilldown', () => ({
  useDrilldown: vi.fn(() => ({ setFilter: vi.fn(), drilldownModal: null })),
}))
vi.mock('../../../hooks/useMetricsSession', () => ({ useMetricsSession: vi.fn() }))
vi.mock('../../../hooks/useComparisonRegistrationData', () => ({
  useComparisonRegistrationData: vi.fn(),
}))
vi.mock('../../../hooks/useComparisonCancellationData', () => ({
  useComparisonCancellationData: vi.fn(),
}))
vi.mock('../../../hooks/useComparisonWaitlistData', () => ({ useComparisonWaitlistData: vi.fn() }))

const NAMES: Record<number, string> = {
  9100001: 'Session 2',
  9100002: 'Session 3',
  9100003: 'Session 7',
  9100004: 'Session 8',
  9100005: 'Counselors',
  9100006: 'Session 9',
}
const ran = (...ids: number[]) =>
  ids.map((cm_id) => ({
    cm_id,
    name: NAMES[cm_id] ?? '',
    session_type: cm_id === 9100005 ? 'scit' : 'main',
  }))
/** With a length picked: Session 9 is on neither list, as it is at another length that season. */
const RUN: SessionsRun = {
  byLength: true,
  current: ran(9100001, 9100002, 9100003, 9100005),
  prior: ran(9100001, 9100002, 9100004, 9100005),
}

function scope(sessionsRun: SessionsRun | undefined = RUN) {
  vi.mocked(useMetricsSession).mockReturnValue({
    selectedSessionCmId: null,
    sessions: [],
    sessionsRun,
    activeSessionTypes: ['main', 'embedded', 'ag', 'quest', 'scit', 'tli'],
    compareYear: 2026,
    isComparing: true,
    durationParam: undefined,
    filterOptions: {},
    viewMode: 'all',
    selectedTeenType: null,
  } as unknown as ReturnType<typeof useMetricsSession>)
}
const loaded = (primary: object, comparison: object) =>
  ({
    primary: { data: primary, isLoading: false, error: null, refetch: vi.fn() },
    comparison: { data: comparison, isLoading: false, error: null },
  }) as never

const card = (title: string) => screen.getByText(title).closest('.card-lodge') as HTMLElement
const rowOf = (title: string, name: string) =>
  within(card(title))
    .getAllByRole('row')
    .find((r) => r.firstElementChild?.textContent.startsWith(name))
const cells = (title: string, name: string) =>
  within(rowOf(title, name) as HTMLElement)
    .getAllByRole('cell')
    .map((c) => c.textContent)

/** The sessions a table lists, top to bottom, by the name each row opens with. */
const sessionsIn = (title: string) =>
  within(card(title))
    .getAllByRole('row')
    .slice(1)
    .map((r) => r.firstElementChild?.firstChild?.textContent)

/** The compare season's own session list is still loading, or failed. */
const listsNotIn = (state: { sessionsRunLoading?: boolean; sessionsRunError?: Error }) => {
  const retrySessionsRun = vi.fn()
  vi.mocked(useMetricsSession).mockReturnValue({
    ...vi.mocked(useMetricsSession)(),
    sessionsRun: undefined,
    sessionsRunLoading: false,
    sessionsRunError: null,
    retrySessionsRun,
    ...state,
  })
  return retrySessionsRun
}
/** False labels are never shown as final: the busy cue covers them, or the error stands in for them. */
const expectBusy = () => {
  expect(screen.getByText('Loading 2026…')).toBeInTheDocument()
  expect(card('Session Details').closest('[inert]')).not.toBeNull()
}
const expectPairingError = (retry: () => void) => {
  expect(screen.getByText(/Failed to load session pairing data: no list/)).toBeInTheDocument()
  expect(screen.queryByText('Session Details')).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(retry).toHaveBeenCalledOnce()
}

beforeEach(() => scope())

describe('Registration › Overview', () => {
  const metrics = (by_session: object[], total_enrolled = 90) => ({
    total_enrolled,
    total_waitlisted: 0,
    total_cancelled: 0,
    by_gender: [],
    by_grade: [],
    by_years_at_camp: [],
    new_vs_returning: {
      new_count: 0,
      returning_count: 0,
      new_percentage: 0,
      returning_percentage: 0,
    },
    by_session,
  })
  const enrolled = (id: number, count: number) => ({
    session_cm_id: id,
    session_name: NAMES[id],
    session_type: id === 9100005 ? 'scit' : 'main',
    count,
    capacity: 60,
    utilization: (count / 60) * 100,
  })
  const show = (current: object[], prior: object[]) => {
    vi.mocked(useComparisonRegistrationData).mockReturnValue(
      loaded(metrics(current), metrics(prior))
    )
    render(<RegistrationOverview />)
  }

  it('a teen program running with nobody enrolled yet is at 0, not "not offered" and not GONE', () => {
    show([enrolled(9100001, 50)], [enrolled(9100001, 40), enrolled(9100005, 6)])
    expect(cells('Session Details', 'Counselors')).toEqual(['Counselors', '0', '—', '—', '6', '−6'])
    expect(cells('Session Enrollment Comparison', 'Counselors')).toEqual([
      'Counselors',
      '0',
      '6',
      '−6(−100.0%)',
    ])
    expect(screen.queryByText('not offered in 2027')).not.toBeInTheDocument()
    // Total placements: the row adds no capacity
    expect(cells('Session Details', 'Total placements')).toEqual([
      'Total placements',
      '50',
      '60',
      '83.3%',
      '46',
      '+4',
    ])
  })

  it('a session last season ran with nobody in it by that day is at 0 there, not NEW', () => {
    show([enrolled(9100001, 50), enrolled(9100002, 9)], [enrolled(9100001, 40)])
    expect(cells('Session Details', 'Session 3').slice(-2)).toEqual(['0', '+9'])
    expect(cells('Session Enrollment Comparison', 'Session 3').slice(1)).toEqual(['9', '0', '+9'])
  })

  it('a session only one season ran still reads NEW, GONE and "not offered"', () => {
    show([enrolled(9100003, 9)], [enrolled(9100004, 7)])
    expect(cells('Session Enrollment Comparison', 'Session 7').at(-1)).toBe('NEW')
    expect(cells('Session Enrollment Comparison', 'Session 8').at(-1)).toBe('GONE')
    expect(rowOf('Session Details', 'Session 8')).toHaveTextContent('not offered in 2027')
  })

  it('Session Details says a session runs at another length, not that it is not offered, in its copy too', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    // A length is picked: Session 9 ran it last season, and runs another one this season
    show([enrolled(9100001, 50)], [enrolled(9100006, 7), enrolled(9100004, 3)])
    const row = rowOf('Session Details', 'Session 9') as HTMLElement
    expect(within(row).getByText('another length in 2027')).toBeInTheDocument()
    expect(row).not.toHaveTextContent('not offered')
    expect(cells('Session Details', 'Session 9').slice(1)).toEqual(['—', '—', '—', '7', '−7'])
    expect(rowOf('Session Details', 'Session 8')).toHaveTextContent('not offered in 2027')

    fireEvent.click(within(card('Session Details')).getByRole('button', { name: /^copy/i }))
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled())
    const copied = String(writeText.mock.calls[0]?.[0])
    expect(copied).toContain('Session 9 (another length in 2027)')
    expect(copied).toContain('Session 8 (not offered in 2027)')
  })

  it('the comparison table says another length too, each way, in place of GONE and NEW', () => {
    const TABLE = 'Session Enrollment Comparison'
    show([enrolled(9100001, 50)], [enrolled(9100006, 7), enrolled(9100004, 3)])
    expect(cells(TABLE, 'Session 9').slice(1)).toEqual(['0', '7', 'another length in 2027'])
    expect(cells(TABLE, 'Session 8').at(-1)).toBe('GONE')
    cleanup()

    // The other way round: Session 9 runs the picked length this season, and ran another one last season
    show([enrolled(9100006, 7), enrolled(9100003, 9)], [enrolled(9100001, 40)])
    expect(cells(TABLE, 'Session 9').slice(1)).toEqual(['7', '0', 'another length in 2026'])
    expect(cells(TABLE, 'Session 7').at(-1)).toBe('NEW')
  })

  // One lineage can hold two types: a session that was a quest last season is off At Camp's list for its type
  it('says nothing of length with no length picked', () => {
    scope({ ...RUN, byLength: false })
    show([enrolled(9100001, 50)], [enrolled(9100006, 7)])
    expect(cells('Session Enrollment Comparison', 'Session 9').at(-1)).toBe('GONE')
    expect(rowOf('Session Details', 'Session 9')).toHaveTextContent('not offered in 2027')
    cleanup()

    show([enrolled(9100006, 7)], [enrolled(9100001, 40)])
    expect(cells('Session Enrollment Comparison', 'Session 9').at(-1)).toBe('NEW')
  })

  it('keeps the added rows off the session charts', () => {
    show([enrolled(9100001, 50)], [enrolled(9100001, 40), enrolled(9100005, 6)])
    expect(screen.getByText('2027 Session').closest('.card-lodge')).not.toHaveTextContent(
      'Counselors'
    )
  })

  it('is busy until both seasons have listed their sessions', () => {
    listsNotIn({ sessionsRunLoading: true })
    show([enrolled(9100001, 50)], [enrolled(9100005, 6)])
    expectBusy()
  })

  it('says a session list failed, with Try again', () => {
    const retry = listsNotIn({ sessionsRunError: new Error('no list') })
    show([enrolled(9100001, 50)], [enrolled(9100005, 6)])
    expectPairingError(retry)
  })
})

describe('Registration › Cancellations', () => {
  const metrics = (by_session: object[]) => ({
    total_cancelled: 10,
    was_enrolled: 5,
    was_waitlisted: 0,
    was_applied: 0,
    other_prior_status: 0,
    has_other_sessions: 0,
    no_other_sessions: 10,
    total_re_enrolled: 0,
    session_swap_count: 0,
    true_departure_count: 10,
    time_to_cancellation_buckets: [],
    by_registration_month: [],
    by_grade: [],
    by_gender: [],
    by_session,
  })
  const cancelled = (id: number, total_cancelled: number) => ({
    session_cm_id: id,
    session_name: NAMES[id],
    total_cancelled,
    was_enrolled: 0,
    was_waitlisted: 0,
    has_other_sessions: 0,
    no_other_sessions: total_cancelled,
  })
  const TABLE = 'Cancellations by Session Comparison'
  const show = (current: object[], prior: object[]) => {
    vi.mocked(useComparisonCancellationData).mockReturnValue(
      loaded(metrics(current), metrics(prior))
    )
    render(<CancellationAnalysis />)
  }

  it('pairs a session with no cancellations in one season, and still says NEW and GONE for a real one', () => {
    show(
      [cancelled(9100001, 4), cancelled(9100003, 2)],
      [cancelled(9100002, 6), cancelled(9100004, 1)]
    )
    expect(cells(TABLE, 'Session 2').slice(1)).toEqual(['4', '0', '+4'])
    expect(cells(TABLE, 'Session 3').slice(1)).toEqual(['0', '6', '−6(−100.0%)'])
    expect(cells(TABLE, 'Session 7').at(-1)).toBe('NEW')
    expect(cells(TABLE, 'Session 8').at(-1)).toBe('GONE')
  })

  it('Session Details shows 0 and the change for a session last season ran, a dash for one it did not', () => {
    show([cancelled(9100001, 4), cancelled(9100003, 2)], [cancelled(9100002, 6)])
    expect(cells('Session Details', 'Session 2').slice(-2)).toEqual(['0', '+4'])
    expect(cells('Session Details', 'Session 7').slice(-2)).toEqual(['—', '—'])
  })

  it('Session Details lists the same sessions as the comparison table, in its order', () => {
    show(
      [cancelled(9100003, 2), cancelled(9100001, 4)],
      [cancelled(9100002, 6), cancelled(9100004, 1)]
    )
    expect(sessionsIn('Session Details')).toEqual(sessionsIn(TABLE))
    // Runs this season with nobody cancelled: a true 0 in every column
    expect(cells('Session Details', 'Session 3')).toEqual([
      'Session 3',
      ...Array<string>(8).fill('0'),
      '6',
      '−6',
    ])
    // Not offered this season: no figures of its own
    expect(cells('Session Details', 'Session 8')).toEqual([
      'Session 8 not offered in 2027',
      ...Array<string>(8).fill('—'),
      '1',
      '−1',
    ])
  })

  it('Session Details says a session runs at another length, not that it is not offered', () => {
    // A length is picked: Session 9 ran it last season, and runs another one this season
    show([cancelled(9100001, 4)], [cancelled(9100006, 3), cancelled(9100004, 1)])
    expect(cells('Session Details', 'Session 9')).toEqual([
      'Session 9 another length in 2027',
      ...Array<string>(8).fill('—'),
      '3',
      '−3',
    ])
    expect(rowOf('Session Details', 'Session 8')).toHaveTextContent('not offered in 2027')
  })

  it('the comparison table says another length too, each way, in place of GONE and NEW', () => {
    show([cancelled(9100001, 4)], [cancelled(9100006, 3), cancelled(9100004, 1)])
    expect(cells(TABLE, 'Session 9').slice(1)).toEqual(['0', '3', 'another length in 2027'])
    expect(cells(TABLE, 'Session 8').at(-1)).toBe('GONE')
    cleanup()

    show([cancelled(9100006, 3), cancelled(9100003, 2)], [cancelled(9100001, 4)])
    expect(cells(TABLE, 'Session 9').slice(1)).toEqual(['3', '0', 'another length in 2026'])
    expect(cells(TABLE, 'Session 7').at(-1)).toBe('NEW')
  })

  it('keeps both session tables when nobody is on any session this season', () => {
    show([], [cancelled(9100002, 6)])
    expect(cells(TABLE, 'Session 3').slice(1)).toEqual(['0', '6', '−6(−100.0%)'])
    expect(cells('Session Details', 'Session 3').slice(-3)).toEqual(['0', '6', '−6'])
  })

  it('Session Details adds no row with Compare off', () => {
    scope()
    vi.mocked(useMetricsSession).mockReturnValue({
      ...vi.mocked(useMetricsSession)(),
      compareYear: null,
      isComparing: false,
    })
    vi.mocked(useComparisonCancellationData).mockReturnValue(
      loaded(metrics([cancelled(9100001, 4)]), undefined as never)
    )
    render(<CancellationAnalysis />)
    expect(sessionsIn('Session Details')).toEqual(['Session 2'])
    expect(cells('Session Details', 'Session 2')).toHaveLength(9)
  })

  it('is busy until both seasons have listed their sessions', () => {
    listsNotIn({ sessionsRunLoading: true })
    show([cancelled(9100001, 4)], [cancelled(9100002, 6)])
    expectBusy()
  })

  it('says a session list failed, with Try again', () => {
    const retry = listsNotIn({ sessionsRunError: new Error('no list') })
    show([cancelled(9100001, 4)], [cancelled(9100002, 6)])
    expectPairingError(retry)
  })
})

describe('Registration › Waitlist', () => {
  const metrics = (by_session: object[]) => ({
    total_waitlisted: 5,
    waitlisted_no_enrollment: 2,
    waitlisted_has_enrollment: 3,
    total_accepted: 0,
    total_declined: 0,
    by_grade: [],
    by_gender: [],
    by_session,
  })
  const waitlisted = (id: number, n: number) => ({
    session_cm_id: id,
    session_name: NAMES[id],
    waitlisted: n,
    no_enrollment: n,
    has_enrollment: 0,
    accepted: 0,
    declined: 0,
    enrolled_in: [],
  })
  const TABLE = 'Waitlist by Session Comparison'

  const show = (current: object[], prior: object[]) => {
    vi.mocked(useComparisonWaitlistData).mockReturnValue(loaded(metrics(current), metrics(prior)))
    render(<WaitlistAnalysis />)
  }

  it('is busy until both seasons have listed their sessions', () => {
    listsNotIn({ sessionsRunLoading: true })
    show([waitlisted(9100001, 4)], [waitlisted(9100002, 6)])
    expectBusy()
  })

  it('says a session list failed, with Try again', () => {
    const retry = listsNotIn({ sessionsRunError: new Error('no list') })
    show([waitlisted(9100001, 4)], [waitlisted(9100002, 6)])
    expectPairingError(retry)
  })

  it('Session Details lists the same sessions as the comparison table, in its order', () => {
    show(
      [waitlisted(9100003, 2), waitlisted(9100001, 4)],
      [waitlisted(9100002, 6), waitlisted(9100004, 1)]
    )
    expect(sessionsIn('Session Details')).toEqual(sessionsIn(TABLE))
    // Runs this season with no waitlist: a true 0 in every column
    expect(cells('Session Details', 'Session 3')).toEqual([
      'Session 3',
      ...Array<string>(5).fill('0'),
      '6',
      '−6',
    ])
    // Not offered this season: no figures of its own
    expect(cells('Session Details', 'Session 8')).toEqual([
      'Session 8 not offered in 2027',
      ...Array<string>(5).fill('—'),
      '1',
      '−1',
    ])
  })

  it('Session Details says a session runs at another length, not that it is not offered', () => {
    // A length is picked: Session 9 ran it last season, and runs another one this season
    show([waitlisted(9100001, 4)], [waitlisted(9100006, 3), waitlisted(9100004, 1)])
    expect(cells('Session Details', 'Session 9')).toEqual([
      'Session 9 another length in 2027',
      ...Array<string>(5).fill('—'),
      '3',
      '−3',
    ])
    expect(rowOf('Session Details', 'Session 8')).toHaveTextContent('not offered in 2027')
  })

  it('the comparison table says another length too, each way, in place of GONE and NEW', () => {
    show([waitlisted(9100001, 4)], [waitlisted(9100006, 3), waitlisted(9100004, 1)])
    expect(cells(TABLE, 'Session 9').slice(1)).toEqual(['0', '3', 'another length in 2027'])
    expect(cells(TABLE, 'Session 8').at(-1)).toBe('GONE')
    cleanup()

    show([waitlisted(9100006, 3), waitlisted(9100003, 2)], [waitlisted(9100001, 4)])
    expect(cells(TABLE, 'Session 9').slice(1)).toEqual(['3', '0', 'another length in 2026'])
    expect(cells(TABLE, 'Session 7').at(-1)).toBe('NEW')
  })

  it('keeps both session tables when nobody is on any session this season', () => {
    show([], [waitlisted(9100002, 6)])
    expect(cells(TABLE, 'Session 3').slice(1)).toEqual(['0', '6', '−6(−100.0%)'])
    expect(cells('Session Details', 'Session 3').slice(-3)).toEqual(['0', '6', '−6'])
  })

  it('pairs a session with no waitlist in one season, and still says NEW for a real one', () => {
    show([waitlisted(9100001, 4), waitlisted(9100003, 2)], [waitlisted(9100002, 6)])
    expect(cells(TABLE, 'Session 2').slice(1)).toEqual(['4', '0', '+4'])
    expect(cells(TABLE, 'Session 3').slice(1)).toEqual(['0', '6', '−6(−100.0%)'])
    expect(cells(TABLE, 'Session 7').at(-1)).toBe('NEW')
    expect(cells('Session Details', 'Session 2').slice(-2)).toEqual(['0', '+4'])
    expect(cells('Session Details', 'Session 7').slice(-2)).toEqual(['—', '—'])
  })
})
