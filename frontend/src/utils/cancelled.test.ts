import { describe, expect, it } from 'vitest'

import { isCancelled, RUNNING_FILTER, runningOnly } from './cancelled'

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
