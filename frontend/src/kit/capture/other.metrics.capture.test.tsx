// Commit A for plan 13 (Analytics): the geo list toggles, pinned on the unmigrated code.
import { fireEvent, render, screen } from '@testing-library/react'
import { afterAll, beforeAll, describe, it, vi } from 'vitest'

import { GeoComparisonDetailList } from '../../components/metrics/geo/GeoComparisonDetailList'
import { GeoDetailList } from '../../components/metrics/geo/GeoDetailList'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

beforeAll(() => {
  vi.useFakeTimers({ now: new Date('2026-07-01T12:00:00Z'), toFake: ['Date'] })
})
afterAll(() => {
  vi.useRealTimers()
})

describe('plan 13 capture: metrics', () => {
  it('disclosure: geo detail list closed and open', () => {
    const view = render(
      <GeoDetailList
        category="city"
        data={[
          { name: 'San Francisco, CA', count: 25, percentage: 30 },
          { name: 'Portland, OR', count: 10, percentage: 12 },
        ]}
      />
    )
    const closed = normalisedHtml(view.container)
    fireEvent.click(screen.getByText('Cities'))
    expectFixture('disclosure', 'geo-detail-list', `${closed}\n${normalisedHtml(view.container)}`)
  })

  it('disclosure: geo comparison list closed and open', () => {
    const view = render(
      <GeoComparisonDetailList
        category="city"
        primaryData={[
          { name: 'Oakland', count: 30, percentage: 25.0 },
          { name: 'Berkeley', count: 10, percentage: 8.3 },
        ]}
        compareData={[
          { name: 'Oakland', count: 25, percentage: 22.7 },
          { name: 'Los Angeles', count: 5, percentage: 4.5 },
        ]}
        primaryYear={2025}
        compareYear={2024}
      />
    )
    const closed = normalisedHtml(view.container)
    fireEvent.click(screen.getByText(/cities/i))
    expectFixture(
      'disclosure',
      'geo-comparison-list',
      `${closed}\n${normalisedHtml(view.container)}`
    )
  })
})
