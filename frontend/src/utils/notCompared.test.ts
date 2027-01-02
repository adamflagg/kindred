import { describe, expect, it } from 'vitest'
import { listedBeside, nothingToCompare, notComparedNote, type NotComparedOn } from './notCompared'
import { setSessionNames } from './sessionNameBook'

const taste = (campers: number | null = null) => ({
  cm_id: 1000401,
  name: 'Taste of Camp',
  session_type: 'embedded',
  campers,
})
const quest = (campers: number | null = null) => ({
  cm_id: 1000409,
  name: 'River Quest',
  session_type: 'quest',
  campers,
})
const told = (sides: {
  this_year?: Array<ReturnType<typeof taste>>
  prior?: Array<ReturnType<typeof taste>>
  two_year?: Array<ReturnType<typeof taste>>
}) => ({ this_year: [], prior: [], two_year: [], ...sides })

const said = (
  on: NotComparedOn,
  what: Parameters<typeof notComparedNote>[1],
  year = 2025,
  total?: string
) => {
  const note = notComparedNote(on, what, { year, otherYear: year - 1, total })
  return note === null ? '' : [note.label, note.text].filter(Boolean).join(' ')
}

describe('the note about a cancelled session, on a page that always compares', () => {
  it('says a session of this season counts, but not in the change', () => {
    const now = told({ this_year: [taste(100)] })
    expect(said('forecast', now)).toBe(
      'Not compared: Taste of Camp was cancelled in 2024, so its 100 count in Enrolled but not in the change.'
    )
    expect(said('today', now, 2025, '1,100')).toBe(
      'Not compared: Taste of Camp was cancelled in 2024, so its 100 count in the 1,100 but not in the change.'
    )
    expect(said('line', now)).toBe(
      'Not compared: Taste of Camp was cancelled in 2024. It is in 2025’s line, but not in the change.'
    )
    expect(said('day1', now)).toBe(
      'Not compared: Taste of Camp was cancelled in 2024, so it is not in “vs 2024”.'
    )
    expect(said('trends', now)).toBe(
      'Not compared: Taste of Camp was cancelled in 2024, so it is in no change next to that year.'
    )
  })

  it('says last year leaves out what this season cancelled', () => {
    const gone = told({ prior: [taste(90)] })
    expect(said('forecast', gone, 2024)).toBe(
      'Not compared: Taste of Camp was cancelled in 2024, so 2023 (90) leaves it out too.'
    )
    expect(said('today', gone, 2024)).toBe(said('forecast', gone, 2024))
    expect(said('line', gone, 2024)).toBe(
      'Not compared: Taste of Camp was cancelled in 2024. 2023’s line leaves it out too.'
    )
    expect(said('day1', told({ prior: [taste()] }), 2024)).toBe(
      'Not compared: Taste of Camp was cancelled in 2024, so 2023 leaves it out too.'
    )
  })

  it('names both earlier seasons once where a page shows two', () => {
    expect(said('forecast', told({ prior: [taste(90)], two_year: [taste(80)] }), 2024)).toBe(
      'Not compared: Taste of Camp was cancelled in 2024, so 2023 (90) and 2022 (80) leave it out too.'
    )
    expect(
      said('forecast', told({ prior: [taste(90)], two_year: [taste(80), quest(12)] }), 2024)
    ).toBe(
      'Not compared: Taste of Camp was cancelled in 2024, so 2023 (90) leaves it out too. ' +
        'Taste of Camp and River Quest were cancelled in 2024, so 2022 (92) leaves them out too.'
    )
  })

  it('names it once when CampMinder wrote its name another way two years back', () => {
    const named = (year: number, name: string, short_name: string) => ({
      ...{ year, cm_id: 1000401, session_type: 'embedded', parent_id: 0 },
      name,
      short_name,
      tiny_name: short_name,
    })
    setSessionNames([
      named(2023, 'A Taste of Camp', 'Taste of Camp'),
      named(2022, 'Taste of Camp!', 'Taste of Camp'),
    ])
    const gone = told({
      prior: [{ ...taste(90), name: 'A Taste of Camp' }],
      two_year: [{ ...taste(80), name: 'Taste of Camp!' }],
    })
    expect(said('forecast', gone, 2024)).toBe(
      'Not compared: Taste of Camp was cancelled in 2024, so 2023 (90) and 2022 (80) leave it out too.'
    )
    setSessionNames([])
  })

  it('says several in one sentence, and both directions in two', () => {
    expect(
      said('forecast', told({ this_year: [taste(100), quest(1200)], prior: [quest(8)] }))
    ).toBe(
      'Not compared: Taste of Camp and River Quest were cancelled in 2024, so their 1,300 count in Enrolled but not in the change. ' +
        'River Quest was cancelled in 2025, so 2024 (8) leaves it out too.'
    )
  })

  it('says no number where there is none', () => {
    const now = told({ this_year: [taste(0)] })
    expect(said('forecast', now)).toBe(
      'Not compared: Taste of Camp was cancelled in 2024, so it is not in the change.'
    )
    expect(said('forecast', told({ prior: [taste()] }), 2024)).toBe(
      'Not compared: Taste of Camp was cancelled in 2024, so 2023 leaves it out too.'
    )
  })
})

describe('the note where staff switch Compare on', () => {
  it('says both years leave it out, and what the season has with it', () => {
    expect(said('compare', told({ this_year: [taste()] }), 2025, '1,100 campers')).toBe(
      'Not compared: Taste of Camp was cancelled in 2024, so both years leave it out here. With it, 2025 has 1,100 campers.'
    )
    expect(said('compare', told({ prior: [taste()] }), 2024, '950 campers')).toBe(
      'Not compared: Taste of Camp was cancelled in 2024, so both years leave it out here.'
    )
  })
})

describe('the note where the page follows people', () => {
  it('leaves nobody out, and says why the session looks empty', () => {
    expect(said('follows', told({ prior: [taste()] }), 2024)).toBe(
      'Taste of Camp was cancelled in 2024. Its 2023 campers could return to another session.'
    )
    expect(said('follows', told({ this_year: [taste()] }))).toBe(
      'Taste of Camp was cancelled in 2024, so none of 2024’s campers were in it.'
    )
  })
})

it('a page that follows people still says when a whole season was cancelled', () => {
  const all = { ...told({ this_year: [taste()] }), cancelled_seasons: [2024], nothing_left: true }
  expect(said('follows', all)).toBe('2024 is not compared: all its sessions were cancelled.')
  expect(said('follows', { ...all, cancelled_seasons: [] })).toBe(
    'Taste of Camp was cancelled in 2024, so none of 2024’s campers were in it.'
  )
})

describe('with nothing left to compare', () => {
  const nothing = { ...told({}), cancelled_seasons: [], nothing_left: true }

  it('names a season whose every session was cancelled, and nothing else', () => {
    const all = { ...nothing, this_year: [taste(100)], cancelled_seasons: [2024] }
    expect(nothingToCompare(all, { year: 2025, otherYear: 2024 })).toBe(
      '2024 is not compared: all its sessions were cancelled.'
    )
    expect(said('forecast', all)).toBe('2024 is not compared: all its sessions were cancelled.')
  })

  it('names the picked session', () => {
    const one = { ...nothing, this_year: [taste()] }
    expect(nothingToCompare(one, { year: 2025, otherYear: 2024 })).toBe(
      'Taste of Camp was cancelled in 2024, so there is nothing to compare.'
    )
    expect(said('day1', one)).toBe(
      'Taste of Camp was cancelled in 2024, so there is nothing to compare.'
    )
  })

  it('says it without a name when no session of the other season matches', () => {
    expect(nothingToCompare(nothing, { year: 2025, otherYear: 2024 })).toBe(
      'No comparison: what is shown here was cancelled in one of the two years.'
    )
  })

  it('is no line while something is left, or nothing was cancelled', () => {
    expect(
      nothingToCompare({ ...nothing, nothing_left: false }, { year: 2025, otherYear: 2024 })
    ).toBe(null)
    expect(nothingToCompare(undefined, { year: 2025, otherYear: 2024 })).toBe(null)
    expect(said('forecast', told({}))).toBe('')
  })
})

describe('the lists staff open from a figure', () => {
  it('open beside the other season only where one of the two leaves something out', () => {
    expect(listedBeside(told({ this_year: [taste()] }), 2024)).toBe(2024)
    expect(listedBeside(told({ prior: [taste()] }), 2025)).toBe(2025)
    expect(listedBeside(told({}), 2024)).toBeUndefined()
    expect(listedBeside(null, 2024)).toBeUndefined()
    expect(
      listedBeside({ ...told({ this_year: [taste()] }), nothing_left: true }, 2024)
    ).toBeUndefined()
  })
})
