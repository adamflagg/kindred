import { describe, expect, it } from 'vitest'
import type { Camper } from '../types/app-types'
import { camperAsMate, groupProblems, memberAsMate, needsBed } from './friendGroupRules'

const SESSION_2 = { cm_id: 1002, name: 'Session 2', session_type: 'main' }
const SESSION_3 = { cm_id: 1003, name: 'Session 3', session_type: 'main' }
const ALL_GENDER = { cm_id: 1009, name: 'All-Gender Cabin', session_type: 'ag' }

const mate = (gender: 'M' | 'F' | 'NB', session = SESSION_2) => ({ gender, session })

describe('groupProblems', () => {
  it('finds nothing wrong with one gender in one session', () => {
    expect(groupProblems([mate('F'), mate('F')])).toEqual([])
  })

  it('refuses boys with girls', () => {
    expect(groupProblems([mate('M'), mate('F')])).toEqual([
      'Cross-gender: Cannot group M and F campers together',
    ])
  })

  it('still refuses boys with girls when a non-binary camper is there too', () => {
    expect(groupProblems([mate('M'), mate('F'), mate('NB')])).toHaveLength(1)
  })

  it('lets a non-binary camper join either', () => {
    expect(groupProblems([mate('M'), mate('NB')])).toEqual([])
    expect(groupProblems([mate('F'), mate('NB')])).toEqual([])
  })

  it('lets an all-gender session mix', () => {
    expect(groupProblems([mate('M', ALL_GENDER), mate('F', ALL_GENDER)])).toEqual([])
  })

  it('refuses two sessions', () => {
    expect(groupProblems([mate('F'), mate('F', SESSION_3)])).toEqual([
      'Cross-session: Session 2, Session 3',
    ])
  })

  it('does not count a session it was not told as another one', () => {
    expect(groupProblems([mate('F'), { gender: 'F', session: undefined }])).toEqual([])
  })
})

describe('the two shapes a group mate comes in', () => {
  const member = (gender: string) => ({
    expand: { attendee: { expand: { person: { gender }, session: SESSION_2 } } },
  })

  it("reads a saved member's gender from the person, in the board's own codes", () => {
    expect(memberAsMate(member('M'))).toEqual({ gender: 'M', session: SESSION_2 })
    expect(memberAsMate(member('Other')).gender).toBe('NB')
    expect(memberAsMate({}).gender).toBe('NB')
  })

  it('reads a card, whose session may not be expanded', () => {
    const card = { gender: 'F', session_cm_id: 1002 } as Camper
    expect(camperAsMate(card)).toEqual({
      gender: 'F',
      session: { cm_id: 1002, name: 'Session 1002', session_type: 'main' },
    })
    expect(camperAsMate({ ...card, expand: { session: SESSION_3 } } as Camper).session).toBe(
      SESSION_3
    )
  })
})

describe('needsBed', () => {
  const saved = (attendee: object) => ({ expand: { attendee } })

  it('counts an enrolled camper, and one whose record came without a status', () => {
    expect(needsBed(saved({ status_id: 2, retired_at: '' }))).toBe(true)
    expect(needsBed(saved({}))).toBe(true)
    expect(needsBed({})).toBe(true)
  })

  it('leaves out a camper who cancelled or is gone from CampMinder', () => {
    expect(needsBed(saved({ status_id: 32, retired_at: '' }))).toBe(false)
    expect(needsBed(saved({ status_id: 2, retired_at: '2026-04-01 12:00:00.000Z' }))).toBe(false)
  })
})
