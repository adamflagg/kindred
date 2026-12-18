import { Clock, MapPin } from 'lucide-react'

import { IconTile, ScoreFigure, ScorePanel, StatTile } from '../Tiles'
import type { KitFamily } from './families'
import type { KitEntry } from './types'

// Captured, provisional (C1): the figure tiles. Specimens pass no className and use fictional data.

const METRICS = 'frontend/src/components/metrics/MetricCard.tsx'
const VELOCITY = 'frontend/src/pages/metrics/trends/VelocityPage.tsx'
const CANCEL_VELOCITY = 'frontend/src/pages/metrics/trends/CancellationVelocityPage.tsx'
const CANCEL = 'frontend/src/pages/metrics/registration/CancellationAnalysis.tsx'
const WAITLIST = 'frontend/src/pages/metrics/registration/WaitlistAnalysis.tsx'
const COMPARE = 'frontend/src/components/weekend/ScenarioCompareModal.tsx'
const GEO_CARDS = 'frontend/src/components/metrics/geo/GeoSummaryCards.tsx'
const SCENARIO = 'frontend/src/pages/ScenarioComparisonPage.tsx'
const GEO_ADMIN = 'frontend/src/components/admin/geo/GeoManagementPage.tsx'
const PUSH = 'frontend/src/components/weekend/PushWriteInsModal.tsx'

function make(
  id: string,
  variant: string,
  origin: string[],
  nearest: string[],
  note: string,
  specimen: KitEntry['specimen'],
  exportName = 'StatTile'
): KitEntry {
  return {
    id,
    family: 'tile',
    export: exportName,
    variant,
    status: 'provisional',
    origin,
    nearest,
    note,
    specimen,
  }
}

export const entries: KitEntry[] = [
  make(
    'tile.metric',
    'metric',
    [METRICS],
    ['tile.compact', 'tile.labelled', 'card.fold-card'],
    'card-lodge p-4, 14px label, 24px figure, trend chip, › cue when it opens a list',
    () => (
      <StatTile
        variant="metric"
        label="Enrolled"
        value="128"
        subtitle="camper-sessions"
        trend={{ direction: 'up', text: '+8', ink: '' }}
      />
    )
  ),
  make(
    'tile.compact',
    'compact',
    [VELOCITY, CANCEL_VELOCITY],
    ['tile.metric'],
    'p-3, 12px label, 20px figure, ink from the page',
    () => <StatTile variant="compact" label="Cancelled to Date" value="14" sub="camper-sessions" />
  ),
  make(
    'tile.labelled',
    'labelled',
    [CANCEL],
    ['tile.metric', 'tile.tinted'],
    '1px rounded-lg fill (not card-lodge), icon in the label row; tabular on two of four (accidental)',
    () => (
      <StatTile
        variant="labelled"
        icon={Clock}
        label="Avg Time to Cancel"
        value="21 days"
        sub="From registration to cancellation"
        tabular
      />
    )
  ),
  make(
    'tile.tinted',
    'tinted',
    [WAITLIST],
    ['tile.labelled'],
    'green/red box, gray-500 label (not the muted token)',
    () => (
      <StatTile
        variant="tinted"
        tone="green"
        icon={Clock}
        label="Avg Wait to Accept"
        value="6 days"
      />
    )
  ),
  make(
    'tile.caps',
    'caps',
    [COMPARE, PUSH],
    ['tile.caps-row', 'tile.compact'],
    'rounded-2xl border-2 verdict tone, uppercase label',
    () => <StatTile variant="caps" toneClass="" label="Same cabin" value={12} />
  ),
  make(
    'tile.caps-row',
    'caps-row',
    [PUSH],
    ['tile.caps'],
    'caps tile with label and figure on one baseline row, optional truncating summary',
    () => <StatTile variant="caps-row" toneClass="" label="Added" value={2} summary="Oak, Pine" />
  ),
  make(
    'tile.icon-side',
    'side',
    [GEO_CARDS],
    ['tile.metric', 'tile.icon-top'],
    'owner: the coloured icon chip is its unique value',
    () => <IconTile variant="side" icon={MapPin} tint="blue" value="12" label="Cities" />,
    'IconTile'
  ),
  make(
    'tile.icon-name',
    'side-name',
    [GEO_CARDS],
    ['tile.icon-side'],
    '18px truncating name instead of a count',
    () => (
      <IconTile
        variant="side-name"
        icon={MapPin}
        tint="primary"
        name="Riverside Elementary"
        label="9% of campers"
      />
    ),
    'IconTile'
  ),
  make(
    'tile.icon-top',
    'top',
    [SCENARIO],
    ['tile.icon-side', 'tile.metric'],
    '40px chip above a stat-card-value figure',
    () => (
      <IconTile
        variant="top"
        icon={MapPin}
        chip="forest"
        value="128"
        label="Total Campers"
        sub="all sessions"
        trend="up"
      />
    ),
    'IconTile'
  ),
  make(
    'tile.icon-toggle',
    'toggle',
    [GEO_ADMIN],
    ['tile.icon-side'],
    'button; red/amber when non-zero, no card-lodge',
    () => (
      <IconTile
        variant="toggle"
        icon={MapPin}
        label="Unresolved"
        value={3}
        alert="red"
        onClick={() => undefined}
      />
    ),
    'IconTile'
  ),
  make(
    'tile.score-panel',
    'tone',
    [SCENARIO],
    ['tile.tinted', 'card.fold-card'],
    'border-2 tinted panel; dashed amber = live snapshot',
    () => (
      <ScorePanel title="Baseline" tone="production">
        <ScoreFigure label="Staff requests" value="90%" ink="good" aside="(9/10)" />
        <ScoreFigure label="Isolated campers" value={2} ink="warn" />
      </ScorePanel>
    ),
    'ScorePanel'
  ),
  make(
    'tile.score-figure',
    '',
    [SCENARIO],
    ['tile.caps'],
    'uppercase label over a 20px threshold-inked figure',
    () => <ScoreFigure label="Families to call" value={0} ink="good" />,
    'ScoreFigure'
  ),
]

export const captured: readonly KitFamily[] = []
