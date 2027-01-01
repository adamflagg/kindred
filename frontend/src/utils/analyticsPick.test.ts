import { describe, expect, it } from 'vitest'

import {
  keepPick,
  ALL_SUMMER_PICK,
  AT_CAMP_PICK,
  isSeveral,
  pickTypes,
  readPick,
  sentPick,
  settlePick,
  writePick,
  type AnalyticsPick,
} from './analyticsPick'

const read = (search: string) => readPick(new URLSearchParams(search))
const written = (pick: AnalyticsPick, search = '') => {
  const params = new URLSearchParams(search)
  writePick(params, pick)
  return decodeURIComponent(params.toString())
}
const pick = (some: Partial<AnalyticsPick>): AnalyticsPick => ({
  groups: [],
  sessions: [],
  lengths: [],
  ...some,
})

describe('the pick in the address', () => {
  it('reads an old link with one value as today', () => {
    expect(read('')).toEqual(AT_CAMP_PICK)
    expect(read('session=1002')).toEqual(pick({ sessions: [1002] }))
    expect(read('view=quests')).toEqual(pick({ groups: ['quests'] }))
    expect(read('view=teens')).toEqual(pick({ groups: ['scit', 'tli'] }))
    expect(read('view=all')).toEqual(pick({ groups: ['camp', 'quests', 'scit', 'tli'] }))
    expect(read('teen=scit')).toEqual(pick({ groups: ['scit'] }))
    expect(read('view=teens&teen=tli')).toEqual(pick({ groups: ['tli'] }))
    expect(read('duration=2-week')).toEqual(pick({ groups: ['camp'], lengths: ['2-week'] }))
  })

  it('reads a session before a teen program, a length and a view, as today', () => {
    expect(read('session=1002&view=all&teen=scit&duration=2-week')).toEqual(
      pick({ sessions: [1002] })
    )
    expect(read('teen=scit&duration=2-week')).toEqual(pick({ groups: ['scit'] }))
    expect(read('view=quests&duration=2-week')).toEqual(
      pick({ groups: ['camp'], lengths: ['2-week'] })
    )
  })

  it('reads several sessions, whole groups and lengths', () => {
    expect(read('session=quests,1004,1002')).toEqual(
      pick({ groups: ['quests'], sessions: [1002, 1004] })
    )
    expect(read('session=camp,quests')).toEqual(pick({ groups: ['camp', 'quests'] }))
    expect(read('duration=3-week,2-week')).toEqual(
      pick({ groups: ['camp'], lengths: ['2-week', '3-week'] })
    )
  })

  it('leaves out what it cannot read, and a repeat', () => {
    expect(read('session=1004,abc,1002,1004,,quests,quests')).toEqual(
      pick({ groups: ['quests'], sessions: [1002, 1004] })
    )
    expect(read('session=abc')).toEqual(AT_CAMP_PICK)
    expect(read('duration=2-week,5-week')).toEqual(pick({ groups: ['camp'], lengths: ['2-week'] }))
  })

  it('writes one value as today and keeps the other settings', () => {
    expect(written(AT_CAMP_PICK, 'session=1&view=all&teen=tli&duration=2-week&year=2027')).toBe(
      'year=2027'
    )
    expect(written(pick({ sessions: [1002] }))).toBe('session=1002')
    expect(written(pick({ groups: ['quests'] }))).toBe('view=quests')
    expect(written(pick({ groups: ['tli', 'scit'] }))).toBe('view=teens')
    expect(written(pick({ groups: ['camp', 'quests', 'scit', 'tli'] }))).toBe('view=all')
    expect(written(pick({ groups: ['tli'] }))).toBe('teen=tli')
    expect(written(pick({ groups: ['camp'], lengths: ['2-week'] }))).toBe('duration=2-week')
  })

  it('writes several the same whatever order they were ticked in', () => {
    expect(written(pick({ groups: ['tli', 'camp'], sessions: [1102, 1101] }))).toBe(
      'session=camp,tli,1101,1102'
    )
    expect(written(pick({ groups: ['quests', 'camp'] }))).toBe('session=camp,quests')
    expect(written(pick({ groups: ['camp'], lengths: ['3-week', '1-week'] }))).toBe(
      'duration=1-week,3-week'
    )
  })
})

describe('what the server is asked for', () => {
  it('asks for one thing as today', () => {
    expect(sentPick(AT_CAMP_PICK)).toEqual({})
    expect(pickTypes(AT_CAMP_PICK)).toEqual(['main', 'embedded', 'ag'])
    expect(sentPick(pick({ sessions: [1002] }))).toEqual({ sessionCmId: 1002 })
    expect(pickTypes(pick({ sessions: [1002] }))).toEqual(['main', 'embedded', 'ag', 'quest'])
    expect(sentPick(pick({ groups: ['camp'], lengths: ['2-week'] }))).toEqual({
      duration: '2-week',
    })
    expect(pickTypes(pick({ groups: ['tli'] }))).toEqual(['tli'])
    expect(pickTypes(pick({ groups: ['camp', 'quests', 'scit', 'tli'] }))).toEqual([
      'main',
      'embedded',
      'ag',
      'quest',
      'scit',
      'tli',
    ])
  })

  it('asks for whole groups by their types alone', () => {
    expect(sentPick(pick({ groups: ['camp', 'tli'] }))).toEqual({})
    expect(pickTypes(pick({ groups: ['camp', 'tli'] }))).toEqual(['main', 'embedded', 'ag', 'tli'])
  })

  it('asks for sessions beside the whole kinds picked with them', () => {
    const mix = pick({ groups: ['quests', 'scit'], sessions: [1002, 1004] })
    expect(sentPick(mix)).toEqual({ sessionCmId: [1002, 1004, 'quest', 'scit'] })
    expect(pickTypes(mix)).toEqual(['main', 'embedded', 'ag', 'quest', 'scit'])
    expect(sentPick(pick({ groups: ['camp'], sessions: [1101] }))).toEqual({
      sessionCmId: [1101, 'main', 'embedded', 'ag'],
    })
  })

  it('asks for several lengths together', () => {
    expect(sentPick(pick({ groups: ['camp'], lengths: ['2-week', '3-week'] }))).toEqual({
      duration: ['2-week', '3-week'],
    })
  })
})

describe('several, or one', () => {
  it('counts Teens and All Summer as one', () => {
    for (const one of [
      '',
      'session=1002',
      'view=all',
      'view=teens',
      'teen=scit',
      'duration=2-week',
    ]) {
      expect(isSeveral(read(one)), one).toBe(false)
    }
    for (const mix of [
      'session=1002,1004',
      'session=camp,quests',
      'session=quests,1002',
      'duration=2-week,3-week',
    ]) {
      expect(isSeveral(read(mix)), mix).toBe(true)
    }
  })
})

describe('settled against the sessions of the season', () => {
  const sessions = [
    { cm_id: 1002, session_type: 'main' },
    { cm_id: 1004, session_type: 'main' },
    { cm_id: 1101, session_type: 'quest' },
    { cm_id: 1201, session_type: 'scit' },
  ]
  it('drops a session of a group picked whole, and reads a teen session as its program', () => {
    expect(settlePick(pick({ groups: ['camp'], sessions: [1002, 1101] }), sessions)).toEqual(
      pick({ groups: ['camp'], sessions: [1101] })
    )
    expect(settlePick(pick({ sessions: [1002, 1201] }), sessions)).toEqual(
      pick({ groups: ['scit'], sessions: [1002] })
    )
  })
  it('hands back the same pick when nothing changes', () => {
    const same = pick({ sessions: [1002, 1101] })
    expect(settlePick(same, sessions)).toBe(same)
  })
})

describe('a link to another Analytics page', () => {
  it('keeps the season and the pick, and nothing else of this page', () => {
    const to = (search: string) => keepPick('/analytics/registration/forecast', search)
    expect(to('?year=2027&view=quests&fill=goal&compare=2026')).toBe(
      '/analytics/registration/forecast?year=2027&view=quests'
    )
    expect(to('?duration=2-week%2C3-week')).toBe(
      '/analytics/registration/forecast?duration=2-week%2C3-week'
    )
    expect(to('?fill=goal')).toBe('/analytics/registration/forecast')
  })
})

describe('a page that starts from all summer (Campers)', () => {
  const readAll = (search: string) => readPick(new URLSearchParams(search), ALL_SUMMER_PICK)
  const writtenAll = (picked: AnalyticsPick, search = '') => {
    const params = new URLSearchParams(search)
    writePick(params, picked, ALL_SUMMER_PICK)
    return decodeURIComponent(params.toString())
  }

  it('reads all summer where the address names nothing it can read', () => {
    expect(readAll('')).toEqual(ALL_SUMMER_PICK)
    expect(readAll('session=abc&view=xyz')).toEqual(ALL_SUMMER_PICK)
  })

  it('writes nothing for all summer, and names At Camp', () => {
    expect(writtenAll(ALL_SUMMER_PICK, 'session=1002&year=2027')).toBe('year=2027')
    expect(writtenAll(AT_CAMP_PICK)).toBe('session=camp')
  })

  it.each([
    AT_CAMP_PICK,
    ALL_SUMMER_PICK,
    pick({ groups: ['quests'] }),
    pick({ groups: ['scit', 'tli'] }),
    pick({ groups: ['quests'], sessions: [1002, 1004] }),
  ])('reads back what it wrote: %o', (picked) => {
    expect(readAll(writtenAll(picked))).toEqual(picked)
  })
})
