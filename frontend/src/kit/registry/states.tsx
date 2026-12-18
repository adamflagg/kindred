import {
  AlertTriangle,
  FileSpreadsheet,
  FlaskConical,
  GitCompare,
  GitGraph,
  Globe,
  Home,
  Search,
  Sparkles,
  Tent,
  TreePine,
  User,
  Users,
} from 'lucide-react'
import type { ReactNode } from 'react'
import type { KitFamily } from './families'
import type { KitEntry } from './types'
import { Busy, LoadError, QueryGuard } from '../QueryGuard'
import {
  EmptyPanel,
  ErrorPanel,
  FullPageSpinner,
  LoadingBlock,
  PageSkeleton,
  Spinner,
  SpinnerRing,
  StateLine,
} from '../States'
import type {
  EmptyPanelVariant,
  ErrorPanelVariant,
  LoadingBlockVariant,
  SpinnerRingVariant,
  SpinnerTone,
  StateLineTone,
} from '../stateStyles'
import type { LucideIcon } from 'lucide-react'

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

const LINES: Array<{
  tone: StateLineTone
  id: string
  origin: string[]
  nearest: string[]
  note: string
}> = [
  {
    tone: 'bare',
    id: 'bare',
    origin: ['components/SessionView.tsx'],
    nearest: ['muted'],
    note: 'No class at all: renders no class attribute unless the caller adds placement.',
  },
  {
    tone: 'muted',
    id: 'muted',
    origin: ['kit/QueryGuard.tsx', 'components/ScenarioManagementModal.tsx'],
    nearest: ['muted-sm', 'bare'],
    note: 'Muted foreground at the inherited size; the caller adds padding and centring.',
  },
  {
    tone: 'mutedSm',
    id: 'muted-sm',
    origin: [
      'components/admin/lodging/JotformPanel.tsx',
      'components/camper/ParsedRequestsPanel.tsx',
    ],
    nearest: ['muted', 'muted-xs', 'muted-sm-italic'],
    note: 'Muted small line; near the KIT_EMPTY, KIT_MUTED and KIT_SMALL tokens (not listed: no token entries).',
  },
  {
    tone: 'mutedSmItalic',
    id: 'muted-sm-italic',
    origin: [
      'components/pipeline-debug/panels/Phase1Detail.tsx',
      'components/CamperRequestSummary.tsx',
    ],
    nearest: ['muted-sm'],
    note: 'Muted small italic line, as "none" markers in detail panels.',
  },
  {
    tone: 'mutedXs',
    id: 'muted-xs',
    origin: [
      'components/camperships/shell/AidDefinitionNotes.tsx',
      'components/ViewAsSwitcher.tsx',
    ],
    nearest: ['muted-sm'],
    note: 'Muted extra-small line; near the HH_NOTE token (not listed: no token entry).',
  },
  {
    tone: 'gray',
    id: 'gray',
    origin: ['components/BunkSocialGraphModal.tsx'],
    nearest: ['muted'],
    note: 'Gray 500 with no dark partner (copied as is).',
  },
  {
    tone: 'barkSm',
    id: 'bark-sm',
    origin: ['components/pipeline-debug/NewTraceModal.tsx'],
    nearest: ['muted-sm'],
    note: 'Bark 500 with a bark 400 dark partner, small.',
  },
  {
    tone: 'red500Sm',
    id: 'red500-sm',
    origin: ['components/camper/SiblingsPanel.tsx', 'components/admin/geo/GeoManagementPage.tsx'],
    nearest: ['red600-sm-paired', 'red700-paired', 'destructive-sm'],
    note: 'Red 500 small with no dark partner (copied as is).',
  },
  {
    tone: 'red600SmPaired',
    id: 'red600-sm-paired',
    origin: [
      'components/pipeline-debug/NewTraceModal.tsx',
      'components/admin/lodging/LodgingAliasesPanel.tsx',
    ],
    nearest: ['red500-sm', 'red700-paired', 'destructive-sm'],
    note: 'Red 600 small with a red 400 dark partner.',
  },
  {
    tone: 'red700Paired',
    id: 'red700-paired',
    origin: ['components/camperships/season/HistoryPanels.tsx'],
    nearest: ['red500-sm', 'red600-sm-paired', 'destructive-sm'],
    note: 'Red 700 with a red 300 dark partner, inherited size.',
  },
  {
    tone: 'destructive',
    id: 'destructive',
    origin: ['components/AllCamperRequestsModal.tsx'],
    nearest: ['destructive-sm'],
    note: 'The destructive token colour at the inherited size.',
  },
  {
    tone: 'destructiveSm',
    id: 'destructive-sm',
    origin: [
      'components/CreateRequestModal.tsx',
      'components/session/SessionUploadChangesModal.tsx',
    ],
    nearest: ['destructive', 'red500-sm', 'red600-sm-paired', 'red700-paired'],
    note: 'The destructive token colour, small.',
  },
]

const lineEntries: KitEntry[] = LINES.map((l) =>
  entry(
    `state.line-${l.id}`,
    'StateLine',
    l.origin,
    l.nearest.map((n) => `state.line-${n}`),
    l.note,
    () => <StateLine tone={l.tone}>No campers found</StateLine>,
    l.tone
  )
)

const EMPTY: Array<{
  variant: EmptyPanelVariant
  id: string
  icon?: LucideIcon
  origin: string[]
  nearest: string[]
  note: string
  detail?: string
  noteText?: string
}> = [
  {
    variant: 'weekends',
    id: 'weekends',
    icon: Home,
    origin: ['pages/WeekendSessionList.tsx'],
    nearest: ['state.empty-sessions', 'state.empty-roster'],
    note: 'Dashed white card with an icon tile, h2 title and small detail. Near the KIT_EMPTY token (not listed: no token entry).',
    detail: 'Check back once a weekend is added.',
  },
  {
    variant: 'sessions',
    id: 'sessions',
    icon: Tent,
    origin: ['components/SessionList.tsx'],
    nearest: ['state.empty-weekends', 'state.empty-roster'],
    note: 'Dashed lodge card with the weekends icon tile; the detail is not small.',
    detail: 'Sessions appear here once they are synced.',
  },
  {
    variant: 'geo',
    id: 'geo',
    icon: Globe,
    origin: ['pages/metrics/registration/GeoAnalysis.tsx'],
    nearest: ['state.empty-groups', 'state.empty-scenarios', 'state.empty-bunks'],
    note: 'Lodge card with a bare 12 icon, large title, detail and a note line.',
    detail: 'No registrations to map yet.',
    noteText: 'Try another year.',
  },
  {
    variant: 'roster',
    id: 'roster',
    origin: ['components/weekend/HouseholdRosterTable.tsx'],
    nearest: ['state.empty-weekends', 'state.empty-sessions'],
    note: 'Dashed white card, medium title and a one-line detail; some sites pass no detail.',
    detail: 'Nobody has registered yet.',
  },
  {
    variant: 'campers',
    id: 'campers',
    icon: Search,
    origin: ['components/AllCampersView.tsx'],
    nearest: ['state.empty-campers-alt'],
    note: 'Round stone tile with stone words, each with a dark partner; the module passes the clear-filters button.',
    detail: 'Try changing your filters.',
  },
  {
    variant: 'campersAlt',
    id: 'campers-alt',
    icon: Users,
    origin: ['components/CampersView.tsx'],
    nearest: ['state.empty-campers'],
    note: 'As campers, but dark mode takes the muted tokens.',
    detail: 'Try changing your filters.',
  },
  {
    variant: 'bunkGraph',
    id: 'bunk-graph',
    icon: AlertTriangle,
    origin: ['components/BunkSocialGraphModal.tsx'],
    nearest: ['state.empty-geo'],
    note: 'Gray centred block with a gray 400 icon; no dark partners (copied as is).',
    detail: 'This bunk has no connections to draw.',
  },
  {
    variant: 'scenarios',
    id: 'scenarios',
    icon: FlaskConical,
    origin: ['components/ScenarioManagementModal.tsx'],
    nearest: ['state.empty-geo', 'state.empty-groups', 'state.empty-bunks'],
    note: 'Bare centred muted icon, title and small detail.',
    detail: 'Save a scenario to compare layouts.',
  },
  {
    variant: 'groups',
    id: 'groups',
    icon: Users,
    origin: ['components/LockGroupPanel.tsx'],
    nearest: ['state.empty-geo', 'state.empty-scenarios', 'state.empty-bunks'],
    note: 'As scenarios with a larger gap under the title.',
    detail: 'Lock groups keep friends together.',
  },
  {
    variant: 'config',
    id: 'config',
    icon: Search,
    origin: ['components/admin/ConfigTab.tsx'],
    nearest: ['state.empty-sheets'],
    note: 'Muted block with a half-faded 10 icon and a base-size line.',
  },
  {
    variant: 'bunks',
    id: 'bunks',
    icon: Home,
    origin: ['components/BunkingBoardByArea.tsx'],
    nearest: ['state.empty-geo', 'state.empty-scenarios', 'state.empty-groups'],
    note: 'Bordered card panel with a faint 12 icon and a medium line.',
  },
  {
    variant: 'sheets',
    id: 'sheets',
    icon: FileSpreadsheet,
    origin: ['components/admin/SheetsTab.tsx'],
    nearest: ['state.empty-config'],
    note: 'Small bordered card with an 8 icon; the module passes the Create Workbooks button.',
  },
  {
    variant: 'users',
    id: 'users',
    origin: ['components/admin/users/UsersTable.tsx'],
    nearest: ['state.empty-solver-runs'],
    note: 'Bordered card whose title is a bare text node.',
  },
  {
    variant: 'solverRuns',
    id: 'solver-runs',
    origin: ['pages/summer/SolverDebugPage/index.tsx'],
    nearest: ['state.empty-users'],
    note: 'Gray bordered white box with no dark partners (copied as is); bare text.',
  },
  {
    variant: 'season',
    id: 'season',
    origin: ['components/metrics/SeasonEmptyState.tsx'],
    nearest: ['state.empty-season-none', 'state.empty-season-missing'],
    note: 'Lodge card with a semibold lead; the module passes the lead, its link and the detail.',
    detail: 'No season data yet.',
  },
  {
    variant: 'geoDashed',
    id: 'geo-dashed',
    origin: ['components/admin/geo/CanonicalReferenceList.tsx'],
    nearest: ['state.error-geo-dashed'],
    note: 'Stone dashed box with one small span.',
  },
  {
    variant: 'debug',
    id: 'debug',
    icon: User,
    origin: [
      'components/debug/ParseAnalysisList.tsx',
      'components/debug/ParseAnalysisGroupedList.tsx',
    ],
    nearest: ['state.empty-debug-list'],
    note: 'Parchment lodge card at h-64 with a bark icon tile, span title and a detail.',
    detail: 'Run a parse to see results.',
  },
  {
    variant: 'debugList',
    id: 'debug-list',
    icon: Search,
    origin: ['components/pipeline-debug/PipelineBatchList.tsx'],
    nearest: ['state.empty-debug'],
    note: 'Parchment lodge card at h-48 with a bare bark icon.',
  },
  {
    variant: 'velocity',
    id: 'velocity',
    origin: [
      'components/velocity/WeeklyDeltaTable.tsx',
      'components/velocity/SessionBreakdownTable.tsx',
    ],
    nearest: ['state.empty-geo-compare'],
    note: 'Lodge card, p-4, one small muted line.',
  },
  {
    variant: 'journey',
    id: 'journey',
    icon: TreePine,
    origin: ['components/weekend/HouseholdJourneyCard.tsx'],
    nearest: ['state.empty-all-clear'],
    note: 'Centred faint 8 icon over a small muted line.',
  },
  {
    variant: 'allClear',
    id: 'all-clear',
    icon: Sparkles,
    origin: [
      'components/PreValidationResultsModal.tsx',
      'components/PostValidationResultsModal.tsx',
    ],
    nearest: ['state.empty-journey'],
    note: 'Forest-tinted round tile with a forest icon over a small muted line.',
  },
  {
    variant: 'geoCompare',
    id: 'geo-compare',
    origin: ['components/metrics/geo/GeoComparisonDetailList.tsx'],
    nearest: ['chart-frame.empty', 'state.empty-velocity'],
    note: 'Top-bordered muted block with bare text; near the chart-frame empty body (chart-frame.empty).',
  },
  {
    variant: 'compareHeld',
    id: 'compare-held',
    origin: ['components/camperships/season/scenarios/CompareTable.tsx'],
    nearest: ['state.empty-geo-dashed'],
    note: 'Dashed card paragraph, hidden when printing; the module passes the words and a bold lead.',
  },
  {
    variant: 'seasonNone',
    id: 'season-none',
    origin: ['components/camperships/season/rules/RulesTab.tsx'],
    nearest: ['state.empty-season', 'state.empty-season-missing'],
    note: 'The camperships season card with muted words and spacing; the module passes the button.',
  },
  {
    variant: 'seasonMissing',
    id: 'season-missing',
    origin: ['components/camperships/season/rules/RulesTab.tsx'],
    nearest: ['state.empty-season', 'state.empty-season-none'],
    note: 'As season-none with p-4 and tighter spacing; the module passes the link.',
  },
  {
    variant: 'pipeline',
    id: 'pipeline',
    icon: GitGraph,
    origin: ['pages/summer/PipelineDebugPage.tsx'],
    nearest: ['state.empty-debug-list', 'state.empty-geo'],
    note: 'Lodge card, centred column with a large muted icon over a small muted line.',
  },
  {
    variant: 'debugDetail',
    id: 'debug-detail',
    icon: User,
    origin: ['components/debug/ParseAnalysisDetail.tsx'],
    nearest: ['state.empty-debug'],
    note: 'As debug at h-96 with a larger tile and icon, a lone span title and no body wrapper.',
  },
  {
    variant: 'debugRuns',
    id: 'debug-runs',
    origin: ['components/pipeline-debug/PipelineRunSelector.tsx'],
    nearest: ['state.empty-debug-list', 'state.empty-velocity'],
    note: 'Parchment lodge card, centred, holding one small muted line.',
  },
  {
    variant: 'intents',
    id: 'intents',
    origin: ['components/debug/ParseAnalysisDetail.tsx'],
    nearest: ['state.empty-debug-runs'],
    note: 'Translucent white rounded box with italic muted bare text, inside a parse field card.',
  },
  {
    variant: 'compare',
    id: 'compare',
    icon: GitCompare,
    origin: ['pages/ScenarioComparisonPage.tsx'],
    nearest: ['state.empty-sessions', 'state.empty-all-clear'],
    note: 'Lodge card with a forest round tile, a display h2 title and a muted detail.',
    detail: 'Choose two scenarios above to see what changed.',
  },
  {
    variant: 'camper',
    id: 'camper',
    origin: ['components/CamperDetailsPanel.tsx'],
    nearest: ['state.empty-velocity', 'state.line-muted'],
    note: 'Lodge card at p-6 holding one centred muted block.',
  },
  {
    variant: 'held',
    id: 'held',
    origin: [
      'pages/camperships/RequestsNotForDevelopment.tsx',
      'pages/camperships/AidMoneyPage.tsx',
    ],
    nearest: ['state.empty-compare-held'],
    note: 'Dashed card block of bare words (compare-held without print:hidden, as a div); the module passes the words and links.',
  },
]

const emptyEntries: KitEntry[] = EMPTY.map((e) =>
  entry(
    `state.empty-${e.id}`,
    'EmptyPanel',
    e.origin,
    e.nearest,
    e.note,
    () => (
      <EmptyPanel
        variant={e.variant}
        icon={e.icon}
        title="No campers found"
        detail={e.detail}
        note={e.noteText}
      />
    ),
    e.variant
  )
)

const ERRORS: Array<{
  variant: ErrorPanelVariant
  id: string
  origin: string[]
  nearest: string[]
  note: string
  detail?: string
  role?: 'alert'
}> = [
  {
    variant: 'config',
    id: 'config',
    origin: ['components/admin/ConfigTab.tsx'],
    nearest: ['state.error-sheets'],
    note: 'Red card with a centred circle icon and one line.',
  },
  {
    variant: 'centerIcon',
    id: 'center-icon',
    origin: ['components/admin/SessionConfigTable.tsx'],
    nearest: ['state.load-error'],
    note: 'A centred red row: circle icon then a small span.',
  },
  {
    variant: 'debug',
    id: 'debug',
    origin: ['components/pipeline-debug/PipelineBatchList.tsx'],
    nearest: ['state.empty-debug-list'],
    note: 'Parchment lodge card at h-48 with a red icon over one line.',
  },
  {
    variant: 'sheets',
    id: 'sheets',
    origin: ['components/admin/SheetsTab.tsx'],
    nearest: ['state.error-config'],
    note: 'Small red card with an icon and one line side by side.',
  },
  {
    variant: 'login',
    id: 'login',
    origin: ['pages/LoginPage.tsx'],
    nearest: ['state.error-manage', 'state.error-boundary', 'state.error-update'],
    note: 'Red card with icon, h3 title and detail; the module passes the Try Again button.',
    detail: 'Something went wrong signing in.',
  },
  {
    variant: 'manage',
    id: 'manage',
    origin: ['components/ManageLayout.tsx'],
    nearest: ['state.error-login', 'state.error-boundary', 'state.error-update'],
    note: 'Red card, display-font title and detail; the module passes the button.',
    detail: 'Reload the page to try again.',
  },
  {
    variant: 'boundary',
    id: 'boundary',
    origin: ['components/ErrorBoundary.tsx'],
    nearest: ['state.error-update', 'state.error-login', 'state.error-manage'],
    note: 'Red boundary card with a triangle; the module passes Try again.',
    detail: 'An unexpected error occurred.',
  },
  {
    variant: 'update',
    id: 'update',
    origin: ['components/ErrorBoundary.tsx'],
    nearest: ['state.error-boundary', 'state.error-login', 'state.error-manage'],
    note: 'Blue twin of the boundary card with a refresh icon; the module passes Reload Page.',
    detail: 'A new version is available.',
  },
  {
    variant: 'lodge',
    id: 'lodge',
    origin: ['components/SessionList.tsx'],
    nearest: ['state.error-groups'],
    note: 'Lodge card in the destructive tint with one medium line.',
  },
  {
    variant: 'groups',
    id: 'groups',
    origin: ['components/LockGroupPanel.tsx'],
    nearest: ['state.error-lodge'],
    note: 'Centred destructive triangle, title and detail; renders data-panel-error.',
    detail: 'Try again in a moment.',
  },
  {
    variant: 'alert',
    id: 'alert',
    origin: ['pages/summer/SolverDebugPage/index.tsx'],
    nearest: ['state.error-solver-runs', 'state.error-summary'],
    note: 'Red inline alert row; role="alert" is passed by the module.',
    role: 'alert',
  },
  {
    variant: 'solverRuns',
    id: 'solver-runs',
    origin: ['pages/summer/SolverDebugPage/index.tsx'],
    nearest: ['state.error-alert'],
    note: 'Centred red box with a circle icon beside the words.',
  },
  {
    variant: 'summary',
    id: 'summary',
    origin: ['components/CamperRequestSummary.tsx'],
    nearest: ['state.error-alert'],
    note: 'Destructive row: circle icon then small words.',
  },
  {
    variant: 'geoDashed',
    id: 'geo-dashed',
    origin: ['components/admin/geo/CanonicalReferenceList.tsx'],
    nearest: ['state.empty-geo-dashed'],
    note: 'Red dashed box with one small span.',
  },
  {
    variant: 'popout',
    id: 'popout',
    origin: ['pages/PostCheckPopout/index.tsx'],
    nearest: ['state.error-popout-plain'],
    note: 'Popout error: red h1 and a stone detail.',
    detail: 'Close this window and try again.',
  },
  {
    variant: 'popoutPlain',
    id: 'popout-plain',
    origin: ['pages/PostCheckPopout/index.tsx', 'pages/CamperPopout/index.tsx'],
    nearest: ['state.error-popout'],
    note: 'Popout notice: plain h1 and a stone detail.',
    detail: 'Open this from the board.',
  },
  {
    variant: 'camperDetail',
    id: 'camper-detail',
    origin: ['pages/CamperPopout/index.tsx'],
    nearest: ['state.error-camper-detail-docked'],
    note: 'Red boundary fallback with a bare paragraph; the module passes the Try again button.',
  },
  {
    variant: 'camperDetailDocked',
    id: 'camper-detail-docked',
    origin: ['components/PostValidationResultsModal.tsx', 'components/SolverDiagnosticsModal.tsx'],
    nearest: ['state.error-camper-detail'],
    note: 'As camper-detail, fixed to the right edge of the screen.',
  },
  {
    variant: 'parentInput',
    id: 'parent-input',
    origin: ['components/CamperDetailsPanel.tsx'],
    nearest: [],
    note: 'Red-edged note under a parent input; role="alert". No note entry exists yet to name as nearest.',
    role: 'alert',
  },
]

const errorEntries: KitEntry[] = ERRORS.map((e) =>
  entry(
    `state.error-${e.id}`,
    'ErrorPanel',
    e.origin,
    e.nearest,
    e.note,
    () => (
      <ErrorPanel
        variant={e.variant}
        title="Failed to load retention data"
        detail={e.detail}
        {...(e.role ? { role: e.role } : {})}
      />
    ),
    e.variant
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
  ...lineEntries,
  ...emptyEntries,
  ...errorEntries,
]
export const captured: readonly KitFamily[] = ['state']
