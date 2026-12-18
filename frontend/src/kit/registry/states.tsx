import type { ReactNode } from 'react'
import type { KitFamily } from './families'
import type { KitEntry } from './types'
import { Busy, LoadError, QueryGuard } from '../QueryGuard'
import { FullPageSpinner, LoadingBlock, PageSkeleton, Spinner, SpinnerRing } from '../States'
import type { LoadingBlockVariant, SpinnerRingVariant, SpinnerTone } from '../stateStyles'

// Registry files are data: every specimen is a function that returns an element, with no
// className (the registry sits outside Tailwind's sources) and no network.

const SRC = 'frontend/src/'

function entry(
  id: string,
  exportName: string,
  origin: string[],
  nearest: string[],
  note: string,
  specimen: () => ReactNode,
  variant?: string
): KitEntry {
  return {
    id,
    family: 'state',
    export: exportName,
    ...(variant === undefined ? {} : { variant }),
    status: 'provisional',
    origin: origin.map((p) => SRC + p),
    nearest,
    note,
    specimen,
  }
}

const TONES: Array<{ id: string; tone: SpinnerTone; origin: string[]; note: string }> = [
  {
    id: 'spinner',
    tone: 'inherit',
    origin: ['components/CreateRequestModal.tsx', 'components/admin/SyncTab.tsx'],
    note: 'Takes the colour of the text around it; sizes 3, 3.5, 4 and 5 are in use.',
  },
  {
    id: 'spinner-primary',
    tone: 'primary',
    origin: ['components/YearSelector.tsx', 'pages/LoginPage.tsx'],
    note: 'Primary text colour; sizes 4, 5, 6, 8, 10 and 12 are in use.',
  },
  {
    id: 'spinner-muted',
    tone: 'muted',
    origin: ['components/debug/PromptEditorTab.tsx'],
    note: 'Muted foreground; sizes 5 and 6 are in use.',
  },
  {
    id: 'spinner-forest',
    tone: 'forest',
    origin: ['components/debug/ParseAnalysisList.tsx'],
    note: 'Forest 600 with no dark partner (copied as is); sizes 4, 6 and 8 are in use.',
  },
  {
    id: 'spinner-forest-paired',
    tone: 'forestPaired',
    origin: ['components/admin/SyncTab.tsx'],
    note: 'Forest 600 with a forest 400 dark partner; size 3.5.',
  },
  {
    id: 'spinner-blue',
    tone: 'blue',
    origin: ['components/CsvPipelineIndicator.tsx'],
    note: 'Blue 600; size 3.',
  },
  {
    id: 'spinner-sky',
    tone: 'sky',
    origin: ['components/admin/ConfigInputs.tsx'],
    note: 'Sky 600; size 4.',
  },
]

const TONE_IDS = TONES.map((t) => `state.${t.id}`)

const spinnerEntries: KitEntry[] = [
  ...TONES.map((t) =>
    entry(
      `state.${t.id}`,
      'Spinner',
      t.origin,
      [...TONE_IDS.filter((i) => i !== `state.${t.id}`), 'state.ring-muted'],
      t.note,
      () => <Spinner size="4" tone={t.tone} />,
      t.tone
    )
  ),
  entry(
    'state.spinner-refresh',
    'Spinner',
    ['components/admin/SheetsTab.tsx', 'components/admin/ConfigTab.tsx'],
    ['state.spinner', 'state.spinner-primary'],
    'The refresh arrows; turns only while busy (spinning prop). Sizes 3.5, 4 and 6.',
    () => <Spinner icon="refresh" size="4" />,
    'refresh'
  ),
  entry(
    'state.spinner-rotate',
    'Spinner',
    ['components/pipeline-debug/sidebar/RequestContext.tsx'],
    ['state.spinner', 'state.spinner-refresh'],
    'The rotate arrow; turns only while reprocessing (spinning prop). Size 3.',
    () => <Spinner icon="rotate" size="3" />,
    'rotate'
  ),
]

const RINGS: Array<{
  id: string
  variant: SpinnerRingVariant
  origin: string[]
  nearest: string[]
  note: string
}> = [
  {
    id: 'ring-muted',
    variant: 'muted',
    origin: ['components/camper/SiblingsPanel.tsx'],
    nearest: ['state.ring-muted-heavy', 'state.ring-lodge'],
    note: 'Muted track, primary head, 2px border; size 5.',
  },
  {
    id: 'ring-muted-heavy',
    variant: 'mutedHeavy',
    origin: ['components/CamperDetail.tsx'],
    nearest: ['state.ring-muted'],
    note: 'Same colours as ring-muted with a 4px border; size 8.',
  },
  {
    id: 'ring-stone',
    variant: 'stone',
    origin: ['components/AllCampersView.tsx', 'components/CampersView.tsx'],
    nearest: ['state.ring-stone-light'],
    note: 'Stone track, forest head, 4px border; size 8.',
  },
  {
    id: 'ring-stone-light',
    variant: 'stoneLight',
    origin: ['components/AllCampersView.tsx'],
    nearest: ['state.ring-stone'],
    note: 'Same colours as ring-stone with a 3px border; size 6.',
  },
  {
    id: 'ring-bottom',
    variant: 'bottom',
    origin: ['components/User.tsx'],
    nearest: ['state.spinner-primary'],
    note: 'Primary on the bottom edge only, 2px border; size 12.',
  },
  {
    id: 'ring-on-primary',
    variant: 'onPrimary',
    origin: ['components/OptimizeBunksButton.tsx'],
    nearest: ['state.ring-muted'],
    note: 'Primary-foreground ring for a primary button; size 4.',
  },
  {
    id: 'ring-lodge',
    variant: 'lodge',
    origin: ['components/SessionList.tsx', 'components/FriendGroupsView.tsx'],
    nearest: ['state.ring-muted'],
    note: 'CSS class in index.css; `.sat-spinner` is an unused forest twin.',
  },
]

const ringEntries: KitEntry[] = RINGS.map((r) =>
  entry(
    `state.${r.id}`,
    'SpinnerRing',
    r.origin,
    r.nearest,
    r.note,
    () => <SpinnerRing variant={r.variant} size="6" />,
    r.variant
  )
)

const LOADING: Array<{
  variant: LoadingBlockVariant
  id: string
  origin: string[]
  nearest: string[]
  note: string
  words?: boolean
}> = [
  {
    variant: 'page',
    id: 'page',
    origin: [
      'kit/QueryGuard.tsx',
      'pages/metrics/retention/RetentionOverview.tsx',
      'pages/metrics/trends/TrendsOverview.tsx',
      'pages/metrics/MetricsLayout.tsx',
    ],
    nearest: ['page-muted', 'cell', 'admin'],
    note: 'A page-sized loading line: primary 8 mark, words beside it.',
  },
  {
    variant: 'pageMuted',
    id: 'page-muted',
    origin: ['pages/metrics/registration/ForecastPage.tsx'],
    nearest: ['page'],
    note: 'As page with a muted 6 mark.',
  },
  {
    variant: 'cell',
    id: 'cell',
    origin: ['components/metrics/DrillDownModal.tsx'],
    nearest: ['page'],
    note: 'No vertical padding; for a table cell.',
  },
  {
    variant: 'card',
    id: 'card',
    origin: ['pages/metrics/today/todayParts.tsx'],
    nearest: ['modal', 'inline'],
    note: 'Words are a bare text node beside a primary 5 mark.',
  },
  {
    variant: 'modal',
    id: 'modal',
    origin: [
      'components/AllCamperRequestsModal.tsx',
      'components/session/SessionUploadChangesModal.tsx',
    ],
    nearest: ['card', 'inline'],
    note: 'Muted text, 4 mark in the text colour, py-12.',
  },
  {
    variant: 'admin',
    id: 'admin',
    origin: [
      'components/admin/RegistrationDatesConfig.tsx',
      'components/admin/SessionConfigTable.tsx',
    ],
    nearest: ['page'],
    note: 'Muted 5 mark, small words, py-8.',
  },
  {
    variant: 'panel',
    id: 'panel',
    origin: [
      'components/camper/SiblingsPanel.tsx',
      'components/camper/CampJourneyTimeline.tsx',
      'components/CamperDetailsPanel.tsx',
    ],
    nearest: ['admin'],
    note: 'Ring (not an icon) mark, py-4.',
  },
  {
    variant: 'sessions',
    id: 'sessions',
    origin: ['components/SessionList.tsx'],
    nearest: ['campers', 'campers-alt'],
    note: 'Centred splash, lodge ring 10 over medium-weight words.',
  },
  {
    variant: 'campers',
    id: 'campers',
    origin: ['components/AllCampersView.tsx'],
    nearest: ['campers-alt', 'sessions'],
    note: 'Centred splash, stone ring 8, stone words with a dark partner.',
  },
  {
    variant: 'campersAlt',
    id: 'campers-alt',
    origin: ['components/CampersView.tsx'],
    nearest: ['campers', 'sessions'],
    note: 'As campers but the words take muted-foreground in dark mode.',
  },
  {
    variant: 'debug',
    id: 'debug',
    origin: [
      'components/debug/ParseAnalysisList.tsx',
      'components/debug/ParseAnalysisGroupedList.tsx',
      'components/pipeline-debug/PipelineBatchList.tsx',
    ],
    nearest: ['debug-tall', 'debug-overlay'],
    note: 'Debug-tools card, forest 6 mark, h-64.',
  },
  {
    variant: 'debugTall',
    id: 'debug-tall',
    origin: ['components/debug/ParseAnalysisDetail.tsx'],
    nearest: ['debug', 'debug-overlay'],
    note: 'As debug at h-96 with a forest 8 mark.',
  },
  {
    variant: 'debugOverlay',
    id: 'debug-overlay',
    origin: ['components/debug/PromptEditorTab.tsx'],
    nearest: ['debug', 'overlay'],
    note: 'Absolute tinted overlay for the debug tools.',
  },
  {
    variant: 'overlay',
    id: 'overlay',
    origin: ['components/SocialNetworkGraph.tsx'],
    nearest: ['debug-overlay', 'veil'],
    note: 'Blurred card-coloured overlay with a lodge ring 8.',
  },
  {
    variant: 'amber',
    id: 'amber',
    origin: ['components/pipeline-debug/NewTraceModal.tsx'],
    nearest: ['amber-paired'],
    note: 'Amber 600 line with no dark partner (copied as is).',
  },
  {
    variant: 'amberPaired',
    id: 'amber-paired',
    origin: ['pages/summer/PipelineDebugPage.tsx'],
    nearest: ['amber'],
    note: 'Amber 600 with an amber 400 dark partner.',
  },
  {
    variant: 'inline',
    id: 'inline',
    origin: ['components/RequestReviewPanel.tsx'],
    nearest: ['card', 'modal', 'inline-span'],
    note: 'Small muted line, mark in the text colour, bare words.',
  },
  {
    variant: 'inlineSpan',
    id: 'inline-span',
    origin: ['components/SplitRequestModal.tsx'],
    nearest: ['inline'],
    note: 'As inline but the words sit in a small span.',
  },
  {
    variant: 'summary',
    id: 'summary',
    origin: ['components/CamperRequestSummary.tsx'],
    nearest: ['inline'],
    note: 'Words are muted, the line itself is not.',
  },
  {
    variant: 'xs',
    id: 'xs',
    origin: ['components/PostValidationResultsModal.tsx'],
    nearest: ['inline'],
    note: 'An inline-flex span, size 3 mark, extra-small words.',
  },
  {
    variant: 'solverRuns',
    id: 'solver-runs',
    origin: ['pages/summer/SolverDebugPage/index.tsx'],
    nearest: ['page'],
    note: 'Bordered white box with a primary 6 mark; no dark partner (copied as is).',
  },
  {
    variant: 'lodgeCard',
    id: 'lodge-card',
    origin: ['components/CamperDetailsPanel.tsx'],
    nearest: ['page'],
    note: 'A lodge card with only a lodge ring (no words).',
    words: false,
  },
  {
    variant: 'parentInput',
    id: 'parent-input',
    origin: ['components/CamperDetailsPanel.tsx'],
    nearest: ['inline'],
    note: 'Italic muted line under a parent input.',
  },
  {
    variant: 'floating',
    id: 'floating',
    origin: ['components/CacheStatus.tsx'],
    nearest: [],
    note: 'Fixed bottom-right card; no toast entry exists yet to name as nearest.',
  },
  {
    variant: 'veil',
    id: 'veil',
    origin: ['components/YearSelector.tsx'],
    nearest: ['overlay'],
    note: 'Translucent background veil with only a primary 4 mark.',
    words: false,
  },
]

const loadingEntries: KitEntry[] = LOADING.map((l) =>
  entry(
    `state.loading-${l.id}`,
    'LoadingBlock',
    l.origin,
    l.nearest.map((n) => `state.loading-${n}`),
    l.note,
    () => (
      <LoadingBlock variant={l.variant}>
        {l.words === false ? undefined : 'Loading cabins…'}
      </LoadingBlock>
    ),
    l.variant
  )
)

const movedEntries: KitEntry[] = [
  entry(
    'state.query-guard',
    'QueryGuard',
    ['kit/QueryGuard.tsx'],
    ['state.load-error', 'state.busy'],
    'Loading, error, empty and busy states for one query; moved from MetricsQueryGuard.',
    () => (
      <QueryGuard isLoading={false} error={null} data={['Emma Johnson']} label="campers">
        {(rows) => <p>{rows.length} campers</p>}
      </QueryGuard>
    )
  ),
  entry(
    'state.load-error',
    'LoadError',
    ['kit/QueryGuard.tsx'],
    [],
    'The red error line with an optional Try again; its panel twin lands with the error panels.',
    () => <LoadError label="retention" error={new Error('Failed to load retention data')} />
  ),
  entry(
    'state.busy',
    'Busy',
    ['kit/QueryGuard.tsx'],
    ['state.loading-inline'],
    'Dims and disables the children under "Loading {what}…".',
    () => (
      <Busy busy what="2025">
        <p>Cabins</p>
      </Busy>
    )
  ),
  entry(
    'state.full-page-spinner',
    'FullPageSpinner',
    ['kit/States.tsx'],
    ['state.loading-page'],
    'Route-guard splash; the role="status" is a test handle kept on purpose.',
    () => <FullPageSpinner />
  ),
  entry(
    'state.page-skeleton',
    'PageSkeleton',
    ['kit/States.tsx'],
    [],
    'Suspense fallback for route transitions.',
    () => <PageSkeleton />
  ),
]

export const entries: KitEntry[] = [
  ...spinnerEntries,
  ...ringEntries,
  ...loadingEntries,
  ...movedEntries,
]
export const captured: readonly KitFamily[] = []
