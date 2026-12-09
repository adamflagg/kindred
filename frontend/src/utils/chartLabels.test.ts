/**
 * P-20 option B, "Shorter names" (owner, 2026-10-15): the Retention charts keep
 * their angled, 80px-capped axis and shorten the text instead. These pin the
 * rule the approved mock states on its page.
 */
import { describe, it, expect } from 'vitest'
import { AXIS_LABEL_MAX_PX } from '../components/metrics/cssChartUtils'
import {
  AXIS_LABEL_CHAR_BUDGET,
  chartAxisLabels,
  schoolChartName,
  sessionChartName,
  synagogueChartName,
} from './chartLabels'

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

  it('never shortens a name to nothing or to a bare qualifier', () => {
    expect(synagogueChartName('Temple')).toBe('Temple')
    expect(synagogueChartName('Congregation of the Valley')).toBe('Congregation of the Valley')
  })
})

describe('chartAxisLabels', () => {
  it('shortens every name when no two shortened names match', () => {
    expect(chartAxisLabels(['Temple Emet', 'Beth El'], synagogueChartName)).toEqual([
      'Emet',
      'Beth El',
    ])
  })

  it('keeps the full names of any two that would shorten to the same label', () => {
    // The mock's readout flagged this: two congregations reading as one bar label.
    expect(
      chartAxisLabels(
        [
          'Beth Shalom',
          'Temple Emet',
          'Temple Beth Shalom',
          'Congregation Beth Shalom of the Valley',
        ],
        synagogueChartName
      )
    ).toEqual([
      'Beth Shalom',
      'Emet',
      'Temple Beth Shalom',
      'Congregation Beth Shalom of the Valley',
    ])
  })

  it('keeps going until no label is shared, when a kept full name matches another short one', () => {
    // The first two collide and keep their full names; the first's full name is then
    // exactly the third's short form, so the third keeps its full name too.
    expect(
      chartAxisLabels(
        ['Temple Beth Shalom', 'Congregation Beth Shalom', 'Kehillat Temple Beth Shalom'],
        synagogueChartName
      )
    ).toEqual(['Temple Beth Shalom', 'Congregation Beth Shalom', 'Kehillat Temple Beth Shalom'])
  })

  it('returns an empty list for no names', () => {
    expect(chartAxisLabels([], schoolChartName)).toEqual([])
  })
})

describe('sessionChartName (OD-51 = A)', () => {
  it('states a 12-character budget for the 80px axis label', () => {
    expect(AXIS_LABEL_CHAR_BUDGET).toBe(12)
  })

  it.each([
    ['Session 2', 'Session 2'],
    ['All-Gender Cabin-Session 2 (7th & 8th grades)', 'AG 2 (7-8)'],
    ['Session B (All-Gender Cabins)', 'AG B'],
  ])('keeps the short form of %s, which fits', (name, short) => {
    expect(sessionChartName(name)).toBe(short)
  })

  it('keeps a short form of exactly the budget, and shortens one a character longer', () => {
    // "Taste of Cam" is 12 chars; "Taste of Camp" is 13 and measures 81px against the 80px cap.
    expect(sessionChartName('Taste of Cam')).toBe('Taste of Cam')
    expect(sessionChartName('Taste of Camp')).toBe('Taste')
  })

  it('does not write a bare number where tiny is only a digit', () => {
    // Without a session type, tiny reads "Family Camp 5" as "5", which would sit beside "Session 5".
    expect(sessionChartName('Family Camp 5')).toBe('Family Camp 5')
  })

  it('states the axis cap the budget was measured against', () => {
    expect(AXIS_LABEL_MAX_PX).toBe(80)
  })

  it.each([
    ['Taste of Camp 2', 'Taste 2'],
    ['Taste of Camp', 'Taste'],
    ['Rock and River Quest', 'Rock & River'],
  ])('writes %s as the tiny form %s, since its short form would clip', (name, tiny) => {
    expect(sessionChartName(name)).toBe(tiny)
  })

  it('leaves a name whose tiny form is no shorter alone', () => {
    // An unmapped quest has no tiny abbreviation: tiny reads as the identity whole.
    expect(sessionChartName('Unmapped Test Quest')).toBe('Unmapped Test Quest')
  })
})
