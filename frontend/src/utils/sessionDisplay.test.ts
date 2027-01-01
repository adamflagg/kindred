import { describe, it, expect } from 'vitest'
import {
  getFormattedSessionName,
  getSessionDisplayName,
  getParentSessionId,
  getSessionShortName,
} from './sessionDisplay'
import { setSessionNames } from './sessionNameBook'
import type { Session } from '../types/app-types'

describe('sessionDisplay utilities', () => {
  // Cast helper for partial session mocks (only fields relevant to test)
  const s = (partial: Record<string, unknown>) => ({ year: 2027, ...partial }) as Session

  // Mock sessions for testing parent relationships
  const mockAllSessions: Session[] = [
    s({
      id: 'main-2',
      name: 'Session 2',
      session_type: 'main',
      start_date: '2025-06-01',
      end_date: '2025-06-14',
      cm_id: 200,
      year: 2025,
    }),
    s({
      id: 'main-3',
      name: 'Session 3',
      session_type: 'main',
      start_date: '2025-06-15',
      end_date: '2025-06-28',
      cm_id: 300,
      year: 2025,
    }),
    s({
      id: 'ag-2',
      name: 'All-Gender Cabin-Session 2 (7th - 9th grades)',
      session_type: 'ag',
      parent_id: 200, // Points to Session 2
      start_date: '2025-06-01',
      end_date: '2025-06-14',
      cm_id: 201,
      year: 2025,
    }),
  ]

  describe('getSessionDisplayName', () => {
    it('should handle undefined session', () => {
      expect(getSessionDisplayName(undefined)).toBe('Unknown Session')
    })

    it('should use parent session name for AG sessions when allSessions provided', () => {
      const agSession = mockAllSessions[2]
      if (!agSession) throw new Error('AG session not found')

      // With allSessions, should return parent's display name
      expect(getSessionDisplayName(agSession, mockAllSessions)).toBe('Session 2')
    })

    it('should fallback to original name when allSessions not provided', () => {
      const agSession = s({
        id: '1',
        name: 'All-Gender Cabin-Session 2',
        session_type: 'ag',
        parent_id: 200,
      })
      // Without allSessions, should return original name
      expect(getSessionDisplayName(agSession)).toBe('All-Gender Cabin-Session 2')
    })

    it('should handle embedded sessions', () => {
      const embeddedSession = s({
        id: '2',
        name: 'Session 2a',
        session_type: 'embedded',
      })
      expect(getSessionDisplayName(embeddedSession)).toBe('Session 2a')
    })

    it('should handle main sessions', () => {
      const mainSession = s({
        id: '3',
        name: 'Session 2',
        session_type: 'main',
      })
      expect(getSessionDisplayName(mainSession)).toBe('Session 2')
    })

    it('should handle taste-named sessions', () => {
      const tasteSession = s({
        id: '4',
        name: 'Starter Camp',
        session_type: 'other',
      })
      expect(getSessionDisplayName(tasteSession)).toBe('Starter Camp')
    })

    it('should fallback to original name for unknown types', () => {
      const otherSession = s({
        id: '5',
        name: 'Family Camp 1',
        session_type: 'family',
      })
      expect(getSessionDisplayName(otherSession)).toBe('Family Camp 1')
    })
  })

  describe('getParentSessionId', () => {
    it('should return parent session ID for AG session with parent_id', () => {
      const agSession = mockAllSessions[2]
      if (!agSession) {
        throw new Error('AG session not found in test data')
      }
      // AG session has parent_id pointing to Session 2 (cm_id: 200)
      expect(getParentSessionId(agSession, mockAllSessions)).toBe(200)
    })

    it('should return original ID for non-AG sessions', () => {
      const mainSession = mockAllSessions[0]
      if (!mainSession) {
        throw new Error('Main session not found in test data')
      }
      expect(getParentSessionId(mainSession, mockAllSessions)).toBe(200)
    })

    it('should return original ID if no parent found', () => {
      const agSession = s({
        id: 'ag-99',
        name: 'All-Gender Cabin-Session 99',
        session_type: 'ag',
        parent_id: 9999, // No matching parent in allSessions
        cm_id: 123,
      })
      expect(getParentSessionId(agSession, mockAllSessions)).toBe(123)
    })
  })

  describe('getFormattedSessionName', () => {
    it('should return "Unknown Session" for undefined session', () => {
      expect(getFormattedSessionName(undefined)).toBe('Unknown Session')
    })

    it('should return "Unknown Session" for session without name', () => {
      expect(getFormattedSessionName(s({ id: '1', name: '', session_type: 'main' }))).toBe(
        'Unknown Session'
      )
    })

    it('should return parent name for AG session when allSessions provided', () => {
      const agSession = s({
        id: 'ag-2',
        name: 'All-Gender Cabin-Session 2',
        session_type: 'ag',
        parent_id: 200,
        cm_id: 201,
      })
      const allSessions: Session[] = [
        s({ id: 'main-2', name: 'Session 2', session_type: 'main', cm_id: 200 }),
      ]
      expect(getFormattedSessionName(agSession, allSessions)).toBe('Session 2')
    })

    it('should return original name for AG session when parent not found', () => {
      const agSession = s({
        id: 'ag-99',
        name: 'All-Gender Cabin-Session 99',
        session_type: 'ag',
        parent_id: 9999,
        cm_id: 201,
      })
      expect(getFormattedSessionName(agSession, [])).toBe('All-Gender Cabin-Session 99')
    })

    it('should return original name for non-AG sessions', () => {
      const mainSession = s({
        id: 'main-2',
        name: 'Session 2',
        session_type: 'main',
        cm_id: 200,
      })
      expect(getFormattedSessionName(mainSession)).toBe('Session 2')
    })
  })

  describe('getSessionShortName', () => {
    it('should return null for undefined session', () => {
      expect(getSessionShortName(undefined)).toBe(null)
    })

    it('should return null for falsy session', () => {
      // Deliberately `null` where the signature says `… | undefined`: the
      // guard is `if (!session)`, and this pins that it catches null too.
      expect(getSessionShortName(null as unknown as undefined)).toBe(null)
    })

    it('should return raw name for quest sessions', () => {
      expect(getSessionShortName(s({ session_type: 'quest', name: 'Teen Adventure Quests' }))).toBe(
        'Teen Adventure Quests'
      )
    })

    it('should fallback to "Quest" for quest session without name', () => {
      expect(getSessionShortName(s({ session_type: 'quest' }))).toBe('Quest')
    })

    it('should fallback to "AG" for AG session without name', () => {
      expect(getSessionShortName(s({ session_type: 'ag' }))).toBe('AG')
    })

    it('should return raw name for embedded sessions (Session 2a)', () => {
      expect(getSessionShortName(s({ session_type: 'embedded', name: 'Session 2a' }))).toBe(
        'Session 2a'
      )
    })

    it('should return raw name for embedded Starter Camp 2 (no suffix stripping)', () => {
      expect(getSessionShortName(s({ session_type: 'embedded', name: 'Starter Camp 2' }))).toBe(
        'Starter Camp 2'
      )
    })

    it('should return raw name for main sessions', () => {
      expect(getSessionShortName(s({ session_type: 'main', name: 'Session 2' }))).toBe('Session 2')
    })

    it('should return raw name for main Starter Camp 1 (no suffix stripping)', () => {
      expect(getSessionShortName(s({ session_type: 'main', name: 'Starter Camp 1' }))).toBe(
        'Starter Camp 1'
      )
    })

    it('should return raw name even when it contains digits and parens', () => {
      expect(
        getSessionShortName(s({ session_type: 'main', name: 'Session 2 (Grades 4-6) June 1-14' }))
      ).toBe('Session 2 (Grades 4-6) June 1-14')
    })

    it('should preserve case for non-AG sessions', () => {
      expect(getSessionShortName(s({ session_type: 'main', name: 'STARTER CAMP 2' }))).toBe(
        'STARTER CAMP 2'
      )
    })

    it('should return name as-is for family/other unknown session types', () => {
      expect(getSessionShortName(s({ session_type: 'family', name: 'Family Camp 1' }))).toBe(
        'Family Camp 1'
      )
    })

    it('should return null if no name provided and no fallback applies', () => {
      expect(getSessionShortName(s({ session_type: 'main' }))).toBe(null)
      expect(getSessionShortName(s({ session_type: 'embedded' }))).toBe(null)
      expect(getSessionShortName(s({ session_type: 'unknown' }))).toBe(null)
    })

    it('should not strip suffix for taste-named sessions of any type', () => {
      // Regression: previously "Starter Camp 2" was collapsed to "Starter Camp"
      // by a name-based check. Raw name is the desired behavior — the suffix
      // is meaningful (1 vs 2 are different sessions).
      expect(getSessionShortName(s({ name: 'Starter Camp 1' }))).toBe('Starter Camp 1')
      expect(getSessionShortName(s({ name: 'Starter Camp 2' }))).toBe('Starter Camp 2')
      expect(getSessionShortName(s({ session_type: 'main', name: 'Starter Camp 1' }))).toBe(
        'Starter Camp 1'
      )
      expect(getSessionShortName(s({ session_type: 'embedded', name: 'Starter Camp 2' }))).toBe(
        'Starter Camp 2'
      )
    })
  })
})

/** Each adapter's name, and what it reads as with none (#2763). */
describe('#2763 record-adapter pins', () => {
  const s = (partial: Record<string, unknown>) => partial as Session

  describe('getSessionShortName — CamperDetail.tsx (x2), CamperDetailsPanel.tsx (header chip, enrollment chips)', () => {
    it("is the short name staff gave it, else CampMinder's", () => {
      const name = 'All-Gender Cabin-Session 2 (7th & 8th grades)'
      expect(getSessionShortName({ year: 2027, session_type: 'ag', name })).toBe(name)
      setSessionNames([
        {
          year: 2027,
          cm_id: 201,
          name,
          session_type: 'ag',
          parent_id: 200,
          short_name: 'AG 2 (7-8)',
          tiny_name: '',
        },
      ])
      expect(getSessionShortName({ year: 2027, session_type: 'ag', name })).toBe('AG 2 (7-8)')
      setSessionNames([])
    })

    it('keeps each missing-name fallback', () => {
      expect(getSessionShortName(undefined)).toBe(null)
      expect(getSessionShortName({ year: 2027, session_type: 'ag' })).toBe('AG')
      expect(getSessionShortName({ year: 2027, session_type: 'ag', name: '' })).toBe('AG')
      expect(getSessionShortName({ year: 2027, session_type: 'quest' })).toBe('Quest')
      expect(getSessionShortName({ year: 2027, session_type: 'quest', name: '' })).toBe('')
      expect(getSessionShortName({ year: 2027, session_type: 'adult' })).toBe(null)
      expect(getSessionShortName({ year: 2027, session_type: 'adult', name: '' })).toBe(null)
      expect(getSessionShortName({ year: 2027, session_type: 'main' })).toBe(null)
      expect(getSessionShortName({ year: 2027, session_type: 'main', name: '' })).toBe('')
    })
  })

  const all: Session[] = [
    s({ name: 'Session 2', session_type: 'main', cm_id: 200 }),
    s({ name: 'Teen Adventure Quests', session_type: 'quest', cm_id: 500 }),
    s({ name: 'Family Camp 1: Memorial Day Weekend', session_type: 'family', cm_id: 900 }),
    s({
      name: 'All-Gender Cabin-Session 2 (7th & 8th grades)',
      session_type: 'ag',
      parent_id: 200,
      cm_id: 201,
    }),
    s({
      name: 'All-Gender Cabin-Session 9 (7th & 8th grades)',
      session_type: 'ag',
      parent_id: 999,
      cm_id: 901,
    }),
    s({ name: '', session_type: 'main', cm_id: 300 }),
    s({ name: 'All-Gender Cabin-Session 3', session_type: 'ag', parent_id: 300, cm_id: 301 }),
    s({ name: '', session_type: 'quest', cm_id: 501 }),
  ]
  const byId = (cmId: number) => all.find((x) => x.cm_id === cmId)

  it('getFormattedSessionName — SessionList.tsx, SessionHeader.tsx (x2)', () => {
    expect(getFormattedSessionName(byId(200), all)).toBe('Session 2')
    expect(getFormattedSessionName(byId(500), all)).toBe('Teen Adventure Quests')
    expect(getFormattedSessionName(byId(900), all)).toBe('Family Camp 1: Memorial Day Weekend')
    expect(getFormattedSessionName(byId(201), all)).toBe('Session 2')
    expect(getFormattedSessionName(byId(201))).toBe('All-Gender Cabin-Session 2 (7th & 8th grades)')
    expect(getFormattedSessionName(byId(901), all)).toBe(
      'All-Gender Cabin-Session 9 (7th & 8th grades)'
    )
    expect(getFormattedSessionName(byId(301), all)).toBe('All-Gender Cabin-Session 3')
    expect(getFormattedSessionName(byId(501), all)).toBe('Unknown Session')
    expect(getFormattedSessionName(undefined, all)).toBe('Unknown Session')
  })

  it('getSessionDisplayName — AllCampersView.tsx (x5)', () => {
    expect(getSessionDisplayName(byId(200), all)).toBe('Session 2')
    expect(getSessionDisplayName(byId(500), all)).toBe('Teen Adventure Quests')
    expect(getSessionDisplayName(byId(900), all)).toBe('Family Camp 1: Memorial Day Weekend')
    expect(getSessionDisplayName(byId(201), all)).toBe('Session 2')
    expect(getSessionDisplayName(byId(201))).toBe('All-Gender Cabin-Session 2 (7th & 8th grades)')
    expect(getSessionDisplayName(byId(901), all)).toBe(
      'All-Gender Cabin-Session 9 (7th & 8th grades)'
    )
    expect(getSessionDisplayName(byId(301), all)).toBe('Unknown Session')
    expect(getSessionDisplayName(byId(501), all)).toBe('Quest')
    expect(getSessionDisplayName(undefined, all)).toBe('Unknown Session')
  })
})
