/**
 * P-20 option B, "Shorter names" (owner, 2026-10-15): the Retention charts keep
 * their angled, 80px-capped axis and shorten the text instead. These pin the
 * rule the approved mock states on its page.
 */
import { beforeAll, describe, it, expect } from 'vitest'
import { CONGREGATION_COORDS } from '../data/congregationGeo'
import { AXIS_LABEL_MAX_PX } from '../kit/charts/chartUtils'
import {
  AXIS_LABEL_CHAR_BUDGET,
  schoolAxisNames,
  schoolChartName,
  sessionAxisNames,
  synagogueAxisNames,
  synagogueChartName,
} from './chartLabels'
import { storeSessionNames } from '../test/sessionNames'
import { namesApart } from './namesApart'

describe('schoolChartName', () => {
  it.each([
    ['Harbor School', 'Harbor'],
    ['Lincoln Middle School', 'Lincoln Middle'],
    ['Riverbend Community School', 'Riverbend Comm.'],
    ['Sunset Preparatory Academy', 'Sunset Prep Academy'],
    ['Eastgate International School', 'Eastgate Intl.'],
    ['Eastgate International School of Languages', 'Eastgate Intl.'],
    ['Riverside Community Day School', 'Riverside Comm. Day'],
  ])('shortens %s to %s', (full, short) => {
    expect(schoolChartName(full)).toBe(short)
  })

  it.each(['Oakwood Academy', 'Fairview', 'Hillcrest Elementary'])('leaves %s whole', (name) => {
    expect(schoolChartName(name)).toBe(name)
  })

  it('keeps a "School" that is not at the end', () => {
    expect(schoolChartName('Harbor School District Magnet')).toBe('Harbor School District Magnet')
  })
})

describe('synagogueChartName', () => {
  it.each([
    ['Congregation Or Tikvah', 'Or Tikvah'],
    ['Temple Emet', 'Emet'],
    ['Kehillat Netivot', 'Netivot'],
    ['Congregation Beth Shalom of the Valley', 'Beth Shalom'],
    ['Beth Abraham of Greater Springfield', 'Beth Abraham'],
  ])('shortens %s to %s', (full, short) => {
    expect(synagogueChartName(full)).toBe(short)
  })

  it.each(['Beth El', 'Beth Chaim'])('leaves %s whole', (name) => {
    expect(synagogueChartName(name)).toBe(name)
  })

  // Owner, 2026-12-28: "Israel" alone reads as the country, not a synagogue.
  it.each([
    'Temple Israel',
    'Kehillat Israel',
    'Congregation Israel',
    'Temple Israel of the Valley',
    'TEMPLE ISRAEL',
  ])('keeps %s whole, which would shorten to only "Israel"', (name) => {
    expect(synagogueChartName(name)).toBe(name)
  })

  it.each([
    ['Congregation Beth Israel', 'Beth Israel'],
    ["Congregation B'nai Israel", "B'nai Israel"],
    ['Temple Israelite Center', 'Israelite Center'],
  ])('still shortens %s to %s, where Israel is not the whole name', (full, short) => {
    expect(synagogueChartName(full)).toBe(short)
  })

  it('never shortens a name to nothing or to a bare qualifier', () => {
    expect(synagogueChartName('Temple')).toBe('Temple')
    expect(synagogueChartName('Congregation of the Valley')).toBe('Congregation of the Valley')
  })
})

describe('axis names that would read the same', () => {
  const labels = (names: string[]) => namesApart(names.map((name) => synagogueAxisNames({ name })))

  it('shortens every name when no two shortened names match', () => {
    expect(labels(['Temple Emet', 'Beth El'])).toEqual(['Emet', 'Beth El'])
    expect(schoolAxisNames({ name: 'Harbor School' })).toEqual(['Harbor', 'Harbor School'])
  })

  it('keeps the full names of any two that would shorten to the same label', () => {
    // The mock's readout flagged this: two congregations reading as one bar label.
    expect(
      labels([
        'Beth Shalom',
        'Temple Emet',
        'Temple Beth Shalom',
        'Congregation Beth Shalom of the Valley',
      ])
    ).toEqual([
      'Beth Shalom',
      'Emet',
      'Temple Beth Shalom',
      'Congregation Beth Shalom of the Valley',
    ])
  })

  it('gives every synagogue on the map its own label, none of them only "Israel"', () => {
    const names = Object.keys(CONGREGATION_COORDS)
    const axis = labels(names)
    expect(new Set(axis).size).toBe(names.length)
    expect(axis).not.toContain('Israel')
  })

  it('keeps going until no label is shared, when a kept full name matches another short one', () => {
    // The first two collide and keep their full names; the first's full name is then
    // exactly the third's short form, so the third keeps its full name too.
    expect(
      labels(['Temple Beth Shalom', 'Congregation Beth Shalom', 'Kehillat Temple Beth Shalom'])
    ).toEqual(['Temple Beth Shalom', 'Congregation Beth Shalom', 'Kehillat Temple Beth Shalom'])
  })
})

describe('sessionAxisNames (OD-51 = A)', () => {
  beforeAll(() =>
    storeSessionNames({
      'Session B (All-Gender Cabins)': ['AG B'],
      'Taste of Cam': ['Taste of Cam', 'Taste'],
      'Taste of Camp': ['Taste of Camp', 'Taste'],
      'Taste of Camp 2': ['Taste of Camp 2', 'Taste 2'],
      'Mountain Week 5': ['Mountain Week 5', '5'],
      'Rock and River Quest': ['Rock and River Quest', 'Rock & River'],
      'Counselor In-Training': ['Counselor In-Training', 'CIT'],
    })
  )
  const axisName = (name: string) => sessionAxisNames(2027)({ name })[0]

  it('states a 12-character budget for the 80px axis label', () => {
    expect(AXIS_LABEL_CHAR_BUDGET).toBe(12)
  })

  it.each([
    ['Session 2', 'Session 2'],
    ['All-Gender Cabin-Session 2 (7th & 8th grades)', 'AG 2 (7-8)'],
    ['Session B (All-Gender Cabins)', 'AG B'],
  ])('keeps the short form of %s, which fits', (name, short) => {
    expect(axisName(name)).toBe(short)
  })

  it('keeps a short form of exactly the budget, and shortens one a character longer', () => {
    // "Taste of Cam" is 12 chars; "Taste of Camp" is 13 and measures 81px against the 80px cap.
    expect(axisName('Taste of Cam')).toBe('Taste of Cam')
    expect(axisName('Taste of Camp')).toBe('Taste')
  })

  it('does not write a bare number where tiny is only a digit', () => {
    // It would sit beside "Session 5".
    expect(axisName('Mountain Week 5')).toBe('Mountain Week 5')
  })

  it('states the axis cap the budget was measured against', () => {
    expect(AXIS_LABEL_MAX_PX).toBe(80)
  })

  it.each([
    ['Taste of Camp 2', 'Taste 2'],
    ['Taste of Camp', 'Taste'],
    ['Rock and River Quest', 'Rock & River'],
    ['Counselor In-Training', 'CIT'],
    ['Teen Leadership Institute', 'TLI'],
  ])('writes %s as the tiny form %s, since its short form would clip', (name, tiny) => {
    expect(axisName(name)).toBe(tiny)
  })

  it('climbs tiny, short, full', () => {
    expect(sessionAxisNames(2027)({ name: 'Taste of Camp 2' })).toEqual([
      'Taste 2',
      'Taste of Camp 2',
      'Taste of Camp 2',
    ])
  })

  it('leaves a name with no tiny form alone', () => {
    expect(axisName('Unmapped Test Quest')).toBe('Unmapped Test Quest')
  })
})
