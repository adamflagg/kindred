// Kit capture 02b (cards): the Analytics components that draw a card-lodge surface directly. Fixtures
// generated on the unmigrated code (commit A). Each fixture is the surface element itself.
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { ComparisonSummaryTable } from '../../components/metrics/ComparisonSummaryTable'
import { ComparisonTable } from '../../components/metrics/ComparisonTable'
import { GeoComparisonDetailList } from '../../components/metrics/geo/GeoComparisonDetailList'
import { GeoDetailList } from '../../components/metrics/geo/GeoDetailList'
import { RetentionGenderTable } from '../../components/metrics/RetentionGenderTable'
import {
  OutlierSection,
  RetentionNotableOutliers,
} from '../../components/metrics/RetentionNotableOutliers'
import { SessionBunkHeatmap } from '../../components/metrics/SessionBunkHeatmap'
import { YearByYearTable } from '../../components/metrics/YearByYearTable'
import { VelocityControls } from '../../components/velocity/VelocityControls'
import type { RetentionMetrics, YearMetrics } from '../../types/metrics'
import type { RetentionOutlier } from '../../utils/retentionTransforms'
import { expectFixture } from './fixture'
import { normalisedOuterHtml } from './renderSnapshot'

/** The first element a component renders: its card surface. */
function surface(container: HTMLElement): Element {
  const el = container.querySelector('.card-lodge')
  if (!el) throw new Error('no card-lodge surface rendered')
  return el
}

const outlier = (name: string, deviation: number): RetentionOutlier => ({
  name,
  retentionRate: 70 + deviation,
  baseCount: 20,
  returnedCount: 14,
  deviation,
  impact: Math.abs(deviation) * 0.2,
  expectedCount: 12,
})

describe('card surfaces: analytics components', () => {
  it('card-comparison-table', () => {
    const { container } = render(
      <ComparisonTable
        title="Enrollment by grade"
        yearALabel="2026"
        yearBLabel="2025"
        rows={[
          { label: 'Grade 4', yearA: 40, yearB: 36, change: 4, changePercent: 11.1 },
          { label: 'Grade 5', yearA: 30, yearB: 33, change: -3, changePercent: -9.1 },
        ]}
        className="mb-4"
      />
    )
    expectFixture('card', 'comparison-table-60', normalisedOuterHtml(surface(container)))
  })

  it('card-comparison-summary-table', () => {
    const { container } = render(
      <ComparisonSummaryTable
        title="By city"
        primaryYear={2026}
        compareYear={2025}
        primaryData={[
          { name: 'Rivertown', value: 12 },
          { name: 'Lakeside', value: 8 },
        ]}
        compareData={[{ name: 'Rivertown', value: 10 }]}
      />
    )
    expectFixture('card', 'comparison-summary-table-101', normalisedOuterHtml(surface(container)))
  })

  it('card-comparison-summary-table-sortable', () => {
    const { container } = render(
      <ComparisonSummaryTable
        title="By city"
        primaryYear={2026}
        compareYear={2025}
        primaryData={[{ name: 'Rivertown', value: 12 }]}
        compareData={[{ name: 'Rivertown', value: 10 }]}
        sortable
      />
    )
    expectFixture(
      'card',
      'comparison-summary-table-101-sortable',
      normalisedOuterHtml(surface(container))
    )
  })

  it('card-comparison-summary-table-empty', () => {
    const { container } = render(
      <ComparisonSummaryTable
        title="By city"
        primaryYear={2026}
        compareYear={2025}
        primaryData={[]}
        compareData={[]}
        className="mb-4"
      />
    )
    expectFixture('card', 'comparison-summary-table-91', normalisedOuterHtml(surface(container)))
  })

  it('card-retention-gender-table', () => {
    const data = {
      base_year: 2025,
      compare_year: 2026,
      base_year_total: 100,
      returned_count: 70,
      overall_retention_rate: 70,
      by_gender: [
        { gender: 'F', base_count: 55, returned_count: 40, retention_rate: 72.7 },
        { gender: 'M', base_count: 45, returned_count: 30, retention_rate: 66.7 },
      ],
      by_grade: [],
      by_session: [],
      by_years_at_camp: [],
    } as unknown as RetentionMetrics
    const { container } = render(
      <RetentionGenderTable data={data} baseYear={2025} compareYear={2026} noteN={undefined} />
    )
    expectFixture('card', 'retention-gender-table-45', normalisedOuterHtml(surface(container)))
  })

  it('card-year-by-year-table', () => {
    const y = (year: number, total: number): YearMetrics =>
      ({
        year,
        total_enrolled: total,
        by_gender: [
          { gender: 'M', count: 40, percentage: 40 },
          { gender: 'F', count: total - 40, percentage: 60 },
        ],
        new_vs_returning: { new_count: 10, returning_count: total - 10, new_percentage: 10 },
        total_cancelled: 5,
        cancellation_rate: 1.2,
        has_cancellation_data: true,
      }) as unknown as YearMetrics
    const { container } = render(
      <YearByYearTable years={[y(2024, 200), y(2025, 210), y(2026, 190)]} live={null} />
    )
    expectFixture('card', 'year-by-year-table-215', normalisedOuterHtml(surface(container)))
  })

  it('card-retention-notable-changes', () => {
    const { container } = render(
      <OutlierSection outliers={[outlier('Rivertown', 8), outlier('Lakeside', -9)]} max={5} />
    )
    expect(container.querySelector('.card-lodge')).not.toBeNull()
    expectFixture('card', 'retention-notable-outliers-22', normalisedOuterHtml(surface(container)))
  })

  it('card-retention-notable-outliers', () => {
    const { container } = render(
      <RetentionNotableOutliers
        cityOutliers={[outlier('Rivertown', 8)]}
        schoolOutliers={[outlier('Elm Academy', -9)]}
        synagogueOutliers={[]}
      />
    )
    expectFixture('card', 'retention-notable-outliers-70', normalisedOuterHtml(surface(container)))
  })

  it('card-session-bunk-heatmap', () => {
    const { container } = render(
      <SessionBunkHeatmap
        year={2026}
        data={[
          {
            session: 'Session 1',
            bunk: 'B-1',
            base_count: 10,
            returned_count: 8,
            retention_rate: 0.8,
          },
          {
            session: 'Session 1',
            bunk: 'G-1',
            base_count: 10,
            returned_count: 5,
            retention_rate: 0.5,
          },
          {
            session: 'Session 2',
            bunk: 'B-1',
            base_count: 8,
            returned_count: 6,
            retention_rate: 0.75,
          },
        ]}
      />
    )
    expectFixture('card', 'session-bunk-heatmap-268', normalisedOuterHtml(surface(container)))
  })

  it('card-geo-detail-list', () => {
    const { container } = render(
      <GeoDetailList
        category="city"
        year={2026}
        isOpen
        data={[
          { name: 'Rivertown', count: 12, percentage: 60 },
          { name: 'Lakeside', count: 8, percentage: 40 },
        ]}
      />
    )
    expectFixture('card', 'geo-detail-list-74', normalisedOuterHtml(surface(container)))
  })

  it('card-geo-comparison-detail-list', () => {
    const { container } = render(
      <GeoComparisonDetailList
        category="city"
        primaryYear={2026}
        compareYear={2025}
        isOpen
        primaryData={[{ name: 'Rivertown', count: 12, percentage: 60 }]}
        compareData={[{ name: 'Rivertown', count: 10, percentage: 50 }]}
        className="mt-2"
      />
    )
    expectFixture('card', 'geo-comparison-detail-list-111', normalisedOuterHtml(surface(container)))
  })

  it('card-geo-comparison-detail-list-empty', () => {
    const { container } = render(
      <GeoComparisonDetailList
        category="school"
        primaryYear={2026}
        compareYear={2025}
        primaryData={[]}
        compareData={[]}
      />
    )
    expectFixture('card', 'geo-comparison-detail-list-83', normalisedOuterHtml(surface(container)))
  })

  it('card-velocity-controls', () => {
    const { container } = render(
      <VelocityControls
        priorYearOptions={[2025, 2024]}
        selectedPriorYears={[2025]}
        splitByGender={false}
        onTogglePriorYear={() => undefined}
        onToggleGender={() => undefined}
      />
    )
    expectFixture('card', 'velocity-controls-28', normalisedOuterHtml(surface(container)))
  })
})
