import { describe, expect, it } from 'vitest'
import { entries } from './states'

const ids = (status: 'final' | 'provisional') =>
  entries.filter((e) => e.status === status).map((e) => e.id)

// #3801: the owner picked one look each for loading, empty and failed; everything captured merged into them except
// the three that wait for their own parts. Those stay provisional: nothing left over is marked final.
describe('state registry entries', () => {
  it('leaves only the three that wait', () => {
    expect(ids('provisional')).toEqual([
      'state.busy',
      'state.full-page-spinner',
      'state.page-skeleton',
    ])
  })

  it('has one look each for loading, empty and failed, and the line', () => {
    expect(ids('final')).toEqual([
      'state.spinner',
      'state.loading',
      'state.loading-cover',
      'state.empty',
      'state.error',
      'state.load-error',
      'state.refresh-failed',
      'state.query-guard',
      'state.line',
      'state.line-loading',
      'state.line-error',
    ])
  })

  it('is all family state', () => {
    expect(entries.every((e) => e.family === 'state')).toBe(true)
  })
})
