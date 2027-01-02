import { describe, expect, it } from 'vitest'

import { isCancelled, refusalWords, RUNNING_FILTER, runningOnly } from './cancelled'

const MARK = '2026-03-05 18:30:00.000Z'

describe('isCancelled', () => {
  it('reads an empty, blank, null or missing date as running', () => {
    expect(isCancelled('')).toBe(false)
    expect(isCancelled('  ')).toBe(false)
    expect(isCancelled(null)).toBe(false)
    expect(isCancelled(undefined)).toBe(false)
  })

  it('reads any date as cancelled', () => {
    expect(isCancelled(MARK)).toBe(true)
  })
})

describe('runningOnly', () => {
  it('drops the cancelled sessions and keeps the rest in order, also one read without the field', () => {
    const sessions = [
      { cm_id: 1001, cancelled_at: '' },
      { cm_id: 1002, cancelled_at: MARK },
      { cm_id: 1003 },
      { cm_id: 1004, cancelled_at: null },
    ]
    expect(runningOnly(sessions).map((s) => s.cm_id)).toEqual([1001, 1003, 1004])
  })
})

describe('RUNNING_FILTER', () => {
  it('asks PocketBase for an empty date', () => {
    expect(RUNNING_FILTER).toBe('cancelled_at = ""')
  })
})

describe('refusalWords', () => {
  const SESSION = "This session was cancelled, so its board can't be changed."
  const WEEKEND = "This weekend was cancelled, so its board can't be changed."

  it.each([
    ['a session', SESSION, SESSION],
    ['a weekend', WEEKEND, WEEKEND],
    [
      'an answer still in its envelope',
      `Solver API error: ${JSON.stringify({ detail: SESSION })}`,
      SESSION,
    ],
  ])("is the server's own sentence for %s", (_what, message, sentence) => {
    expect(refusalWords(new Error(message), 'Failed')).toBe(sentence)
  })

  it.each([
    ['one that is not there', new Error('This weekend was not found for year 2026.')],
    ['no connection', new TypeError('Failed to fetch')],
    ['something that is no error', SESSION],
  ])('keeps the words given for %s', (_what, error) => {
    expect(refusalWords(error, 'Failed')).toBe('Failed')
  })
})
