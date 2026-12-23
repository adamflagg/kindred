/**
 * metricsControls — which of Analytics' controls show on a page, and why one is disabled.
 *
 * PR 4 pick 4B (owner, 2026-10-14): a control that does nothing on a page is shown disabled with
 * the reason written inside it, instead of vanishing. That includes the two that used to show
 * but do nothing (Compare on Day 1, Expanded analysis on Trends › Cancellations). On an empty
 * season (board 9 A) every control that would otherwise work reads "no {year} enrollments yet";
 * the session picker stays live.
 */
import { describe, it, expect } from 'vitest'
import { lengthScopeOf, metricsControls } from './metricsControls'

const full = { scopeHasTeens: true, emptyYear: null }

describe('metricsControls — which controls a section shows', () => {
  it('Registration shows Compare only', () => {
    const c = metricsControls('/analytics/registration/overview', full)
    expect(c.compare).toEqual({ shown: true, reason: null })
    expect(c.expanded.shown).toBe(false)
    expect(c.teen.shown).toBe(false)
  })

  it('Trends shows Expanded analysis only', () => {
    const c = metricsControls('/analytics/trends', full)
    expect(c.expanded).toEqual({ shown: true, reason: null })
    expect(c.compare.shown).toBe(false)
    expect(c.teen.shown).toBe(false)
  })

  it('Retention shows the teen box only', () => {
    const c = metricsControls('/analytics/retention', full)
    expect(c.teen).toEqual({ shown: true, reason: null })
    expect(c.compare.shown).toBe(false)
    expect(c.expanded.shown).toBe(false)
  })
})

describe('metricsControls — disabled with the reason inside (4B)', () => {
  it.each([
    ['/analytics/registration/forecast', 'not on Forecast'],
    ['/analytics/registration/availability', 'not on Availability'],
    ['/analytics/registration/day1', 'not on Day 1'],
  ])('Compare on %s reads "%s"', (path, reason) => {
    expect(metricsControls(path, full).compare).toEqual({ shown: true, reason })
  })

  it('Compare works on the other Registration pages', () => {
    for (const p of ['overview', 'geo', 'waitlist', 'cancellations']) {
      expect(metricsControls(`/analytics/registration/${p}`, full).compare.reason).toBeNull()
    }
    expect(metricsControls('/analytics/registration', full).compare.reason).toBeNull()
  })

  it.each([
    ['/analytics/trends/velocity', 'not on Velocity'],
    ['/analytics/trends/cancellations', 'not on Cancellations'],
  ])('Expanded analysis on %s reads "%s"', (path, reason) => {
    expect(metricsControls(path, full).expanded).toEqual({ shown: true, reason })
  })

  it('the teen box needs a scope with teens', () => {
    const c = metricsControls('/analytics/retention/flow', { ...full, scopeHasTeens: false })
    expect(c.teen).toEqual({ shown: true, reason: 'needs Teens or All Summer' })
  })

  it.each([
    ['/analytics/retention/bunks', 'Bunk Analysis'],
    ['/analytics/retention/staff', 'Staff Analysis'],
  ])('on %s the teen box and the picker are not used', (path, label) => {
    const c = metricsControls(path, full)
    expect(c.teen).toEqual({ shown: true, reason: `not on ${label}` })
    expect(c.pickerUsed).toBe(false)
  })

  it('the picker is used everywhere else', () => {
    for (const p of [
      '/analytics/registration/overview',
      '/analytics/retention',
      '/analytics/retention/flow',
      '/analytics/trends/velocity',
    ]) {
      expect(metricsControls(p, full).pickerUsed).toBe(true)
    }
  })
})

describe('metricsControls — empty season (board 9 A)', () => {
  const empty = { scopeHasTeens: true, emptyYear: 2027 }

  it('a working control reads "no 2027 enrollments yet"', () => {
    expect(metricsControls('/analytics/registration/overview', empty).compare.reason).toBe(
      'no 2027 enrollments yet'
    )
    expect(metricsControls('/analytics/trends', empty).expanded.reason).toBe(
      'no 2027 enrollments yet'
    )
    expect(metricsControls('/analytics/retention', empty).teen.reason).toBe(
      'no 2027 enrollments yet'
    )
  })

  it('a control already off for its page keeps its own reason', () => {
    expect(metricsControls('/analytics/registration/forecast', empty).compare.reason).toBe(
      'not on Forecast'
    )
    expect(metricsControls('/analytics/retention/bunks', empty).teen.reason).toBe(
      'not on Bunk Analysis'
    )
  })

  it('the picker stays live', () => {
    expect(metricsControls('/analytics/registration/overview', empty).pickerUsed).toBe(true)
  })
})

describe('metricsControls — the Length picker (two pickers, owner 2026-12-22)', () => {
  const on = (lengthScope: Parameters<typeof metricsControls>[1]['lengthScope']) =>
    metricsControls('/analytics/registration/overview', { ...full, lengthScope })

  it('works with At Camp only', () => {
    expect(on({ kind: 'camp' }).length).toEqual({ shown: true, reason: null })
  })

  it('reads "At Camp only" with All Summer, Quests, Teens or a teen program picked', () => {
    expect(on({ kind: 'other' }).length).toEqual({ shown: true, reason: 'At Camp only' })
  })

  it("reads the session's own length with one camp session picked", () => {
    expect(on({ kind: 'session', length: '2 weeks' }).length).toEqual({
      shown: true,
      reason: '2 weeks',
    })
  })

  it('a session whose dates give no length falls back to "At Camp only"', () => {
    expect(on({ kind: 'session', length: null }).length.reason).toBe('At Camp only')
  })

  it('defaults to At Camp', () => {
    expect(metricsControls('/analytics/today', full).length.reason).toBeNull()
  })

  it('is not shown where the session filter is not used (one greyed face reads both)', () => {
    for (const p of ['/analytics/retention/bunks', '/analytics/retention/staff']) {
      expect(metricsControls(p, full).length.shown).toBe(false)
    }
  })

  it('stays live on an empty season, as the Who picker does', () => {
    const c = metricsControls('/analytics/today', { ...full, emptyYear: 2027 })
    expect(c.length.reason).toBeNull()
  })
})

describe('lengthScopeOf — what the first picker holds, read the way the pages count it', () => {
  const none = {
    selectedSessionCmId: null,
    selectedSession: undefined,
    selectedTeenType: null,
    selectedDuration: null,
    viewMode: 'sessions' as const,
  }
  const camp = (start: string, end: string, session_type = 'main') => ({
    session_type,
    start_date: start,
    end_date: end,
  })

  it.each([
    ['At Camp', {}, { kind: 'camp' }],
    ['At Camp with a length', { selectedDuration: '3-week' as const }, { kind: 'camp' }],
    ['All Summer', { viewMode: 'all' as const }, { kind: 'other' }],
    ['Quests', { viewMode: 'quests' as const }, { kind: 'other' }],
    ['Teens', { viewMode: 'teens' as const }, { kind: 'other' }],
    ['a teen program', { selectedTeenType: 'tli' as const }, { kind: 'other' }],
    // the pages count a length as At Camp whatever view the saved link names
    [
      'a length beside a Quests view',
      { selectedDuration: '2-week' as const, viewMode: 'quests' as const },
      { kind: 'camp' },
    ],
    // a teen program beside a length is the teen program, as the pages read it
    [
      'a teen program beside a length',
      { selectedTeenType: 'scit' as const, selectedDuration: '2-week' as const },
      { kind: 'other' },
    ],
  ])('%s', (_n, over, want) => {
    expect(lengthScopeOf({ ...none, ...over })).toEqual(want)
  })

  it('one camp session gives its own length, from its own dates', () => {
    const pick = (start: string, end: string, type = 'main') =>
      lengthScopeOf({
        ...none,
        selectedSessionCmId: 1,
        selectedSession: camp(start, end, type),
      })
    expect(pick('2026-06-15', '2026-06-28')).toEqual({ kind: 'session', length: '2 weeks' })
    expect(pick('2026-06-15', '2026-06-21')).toEqual({ kind: 'session', length: '1 week' })
    // an embedded session: its own length, not its parent's
    expect(pick('2026-06-15', '2026-06-30', 'embedded')).toEqual({
      kind: 'session',
      length: '2.5 weeks',
    })
  })

  it('a session beside a length is the session', () => {
    expect(
      lengthScopeOf({
        ...none,
        selectedSessionCmId: 1,
        selectedSession: camp('2026-06-15', '2026-06-28'),
        selectedDuration: '3-week',
      })
    ).toEqual({ kind: 'session', length: '2 weeks' })
  })

  it('a quest session has no length to read; one not loaded yet agrees with Who', () => {
    expect(
      lengthScopeOf({
        ...none,
        selectedSessionCmId: 1,
        selectedSession: camp('2026-06-15', '2026-06-28', 'quest'),
      })
    ).toEqual({ kind: 'session', length: null })
    // not loaded yet, or an id this season lacks: Who reads At Camp, so Length does not contradict it
    expect(lengthScopeOf({ ...none, selectedSessionCmId: 1 })).toEqual({ kind: 'camp' })
  })
})
