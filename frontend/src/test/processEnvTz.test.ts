// Guard: assigning process.env.TZ inside a test must actually move the local timezone.
//
// DrillDownModal.test.tsx and DrillDownModal.rows.test.tsx (the #3207 day-early
// regressions) rely on it. Under a worker-thread pool (threads / vmThreads) the
// assignment is silently ignored, the tests run in the CI runner's UTC, and they pass
// whether or not the bug exists. This test fails loudly if the unit pool is ever
// switched to a thread-based one. See frontend/CLAUDE.md "Vitest pools".
import { afterEach, describe, expect, it } from 'vitest'

describe('process.env.TZ assignment takes effect in the test pool', () => {
  const originalTz = process.env['TZ']

  afterEach(() => {
    if (originalTz === undefined) delete process.env['TZ']
    else process.env['TZ'] = originalTz
  })

  const instant = new Date('2025-12-17T00:00:00.000Z')

  it('moves the local calendar date of a fixed instant between zones', () => {
    process.env['TZ'] = 'America/Los_Angeles'
    expect(instant.getDate()).toBe(16)

    process.env['TZ'] = 'Pacific/Auckland'
    expect(instant.getDate()).toBe(17)
    expect(instant.getHours()).toBe(13)
  })

  it('changes the timezone offset as reported by Date', () => {
    process.env['TZ'] = 'America/New_York'
    const eastern = instant.getTimezoneOffset()
    process.env['TZ'] = 'UTC'
    expect(instant.getTimezoneOffset()).toBe(0)
    expect(eastern).toBe(300)
  })
})
