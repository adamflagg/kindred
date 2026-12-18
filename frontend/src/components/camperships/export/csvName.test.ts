import { describe, expect, it } from 'vitest'

import { aidCsvFilename } from './csvName'

describe('aidCsvFilename (D70; Decision 7, RULED 2026-10-01)', () => {
  it('follows camperships-<surface>-<view>[-<filters>]-<season>[-as-of-<date>]', () => {
    expect(
      aidCsvFilename({
        surface: 'requests',
        view: 'holds',
        filters: ['Pool A'],
        season: 2027,
        asOf: '2027-04-10',
      })
    ).toBe('camperships-requests-holds-pool-a-2027-as-of-2027-04-10.csv')
  })

  it('leaves out what a view does not have', () => {
    expect(aidCsvFilename({ surface: 'money', season: 2027 })).toBe('camperships-money-2027.csv')
  })
})
