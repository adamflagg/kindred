import { describe, expect, it } from 'vitest'

import type { SeasonEdits } from './seasonSetupModel'
import {
  editNames,
  exampleFor,
  fitting,
  groupOf,
  nameChanges,
  nameWrites,
  namesShown,
  type NamedSession,
  withTypedNames,
} from './shortNamesModel'

const session = (cm_id: number, name: string, extra: Partial<NamedSession> = {}): NamedSession => ({
  cm_id,
  name,
  session_type: 'main',
  section: 'summer',
  short_name: '',
  tiny_name: '',
  named_as: '',
  ...extra,
})
const weekend = (cm_id: number, name: string, extra: Partial<NamedSession> = {}) =>
  session(cm_id, name, { session_type: 'family', section: 'family', ...extra })

const typed = (cells: Record<string, string | number>): SeasonEdits =>
  Object.fromEntries(Object.entries(cells).map(([key, value]) => [key, { value }]))
const problemsOf = (sessions: NamedSession[], cells: Record<string, string>) =>
  Object.fromEntries(
    namesShown(sessions, typed(cells))
      .filter((s) => s.problem !== null)
      .map((s) => [s.cm_id, s.problem])
  )

const FC4 = weekend(4, 'Family Camp 4: Memorial Day Weekend', {
  short_name: 'Family Camp 4',
  tiny_name: 'FC4',
})
const FC5 = weekend(5, 'Family Camp 5: Grandparents Weekend')

describe('editNames', () => {
  const held = typed({ '4.short_name': 'Four', '5.tiny_name': 'F' })

  it('forgets a box typed back to what is stored, which would undo a name stored later', () => {
    expect(editNames([FC4, FC5], held, typed({ '4.short_name': 'Family Camp 4' }))).toEqual(
      typed({ '5.tiny_name': 'F' })
    )
    expect(editNames([FC4, FC5], held, typed({ '5.tiny_name': '' }))).toEqual(
      typed({ '4.short_name': 'Four' })
    )
  })

  it('keeps every other cell, a space still being typed after a stored name included', () => {
    const cells = typed({ '4.short_name': 'Family Camp 4 ', '5.kept': 1 })
    expect(editNames([FC4, FC5], held, cells)).toEqual({ ...held, ...cells })
  })
})

describe('namesShown', () => {
  it('lays what staff typed over what is stored', () => {
    const [four, five] = namesShown([FC4, FC5], typed({ '5.short_name': 'Family Camp 5' }))
    expect(four).toMatchObject({ short: 'Family Camp 4', tiny: 'FC4', changed: false })
    expect(five).toMatchObject({ short: 'Family Camp 5', tiny: '', changed: true, problem: null })
  })

  it('takes a name typed back to what is stored, or with a stray space, as no change', () => {
    const [four] = namesShown([FC4], typed({ '4.short_name': ' Family  Camp 4 ' }))
    expect(four?.changed).toBe(false)
  })

  it('refuses a short name over 28 characters and a tiny one over 12', () => {
    expect(problemsOf([FC5], { '5.short_name': 'Family Camp for Grandparents!' })).toEqual({
      5: '29 characters. 28 fit.',
    })
    expect(problemsOf([FC5], { '5.short_name': 'Five', '5.tiny_name': 'Family Camp 5' })).toEqual({
      5: 'Tiny: 13 characters. 12 fit.',
    })
  })

  it("refuses another session's name, whatever its capitals, and CampMinder's where it shows", () => {
    expect(problemsOf([FC4, FC5], { '5.short_name': 'family camp 4' })).toEqual({
      5: 'Another session is already "family camp 4".',
    })
    expect(problemsOf([FC4, session(2, 'Session 2')], { '4.short_name': 'Session 2' })).toEqual({
      4: 'Another session is already "Session 2".',
    })
    expect(problemsOf([FC4, FC5], { '5.short_name': 'Five', '5.tiny_name': 'fc4' })).toEqual({
      5: 'Another session\'s Tiny is already "fc4".',
    })
  })

  it('refuses a blank box where the name it then shows is taken', () => {
    const two = session(2, 'Session 2', { short_name: 'Two', tiny_name: 'S2' })
    const other = session(3, 'Session 2 for all', { short_name: 'Session 2', tiny_name: 'Two' })
    expect(problemsOf([two, other], { '2.short_name': '' })).toEqual({
      2: 'With no short name it shows "Session 2", and that is another session\'s.',
    })
    expect(problemsOf([two, other], { '2.tiny_name': '' })).toEqual({
      2: 'With no tiny name it shows "Two", and that is another session\'s Tiny.',
    })
  })

  it('lets two sessions swap their names in one save', () => {
    const a = session(1, 'Session A', { short_name: 'One' })
    const b = session(2, 'Session B', { short_name: 'Two' })
    expect(problemsOf([a, b], { '1.short_name': 'Two', '2.short_name': 'One' })).toEqual({})
  })
})

describe('what a save writes', () => {
  it('counts each box, and sends both names of a session that changed', () => {
    const shown = namesShown(
      [FC4, FC5],
      typed({ '5.short_name': ' Family Camp 5 ', '5.tiny_name': 'FC5' })
    )
    expect(nameChanges(shown)).toBe(2)
    expect(nameWrites(shown)).toEqual([{ cm_id: 5, short_name: 'Family Camp 5', tiny_name: 'FC5' }])
  })

  it('sends the names as they are when staff keep them for a session CampMinder renamed', () => {
    const renamed = session(1, 'Taste of Camp', {
      short_name: 'Taste',
      named_as: 'Taste of Camp 1',
    })
    expect(nameChanges(namesShown([renamed], {}))).toBe(0)
    const kept = namesShown([renamed], typed({ '1.kept': 1 }))
    expect(nameChanges(kept)).toBe(1)
    expect(nameWrites(kept)).toEqual([{ cm_id: 1, short_name: 'Taste', tiny_name: '' }])
  })
})

describe('exampleFor', () => {
  const cabin = (cm_id: number, short_name: string, tiny_name: string) =>
    session(cm_id, `All-Gender Cabin ${String(cm_id)}`, {
      session_type: 'ag',
      short_name,
      tiny_name,
    })

  it('is the session of the same kind with the shortest tiny name', () => {
    const all = [
      weekend(1, 'Winter Family Camp', { short_name: 'Winter Family Camp', tiny_name: 'Winter' }),
      FC4,
      FC5,
      cabin(8, 'AG 2', 'A2'),
    ]
    expect(exampleFor(FC5, all)).toBe(FC4)
  })

  it('keeps all-gender cabins, Hebrew and Family School apart from the rest of their group', () => {
    const two = session(2, 'Session 2', { short_name: 'Session 2', tiny_name: 'S2' })
    const seven = cabin(7, '', '')
    expect(exampleFor(seven, [two, seven])).toBeUndefined()
    expect(exampleFor(seven, [two, seven, cabin(8, 'AG 2 (7-8)', 'AG 2')])?.cm_id).toBe(8)
    const down = { section: 'downTheMountain' } as const
    const school = session(20, 'Family School', { session_type: 'school', ...down })
    const hebrew = session(21, 'Hebrew 1', {
      session_type: 'hebrew',
      short_name: 'Hebrew 1',
      tiny_name: 'H1',
      ...down,
    })
    expect(exampleFor(school, [school, hebrew])).toBeUndefined()
  })

  it('is none where no session of the kind has both names', () => {
    expect(exampleFor(FC5, [FC5, { ...FC4, tiny_name: '' }])).toBeUndefined()
  })
})

it('groups the sessions as the card does, with the Bay Area programs by name', () => {
  const down = { section: 'downTheMountain' } as const
  expect(groupOf(session(1, 'A', { section: 'quest' }))).toBe('Quests')
  expect(groupOf(session(1, 'A', { session_type: 'bmitzvah', ...down }))).toBe('B*Mitzvah')
  expect(groupOf(session(1, 'A', { session_type: 'school', ...down }))).toBe(
    'Hebrew and Family School'
  )
  expect(groupOf(session(1, 'A', { session_type: 'tli', ...down }))).toBe('Other')
})

it("offers CampMinder's own name only to an empty box it fits", () => {
  const shown = namesShown(
    [FC4, FC5, session(2, 'Session 2'), session(3, 'Session 3')],
    typed({ '3.short_name': 'Three' })
  )
  expect(fitting(shown).map((s) => s.cm_id)).toEqual([2])
})

describe('withTypedNames', () => {
  const row = (cm_id: number, name: string, fullName: string, section: 'family' | 'summer') => ({
    key: `session_${String(cm_id)}`,
    name,
    fullName,
    section,
    yearName: '',
  })

  it('shows a name on the rows below as it is typed', () => {
    const shown = namesShown([FC5], typed({ '5.short_name': 'Fifth Camp' }))
    expect(withTypedNames([row(5, FC5.name, FC5.name, 'family')], shown)).toEqual([
      { ...row(5, 'Fifth Camp', FC5.name, 'family'), yearName: 'Grandparents Weekend' },
    ])
  })

  it("leaves a Hebrew class's row alone: it prints CampMinder's name", () => {
    const class1 = session(2, 'Hebrew 1', { session_type: 'hebrew', section: 'downTheMountain' })
    const rows = [row(2, 'Hebrew 1', 'Hebrew 1', 'summer')]
    expect(withTypedNames(rows, namesShown([class1], typed({ '2.short_name': 'Two' })))).toEqual(
      rows
    )
  })
})
