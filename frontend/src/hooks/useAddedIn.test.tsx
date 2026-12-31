/** The words for what was added to a comparison, and for a program's parts, with one session or several picked (#3513). */
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { lineageMap, loadedLineages } from '../test/lineageFixtures'
import { picked } from '../test/pickedContext'
import type { MetricsSession } from './useMetricsSessions'
import { useAddedIn, usePickedName } from './useAddedIn'
import { usePickedParts } from './usePickedParts'

const session = (cm_id: number, name: string, session_type = 'main') =>
  ({ cm_id, name, session_type, year: 2027 }) as MetricsSession
const SESSIONS = [
  session(1002, 'Session 2'),
  session(1003, 'Session 3'),
  session(1041, 'Session 4 North'),
  session(1042, 'Session 4 South'),
  session(1090, 'River Quest', 'quest'),
]
const part = (cm_id: number) => ({
  key: 's4',
  year: 2027,
  position: 2027,
  cm_id,
  role: 'part' as const,
})

const context = vi.hoisted(() => ({ search: '' }))
vi.mock('./useCurrentYear', () => ({ useCurrentYear: () => ({ currentYear: 2027 }) }))
vi.mock('./useSessionLineages', () => ({
  useSessionLineages: () => loadedLineages(lineageMap([part(1041), part(1042)])),
}))
vi.mock('./useMetricsSession', () => ({
  useMetricsSession: () => ({ sessions: SESSIONS, ...picked(context.search, SESSIONS) }),
}))

const from = <T,>(search: string, hook: () => T): T => {
  context.search = search
  return renderHook(hook).result.current
}
const ADDED = [
  { name: 'Session 2a', prior: 14, folded: true, added_to: 1002 },
  { name: 'Session 3a', prior: 9, folded: true, added_to: 1041 },
  { name: 'Session 1b', prior: 3, folded: true, added_to: 1002 },
]

describe('useAddedIn', () => {
  it('gives each picked session its own, with a split named by all its parts', () => {
    const rows = from('?session=1041,1002', () => useAddedIn({ added_in: ADDED }, 2026))
    expect(rows.map((r) => [r.name, r.added.map((a) => a.name)])).toEqual([
      ['Session 2', ['Session 2a', 'Session 1b']],
      ['Session 4 North and Session 4 South', ['Session 3a']],
    ])
  })

  it('gives one session everything, as it did', () => {
    const rows = from('?session=1002', () => useAddedIn({ added_in: ADDED }, 2026))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ cmId: 1002, name: 'Session 2' })
    expect(rows[0]?.added).toHaveLength(3)
  })

  it('has none for a group, for lengths, or with nothing to compare with', () => {
    const read = (year: number | null) => () => useAddedIn({ added_in: ADDED }, year)
    expect(from('', read(2026))).toEqual([])
    expect(from('?duration=2-week,3-week', read(2026))).toEqual([])
    expect(from('?session=1002,1003', read(null))).toEqual([])
  })
})

describe('usePickedName', () => {
  it('names one session, and each of several by its number', () => {
    expect(from('?session=1002', usePickedName)).toBe('Session 2')
    expect(from('?view=quests', usePickedName)).toBeNull()
    const each = from('?session=1002,1041', usePickedName)
    expect(typeof each === 'function' && [each(1002), each(1041), each(9)]).toEqual([
      'Session 2',
      'Session 4 North and Session 4 South',
      'This session',
    ])
  })
})

describe('usePickedParts', () => {
  it('names what is counted when a picked session brings a part that is not picked', () => {
    expect(from('?session=1041', usePickedParts)).toBe('Session 4 North and Session 4 South')
    expect(from('?session=1002,1041', usePickedParts)).toBe(
      'Session 2 + Session 4 North + Session 4 South'
    )
    expect(from('?session=quests,1041', usePickedParts)).toBe(
      'Session 4 North + Session 4 South + Quests'
    )
  })

  it('has nothing to add when every part is picked, or none runs in parts', () => {
    expect(from('?session=1041,1042', usePickedParts)).toBeNull()
    expect(from('?session=1002,1003', usePickedParts)).toBeNull()
    expect(from('?duration=2-week,3-week', usePickedParts)).toBeNull()
  })
})
