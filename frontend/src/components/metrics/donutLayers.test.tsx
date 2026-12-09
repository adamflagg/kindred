/**
 * Owner, 2026-12-08, on the side-table donuts (#3451): the hover card rendered UNDER the number in the donut's
 * middle. The tooltip's own wrapper must sit on a layer above everything the chart draws, on every donut
 * (Registration and Retention through BreakdownChart, Waitlist and Cancellations through NestedGenderDonut).
 */
import { render } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'

import { BreakdownChart } from './BreakdownChart'
import { NestedGenderDonut } from './NestedGenderDonut'
import { DONUT_CENTER_Z } from './ChartSideTable'
import { SLICE_TOOLTIP_Z } from './SliceTooltip'

const wrapperStyles: Array<{ zIndex?: number } | undefined> = []
vi.mock('recharts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('recharts')>()),
  Tooltip: ({ wrapperStyle }: { wrapperStyle?: { zIndex?: number } }) => {
    wrapperStyles.push(wrapperStyle)
    return null
  },
}))

const data = [
  { name: 'Girl/woman', value: 6, percentage: 60 },
  { name: 'Boy/man', value: 4, percentage: 40 },
]

describe('the donut hover card layer', () => {
  it('sits above the centre label on a one-ring donut', () => {
    wrapperStyles.length = 0
    render(<BreakdownChart data={data} title="Gender" sideTable="Gender" />)
    expect(wrapperStyles[0]?.zIndex).toBe(SLICE_TOOLTIP_Z)
    expect(SLICE_TOOLTIP_Z).toBeGreaterThan(DONUT_CENTER_Z)
  })

  it('sits above everything on a two-ring donut', () => {
    wrapperStyles.length = 0
    render(
      <NestedGenderDonut
        data={[
          { gender: 'Girl/woman', count: 4, percentage: 100, no_enrollment: 3, has_enrollment: 1 },
        ]}
        parts={[
          { key: 'no_enrollment', label: 'A', opacity: 1 },
          { key: 'has_enrollment', label: 'B', opacity: 0.5 },
        ]}
        outerRing="parts"
      />
    )
    expect(wrapperStyles[0]?.zIndex).toBe(SLICE_TOOLTIP_Z)
  })
})
