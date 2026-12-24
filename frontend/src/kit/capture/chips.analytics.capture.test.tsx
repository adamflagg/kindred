// Capture proof for family `chip` (03b, commit A): Analytics chips and the AidPageBand as-of pill.
import { render } from '@testing-library/react'
import { Inbox } from 'lucide-react'
import { afterEach, beforeEach, describe, it, vi } from 'vitest'

import { AidPageBand } from '../../components/camperships/shell/AidPageBand'
import { ComparisonSummaryTable } from '../../components/metrics/ComparisonSummaryTable'
import { GeoComparisonDetailList } from '../../components/metrics/geo/GeoComparisonDetailList'
import { OutlierSection } from '../../components/metrics/RetentionNotableOutliers'
import { SessionDetailsTable } from '../../components/metrics/SessionDetailsTable'
import { VelocityPaceCard } from '../../components/velocity/VelocityPaceCard'
import type { PaceModel, PaceRow } from '../../components/velocity/velocityPace'
import { PhaseBadge } from '../../pages/metrics/trends/PhaseBadge'
import { PHASE_COLORS } from '../../pages/metrics/trends/phaseColors'
import type { SessionBreakdown } from '../../types/metrics'
import type { RetentionOutlier } from '../../utils/retentionTransforms'
import { lineageMap } from '../../test/lineageFixtures'
import { expectFixture } from './fixture'
import { normalisedHtml } from './renderSnapshot'

describe('chip capture 03b: analytics', () => {
  it('components/metrics/ComparisonSummaryTable.tsx:205 NEW and GONE', () => {
    const { container } = render(
      <ComparisonSummaryTable
        title="Grade Breakdown"
        primaryYear={2025}
        compareYear={2024}
        primaryData={[
          { name: 'Grade 6', value: 10 },
          { name: 'Grade 7', value: 12 },
        ]}
        compareData={[
          { name: 'Grade 7', value: 9 },
          { name: 'Grade 4', value: 5 },
        ]}
      />
    )
    expectFixture('chip', 'comparison-summary-table-new-gone', normalisedHtml(container))
  })

  it('components/metrics/geo/GeoComparisonDetailList.tsx:201 NEW and GONE', () => {
    const { container } = render(
      <GeoComparisonDetailList
        category="city"
        isOpen
        primaryYear={2025}
        compareYear={2024}
        primaryData={[
          { name: 'Oakland', count: 30, percentage: 25 },
          { name: 'Berkeley', count: 10, percentage: 8.3 },
        ]}
        compareData={[
          { name: 'Oakland', count: 25, percentage: 22.7 },
          { name: 'Los Angeles', count: 5, percentage: 4.5 },
        ]}
      />
    )
    expectFixture('chip', 'geo-comparison-detail-list-new-gone', normalisedHtml(container))
  })

  it('pages/metrics/trends/PhaseBadge.tsx:15 every phase', () => {
    const { container } = render(
      <div>
        {Object.keys(PHASE_COLORS).map((phase) => (
          <PhaseBadge key={phase} phase={phase} label={`${phase} Registration`} />
        ))}
      </div>
    )
    expectFixture('chip', 'phase-badge-every-phase', normalisedHtml(container))
  })

  it('components/velocity/VelocityPaceCard.tsx:89 pace chips', () => {
    let nextCmId = 1000001
    function row(name: string, now: number, prior: number, more: Partial<PaceRow> = {}): PaceRow {
      const change = now - prior
      return {
        cmId: nextCmId++,
        name,
        now,
        prior,
        change,
        level: Math.abs(change) <= 2,
        embedded: false,
        addedIn: false,
        ...more,
      }
    }
    const model: PaceModel = {
      rows: [row('Session 1', 200, 230), row('Session 2', 250, 250), row('Quest', 1212, 1209)],
      counts: { behind: 1, level: 2, ahead: 2, new: 1 },
      scale: 30,
      notOffered: [{ name: 'Session 5', prior: 40 }],
      addedIn: [],
      length: null,
    }
    const { container } = render(
      <VelocityPaceCard
        model={model}
        year={2026}
        priorYear={2025}
        basis="same_point"
        firstNoteN={2}
        count="applications"
      />
    )
    expectFixture('chip', 'velocity-pace-card-chips', normalisedHtml(container))
  })

  it('components/metrics/RetentionNotableOutliers.tsx:42 above and below', () => {
    const outliers = [
      {
        name: 'Springfield',
        retentionRate: 0.679,
        baseCount: 1293,
        returnedCount: 878,
        deviation: 12,
        impact: 155,
      },
      {
        name: 'Shelbyville',
        retentionRate: 0.421,
        baseCount: 40,
        returnedCount: 17,
        deviation: -14,
        impact: 5.6,
      },
    ] as RetentionOutlier[]
    const { container } = render(<OutlierSection outliers={outliers} max={5} />)
    expectFixture('chip', 'retention-notable-outliers-above-below', normalisedHtml(container))
  })

  describe('session details', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-10-01T18:00:00Z'))
    })
    afterEach(() => vi.useRealTimers())

    it('components/metrics/SessionDetailsTable.tsx:159 a retired row', () => {
      // Each session keeps one id across both seasons, so the lineage map pairs it by its kept id.
      const ids: Record<string, number> = { 'Session A': 1001, 'Session B': 1002 }
      const lineages = lineageMap([
        { year: 2025, cm_id: 1001 },
        { year: 2025, cm_id: 1002 },
        { year: 2026, cm_id: 1001 },
      ])
      const s = (session_name: string, count: number): SessionBreakdown => ({
        session_cm_id: ids[session_name] ?? 0,
        session_name,
        count,
        capacity: 40,
        utilization: (count / 40) * 100,
      })
      const { container } = render(
        <SessionDetailsTable
          current={[s('Session A', 10)]}
          prior={[s('Session A', 8), s('Session B', 23)]}
          isComparing
          currentYear={2026}
          compareYear={2025}
          lineages={lineages}
        />
      )
      expectFixture('chip', 'session-details-table-retired-row', normalisedHtml(container))
    })

    it('components/camperships/shell/AidPageBand.tsx:33 past as-of, not a past date', () => {
      const { container } = render(
        <div>
          <AidPageBand
            icon={Inbox}
            title="Requests"
            asOf={{ kind: 'past', date: '2026-04-01', axis: 'recorded' }}
            asOfTitle="Shows Apr 1, 2026."
          />
          <AidPageBand icon={Inbox} title="Money" asOf={{ kind: 'invalid', raw: '2026-13-01' }} />
        </div>
      )
      expectFixture('chip', 'aid-page-band-as-of-pills', normalisedHtml(container))
    })
  })
})
