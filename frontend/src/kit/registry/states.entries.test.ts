import { describe, expect, it } from 'vitest'
import { entries } from './states'

describe('state registry entries (07a)', () => {
  it('holds the 46 loading-piece entries, all provisional in family state', () => {
    expect(entries).toHaveLength(46)
    expect(entries.every((e) => e.family === 'state' && e.status === 'provisional')).toBe(true)
  })

  it('has 9 spinner, 7 ring and 25 loading-block entries', () => {
    const n = (x: string) => entries.filter((e) => e.export === x).length
    expect([n('Spinner'), n('SpinnerRing'), n('LoadingBlock')]).toEqual([9, 7, 25])
  })
})
