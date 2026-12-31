import { describe, expect, it } from 'vitest'

import { lengthRows, whoRows, type PickerSessions } from './pickerRows'
import { AT_CAMP_PICK, PICK_GROUPS, type AnalyticsPick } from '../../utils/analyticsPick'

const s = (cm_id: number, name: string, session_type: string, retired_at = '') => ({
  cm_id,
  name,
  session_type,
  retired_at,
})
const SEASON: PickerSessions = {
  camp: [s(1002, 'Session 2', 'main'), s(1003, 'Session 3', 'main'), s(9, 'Old', 'main', 'x')],
  quests: [s(1101, 'River Quest', 'quest'), s(1102, 'Ridge Quest', 'quest')],
  teens: [s(1201, 'SCIT', 'scit'), s(1202, 'TLI', 'tli')],
}
const pick = (some: Partial<AnalyticsPick>): AnalyticsPick => ({
  groups: [],
  sessions: [],
  lengths: [],
  ...some,
})
const labels = (rows: ReturnType<typeof whoRows>) => rows.options.map((o) => o.label)

describe('the rows of the Sessions picker', () => {
  it('lists each group with its live sessions under it, and what is picked', () => {
    const rows = whoRows(AT_CAMP_PICK, SEASON)
    expect(labels(rows)).toEqual([
      'All Summer',
      'At Camp',
      'Session 2',
      'Session 3',
      'Quests',
      'River Quest',
      'Ridge Quest',
      'Teens',
      'SCIT',
      'TLI',
    ])
    expect(rows.options.map((o) => o.count)).toEqual([
      undefined,
      2,
      undefined,
      undefined,
      2,
      undefined,
      undefined,
      2,
      undefined,
      undefined,
    ])
    expect(rows.values).toEqual(['1002', '1003'])
  })

  it('reads what is ticked, a whole group as the group however it was ticked', () => {
    const { pickOf } = whoRows(AT_CAMP_PICK, SEASON)
    expect(pickOf(['1002', '1101'])).toEqual(pick({ sessions: [1002, 1101] }))
    expect(pickOf(['1101', '1102'])).toEqual(pick({ groups: ['quests'] }))
    expect(pickOf(['1003', '1102', '1101', 'scit'])).toEqual(
      pick({ groups: ['quests', 'scit'], sessions: [1003] })
    )
    expect(pickOf(['scit', 'tli'])).toEqual(pick({ groups: ['scit', 'tli'] }))
    expect(pickOf(['1002', '1003', '1101', '1102', 'scit', 'tli'])).toEqual(
      pick({ groups: [...PICK_GROUPS] })
    )
  })

  it('leaves just one row with "only", the group or its session', () => {
    const { onlyPick } = whoRows(pick({ groups: ['camp', 'quests'] }), SEASON)
    expect(onlyPick('all')).toEqual(pick({ groups: [...PICK_GROUPS] }))
    expect(onlyPick('camp')).toEqual(AT_CAMP_PICK)
    expect(onlyPick('quests')).toEqual(pick({ groups: ['quests'] }))
    expect(onlyPick('teens')).toEqual(pick({ groups: ['scit', 'tli'] }))
    expect(onlyPick('tli')).toEqual(pick({ groups: ['tli'] }))
    expect(onlyPick('1101')).toEqual(pick({ sessions: [1101] }))
  })

  it('keeps the one session of a group apart from the group itself', () => {
    const season = { ...SEASON, quests: [s(1101, 'River Quest', 'quest')] }
    const { onlyPick } = whoRows(AT_CAMP_PICK, season)
    expect(onlyPick('1101')).toEqual(pick({ sessions: [1101] }))
    expect(onlyPick('quests')).toEqual(pick({ groups: ['quests'] }))
  })

  it('still offers a group with no session yet', () => {
    const { options, pickOf, values } = whoRows(pick({ groups: ['quests'] }), {
      ...SEASON,
      quests: [],
      teens: [],
    })
    expect(options.map((o) => o.value)).toEqual(['all', 'camp', '1002', '1003', 'quests'])
    expect(values).toEqual(['quests'])
    expect(pickOf(['quests', '1002'])).toEqual(pick({ groups: ['quests'], sessions: [1002] }))
  })

  it('keeps a row for a teen program picked beside others in a season that did not run it', () => {
    const rows = whoRows(pick({ groups: ['camp', 'scit'] }), { ...SEASON, teens: [] })
    expect(labels(rows)).toContain('SCIT')
    expect(rows.values).toContain('scit')
    expect(rows.pickOf(['1002', '1003'])).toEqual(AT_CAMP_PICK)
    expect(labels(whoRows(pick({ groups: PICK_GROUPS }), { ...SEASON, teens: [] }))).not.toContain(
      'SCIT'
    )
  })

  it('keeps a session CampMinder no longer has while it is the one picked', () => {
    const rows = whoRows(pick({ sessions: [9] }), SEASON)
    expect(labels(rows)).toContain('Old')
    expect(rows.values).toEqual(['9'])
  })

  it('keeps the length while At Camp stays the pick', () => {
    const length = { ...AT_CAMP_PICK, lengths: ['2-week' as const] }
    expect(whoRows(length, SEASON).onlyPick('camp')).toEqual(length)
    expect(whoRows(length, SEASON).onlyPick('quests').lengths).toEqual([])
  })
})

describe('the rows of the Length picker', () => {
  const OFFERED = ['1-week', '2-week', '3-week'] as const

  it('ticks every length while none is picked', () => {
    const rows = lengthRows(AT_CAMP_PICK, OFFERED)
    expect(rows.options.map((o) => o.label)).toEqual(['All lengths', '1 Week', '2 Week', '3 Week'])
    expect(rows.values).toEqual(['1-week', '2-week', '3-week'])
  })

  it('reads all of them as All lengths, else the ones ticked', () => {
    const { pickOf, onlyPick } = lengthRows(AT_CAMP_PICK, OFFERED)
    expect(pickOf(['3-week', '1-week', '2-week'])).toEqual(AT_CAMP_PICK)
    expect(pickOf(['3-week', '2-week'])).toEqual({
      ...AT_CAMP_PICK,
      lengths: ['2-week', '3-week'],
    })
    expect(onlyPick('2-week')).toEqual({ ...AT_CAMP_PICK, lengths: ['2-week'] })
    expect(onlyPick('all')).toEqual(AT_CAMP_PICK)
  })
})
