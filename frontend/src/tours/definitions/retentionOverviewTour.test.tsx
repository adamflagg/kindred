/**
 * TDD Tests for retention overview tour definition.
 */
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'

import { OutlierSection } from '../../components/metrics/RetentionNotableOutliers'
import retentionOverviewTour from './retentionOverviewTour'

describe('retentionOverviewTour', () => {
  it('has correct tour id', () => {
    expect(retentionOverviewTour.id).toBe('retention-overview')
  })

  it('has version >= 1', () => {
    expect(retentionOverviewTour.version).toBeGreaterThanOrEqual(1)
  })

  it('has 3 tour steps', () => {
    expect(retentionOverviewTour.steps).toHaveLength(3)
  })

  it('sends nobody to click the rate card, which opens no list', () => {
    expect(retentionOverviewTour.steps[0]?.popover?.description).toBe(
      'These show the big picture. Click a count of campers to see who is behind it.'
    )
  })

  it("calls the boxes of places by the page's own title", () => {
    render(
      <OutlierSection
        outliers={[
          {
            name: 'Riverside',
            retentionRate: 0.85,
            baseCount: 20,
            returnedCount: 17,
            deviation: 20,
            impact: 4,
            expectedCount: 13,
          },
        ]}
        max={5}
      />
    )
    const step = retentionOverviewTour.steps.at(-1)?.popover
    expect(step?.title).toBe(screen.getByRole('heading').textContent)
    expect(step?.description).toBe(
      'These boxes list the places whose retention stands well above or below the overall rate.'
    )
  })

  it('uses data-tour selectors in steps', () => {
    for (const step of retentionOverviewTour.steps) {
      if (step.element) {
        expect(step.element).toMatch(/\[data-tour=/)
      }
    }
  })
})
