import { AlertCircle, Clock, MapPin, User } from 'lucide-react'
import type { ComponentProps } from 'react'

import {
  AlertFold,
  AlertFoldDone,
  Card,
  CardHead,
  FoldSection,
  MovePill,
  PanelBand,
  PanelFold,
} from '../CardSurface'
import { ChartEmpty, ChartFrame } from '../ChartFrame'
import {
  BandFigure,
  IconTile,
  ScoreFigure,
  ScorePanel,
  StatDivider,
  StatItem,
  StatStrip,
  StatTile,
  TierHeroCard,
} from '../Tiles'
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
const STATS_COMPACT = 'frontend/src/components/SessionStatsCompact.tsx'
const STATS_BAR = 'frontend/src/components/weekend/WeekendStatsBar.tsx'
const SESSION_LIST = 'frontend/src/components/SessionList.tsx'
const WEEKEND_LIST = 'frontend/src/pages/WeekendSessionList.tsx'
const HOUSEHOLD_TOTALS = 'frontend/src/components/camperships/household/HouseholdTotals.tsx'
const DAY1 = 'frontend/src/pages/metrics/registration/Day1Page.tsx'
const CHART_CARD = 'frontend/src/components/metrics/ChartCard.tsx'
const CSS_BARS = 'frontend/src/kit/charts/VerticalBarChart.tsx'
const PACE_CARD = 'frontend/src/components/velocity/VelocityPaceCard.tsx'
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

const CARD_SITES = [
  'frontend/src/pages/LoginPage.tsx',
  'frontend/src/components/session/SessionHeader.tsx',
  'frontend/src/pages/metrics/trends/VelocityPage.tsx',
]
const CARD_SITES_FLAT = [
  'frontend/src/pages/metrics/today/TodayPage.tsx',
  'frontend/src/components/admin/users/RolesMatrix.tsx',
]
const CARD_SITES_PANEL = [
  'frontend/src/components/camper/IdentityPanel.tsx',
  'frontend/src/components/weekend/HouseholdJourneyCard.tsx',
]
const CARD_SITES_STONE = [
  'frontend/src/components/CampersView.tsx',
  'frontend/src/components/SessionList.tsx',
  'frontend/src/pages/WeekendSessionList.tsx',
]
const CARD_SITES_CAMPERSHIPS = [
  'frontend/src/components/camperships/household/HouseholdCards.tsx',
  'frontend/src/components/camperships/season/scenarios/SandboxIncomeCard.tsx',
]
const CARD_SITES_DEBUG = [
  'frontend/src/components/debug/ParseAnalysisList.tsx',
  'frontend/src/components/debug/PromptEditorTab.tsx',
]
const CARD_SITES_GLOW = ['frontend/src/pages/ProgramLandingPage.tsx']

function card(
  id: string,
  variant: string,
  origin: string[],
  nearest: string[],
  note: string,
  props: Omit<ComponentProps<typeof Card>, 'children'>
): KitEntry {
  return {
    id,
    family: 'card',
    export: 'Card',
    variant,
    status: 'provisional',
    origin,
    nearest,
    note,
    specimen: () => <Card {...props}>Card content</Card>,
  }
}

const CARD_ENTRIES: KitEntry[] = [
  card(
    'card.lodge',
    'lodge',
    CARD_SITES,
    ['card.flat', 'card.kit', 'card.fold-card'],
    'card-lodge; pad 4 on most, 3-4 on headers (kit/SessionHead draws it for summer and the weekend), 4-6 on My Account (kit/PageTitle account), 8-10 on login',
    { surface: 'lodge', pad: '4' }
  ),
  card(
    'card.flat',
    'flat',
    CARD_SITES_FLAT,
    ['card.flat-bare', 'card.kit', 'card.lodge'],
    'border-border bg-card rounded-xl; sections and tables, hover variant pads 4-5',
    { surface: 'flat' }
  ),
  card(
    'card.flat-bare',
    'flat-bare',
    ['frontend/src/components/admin/users/PermissionsTab.tsx'],
    ['card.flat'],
    'flat without border-border (keeps the default border ink)',
    { surface: 'flat-bare' }
  ),
  card(
    'card.kit',
    'kit',
    ['frontend/src/components/admin/SyncTab.tsx'],
    ['card.flat', 'card.sandbox', 'card.fold-card'],
    'flat with shadow-lodge-sm',
    { surface: 'kit' }
  ),
  card(
    'card.panel',
    'panel',
    CARD_SITES_PANEL,
    ['card.panel-white', 'card.stone'],
    'rounded-2xl panel, shadow-sm',
    { surface: 'panel' }
  ),
  card(
    'card.panel-white',
    'panel-white',
    ['frontend/src/components/CamperDetail.tsx'],
    ['card.panel', 'card.stone'],
    'white in light, bg-card in dark; pad 6; drawn for CamperDetail through kit/RecordHero RecordCardHead',
    { surface: 'panel-white', pad: '6' }
  ),
  card(
    'card.stone',
    'stone',
    CARD_SITES_STONE.slice(0, 1),
    ['card.stone-xl', 'card.panel'],
    'stone-200 border in light, border token in dark; rounded-2xl',
    { surface: 'stone' }
  ),
  card(
    'card.stone-xl',
    'stone-xl',
    CARD_SITES_STONE.slice(1),
    ['card.stone'],
    'stone-200 / stone-700 borders; rounded-xl; summer and weekend lists',
    { surface: 'stone-xl' }
  ),
  card(
    'card.household',
    'household',
    CARD_SITES_CAMPERSHIPS.slice(0, 1),
    ['card.sandbox', 'card.flat'],
    'carries its own padding and 13px text',
    { surface: 'household' }
  ),
  card(
    'card.sandbox',
    'sandbox',
    CARD_SITES_CAMPERSHIPS.slice(1),
    ['card.household', 'card.kit', 'card.fold-card'],
    'carries its own padding, 10px radius and 13.5px text',
    { surface: 'sandbox' }
  ),
  card(
    'card.tint-parchment',
    'parchment',
    CARD_SITES_DEBUG.slice(0, 1),
    ['card.lodge', 'card.tint-parchment-strong'],
    'debug/pipeline list tint',
    { tint: 'parchment', pad: '3' }
  ),
  card(
    'card.tint-parchment-strong',
    'parchment-strong',
    ['frontend/src/components/debug/ParseAnalysisFilters.tsx'],
    ['card.tint-parchment'],
    'debug filter bar tint',
    { tint: 'parchment-strong', pad: '4' }
  ),
  card(
    'card.tint-rose',
    'rose',
    CARD_SITES_DEBUG.slice(1),
    ['card.lodge'],
    'rose fill with important borders',
    { tint: 'rose', pad: '4' }
  ),
  card(
    'card.glow',
    'glow',
    CARD_SITES_GLOW,
    ['card.lodge'],
    'landing program tile (useGlowGroup)',
    { glow: true, pad: '5-6' }
  ),
]

const HEAD_ENTRIES: KitEntry[] = [
  {
    id: 'card.head',
    family: 'card',
    export: 'CardHead',
    status: 'provisional',
    origin: [
      'frontend/src/pages/metrics/today/PaceCard.tsx',
      'frontend/src/pages/metrics/today/RecentSignupsCard.tsx',
      'frontend/src/pages/camperships/AidTodayPage.tsx',
    ],
    nearest: ['page-head.section-head', 'card.fold-card'],
    note: 'Today/Camperships Today card head',
    specimen: () => (
      <CardHead title="Recent sign-ups" meta="last 7 days" right={<span>Enrolled on</span>} />
    ),
  },
  {
    id: 'card.fold-section',
    family: 'card',
    export: 'FoldSection',
    status: 'provisional',
    origin: ['frontend/src/components/admin/SectionCard.tsx'],
    nearest: ['card.panel-fold', 'card.fold-card'],
    note: 'admin config section',
    specimen: () => (
      <FoldSection
        title="Session budget"
        description="What each session may spend"
        count={3}
        open={false}
        onToggle={() => {}}
      >
        <div />
      </FoldSection>
    ),
  },
  {
    id: 'card.panel-band',
    family: 'card',
    export: 'PanelBand',
    variant: 'forest',
    status: 'provisional',
    origin: [
      'frontend/src/components/camper/SiblingsPanel.tsx',
      'frontend/src/components/camper/CampJourneyTimeline.tsx',
      'frontend/src/components/weekend/HouseholdJourneyCard.tsx',
    ],
    nearest: ['card.panel-fold', 'hero.tier'],
    note: 'camper/household panel gradient head',
    specimen: () => <PanelBand tone="forest" icon={<User />} title="Camp Journey" />,
  },
  {
    id: 'card.panel-fold',
    family: 'card',
    export: 'PanelFold',
    variant: 'muted',
    status: 'provisional',
    origin: [
      'frontend/src/components/camper/IdentityPanel.tsx',
      'frontend/src/components/camper/RawDataPanel.tsx',
      'frontend/src/components/camper/ParsedRequestsPanel.tsx',
    ],
    nearest: ['card.fold-section', 'card.panel-band'],
    note: 'camper panel fold head with icon chip',
    specimen: () => (
      <PanelFold
        tone="muted"
        chip={{ tint: 'sky', icon: User }}
        title="Identity & Details"
        open={false}
        onToggle={() => {}}
      />
    ),
  },
  {
    id: 'card.alert-fold',
    family: 'card',
    export: 'AlertFold',
    variant: 'red',
    status: 'provisional',
    origin: [
      'frontend/src/components/admin/geo/NonCanonicalsPanel.tsx',
      'frontend/src/components/admin/geo/AddCoordsPanel.tsx',
    ],
    nearest: ['card.fold-section', 'tile.icon-toggle'],
    note: 'geo admin gap panels',
    specimen: () => (
      <AlertFold
        tone="red"
        icon={AlertCircle}
        title="Resolve Non-Canonicals"
        count={2}
        open={false}
        onToggle={() => {}}
      >
        <div />
      </AlertFold>
    ),
  },
  {
    id: 'card.alert-fold-done',
    family: 'card',
    export: 'AlertFoldDone',
    status: 'provisional',
    origin: [
      'frontend/src/components/admin/geo/NonCanonicalsPanel.tsx',
      'frontend/src/components/admin/geo/AddCoordsPanel.tsx',
    ],
    nearest: ['card.alert-fold'],
    note: 'emerald "all done" box',
    specimen: () => <AlertFoldDone>All resolved</AlertFoldDone>,
  },
  {
    id: 'card.move-pill-unchanged',
    family: 'card',
    export: 'MovePill',
    variant: 'unchanged',
    status: 'provisional',
    origin: ['frontend/src/pages/ScenarioComparisonPage.tsx'],
    nearest: ['card.move-pill-moved-in', 'card.household'],
    note: 'scenario compare camper row: muted row; name and grade',
    specimen: () => <MovePill tone="unchanged" name="Ava Martinez" grade="5th" />,
  },
  {
    id: 'card.move-pill-moved-in',
    family: 'card',
    export: 'MovePill',
    variant: 'moved-in',
    status: 'provisional',
    origin: ['frontend/src/pages/ScenarioComparisonPage.tsx'],
    nearest: ['card.move-pill-unchanged', 'card.move-pill-moved-out'],
    note: 'scenario compare camper row: forest ring; origin after a left arrow',
    specimen: () => <MovePill tone="moved-in" name="Ava Martinez" grade="5th" direction="G-2" />,
  },
  {
    id: 'card.move-pill-moved-out',
    family: 'card',
    export: 'MovePill',
    variant: 'moved-out',
    status: 'provisional',
    origin: ['frontend/src/pages/ScenarioComparisonPage.tsx'],
    nearest: ['card.move-pill-unchanged', 'card.move-pill-moved-in'],
    note: 'scenario compare camper row: red, dimmed, name struck; destination after a right arrow',
    specimen: () => <MovePill tone="moved-out" name="Ava Martinez" grade="5th" direction="G-4" />,
  },
]

export const entries: KitEntry[] = [
  ...CARD_ENTRIES,
  ...HEAD_ENTRIES,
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
  make(
    'tile.strip',
    '',
    [STATS_COMPACT],
    ['tile.strip-ruled'],
    'summer one-line figure strip',
    () => (
      <StatStrip>
        <StatItem>
          <span>24</span>
          <span>campers</span>
        </StatItem>
      </StatStrip>
    ),
    'StatStrip'
  ),
  make(
    'tile.strip-ruled',
    'ruled',
    [STATS_BAR],
    ['tile.strip'],
    'weekend: same strip under a rule, min-h-10',
    () => (
      <StatStrip ruled>
        <StatItem>
          <span>12</span>
          <span>parties</span>
        </StatItem>
      </StatStrip>
    ),
    'StatStrip'
  ),
  make(
    'tile.strip-item',
    '',
    [STATS_COMPACT, STATS_BAR],
    ['tile.strip'],
    'gap 1/2/3, amber for "needs"',
    () => (
      <StatItem tone="amber">
        <span>3</span>
        <span>need bunking</span>
      </StatItem>
    ),
    'StatItem'
  ),
  make(
    'tile.strip-divider',
    '',
    [STATS_COMPACT, STATS_BAR],
    ['tile.strip'],
    'the | between groups',
    () => <StatDivider />,
    'StatDivider'
  ),
  make(
    'tile.band',
    'xs',
    [WEEKEND_LIST],
    ['tile.band-responsive', 'tile.band-money', 'page-head.page-head'],
    'weekend lander band figure',
    () => <BandFigure value={12} label="parties" />,
    'BandFigure'
  ),
  make(
    'tile.band-responsive',
    'responsive',
    [SESSION_LIST],
    ['tile.band'],
    'summer: 10px label below sm',
    () => <BandFigure value={24} label="campers" ink="amber" labelSize="responsive" />,
    'BandFigure'
  ),
  make(
    'tile.band-money',
    'money',
    [HOUSEHOLD_TOTALS],
    ['tile.band', 'tile.band-responsive'],
    'Camperships household band: 18px (20px from sm) Money figure, white unless the module inks it, 11px nowrap label',
    () => <BandFigure variant="money" amount={1800} label="posted" />,
    'BandFigure'
  ),
  {
    id: 'hero.tier',
    family: 'hero',
    export: 'TierHeroCard',
    variant: '',
    status: 'provisional',
    origin: [DAY1],
    nearest: ['hero.hero-card', 'tile.metric'],
    note: 'loud gradient; C2 open item: loud variant vs standard tile',
    specimen: () => (
      <TierHeroCard
        tone="purple"
        title="Early"
        date="Dec 1"
        chip="First 2 days"
        figure="128"
        breakdown={[
          { label: 'At Camp', value: '90' },
          { label: 'Quest', value: '38' },
        ]}
        change={{ kind: 'delta', text: '\u25B2 +8 vs 2025', ink: 'text-forest-300' }}
        footnote={'2025: 120'}
      />
    ),
  },
  {
    id: 'chart-frame.stack',
    family: 'chart-frame',
    export: 'ChartFrame',
    variant: 'stack',
    status: 'provisional',
    origin: [CSS_BARS],
    nearest: ['chart-frame.tight'],
    note: 'h3 mb-4; bodies block/column',
    specimen: () => (
      <ChartFrame title="Campers by grade">
        <div>Chart</div>
      </ChartFrame>
    ),
  },
  {
    id: 'chart-frame.tight',
    family: 'chart-frame',
    export: 'ChartFrame',
    variant: 'tight',
    status: 'provisional',
    origin: [VELOCITY, CANCEL_VELOCITY, CSS_BARS],
    nearest: ['chart-frame.stack'],
    note: 'h3 mb-2',
    specimen: () => (
      <ChartFrame head="tight" body="column" title="Net enrollment">
        <div>Chart</div>
      </ChartFrame>
    ),
  },
  {
    id: 'chart-frame.split',
    family: 'chart-frame',
    export: 'ChartFrame',
    variant: 'split',
    status: 'provisional',
    origin: [CHART_CARD],
    nearest: ['chart-frame.baseline'],
    note: 'ChartCard: centred title row with right slot',
    specimen: () => (
      <ChartFrame head="split" body="column" title="Enrolled by week" right={<span>Updated</span>}>
        <div>Chart</div>
      </ChartFrame>
    ),
  },
  {
    id: 'chart-frame.baseline',
    family: 'chart-frame',
    export: 'ChartFrame',
    variant: 'baseline',
    status: 'provisional',
    origin: [CSS_BARS],
    nearest: ['chart-frame.split', 'chart-frame.pace'],
    note: 'baseline row, right pushed by a span',
    specimen: () => (
      <ChartFrame head="baseline" body="column" title="Campers by grade" right={<span>2026</span>}>
        <div>Chart</div>
      </ChartFrame>
    ),
  },
  {
    id: 'chart-frame.pace',
    family: 'chart-frame',
    export: 'ChartFrame',
    variant: 'pace',
    status: 'provisional',
    origin: [PACE_CARD],
    nearest: ['chart-frame.baseline'],
    note: 'mb-3.5 baseline row',
    specimen: () => (
      <ChartFrame head="pace" title="Pace vs last year" right={<span>same day</span>}>
        <div>Chart</div>
      </ChartFrame>
    ),
  },
  {
    id: 'chart-frame.small',
    family: 'chart-frame',
    export: 'ChartFrame',
    variant: 'small',
    status: 'provisional',
    origin: [CANCEL],
    nearest: ['chart-frame.stack', 'tile.labelled'],
    note: 'flat rounded-lg frame, 14px heading',
    specimen: () => (
      <ChartFrame body="flat" head="small" title="Time to cancellation">
        <div>Chart</div>
      </ChartFrame>
    ),
  },
  {
    id: 'chart-frame.empty',
    family: 'chart-frame',
    export: 'ChartEmpty',
    status: 'provisional',
    origin: [CHART_CARD, CSS_BARS],
    nearest: [],
    note: '200px or styled-height muted centre',
    specimen: () => <ChartEmpty>No data available</ChartEmpty>,
  },
]

export const captured: readonly KitFamily[] = ['tile', 'hero', 'chart-frame', 'card']
