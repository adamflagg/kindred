/**
 * TDD tests for populate-from-previous-year utility functions.
 * Written FIRST before implementation.
 *
 * Tests cover:
 * - Session matching across years (through the session lineage map)
 * - Date shifting by one year
 * - Preview building from matched sessions and config
 */

import { describe, it, expect } from 'vitest'
import {
  matchSessions,
  type SessionPriceRow,
  shiftDateByOneYear,
  buildPreview,
  isEmptyValue,
  figureWrites,
  type SessionMatch,
  type SessionData,
  type ConfigRecordLike,
} from './populateUtils'
import { lineageMap, type LineageSpec } from '../../test/lineageFixtures'

// ── Helpers ──────────────────────────────────────────────────────────

function makeSession(cm_id: number, name: string, session_type: string, year: number): SessionData {
  return { cm_id, name, session_type, year }
}

function makeConfig(
  category: string,
  subcategory: string,
  config_key: string,
  value: unknown,
  id = `cfg_${config_key}_${subcategory}`
): ConfigRecordLike {
  return { id, category, subcategory, config_key, value }
}

// ── matchSessions ────────────────────────────────────────────────────

// Session lineages PR3: Populate pairs a session with last year's through the session lineage map
// (`sameSessionIn`), never by name. A session the map does not hold (AG and the other fold types)
// keeps the id rule: the same id and the same type.
describe('matchSessions', () => {
  /** Every session given its id lineage, plus `links` (lineage rows) on top. */
  const mapOf = (sessions: SessionData[], links: LineageSpec[] = []) => {
    const linked = new Set(links.map((l) => `${l.year}:${l.cm_id}`))
    return lineageMap([
      ...sessions
        .filter((s) => !linked.has(`${s.year}:${s.cm_id}`))
        .map((s) => ({ year: s.year, cm_id: s.cm_id, type: s.session_type })),
      ...links,
    ])
  }

  it('matches a session that kept its id', () => {
    const current = [makeSession(9100001, 'Session A', 'main', 2026)]
    const previous = [makeSession(9100001, 'Session A', 'main', 2025)]

    const result = matchSessions(current, previous, mapOf([...current, ...previous]))

    expect(result).toHaveLength(1)
    expect(result[0]!.matchType).toBe('cm_id')
    expect(result[0]!.currentSession.cm_id).toBe(9100001)
    expect(result[0]!.previousSession!.cm_id).toBe(9100001)
  })

  // Changed in session lineages PR3: this used to match by name and type.
  it('does not match a new id with last year by name', () => {
    const current = [makeSession(9100002, 'Session B', 'main', 2026)]
    const previous = [makeSession(9100003, 'Session B', 'main', 2025)]

    const result = matchSessions(current, previous, mapOf([...current, ...previous]))

    expect(result).toHaveLength(1)
    expect(result[0]!.matchType).toBe('unmatched')
    expect(result[0]!.previousSession).toBeNull()
  })

  it('matches a renamed session with a new id through its lineage', () => {
    const current = [makeSession(9100004, 'Session C2', 'main', 2026)]
    const previous = [makeSession(9100005, 'Session C', 'main', 2025)]
    const lineages = mapOf(
      [],
      [
        { year: 2026, cm_id: 9100004, key: 'SUM:C' },
        { year: 2025, cm_id: 9100005, key: 'SUM:C' },
      ]
    )

    const result = matchSessions(current, previous, lineages)

    expect(result).toHaveLength(1)
    expect(result[0]!.matchType).toBe('alias')
    expect(result[0]!.currentSession.cm_id).toBe(9100004)
    expect(result[0]!.previousSession!.cm_id).toBe(9100005)
  })

  it('does not match a kept id the lineage says is another program', () => {
    const current = [makeSession(9100006, 'Session D', 'main', 2026)]
    const previous = [makeSession(9100006, 'Session E', 'main', 2025)]
    const lineages = mapOf(
      [],
      [
        { year: 2026, cm_id: 9100006, key: 'SUM:D' },
        { year: 2025, cm_id: 9100006, key: 'SUM:E' },
      ]
    )

    expect(matchSessions(current, previous, lineages)[0]!.matchType).toBe('unmatched')
  })

  it('matches nothing to a placeholder', () => {
    const current = [makeSession(9100007, 'Session F', 'main', 2026)]
    const previous = [makeSession(9100007, 'Session F', 'main', 2025)]
    const lineages = mapOf(
      [],
      [
        { year: 2026, cm_id: 9100007, key: 'SUM:F', role: 'placeholder' },
        { year: 2025, cm_id: 9100007, key: 'SUM:F' },
      ]
    )

    expect(matchSessions(current, previous, lineages)[0]!.matchType).toBe('unmatched')
  })

  it('marks new sessions as unmatched', () => {
    const current = [
      makeSession(9100001, 'Session A', 'main', 2026),
      makeSession(9100008, 'Brand New Session', 'main', 2026),
    ]
    const previous = [makeSession(9100001, 'Session A', 'main', 2025)]

    const result = matchSessions(current, previous, mapOf([...current, ...previous]))

    const matched = result.filter((m) => m.matchType !== 'unmatched')
    const unmatched = result.filter((m) => m.matchType === 'unmatched')

    expect(matched).toHaveLength(1)
    expect(unmatched).toHaveLength(1)
    expect(unmatched[0]!.currentSession.name).toBe('Brand New Session')
    expect(unmatched[0]!.previousSession).toBeNull()
  })

  it('matches a session the map does not hold (AG) by the same id and the same type', () => {
    const current = [
      makeSession(9100009, 'AG Session A', 'ag', 2026),
      makeSession(9100010, 'AG Session B', 'ag', 2026),
    ]
    const previous = [
      makeSession(9100009, 'AG Session A', 'ag', 2025),
      makeSession(9100010, 'Session G', 'main', 2025),
    ]

    const result = matchSessions(current, previous, mapOf([]))

    expect(result.map((m) => m.matchType)).toEqual(['cm_id', 'unmatched'])
  })

  it('matches a previous session the map does not hold (retired) by the same id and type', () => {
    // The map drops retired sessions; Populate still copies from last year's, retired or not.
    const current = [
      makeSession(9100016, 'Session J', 'main', 2026),
      makeSession(9100017, 'Session K', 'main', 2026),
    ]
    const previous = [
      makeSession(9100016, 'Session J', 'main', 2025),
      makeSession(9100017, 'Session K', 'quest', 2025),
    ]

    const result = matchSessions(current, previous, mapOf(current))

    expect(result.map((m) => m.matchType)).toEqual(['cm_id', 'unmatched'])
  })

  it('does not match an AG session by name', () => {
    const current = [makeSession(9100011, 'AG Session C', 'ag', 2026)]
    const previous = [makeSession(9100012, 'AG Session C', 'ag', 2025)]

    expect(matchSessions(current, previous, mapOf([]))[0]!.matchType).toBe('unmatched')
  })

  describe("a lone AG session pairs under its parent's match", () => {
    const ag = (cm_id: number, parent_id: number | null, year: number, name = `AG ${cm_id}`) => ({
      ...makeSession(cm_id, name, 'ag', year),
      parent_id,
    })
    const nonAg = (list: SessionData[]) => list.filter((s) => s.session_type !== 'ag')

    it("pairs it with last year's AG of the parent matched by id", () => {
      const current = [makeSession(9100001, 'Session A', 'main', 2026), ag(9100501, 9100001, 2026)]
      const previous = [makeSession(9100001, 'Session A', 'main', 2025), ag(9100401, 9100001, 2025)]

      const result = matchSessions(current, previous, mapOf(nonAg([...current, ...previous])))
      const agMatch = result.find((m) => m.currentSession.cm_id === 9100501)!

      expect(agMatch.previousSession?.cm_id).toBe(9100401)
      expect(agMatch.matchType).toBe('alias')
    })

    it('pairs it when the parent matched through the lineage under a new id', () => {
      const current = [makeSession(9100002, 'Session B', 'main', 2026), ag(9100502, 9100002, 2026)]
      const previous = [makeSession(9100003, 'Session B', 'main', 2025), ag(9100402, 9100003, 2025)]
      const lineages = mapOf(
        [],
        [
          { year: 2025, cm_id: 9100003, key: 'SUM:B' },
          { year: 2026, cm_id: 9100002, key: 'SUM:B' },
        ]
      )

      const result = matchSessions(current, previous, lineages)
      const parent = result.find((m) => m.currentSession.cm_id === 9100002)!
      const agMatch = result.find((m) => m.currentSession.cm_id === 9100502)!

      expect(parent.previousSession?.cm_id).toBe(9100003)
      expect(agMatch.previousSession?.cm_id).toBe(9100402)
    })

    it('leaves it unmatched when its parent has no match', () => {
      const current = [makeSession(9100004, 'Session C', 'main', 2026), ag(9100503, 9100004, 2026)]
      const previous = [makeSession(9100005, 'Session D', 'main', 2025), ag(9100403, 9100005, 2025)]

      const result = matchSessions(current, previous, mapOf(nonAg([...current, ...previous])))

      expect(result.find((m) => m.currentSession.cm_id === 9100503)!.matchType).toBe('unmatched')
    })

    it("leaves it unmatched when last year's parent had two AG sessions (ambiguous)", () => {
      const current = [makeSession(9100001, 'Session A', 'main', 2026), ag(9100501, 9100001, 2026)]
      const previous = [
        makeSession(9100001, 'Session A', 'main', 2025),
        ag(9100401, 9100001, 2025),
        ag(9100402, 9100001, 2025),
      ]

      const result = matchSessions(current, previous, mapOf(nonAg([...current, ...previous])))

      expect(result.find((m) => m.currentSession.cm_id === 9100501)!.matchType).toBe('unmatched')
    })

    it('leaves two lone-less siblings unmatched rather than guess which takes the one prior', () => {
      const current = [
        makeSession(9100001, 'Session A', 'main', 2026),
        ag(9100501, 9100001, 2026),
        ag(9100502, 9100001, 2026),
      ]
      const previous = [makeSession(9100001, 'Session A', 'main', 2025), ag(9100401, 9100001, 2025)]

      const result = matchSessions(current, previous, mapOf(nonAg([...current, ...previous])))

      expect(result.filter((m) => m.matchType === 'unmatched')).toHaveLength(2)
    })

    it('does not take an AG that already paired by id', () => {
      const current = [
        makeSession(9100001, 'Session A', 'main', 2026),
        ag(9100401, 9100001, 2026),
        ag(9100501, 9100001, 2026),
      ]
      const previous = [makeSession(9100001, 'Session A', 'main', 2025), ag(9100401, 9100001, 2025)]

      const result = matchSessions(current, previous, mapOf(nonAg([...current, ...previous])))

      expect(result.find((m) => m.currentSession.cm_id === 9100401)!.matchType).toBe('cm_id')
      expect(result.find((m) => m.currentSession.cm_id === 9100501)!.matchType).toBe('unmatched')
    })

    it('drops the summary unmatched count by the paired AG', () => {
      const current = [makeSession(9100001, 'Session A', 'main', 2026), ag(9100501, 9100001, 2026)]
      const previous = [makeSession(9100001, 'Session A', 'main', 2025), ag(9100401, 9100001, 2025)]
      const matches = matchSessions(current, previous, mapOf(nonAg([...current, ...previous])))

      const preview = buildPreview(matches, [], [], [], [], [], [], 2026)

      expect(preview.summary.unmatchedSessionNames).toEqual([])
    })
  })

  it('handles empty current sessions', () => {
    const result = matchSessions([], [makeSession(9100001, 'Session A', 'main', 2025)], mapOf([]))
    expect(result).toHaveLength(0)
  })

  it('handles empty previous sessions', () => {
    const current = [makeSession(9100001, 'Session A', 'main', 2026)]
    const result = matchSessions(current, [], mapOf(current))

    expect(result).toHaveLength(1)
    expect(result[0]!.matchType).toBe('unmatched')
  })

  it('reads a kept id under a new name as exact', () => {
    const current = [makeSession(9100001, 'Renamed Session', 'main', 2026)]
    const previous = [makeSession(9100001, 'Session A', 'main', 2025)]

    const result = matchSessions(current, previous, mapOf([...current, ...previous]))

    expect(result).toHaveLength(1)
    expect(result[0]!.matchType).toBe('cm_id')
  })

  it('an id CampMinder reused for another kind of session pairs with nothing, in the map or out (scan decision 4 on #3549)', () => {
    const current = [makeSession(1001, 'Reused Id', 'bmitzvah', 2026)]
    const previous = [makeSession(1001, 'Reused Id', 'teen', 2025)]

    // The map files the two seasons under their own id lineages (a lineage inherits a kept id only at the same type)
    expect(matchSessions(current, previous, mapOf([...current, ...previous]))[0]!.matchType).toBe(
      'unmatched'
    )
    // Out of the map (an out-of-scope type such as adult), the id rule asks for the same type too
    expect(matchSessions(current, previous, mapOf([]))[0]!.matchType).toBe('unmatched')
  })

  it('a kept id of the same type matches exactly, renamed or not, in the map or out', () => {
    const current = [makeSession(1001, 'Renamed', 'adult', 2026)]
    const previous = [makeSession(1001, 'Old Name', 'adult', 2025)]

    expect(matchSessions(current, previous, mapOf([...current, ...previous]))[0]!.matchType).toBe(
      'cm_id'
    )
    expect(matchSessions(current, previous, mapOf([]))[0]!.matchType).toBe('cm_id')
  })

  it('a retreat filed a season late pairs with its lineage prior, never with itself (lineage_season)', () => {
    // Each season's retreat sits one position before its filing year; last year's is the prior position
    const current = [makeSession(9100011, 'Retreat', 'teen', 2026)]
    const previous = [makeSession(9100010, 'Retreat', 'teen', 2025)]
    const map = mapOf(
      [],
      [
        { year: 2026, cm_id: 9100011, key: 'TEEN:retreat', position: 2025 },
        { year: 2025, cm_id: 9100010, key: 'TEEN:retreat', position: 2024 },
      ]
    )

    const result = matchSessions(current, previous, map)
    expect(result[0]!.previousSession?.cm_id).toBe(9100010)
  })

  it('a session filed a season late never pairs by its own id with another kind of session (scan decision 4 on #3549)', () => {
    // The map returns the retreat itself at the season asked; its id alone must not reach last year's session
    const current = [makeSession(9100012, 'Retreat', 'teen', 2026)]
    const previous = [makeSession(9100012, 'Reused Id', 'bmitzvah', 2025)]
    const map = mapOf(previous, [
      { year: 2026, cm_id: 9100012, key: 'TEEN:retreat', position: 2025 },
    ])

    expect(matchSessions(current, previous, map)[0]!.matchType).toBe('unmatched')
  })

  it('matches multiple sessions correctly', () => {
    const current = [
      makeSession(9100001, 'Session A', 'main', 2026),
      makeSession(9100002, 'Session B', 'main', 2026),
      makeSession(9100003, 'Session Ba', 'embedded', 2026),
      makeSession(9100004, 'AG Session B', 'ag', 2026),
    ]
    const previous = [
      makeSession(9100001, 'Session A', 'main', 2025),
      makeSession(9100002, 'Session B', 'main', 2025),
      makeSession(9100003, 'Session Ba', 'embedded', 2025),
      makeSession(9100004, 'AG Session B', 'ag', 2025),
    ]
    // AG is a fold type: the map holds only the others.
    const lineages = mapOf([...current, ...previous].filter((s) => s.session_type !== 'ag'))

    const result = matchSessions(current, previous, lineages)

    expect(result).toHaveLength(4)
    expect(result.every((m) => m.matchType === 'cm_id')).toBe(true)
  })

  it('does not double-match a previous session', () => {
    // Two parts of one program this year, one session last year: only one takes it
    const current = [
      makeSession(9100013, 'Session H1', 'main', 2026),
      makeSession(9100014, 'Session H2', 'main', 2026),
    ]
    const previous = [makeSession(9100015, 'Session H', 'main', 2025)]
    const lineages = mapOf(
      [],
      [
        { year: 2026, cm_id: 9100013, key: 'SUM:H', role: 'part' },
        { year: 2026, cm_id: 9100014, key: 'SUM:H', role: 'part' },
        { year: 2025, cm_id: 9100015, key: 'SUM:H' },
      ]
    )

    const result = matchSessions(current, previous, lineages)

    const matched = result.filter((m) => m.previousSession !== null)
    expect(matched).toHaveLength(1) // only one should match
  })

  it('lists exact matches first, then the rest in order (as before)', () => {
    const current = [
      makeSession(9100004, 'Session C2', 'main', 2026),
      makeSession(9100001, 'Session A', 'main', 2026),
    ]
    const previous = [
      makeSession(9100005, 'Session C', 'main', 2025),
      makeSession(9100001, 'Session A', 'main', 2025),
    ]
    const lineages = mapOf(
      [current[1]!, previous[1]!],
      [
        { year: 2026, cm_id: 9100004, key: 'SUM:C' },
        { year: 2025, cm_id: 9100005, key: 'SUM:C' },
      ]
    )

    const result = matchSessions(current, previous, lineages)

    expect(result.map((m) => [m.currentSession.cm_id, m.matchType])).toEqual([
      [9100001, 'cm_id'],
      [9100004, 'alias'],
    ])
  })
})

// ── shiftDateByOneYear ───────────────────────────────────────────────

describe('shiftDateByOneYear', () => {
  it('shifts a date forward by one year', () => {
    expect(shiftDateByOneYear('2025-04-01')).toBe('2026-04-01')
  })

  it('handles Feb 29 in a leap year → Feb 28 in non-leap year', () => {
    expect(shiftDateByOneYear('2024-02-29')).toBe('2025-02-28')
  })

  it('shifts Dec 31 correctly', () => {
    expect(shiftDateByOneYear('2025-12-31')).toBe('2026-12-31')
  })

  it('returns empty string for empty input', () => {
    expect(shiftDateByOneYear('')).toBe('')
  })

  it('returns empty string for null/undefined-like input', () => {
    expect(shiftDateByOneYear(null as unknown as string)).toBe('')
    expect(shiftDateByOneYear(undefined as unknown as string)).toBe('')
  })
})

// ── buildPreview ─────────────────────────────────────────────────────

describe('buildPreview', () => {
  const matches: SessionMatch[] = [
    {
      currentSession: makeSession(1001, 'Session 1', 'main', 2026),
      previousSession: makeSession(1001, 'Session 1', 'main', 2025),
      matchType: 'cm_id',
    },
    {
      currentSession: makeSession(9001, 'New Session', 'main', 2026),
      previousSession: null,
      matchType: 'unmatched',
    },
  ]

  it('returns registration date items with shifted dates', () => {
    const prevRegDates = [
      makeConfig('registration', '2025', 'priority_reg_date', '2024-11-10'),
      makeConfig('registration', '2025', 'early_reg_date', '2024-11-13'),
      makeConfig('registration', '2025', 'open_reg_date', '2024-11-20'),
    ]

    const result = buildPreview(matches, prevRegDates, [], [], [], [], [], 2026)

    expect(result.registrationDates).toHaveLength(3)
    expect(result.registrationDates[0]!.key).toBe('priority_reg_date')
    expect(result.registrationDates[0]!.previousValue).toBe('2024-11-10')
    expect(result.registrationDates[0]!.newValue).toBe('2025-11-10')
    expect(result.registrationDates[0]!.existingValue).toBeNull()
  })

  it('does not carry the aid application deadline (only the API may write it)', () => {
    const prevRegDates = [
      makeConfig('registration', '2025', 'priority_reg_date', '2024-11-10'),
      makeConfig('registration', '2025', 'aid_application_deadline', '2025-03-01'),
    ]

    const result = buildPreview(matches, prevRegDates, [], [], [], [], [], 2026)

    expect(result.registrationDates.map((d) => d.key)).toEqual(['priority_reg_date'])
  })

  it('marks registration dates as existing when current-year config exists', () => {
    const prevRegDates = [makeConfig('registration', '2025', 'priority_reg_date', '2024-11-10')]
    const curRegDates = [makeConfig('registration', '2026', 'priority_reg_date', '2025-11-09')]

    const result = buildPreview(matches, prevRegDates, [], [], curRegDates, [], [], 2026)

    expect(result.registrationDates[0]!.existingValue).toBe('2025-11-09')
  })

  it('returns grade config items for matched sessions', () => {
    const prevGradeConfig = [
      makeConfig('session_availability', '2025', '1001', { min_grade: 3, max_grade: 6 }),
    ]

    const result = buildPreview(matches, [], prevGradeConfig, [], [], [], [], 2026)

    expect(result.gradeItems).toHaveLength(1)
    expect(result.gradeItems[0]!.sessionName).toBe('Session 1')
    expect(result.gradeItems[0]!.previousValue).toEqual({ min_grade: 3, max_grade: 6 })
    expect(result.gradeItems[0]!.newConfigKey).toBe('1001') // current session's cm_id
  })

  it('returns budget items for matched sessions', () => {
    const prevBudgetConfig = [
      makeConfig('budget', '2025', 'session_1001', {
        participant_goal: 150,
      }),
    ]

    const result = buildPreview(matches, [], [], prevBudgetConfig, [], [], [], 2026)

    expect(result.budgetItems).toHaveLength(1)
    expect(result.budgetItems[0]!.sessionName).toBe('Session 1')
    // The goal carries; the old fee never does (prices live on the sessions now).
    expect(result.budgetItems[0]!.previousValue).toEqual({ participant_goal: 150 })
    expect(result.budgetItems[0]!.newConfigKey).toBe('session_1001')
  })

  it('includes threshold in preview when present', () => {
    const prevGradeConfig = [makeConfig('session_availability', '2025', 'limited_threshold', 80)]

    const result = buildPreview(matches, [], prevGradeConfig, [], [], [], [], 2026)

    expect(result.threshold).toBeDefined()
    expect(result.threshold!.previousValue).toBe(80)
  })

  it('marks threshold as existing when current config has it', () => {
    const prevGradeConfig = [makeConfig('session_availability', '2025', 'limited_threshold', 80)]
    const curGradeConfig = [makeConfig('session_availability', '2026', 'limited_threshold', 75)]

    const result = buildPreview(matches, [], prevGradeConfig, [], [], curGradeConfig, [], 2026)

    expect(result.threshold!.existingValue).toBe(75)
  })

  it('skips sessions with no prior config', () => {
    // Session 1001 is matched but has no grade config or budget config
    const result = buildPreview(matches, [], [], [], [], [], [], 2026)

    expect(result.gradeItems).toHaveLength(0)
    expect(result.budgetItems).toHaveLength(0)
  })

  it('skips unmatched sessions in grade and budget items', () => {
    // New Session (9001) is unmatched — no previousSession
    const prevGradeConfig = [
      makeConfig('session_availability', '2025', '9001', { min_grade: 4, max_grade: 8 }),
    ]

    const result = buildPreview(matches, [], prevGradeConfig, [], [], [], [], 2026)

    // 9001 is the current session's cm_id but it's unmatched, and the prev config key
    // matches the unmatched current session's cm_id, not a previous session's cm_id
    // The logic should look up previous config by previous session's cm_id
    expect(result.gradeItems).toHaveLength(0)
  })

  it('computes correct summary counts', () => {
    const prevRegDates = [makeConfig('registration', '2025', 'priority_reg_date', '2024-11-10')]
    const prevGradeConfig = [
      makeConfig('session_availability', '2025', '1001', { min_grade: 3, max_grade: 6 }),
    ]
    const prevBudgetConfig = [
      makeConfig('budget', '2025', 'session_1001', {
        participant_goal: 150,
      }),
    ]

    const result = buildPreview(
      matches,
      prevRegDates,
      prevGradeConfig,
      prevBudgetConfig,
      [],
      [],
      [],
      2026
    )

    expect(result.summary.toCreate).toBe(3) // 1 reg date + 1 grade + 1 budget
    expect(result.summary.unmatchedSessionNames).toEqual(['New Session'])
  })

  it('counts already-set items in summary', () => {
    const prevRegDates = [makeConfig('registration', '2025', 'priority_reg_date', '2024-11-10')]
    const curRegDates = [makeConfig('registration', '2026', 'priority_reg_date', '2025-11-09')]

    const result = buildPreview(matches, prevRegDates, [], [], curRegDates, [], [], 2026)

    expect(result.summary.toCreate).toBe(0)
  })

  it('returns empty preview when no previous config exists', () => {
    const result = buildPreview(matches, [], [], [], [], [], [], 2026)

    expect(result.registrationDates).toHaveLength(0)
    expect(result.gradeItems).toHaveLength(0)
    expect(result.budgetItems).toHaveLength(0)
    expect(result.threshold).toBeUndefined()
    expect(result.summary.toCreate).toBe(0)
  })

  it('handles empty previous registration dates gracefully', () => {
    const prevRegDates = [makeConfig('registration', '2025', 'priority_reg_date', '')]

    const result = buildPreview(matches, prevRegDates, [], [], [], [], [], 2026)

    // Empty date values should be skipped
    expect(result.registrationDates).toHaveLength(0)
  })

  it('treats existing config with all-null values as non-existing (populatable)', () => {
    const prevGradeConfig = [
      makeConfig('session_availability', '2025', '1001', { min_grade: 3, max_grade: 6 }),
    ]
    // Current year has a record but all values are null — should be treated as empty
    const curGradeConfig = [
      makeConfig('session_availability', '2026', '1001', {
        min_grade: null,
        max_grade: null,
        capacity_override: null,
      }),
    ]

    const result = buildPreview(matches, [], prevGradeConfig, [], [], curGradeConfig, [], 2026)

    expect(result.gradeItems).toHaveLength(1)
    expect(result.gradeItems[0]!.existingValue).toBeNull() // treated as non-existing
    expect(result.summary.toCreate).toBe(1)
  })

  it('skips previous config with all-null values (nothing meaningful to copy)', () => {
    const prevGradeConfig = [
      makeConfig('session_availability', '2025', '1001', {
        min_grade: null,
        max_grade: null,
        capacity_override: null,
      }),
    ]

    const result = buildPreview(matches, [], prevGradeConfig, [], [], [], [], 2026)

    // All-null prev config should be skipped entirely
    expect(result.gradeItems).toHaveLength(0)
  })

  it('populates previousSessionName on matched items', () => {
    const aliasMatches: SessionMatch[] = [
      {
        currentSession: makeSession(9100004, 'Session C2', 'main', 2026),
        previousSession: makeSession(9100005, 'Session C', 'main', 2025),
        matchType: 'alias',
      },
    ]
    const prevGradeConfig = [
      makeConfig('session_availability', '2025', '9100005', { min_grade: 2, max_grade: 5 }),
    ]

    const result = buildPreview(aliasMatches, [], prevGradeConfig, [], [], [], [], 2026)

    expect(result.gradeItems).toHaveLength(1)
    expect(result.gradeItems[0]!.previousSessionName).toBe('Session C')
  })

  it('sets previousSessionName to null for cm_id matches', () => {
    const prevGradeConfig = [
      makeConfig('session_availability', '2025', '1001', { min_grade: 3, max_grade: 6 }),
    ]

    const result = buildPreview(matches, [], prevGradeConfig, [], [], [], [], 2026)

    expect(result.gradeItems).toHaveLength(1)
    expect(result.gradeItems[0]!.previousSessionName).toBeNull()
  })

  it('sets existingRecordId when existing config has empty value', () => {
    const prevGradeConfig = [
      makeConfig('session_availability', '2025', '1001', { min_grade: 3, max_grade: 6 }),
    ]
    const curGradeConfig = [
      makeConfig(
        'session_availability',
        '2026',
        '1001',
        { min_grade: null, max_grade: null, capacity_override: null },
        'record_abc123'
      ),
    ]

    const result = buildPreview(matches, [], prevGradeConfig, [], [], curGradeConfig, [], 2026)

    expect(result.gradeItems).toHaveLength(1)
    expect(result.gradeItems[0]!.existingValue).toBeNull() // populatable
    expect(result.gradeItems[0]!.existingRecordId).toBe('record_abc123')
  })

  it('sets existingRecordId to null when no existing record', () => {
    const prevGradeConfig = [
      makeConfig('session_availability', '2025', '1001', { min_grade: 3, max_grade: 6 }),
    ]

    const result = buildPreview(matches, [], prevGradeConfig, [], [], [], [], 2026)

    expect(result.gradeItems).toHaveLength(1)
    expect(result.gradeItems[0]!.existingValue).toBeNull()
    expect(result.gradeItems[0]!.existingRecordId).toBeNull()
  })

  it('sets existingRecordId for budget items with empty values', () => {
    const prevBudgetConfig = [
      makeConfig('budget', '2025', 'session_1001', { participant_goal: 150 }),
    ]
    const curBudgetConfig = [
      makeConfig('budget', '2026', 'session_1001', { participant_goal: null }, 'budget_rec_xyz'),
    ]

    const result = buildPreview(matches, [], [], prevBudgetConfig, [], [], curBudgetConfig, 2026)

    expect(result.budgetItems).toHaveLength(1)
    expect(result.budgetItems[0]!.existingValue).toBeNull()
    expect(result.budgetItems[0]!.existingRecordId).toBe('budget_rec_xyz')
  })

  it('populates unmatchedSessionNames correctly', () => {
    const multiMatches: SessionMatch[] = [
      {
        currentSession: makeSession(1001, 'Session 1', 'main', 2026),
        previousSession: makeSession(1001, 'Session 1', 'main', 2025),
        matchType: 'cm_id',
      },
      {
        currentSession: makeSession(9001, 'Brand New Session', 'main', 2026),
        previousSession: null,
        matchType: 'unmatched',
      },
      {
        currentSession: makeSession(9002, 'Quest Extended', 'quest', 2026),
        previousSession: null,
        matchType: 'unmatched',
      },
    ]

    const result = buildPreview(multiMatches, [], [], [], [], [], [], 2026)

    expect(result.summary.unmatchedSessionNames).toEqual(['Brand New Session', 'Quest Extended'])
  })

  it('returns empty unmatchedSessionNames when all sessions match', () => {
    const allMatched: SessionMatch[] = [
      {
        currentSession: makeSession(1001, 'Session 1', 'main', 2026),
        previousSession: makeSession(1001, 'Session 1', 'main', 2025),
        matchType: 'cm_id',
      },
    ]

    const result = buildPreview(allMatched, [], [], [], [], [], [], 2026)

    expect(result.summary.unmatchedSessionNames).toEqual([])
  })

  it('carries teen type_<name> budget config forward to the same key', () => {
    const prevBudgetConfig = [
      makeConfig('budget', '2025', 'session_1001', {
        participant_goal: 150,
      }),
      makeConfig('budget', '2025', 'type_scit', {
        participant_goal: 50,
      }),
    ]

    const result = buildPreview(matches, [], [], prevBudgetConfig, [], [], [], 2026)

    const teen = result.budgetItems.find((b) => b.newConfigKey === 'type_scit')
    expect(teen).toBeDefined()
    expect(teen!.previousValue).toEqual({ participant_goal: 50 })
    expect(teen!.existingValue).toBeNull() // not yet set for the target year
  })

  it('does not overwrite type_<name> budget config already set for current year', () => {
    const prevBudgetConfig = [
      makeConfig('budget', '2025', 'type_scit', {
        participant_goal: 50,
      }),
    ]
    const curBudgetConfig = [makeConfig('budget', '2026', 'type_scit', { participant_goal: 60 })]

    const result = buildPreview(matches, [], [], prevBudgetConfig, [], [], curBudgetConfig, 2026)

    const teen = result.budgetItems.find((b) => b.newConfigKey === 'type_scit')
    expect(teen).toBeDefined()
    expect(teen!.existingValue).toEqual({ participant_goal: 60 })
  })
})

// ── isEmptyValue ──────────────────────────────────────────────────────

describe('isEmptyValue', () => {
  it('returns true for null', () => {
    expect(isEmptyValue(null)).toBe(true)
  })

  it('returns true for undefined', () => {
    expect(isEmptyValue(undefined)).toBe(true)
  })

  it('returns true for empty string', () => {
    expect(isEmptyValue('')).toBe(true)
  })

  it('returns true for object with all null properties', () => {
    expect(isEmptyValue({ min_grade: null, max_grade: null, capacity_override: null })).toBe(true)
  })

  it('returns true for object with all undefined properties', () => {
    expect(isEmptyValue({ min_grade: undefined, max_grade: undefined })).toBe(true)
  })

  it('returns false for object with at least one non-null property', () => {
    expect(isEmptyValue({ min_grade: 3, max_grade: null })).toBe(false)
  })

  it('returns false for non-empty string', () => {
    expect(isEmptyValue('2025-01-01')).toBe(false)
  })

  it('returns false for number', () => {
    expect(isEmptyValue(42)).toBe(false)
  })

  it('returns false for zero', () => {
    expect(isEmptyValue(0)).toBe(false)
  })
})

// ── Prices (#3048): carried from last year's season facts, never from budget config ──────────────

describe('buildPreview budget fee', () => {
  it('leaves a legacy session_fee behind when carrying the goal', () => {
    const matches: SessionMatch[] = [
      {
        currentSession: makeSession(1001, 'Session 1', 'main', 2026),
        previousSession: makeSession(1001, 'Session 1', 'main', 2025),
        matchType: 'cm_id',
      },
    ]
    const prev = [
      makeConfig('budget', '2025', 'session_1001', { participant_goal: 150, session_fee: 3500 }),
      makeConfig('budget', '2025', 'type_scit', { participant_goal: 50, session_fee: 1500 }),
      makeConfig('budget', '2025', 'session_9999', { participant_goal: null, session_fee: 900 }),
    ]
    const result = buildPreview(matches, [], [], prev, [], [], [], 2026)
    expect(result.budgetItems.map((i) => i.previousValue)).toEqual([
      { participant_goal: 150 },
      { participant_goal: 50 },
    ])
  })
})

describe('buildPreview prices', () => {
  const price = (
    cm_id: number,
    p: number | null = null,
    std: number | null = null,
    infant: number | null = null
  ): SessionPriceRow => ({
    cm_id,
    price: p,
    family_rate_standard: std,
    family_rate_infant: infant,
  })
  const matches: SessionMatch[] = [
    {
      currentSession: makeSession(1001, 'Session 1', 'main', 2026),
      previousSession: makeSession(1001, 'Session 1', 'main', 2025),
      matchType: 'cm_id',
    },
    {
      currentSession: makeSession(1102, 'Session 2', 'main', 2026),
      previousSession: makeSession(1002, 'Session 2', 'main', 2025),
      matchType: 'alias',
    },
    {
      currentSession: makeSession(9001, 'Brand New', 'main', 2026),
      previousSession: null,
      matchType: 'unmatched',
    },
  ]

  it("carries last year's price by the matched session, writing to this year's cm_id", () => {
    const result = buildPreview(matches, [], [], [], [], [], [], 2026, {
      previous: [price(1001, 3400), price(1002, 6800), price(9001, 100)],
      current: [price(1001), price(1102), price(9001)],
      locked: false,
    })

    expect(result.priceItems.map((i) => [i.targetCmId, i.previous.price, i.existing])).toEqual([
      [1001, 3400, false],
      [1102, 6800, false],
    ])
    expect(result.pricesLocked).toBe(false)
    expect(result.summary.toCreate).toBe(2)
  })

  it('carries a Family Camp pair of rates together', () => {
    const family: SessionMatch[] = [
      {
        currentSession: makeSession(4001, 'Family Weekend', 'family', 2026),
        previousSession: makeSession(4001, 'Family Weekend', 'family', 2025),
        matchType: 'cm_id',
      },
    ]
    const result = buildPreview(family, [], [], [], [], [], [], 2026, {
      previous: [price(4001, null, 440, 110)],
      current: [price(4001)],
      locked: false,
    })
    expect(result.priceItems[0]!.previous).toEqual({
      price: null,
      family_rate_standard: 440,
      family_rate_infant: 110,
    })
  })

  it('leaves a price already set this year, and skips a session last year left blank', () => {
    const result = buildPreview(matches, [], [], [], [], [], [], 2026, {
      previous: [price(1001, 3400), price(1002, null)],
      current: [price(1001, 3500), price(1102)],
      locked: false,
    })
    expect(result.priceItems.map((i) => [i.targetCmId, i.existing])).toEqual([[1001, true]])
    expect(result.summary.toCreate).toBe(0)
  })

  it('imports no prices when the target season is locked', () => {
    const result = buildPreview(matches, [], [], [], [], [], [], 2026, {
      previous: [price(1001, 3400)],
      current: [price(1001)],
      locked: true,
    })
    expect(result.priceItems).toEqual([])
    expect(result.pricesLocked).toBe(true)
    expect(result.summary.toCreate).toBe(0)
  })
})

describe('buildPreview prices are shaped by the current session type', () => {
  const price = (
    cm_id: number,
    p: number | null = null,
    std: number | null = null,
    infant: number | null = null
  ): SessionPriceRow => ({
    cm_id,
    price: p,
    family_rate_standard: std,
    family_rate_infant: infant,
  })
  const same = (cm_id: number, type: string): SessionMatch => ({
    currentSession: makeSession(cm_id, `Session ${cm_id}`, type, 2026),
    previousSession: makeSession(cm_id, `Session ${cm_id}`, type, 2025),
    matchType: 'cm_id',
  })
  const run = (type: string, previous: SessionPriceRow) =>
    buildPreview([same(7001, type)], [], [], [], [], [], [], 2026, {
      previous: [previous],
      current: [price(7001)],
      locked: false,
    }).priceItems

  it.each(['adult', 'family_adult', 'bmitzvah', 'teen', 'scit', 'other'])(
    'a %s target carries only the price, never rates',
    (type) => {
      const items = run(type, price(7001, 900, 440, 110))
      expect(items.map((i) => i.previous)).toEqual([
        { price: 900, family_rate_standard: null, family_rate_infant: null },
      ])
    }
  )

  it('a family target carries only the two rates, never a price', () => {
    const items = run('family', price(7001, 900, 440, 110))
    expect(items.map((i) => i.previous)).toEqual([
      { price: null, family_rate_standard: 440, family_rate_infant: 110 },
    ])
  })

  it('skips a family target whose last year held only a price, and another type whose last year held only rates', () => {
    expect(run('family', price(7001, 900))).toEqual([])
    expect(run('adult', price(7001, null, 440, 110))).toEqual([])
  })
})

// ── Import-from-last-year follow-ups (registration follow-ups, 2026-12-18) ─────────────────────────

describe('buildPreview skips a half-filled Family Camp row and says why (a)', () => {
  const price = (
    cm_id: number,
    std: number | null = null,
    infant: number | null = null
  ): SessionPriceRow => ({
    cm_id,
    price: null,
    family_rate_standard: std,
    family_rate_infant: infant,
  })
  const family = (cm_id: number): SessionMatch => ({
    currentSession: makeSession(cm_id, `Family Weekend ${cm_id}`, 'family', 2026),
    previousSession: makeSession(cm_id, `Family Weekend ${cm_id}`, 'family', 2025),
    matchType: 'cm_id',
  })

  it('carries the whole rows and skips the one holding only a fee or only an infant fee', () => {
    const result = buildPreview(
      [family(4001), family(4002), family(4003)],
      [],
      [],
      [],
      [],
      [],
      [],
      2026,
      {
        previous: [price(4001, 440, 110), price(4002, 440, null), price(4003, null, 110)],
        current: [price(4001), price(4002), price(4003)],
        locked: false,
      }
    )
    expect(result.priceItems.map((i) => i.targetCmId)).toEqual([4001])
    expect(result.priceSkipped).toEqual([
      {
        sessionName: 'Family Weekend 4002',
        reason: 'last year had a fee but no infant fee; Family Camp needs both',
      },
      {
        sessionName: 'Family Weekend 4003',
        reason: 'last year had an infant fee but no fee; Family Camp needs both',
      },
    ])
    expect(result.summary.toCreate).toBe(1)
  })

  it('skips nothing when every row is whole', () => {
    const result = buildPreview([family(4001)], [], [], [], [], [], [], 2026, {
      previous: [price(4001, 440, 110)],
      current: [price(4001)],
      locked: false,
    })
    expect(result.priceSkipped).toEqual([])
  })
})

describe('buildPreview skips a fee with cents and says why', () => {
  const match = (cm_id: number, session_type: string): SessionMatch => ({
    currentSession: makeSession(cm_id, `Session ${cm_id}`, session_type, 2026),
    previousSession: makeSession(cm_id, `Session ${cm_id}`, session_type, 2025),
    matchType: 'cm_id',
  })
  const row = (cm_id: number, price: number | null, std: number | null, infant: number | null) => ({
    cm_id,
    price,
    family_rate_standard: std,
    family_rate_infant: infant,
  })

  // The server takes whole dollars, and one refused fee refuses every other in the PUT.
  it('carries the whole-dollar fees, and never rounds one with cents', () => {
    const result = buildPreview(
      [
        match(1001, 'main'),
        match(1002, 'main'),
        match(4001, 'family'),
        match(4002, 'family'),
        match(4003, 'family'),
        match(4004, 'family'),
      ],
      [],
      [],
      [],
      [],
      [],
      [],
      2026,
      {
        previous: [
          row(1001, 3400, null, null),
          row(1002, 3400.5, null, null),
          row(4001, null, 440, 110),
          row(4002, null, 440.25, 110),
          row(4003, null, 440, 110.75),
          row(4004, null, 440.25, 110.75),
        ],
        current: [],
        locked: false,
      }
    )
    expect(result.priceItems.map((i) => i.targetCmId)).toEqual([1001, 4001])
    expect(result.priceSkipped).toEqual([
      { sessionName: 'Session 1002', reason: "last year's fee had cents; fees are whole dollars" },
      { sessionName: 'Session 4002', reason: "last year's fee had cents; fees are whole dollars" },
      {
        sessionName: 'Session 4003',
        reason: "last year's infant fee had cents; fees are whole dollars",
      },
      {
        sessionName: 'Session 4004',
        reason: "last year's fee and infant fee had cents; fees are whole dollars",
      },
    ])
    expect(result.summary.toCreate).toBe(2)
  })

  // Already set, so it would never be sent: telling staff to set it would be wrong every time the panel opens.
  it('names no fee this year already has: that one is already set', () => {
    const result = buildPreview(
      [match(1001, 'main'), match(4001, 'family')],
      [],
      [],
      [],
      [],
      [],
      [],
      2026,
      {
        previous: [row(1001, 3400.5, null, null), row(4001, null, 440.25, 110)],
        current: [row(1001, 3600, null, null), row(4001, null, 460, 120)],
        locked: false,
      }
    )
    expect(result.priceSkipped).toEqual([])
    expect(result.priceItems.map((i) => [i.targetCmId, i.existing])).toEqual([
      [1001, true],
      [4001, true],
    ])
    expect(result.summary.toCreate).toBe(0)
  })
})

describe('buildPreview counts a budget row as set only for the goal it holds (c)', () => {
  const matches: SessionMatch[] = [
    {
      currentSession: makeSession(1001, 'Session 1', 'main', 2026),
      previousSession: makeSession(1001, 'Session 1', 'main', 2025),
      matchType: 'cm_id',
    },
  ]

  it("carries the goal into a row that holds only the old session_fee, keeping the row's other keys", () => {
    const prev = [makeConfig('budget', '2025', 'session_1001', { participant_goal: 150 })]
    const cur = [
      makeConfig('budget', '2026', 'session_1001', { session_fee: 3500 }, 'budget_rec_fee'),
    ]
    const result = buildPreview(matches, [], [], prev, [], [], cur, 2026)
    const item = result.budgetItems[0]!
    expect(item.existingValue).toBeNull() // not set: it holds no goal
    expect(item.existingRecordId).toBe('budget_rec_fee') // updated in place, never a second row
    expect(item.writeValue).toEqual({ session_fee: 3500, participant_goal: 150 })
    expect(result.summary.toCreate).toBe(1)
  })

  it('the same for a teen program row', () => {
    const prev = [makeConfig('budget', '2025', 'type_scit', { participant_goal: 50 })]
    const cur = [
      makeConfig('budget', '2026', 'type_scit', { session_fee: 1500 }, 'budget_rec_scit'),
    ]
    const item = buildPreview(matches, [], [], prev, [], [], cur, 2026).budgetItems[0]!
    expect(item.existingValue).toBeNull()
    expect(item.existingRecordId).toBe('budget_rec_scit')
    expect(item.writeValue).toEqual({ session_fee: 1500, participant_goal: 50 })
  })

  it('a row that holds a goal is already set', () => {
    const prev = [makeConfig('budget', '2025', 'session_1001', { participant_goal: 150 })]
    const cur = [
      makeConfig('budget', '2026', 'session_1001', { participant_goal: 0, session_fee: 3500 }),
    ]
    const item = buildPreview(matches, [], [], prev, [], [], cur, 2026).budgetItems[0]!
    expect(item.existingValue).toEqual({ participant_goal: 0, session_fee: 3500 })
  })

  it('a new row writes the goal alone', () => {
    const prev = [
      makeConfig('budget', '2025', 'session_1001', { participant_goal: 150, session_fee: 9 }),
    ]
    const item = buildPreview(matches, [], [], prev, [], [], [], 2026).budgetItems[0]!
    expect(item.existingRecordId).toBeNull()
    expect(item.writeValue).toEqual({ participant_goal: 150 })
  })
})

describe('buildPreview carries SCIT and TLI grade ranges (d)', () => {
  const grades = { min_grade: 11, max_grade: 12, capacity_override: null }

  it('carries a teen program grade row to the same key', () => {
    const prev = [
      makeConfig('session_availability', '2025', 'type_scit', grades),
      makeConfig('session_availability', '2025', 'type_tli', { ...grades, min_grade: 10 }),
    ]
    const result = buildPreview([], [], prev, [], [], [], [], 2026)
    expect(result.gradeItems.map((i) => [i.sessionName, i.newConfigKey, i.writeValue])).toEqual([
      ['SCIT', 'type_scit', grades],
      ['TLI', 'type_tli', { ...grades, min_grade: 10 }],
    ])
    expect(result.gradeItems.every((i) => i.existingValue === null)).toBe(true)
    expect(result.summary.toCreate).toBe(2)
  })

  it('leaves a teen grade row already set this year', () => {
    const prev = [makeConfig('session_availability', '2025', 'type_scit', grades)]
    const cur = [
      makeConfig('session_availability', '2026', 'type_scit', {
        min_grade: 12,
        max_grade: 12,
        capacity_override: null,
      }),
    ]
    const item = buildPreview([], [], prev, [], [], cur, [], 2026).gradeItems[0]!
    expect(item.existingValue).toEqual({ min_grade: 12, max_grade: 12 })
  })

  it('fills an empty teen grade row in place', () => {
    const prev = [makeConfig('session_availability', '2025', 'type_tli', grades)]
    const cur = [
      makeConfig(
        'session_availability',
        '2026',
        'type_tli',
        { min_grade: null, max_grade: null, capacity_override: null },
        'grade_rec_tli'
      ),
    ]
    const item = buildPreview([], [], prev, [], [], cur, [], 2026).gradeItems[0]!
    expect(item.existingValue).toBeNull()
    expect(item.existingRecordId).toBe('grade_rec_tli')
  })

  it('skips an empty teen grade row from last year', () => {
    const prev = [
      makeConfig('session_availability', '2025', 'type_scit', {
        min_grade: null,
        max_grade: null,
        capacity_override: null,
      }),
    ]
    expect(buildPreview([], [], prev, [], [], [], [], 2026).gradeItems).toEqual([])
  })
})

describe('buildPreview: grades and the cap share a row, and each is copied on its own', () => {
  const matches: SessionMatch[] = [
    {
      currentSession: makeSession(1001, 'Session 1', 'main', 2026),
      previousSession: makeSession(1001, 'Session 1', 'main', 2025),
      matchType: 'cm_id',
    },
  ]
  const row = (min_grade: number | null, max_grade: number | null, cap: number | null) => ({
    min_grade,
    max_grade,
    capacity_override: cap,
  })
  const preview = (last: unknown, now?: unknown, key = '1001') =>
    buildPreview(
      matches,
      [],
      [makeConfig('session_availability', '2025', key, last)],
      [],
      [],
      now === undefined ? [] : [makeConfig('session_availability', '2026', key, now, 'rec')],
      [],
      2026
    )
  const writes = (p: ReturnType<typeof preview>, ...groups: Array<'grades' | 'caps'>) =>
    figureWrites(p, new Set(groups)).map((w) => [w.recordId, w.value, w.values])

  it('lists the cap apart from the grades', () => {
    const p = preview(row(3, 6, 90))
    expect(p.gradeItems.map((i) => i.previousValue)).toEqual([{ min_grade: 3, max_grade: 6 }])
    expect(p.capItems.map((i) => i.previousValue)).toEqual([{ capacity_override: 90 }])
    expect(p.summary.toCreate).toBe(2)
  })

  it('lists no cap when last year has none, and no grades when it has only a cap', () => {
    expect(preview(row(3, 6, null)).capItems).toEqual([])
    const capOnly = preview(row(null, null, 90))
    expect(capOnly.gradeItems).toEqual([])
    expect(capOnly.capItems).toHaveLength(1)
  })

  it('writes grades with no cap, a cap with no grades, or both in ONE row', () => {
    const p = preview(row(3, 6, 90))
    expect(writes(p, 'grades')).toEqual([[null, row(3, 6, null), 1]])
    expect(writes(p, 'caps')).toEqual([[null, row(null, null, 90), 1]])
    expect(writes(p, 'grades', 'caps')).toEqual([[null, row(3, 6, 90), 2]])
    expect(writes(p)).toEqual([])
  })

  it('gives a cap to a row that has grades, and grades to a row that has a cap', () => {
    const needsCap = preview(row(3, 6, 90), row(4, 8, null))
    expect(needsCap.gradeItems[0]!.existingValue).not.toBeNull()
    expect(writes(needsCap, 'grades', 'caps')).toEqual([['rec', row(4, 8, 90), 1]])
    const needsGrades = preview(row(3, 6, 90), row(null, null, 75))
    expect(needsGrades.capItems[0]!.existingValue).not.toBeNull()
    expect(writes(needsGrades, 'grades', 'caps')).toEqual([['rec', row(3, 6, 75), 1]])
  })

  it('leaves half a grade range alone: the two grades are one value', () => {
    const p = preview(row(3, 6, null), row(5, null, null))
    expect(writes(p, 'grades', 'caps')).toEqual([])
  })

  it("treats a teen program's row the same way", () => {
    const p = preview(row(11, 12, 40), row(11, 12, null), 'type_scit')
    expect(p.capItems.map((i) => i.sessionName)).toEqual(['SCIT'])
    expect(writes(p, 'grades', 'caps')).toEqual([['rec', row(11, 12, 40), 1]])
  })
})
