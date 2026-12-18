// Shared by the covered-sweep date capture tests: run a describe block in one time zone with a fixed clock.
import { afterAll, beforeAll, expect, vi } from 'vitest'

export const ZONES = [
  ['America/Los_Angeles', 'la'],
  ['Pacific/Auckland', 'akl'],
] as const

export const NOW = new Date('2026-07-04T19:00:00Z')

export function useZone(zone: string): void {
  const previous = process.env['TZ']
  beforeAll(() => {
    process.env['TZ'] = zone
    // Node re-reads TZ on assignment; prove this process really is in the zone.
    const jan = new Date('2026-01-05T12:00:00Z').getTimezoneOffset()
    expect(zone === 'Pacific/Auckland' ? jan < 0 : jan > 0).toBe(true)
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })
  afterAll(() => {
    vi.useRealTimers()
    if (previous === undefined) delete process.env['TZ']
    else process.env['TZ'] = previous
  })
}
