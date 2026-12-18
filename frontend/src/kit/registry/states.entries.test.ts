import { describe, expect, it } from 'vitest'
import { entries } from './states'

const n = (x: string) => entries.filter((e) => e.export === x).length

describe('state registry entries (07a)', () => {
  it('holds every state entry, all provisional in family state', () => {
    expect(entries).toHaveLength(109)
    expect(entries.every((e) => e.family === 'state' && e.status === 'provisional')).toBe(true)
  })

  it('has 9 spinner, 7 ring and 25 loading-block entries', () => {
    expect([n('Spinner'), n('SpinnerRing'), n('LoadingBlock')]).toEqual([9, 7, 25])
  })
})

describe('state registry entries (07b)', () => {
  it('has 12 line, 32 empty-panel and 19 error-panel entries', () => {
    expect([n('StateLine'), n('EmptyPanel'), n('ErrorPanel')]).toEqual([12, 32, 19])
  })
})
