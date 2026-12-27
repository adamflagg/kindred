/**
 * Decision 43 (#3207): the Geo views write counts with separators and one-decimal percentages.
 */
import { describe, it, expect } from 'vitest'
import { render, screen, fireEvent, within } from '@testing-library/react'

import { GeoComparisonDetailList } from './GeoComparisonDetailList'

describe('GeoComparisonDetailList numbers', () => {
  it('separates values and writes a drop with the true minus', () => {
    render(
      <GeoComparisonDetailList
        category="city"
        primaryData={[{ name: 'Springfield', count: 1000, percentage: 50 }]}
        compareData={[{ name: 'Springfield', count: 1250, percentage: 60 }]}
        primaryYear={2026}
        compareYear={2025}
      />
    )
    fireEvent.click(screen.getByText('Cities'))
    const row = screen.getByText('Springfield').closest('tr') as HTMLElement
    expect(
      within(row)
        .getAllByRole('cell')
        .map((c) => c.textContent)
    ).toEqual(['Springfield', '1,000', '1,250', '−250'])
  })
})
