/**
 * scopeLine — the line under each Analytics title that says what the page counts (PR 4).
 *
 * Pick 1A (owner, 2026-10-14) replaces the old subtitle with it: the season (or seasons) the page
 * reads, the scope the session filter picked, what that scope leaves out, the page's unit (board
 * 8: the plan's wording plus the lead's per-page proposals), and the standing "Summer only" note.
 */
import { afterEach, describe, it, expect } from 'vitest'
import { setSessionNames } from '../../utils/sessionNameBook'
import type { AnalyticsPick } from '../../utils/analyticsPick'
import { faceOf, outsideSummer, scopeLine, scopeWho, scopeWords, severalWords } from './scopeLine'

const atCamp = { label: 'At Camp', left: 'Quests and Teens not counted' }

describe('scopeWords — what the session filter picked, and what it leaves out', () => {
  const base = {
    viewMode: 'sessions' as const,
    selectedSession: undefined,
    selectedDuration: null,
    selectedTeenType: null,
  }

  it('At Camp leaves out Quests and Teens', () => {
    expect(scopeWords(base)).toEqual(atCamp)
  })

  it('All Summer leaves nothing out', () => {
    expect(scopeWords({ ...base, viewMode: 'all' })).toEqual({ label: 'All Summer', left: null })
  })

  it('Quests leaves out At Camp and Teens', () => {
    expect(scopeWords({ ...base, viewMode: 'quests' })).toEqual({
      label: 'Quests',
      left: 'At Camp and Teens not counted',
    })
  })

  it('Teens leaves out At Camp and Quests', () => {
    expect(scopeWords({ ...base, viewMode: 'teens' })).toEqual({
      label: 'Teens',
      left: 'At Camp and Quests not counted',
    })
  })

  it('one session leaves out the others', () => {
    expect(scopeWords({ ...base, selectedSession: { name: 'Session 2' } })).toEqual({
      label: 'Session 2',
      left: 'other sessions not counted',
    })
  })

  describe('a session staff gave a short name', () => {
    afterEach(() => setSessionNames([]))

    it('is called by it on the picker, the title line and the print header', () => {
      setSessionNames([
        {
          year: 2027,
          cm_id: 1000200,
          name: 'Session 2',
          session_type: 'main',
          parent_id: 0,
          short_name: 'Second Session',
          tiny_name: '',
        },
      ])
      const picked = { ...base, selectedSession: { name: 'Session 2', year: 2027 } }
      expect(scopeWho(picked)).toBe('Second Session')
      expect(scopeWords(picked).label).toBe('Second Session')
    })
  })

  it('a length leaves out the other lengths', () => {
    expect(scopeWords({ ...base, selectedDuration: '2-week' })).toEqual({
      label: 'At Camp · 2 Week',
      follows: 'At Camp 2 Week',
      left: 'other session lengths, Quests and Teens not counted',
    })
  })

  it('a length beside a Quests, Teens or All Summer view still reads At Camp, as the pages count it', () => {
    for (const viewMode of ['all', 'quests', 'teens'] as const) {
      expect(scopeWords({ ...base, viewMode, selectedDuration: '3-week' }).label).toBe(
        'At Camp · 3 Week'
      )
    }
  })

  it('one source for the words: a session or teen program beside a length reads the session or program', () => {
    expect(
      scopeWords({ ...base, selectedSession: { name: 'Session 2' }, selectedDuration: '2-week' })
        .label
    ).toBe('Session 2')
    expect(scopeWords({ ...base, selectedTeenType: 'tli', selectedDuration: '2-week' }).label).toBe(
      'TLI'
    )
  })

  it('one teen program leaves out the other sessions', () => {
    expect(scopeWords({ ...base, selectedTeenType: 'scit' })).toEqual({
      label: 'SCIT',
      left: 'other sessions not counted',
    })
  })
})

describe('scopeLine — per page', () => {
  it('Velocity names no unit: Applications counts campers and Enrolled camper-sessions, and the page says which', () => {
    expect(scopeLine('/analytics/trends/velocity', 2026, atCamp)).toMatchObject({ unit: null })
  })

  it('Today names no unit: it mixes campers and camper-sessions, and each card names its own', () => {
    expect(scopeLine('/analytics/today', 2027, atCamp)).toEqual({
      head: '2027 · At Camp',
      left: 'Quests and Teens not counted',
      unit: null,
    })
  })

  it('every page with a length picked counts camp sessions only, and says so', () => {
    const length = scopeWords({
      viewMode: 'sessions',
      selectedSession: undefined,
      selectedDuration: '2.5-week',
      selectedTeenType: null,
    })
    expect(scopeLine('/analytics/today', 2027, length)).toEqual({
      head: '2027 · At Camp · 2.5 Week',
      left: 'other session lengths, Quests and Teens not counted',
      unit: null,
    })
    for (const path of [
      '/analytics/registration/overview',
      '/analytics/registration/geo',
      '/analytics/registration/forecast',
      '/analytics/trends',
      '/analytics/trends/velocity',
    ]) {
      expect(scopeLine(path, 2027, length).left).toBe(
        'other session lengths, Quests and Teens not counted'
      )
    }
  })

  it('Registration Overview: the season, the scope, campers', () => {
    expect(scopeLine('/analytics/registration/overview', 2026, atCamp)).toEqual({
      head: '2026 · At Camp',
      left: 'Quests and Teens not counted',
      unit: 'counted in campers',
    })
  })

  it('Retention reads last season into this one, over last year’s campers', () => {
    expect(scopeLine('/analytics/retention', 2026, atCamp)).toEqual({
      head: '2025 → 2026 · At Camp',
      left: "follows 2025's At Camp campers",
      unit: 'any summer program in 2026 counts as returning',
    })
  })

  it.each(['/analytics/retention', '/analytics/retention/flow'])(
    '%s says whose campers it follows and what counts as returning',
    (path) => {
      expect(
        scopeLine(path, 2027, {
          label: 'At Camp · 1 Week',
          follows: 'At Camp 1 Week',
          left: 'other session lengths not counted',
        })
      ).toEqual({
        head: '2026 → 2027 · At Camp · 1 Week',
        left: "follows 2026's At Camp 1 Week campers",
        unit: 'any summer program in 2027 counts as returning',
      })
      expect(scopeLine(path, 2027, atCamp).left).toBe("follows 2026's At Camp campers")
      expect(
        scopeLine(path, 2027, { label: 'Session 2', left: 'other sessions not counted' }).left
      ).toBe("follows 2026's Session 2 campers")
      expect(scopeLine(path, 2027, { label: 'All Summer', left: null }).left).toBe(
        "follows all of 2026's summer campers"
      )
    }
  )

  it('Trends keeps its own line: its enrollment half still leaves other programs out', () => {
    expect(scopeLine('/analytics/trends', 2027, atCamp).left).toBe('Quests and Teens not counted')
  })

  it('a page that counts no returns keeps "other lengths not counted"', () => {
    const oneWeek = {
      label: 'At Camp · 1 Week',
      follows: 'At Camp 1 Week',
      left: 'other session lengths not counted',
    }
    expect(scopeLine('/analytics/registration/overview', 2026, oneWeek).left).toBe(
      'other session lengths not counted'
    )
  })

  it.each([
    ['/analytics/retention/bunks', 'Bunk Analysis'],
    ['/analytics/retention/staff', 'Staff Analysis'],
  ])('%s reads every cabin and says the filter does not apply', (path) => {
    expect(scopeLine(path, 2026, atCamp)).toEqual({
      head: '2025 → 2026 · every 2025 cabin',
      left: "the session filter doesn't apply here",
      unit: "counted in last year's campers",
    })
  })

  it('Trends Overview reads five seasons', () => {
    expect(scopeLine('/analytics/trends', 2026, atCamp).head).toBe('2022–2026 · At Camp')
  })

  it('Day 1 reads three seasons, in campers', () => {
    const l = scopeLine('/analytics/registration/day1', 2026, atCamp)
    expect(l.head).toBe('2024–2026 · At Camp')
    expect(l.unit).toBe('counted in campers')
  })

  it.each([
    ['/analytics/registration/geo', 'counted in campers'],
    ['/analytics/registration/waitlist', 'counted in campers'],
    ['/analytics/registration/cancellations', 'counted in campers'],
    ['/analytics/registration/availability', null],
    ['/analytics/registration/forecast', null],
    ['/analytics/trends/cancellations', 'counted in cancelled camper-sessions'],
  ])('%s is %s', (path, unit) => {
    expect(scopeLine(path, 2026, atCamp).unit).toBe(unit)
  })

  it('All Summer has nothing left out', () => {
    expect(
      scopeLine('/analytics/registration/overview', 2026, { label: 'All Summer', left: null }).left
    ).toBeNull()
  })

  // Forecast shows them since kindred#3696, below its summer total and only with all of summer picked
  it.each([
    [
      '/analytics/registration/overview',
      'At Camp',
      'Summer only: Family Camp, B*Mitzvah and winter programs are only on Forecast',
    ],
    [
      '/analytics/registration/forecast',
      'All Summer',
      'Weekend and Bay Area programs are below the summer total, never in it',
    ],
    [
      '/analytics/registration/forecast',
      'At Camp',
      'Summer only: All Summer also shows the weekend and Bay Area programs',
    ],
  ])('says where the programs outside summer are: %s, %s', (path, label, words) => {
    expect(outsideSummer(path, { label, left: null })).toBe(words)
  })
})

describe('several things picked at once (#3513)', () => {
  const sessions = [
    { cm_id: 1004, name: 'Session 4', session_type: 'main' },
    { cm_id: 1002, name: 'Session 2', session_type: 'main' },
    { cm_id: 1101, name: 'River Quest', session_type: 'quest' },
  ]
  const words = (pick: Partial<AnalyticsPick>) =>
    severalWords({ groups: [], sessions: [], lengths: [], ...pick }, sessions)

  it('names them in the order of the list, whole groups by their own name', () => {
    expect(words({ sessions: [1101, 1002, 1004] }).names).toEqual([
      'Session 4',
      'Session 2',
      'River Quest',
    ])
    expect(words({ groups: ['quests', 'scit', 'tli'], sessions: [1002] }).names).toEqual([
      'Session 2',
      'Quests',
      'Teens',
    ])
    expect(words({ groups: ['camp', 'tli'] }).names).toEqual(['At Camp', 'TLI'])
  })

  it('counts the sessions it has no name for yet', () => {
    expect(words({ sessions: [1, 2] }).names).toEqual(['2 sessions'])
  })

  it('says what is left out', () => {
    expect(words({ sessions: [1002, 1004] }).left).toBe('other sessions not counted')
    expect(words({ groups: ['camp', 'quests'] }).left).toBe('Teens not counted')
    expect(words({ groups: ['quests', 'scit', 'tli'] }).left).toBe('At Camp not counted')
    expect(words({ groups: ['camp', 'scit'] }).left).toBe('other sessions not counted')
    expect(words({ groups: ['camp'], lengths: ['1-week', '2-week'] })).toEqual({
      names: ['1 Week', '2 Week'],
      left: 'other session lengths, Quests and Teens not counted',
      lengths: true,
    })
  })

  it('reads as one label in the title line', () => {
    const none = {
      viewMode: null,
      selectedSession: undefined,
      selectedDuration: null,
      selectedTeenType: null,
    }
    expect(scopeWords({ ...none, several: words({ sessions: [1002, 1004] }) })).toEqual({
      label: 'Session 4 + Session 2',
      left: 'other sessions not counted',
    })
    const lengths = words({ groups: ['camp'], lengths: ['2-week', '3-week'] })
    expect(scopeWords({ ...none, several: lengths })).toEqual({
      label: 'At Camp · 2 Week + 3 Week',
      follows: 'At Camp 2 Week and 3 Week',
      left: 'other session lengths, Quests and Teens not counted',
    })
    expect(scopeWho({ ...none, several: lengths })).toBe('At Camp')
  })

  it('fits the button: two names while they are short, else the first and how many more', () => {
    expect(faceOf(['Session 2', 'Session 4'])).toBe('Session 2, Session 4')
    expect(faceOf(['Session 2', 'Session 4', 'Quests'])).toBe('Session 2, Session 4 +1')
    expect(faceOf(['A long session name of its own', 'Session 4', 'Quests'])).toBe(
      'A long session name of its own +2'
    )
    expect(faceOf(['Session 2'])).toBe('Session 2')
  })
})
