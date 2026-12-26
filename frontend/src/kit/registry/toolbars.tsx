import { ToolbarLabel, ToolbarLead, ToolbarStatus } from '../Toolbar'
import {
  FilterPill,
  ToolbarDivider,
  ToolbarRow,
  ToolbarText,
  type ToolbarRowVariant,
  type ToolbarTextVariant,
} from '../ToolbarParts'
import { ToolbarSearch, type ToolbarSearchVariant } from '../ToolbarSearch'
import type { KitFamily } from './families'
import type { KitEntry } from './types'

// Toolbar family (C1). Final: the split-out status and lead and the plain label. Provisional: the rest.
// Specimens pass no className and use fictional words.

const STATUS_SLOT = 'frontend/src/components/camperships/requests/StatusSlot.tsx'
const SCENARIO_CONTROLS =
  'frontend/src/components/camperships/season/scenarios/ScenarioControls.tsx'
const GRID_FILTERS = 'frontend/src/components/camperships/requests/GridFiltersBar.tsx'
const LEDGER_FAMILIES = 'frontend/src/components/camperships/money/LedgerFamilies.tsx'

function make(
  id: string,
  exportName: string,
  variant: string | undefined,
  status: KitEntry['status'],
  origin: string[],
  nearest: string[],
  note: string,
  specimen: KitEntry['specimen']
): KitEntry {
  return {
    id,
    family: 'toolbar',
    export: exportName,
    ...(variant === undefined ? {} : { variant }),
    status,
    origin,
    nearest,
    note,
    specimen,
  }
}

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
}

const ROWS: ReadonlyArray<
  readonly [ToolbarRowVariant, readonly string[], readonly string[], string]
> = [
  [
    'requestsHead',
    ['frontend/src/components/RequestReviewPanel.tsx'],
    ['toolbar.row-requests-filters'],
    'Requests panel head band: p-3 / sm:p-4, one inner flex row',
  ],
  [
    'requestsFilters',
    ['frontend/src/components/RequestReviewPanel.tsx'],
    ['toolbar.row-area-band'],
    'Requests panel filter band: px-4 py-2, wrapping row',
  ],
  [
    'bulkRequests',
    ['frontend/src/components/RequestReviewPanel.tsx'],
    ['toolbar.row-bulk-lock'],
    'Requests bulk bar: fixed to the bottom, slides in by a state class from the call site',
  ],
  [
    'heroBand',
    ['frontend/src/components/CampersView.tsx', 'frontend/src/components/AllCampersView.tsx'],
    ['page-head.band-frame'],
    'Campers hero band row inside PageBandFrame: search and filters in a column then a row',
  ],
  [
    'areaBand',
    ['frontend/src/components/session/AreaFilterBar.tsx'],
    ['toolbar.row-requests-filters'],
    'session Area filter band: hairline border, justify-between',
  ],
  [
    'graphHead',
    ['frontend/src/components/SocialNetworkGraph.tsx'],
    [],
    'Social graph head: z-30 so its menus clear the canvas',
  ],
  [
    'scenarioFilter',
    ['frontend/src/pages/ScenarioComparisonPage.tsx'],
    ['toolbar.row-scenario-filter-wrap'],
    'Scenario comparison Area row, no wrap',
  ],
  [
    'scenarioFilterWrap',
    ['frontend/src/pages/ScenarioComparisonPage.tsx'],
    ['toolbar.row-scenario-filter'],
    'Scenario comparison Show row, wraps',
  ],
  [
    'bulkLock',
    ['frontend/src/components/LockGroupActionBar.tsx'],
    ['toolbar.row-bulk-friend', 'toolbar.row-bulk-requests'],
    'Lock-group bulk bar: fixed, container-wide, no wrap',
  ],
  [
    'solverFilters',
    ['frontend/src/pages/summer/SolverDebugPage/SolverFiltersBar.tsx'],
    [],
    'Solver debug filter row, text-sm',
  ],
  [
    'pipelineFilters',
    ['frontend/src/components/pipeline-debug/PipelineBatchList.tsx'],
    ['card.tint-parchment', 'toolbar.row-users'],
    'Pipeline batch filter row, wrapping gap-3; the parchment card around it is Card (tint parchment, pad 3)',
  ],
  [
    'roster',
    ['frontend/src/components/weekend/HouseholdRosterTable.tsx'],
    ['toolbar.row-intro-actions'],
    'Roster filter row: mb-3, wrapping, justify-between',
  ],
  [
    'bulkFriend',
    ['frontend/src/components/weekend/FriendGroupActionBar.tsx'],
    ['toolbar.row-bulk-lock'],
    'Friend-group bulk bar: as the lock bar but its row wraps',
  ],
  [
    'velocityControls',
    ['frontend/src/components/velocity/VelocityControls.tsx'],
    ['card.lodge'],
    'Velocity controls row: items-start, wrapping; the card around it is Card (pad 4)',
  ],
  [
    'geoLayers',
    ['frontend/src/components/metrics/geo/GeoLayerToggles.tsx'],
    [],
    'Geo layer toggles row: gap-x-4 gap-y-2',
  ],
  [
    'zoom',
    [
      'frontend/src/pages/metrics/trends/VelocityPage.tsx',
      'frontend/src/pages/metrics/trends/CancellationVelocityPage.tsx',
    ],
    [],
    'Velocity zoom row: mb-3, text-sm, keeps data-app-chrome at the call site',
  ],
  [
    'drillDown',
    ['frontend/src/components/metrics/DrillDownModal.tsx'],
    [],
    'Drill-down modal toolbar: border-b, px-6 py-3',
  ],
  [
    'syncControls',
    ['frontend/src/components/admin/SyncTab.tsx'],
    ['card.kit'],
    'Sync controls row: padded, a column then a row from lg; the card around it is Card (surface kit)',
  ],
  [
    'syncWell',
    ['frontend/src/components/admin/SyncTab.tsx'],
    [],
    'Sync mode/select well: muted rounded-xl, p-1.5',
  ],
  [
    'syncChecks',
    ['frontend/src/components/admin/SyncTab.tsx'],
    [],
    'Sync checks group: border-l from lg up',
  ],
  [
    'syncPipeline',
    ['frontend/src/components/admin/SyncTab.tsx'],
    ['toolbar.row-roles-head'],
    'Sync pipeline row: season line and actions',
  ],
  [
    'auditCountLine',
    ['frontend/src/components/admin/audit/AuditLogTab.tsx'],
    [],
    'Audit count line below the card: muted, justify-between',
  ],
  [
    'users',
    ['frontend/src/components/admin/users/UsersTable.tsx'],
    ['card.kit'],
    'Users toolbar row: wrapping gap-2.5, no box; the audit toolbar is the same row drawn as Card (surface kit, pad 3)',
  ],
  [
    'rolesHead',
    ['frontend/src/components/admin/users/RolesMatrix.tsx'],
    ['toolbar.row-sync-pipeline'],
    'Roles matrix head row: mb-3',
  ],
  [
    'floatingSave',
    ['frontend/src/components/admin/SummerSetupPage.tsx'],
    ['toolbar.row-floating-bulk'],
    'Config floating Save/Discard: fixed bottom-right, slides in',
  ],
  [
    'introActions',
    [
      'frontend/src/components/admin/lodging/LodgingUnitsPanel.tsx',
      'frontend/src/components/admin/lodging/LodgingAliasesPanel.tsx',
    ],
    ['toolbar.row-roster'],
    'Lodging intro + actions row: as roster, without mb-3',
  ],
  [
    'aliasesFilter',
    ['frontend/src/components/admin/lodging/LodgingAliasesPanel.tsx'],
    [],
    'Lodging aliases filter row: mb-3, no wrap',
  ],
  [
    'floatingBulk',
    ['frontend/src/components/admin/lodging/UnitBulkBar.tsx'],
    ['toolbar.row-floating-save'],
    'Lodging units floating bulk bar: forest card, fixed bottom-right',
  ],
  [
    'geoFooter',
    ['frontend/src/components/admin/geo/GeoManagementPage.tsx'],
    [],
    'Geo management footer bar: muted band, border-t',
  ],
  [
    'kitBare',
    ['frontend/src/components/camperships/reports/ZipCodes.tsx'],
    ['toolbar.toolbar'],
    'the bare KIT_TOOLBAR row Camperships reports restate by hand',
  ],
]

const TEXTS: ReadonlyArray<
  readonly [ToolbarTextVariant, readonly string[], readonly string[], string]
> = [
  [
    'requestsTitle',
    ['frontend/src/components/RequestReviewPanel.tsx'],
    ['toolbar.text-requests-count'],
    'Requests panel title h2, hidden below sm',
  ],
  [
    'requestsCount',
    ['frontend/src/components/RequestReviewPanel.tsx'],
    ['toolbar.text-requests-title'],
    'Requests "N total" count, hidden below sm',
  ],
  [
    'chipGroupLabel',
    ['frontend/src/components/RequestReviewPanel.tsx'],
    ['toolbar.text-control-label-xs'],
    'Requests chip-group label: xs semibold',
  ],
  [
    'bulkCount',
    ['frontend/src/components/RequestReviewPanel.tsx'],
    [],
    'Requests bulk bar "N selected"',
  ],
  [
    'bulkPreview',
    ['frontend/src/components/RequestReviewPanel.tsx'],
    [],
    'Requests bulk bar names preview, truncating',
  ],
  ['graphTitle', ['frontend/src/components/SocialNetworkGraph.tsx'], [], 'Social graph title h3'],
  [
    'filterLabelSm',
    ['frontend/src/pages/ScenarioComparisonPage.tsx'],
    [],
    'Scenario filter label "Area:" / "Show:"',
  ],
  [
    'selectedCount',
    [
      'frontend/src/components/LockGroupActionBar.tsx',
      'frontend/src/components/weekend/FriendGroupActionBar.tsx',
    ],
    ['toolbar.text-selected-count-semibold'],
    'bulk bar "N selected", medium weight',
  ],
  [
    'mutedSm',
    [
      'frontend/src/components/LockGroupActionBar.tsx',
      'frontend/src/components/weekend/FriendGroupActionBar.tsx',
      'frontend/src/components/admin/SyncTab.tsx',
      'frontend/src/components/admin/users/RolesMatrix.tsx',
      'frontend/src/components/admin/geo/GeoManagementPage.tsx',
    ],
    ['toolbar.text-count-sm', 'toolbar.text-muted-xs'],
    'muted small words',
  ],
  [
    'dangerSm',
    ['frontend/src/components/LockGroupActionBar.tsx'],
    [],
    'bulk bar "(max N)" in destructive ink',
  ],
  [
    'dangerLine',
    ['frontend/src/components/LockGroupActionBar.tsx'],
    [],
    'Lock bar conflict warning line',
  ],
  [
    'controlLabelXs',
    [
      'frontend/src/components/pipeline-debug/PipelineBatchList.tsx',
      'frontend/src/pages/metrics/trends/VelocityPage.tsx',
      'frontend/src/pages/metrics/trends/CancellationVelocityPage.tsx',
    ],
    ['toolbar.text-chip-group-label'],
    'xs medium control label, a real label element',
  ],
  [
    'filtersHead',
    ['frontend/src/components/debug/ParseAnalysisFilters.tsx'],
    [],
    'Parse filters heading: forest ink',
  ],
  [
    'semiboldSm',
    ['frontend/src/components/debug/ParseAnalysisFilters.tsx'],
    [],
    'semibold small words',
  ],
  [
    'countSm',
    ['frontend/src/components/weekend/HouseholdRosterTable.tsx'],
    ['toolbar.text-muted-sm', 'toolbar.text-muted-xs'],
    '"N of M" count with tabular figures',
  ],
  [
    'groupHeading',
    ['frontend/src/components/velocity/VelocityControls.tsx'],
    [],
    'Velocity controls group heading h3',
  ],
  [
    'hintXs',
    ['frontend/src/components/velocity/VelocityControls.tsx'],
    [],
    'xs hint under a control',
  ],
  [
    'muted',
    [
      'frontend/src/pages/metrics/trends/VelocityPage.tsx',
      'frontend/src/pages/metrics/trends/CancellationVelocityPage.tsx',
    ],
    ['toolbar.text-muted-sm'],
    'muted words at the inherited size ("to")',
  ],
  [
    'flabel',
    [
      'frontend/src/components/metrics/DrillDownModal.tsx',
      'frontend/src/components/camperships/reports/ZipCodes.tsx',
    ],
    ['toolbar.toolbar-label'],
    'the KIT_FLABEL label as a span',
  ],
  ['seasonLine', ['frontend/src/components/admin/SyncTab.tsx'], [], 'Sync season line, no wrap'],
  [
    'auditHint',
    ['frontend/src/components/admin/audit/AuditLogTab.tsx'],
    [],
    'Audit explanatory sentence',
  ],
  [
    'intro',
    [
      'frontend/src/components/admin/lodging/LodgingUnitsPanel.tsx',
      'frontend/src/components/admin/lodging/LodgingAliasesPanel.tsx',
    ],
    [],
    'Lodging panel intro sentence, max-w-2xl',
  ],
  [
    'mutedXs',
    ['frontend/src/components/admin/lodging/LodgingAliasesPanel.tsx'],
    ['toolbar.text-muted-sm', 'toolbar.text-count-sm'],
    'aliases "N of M" in xs muted',
  ],
  [
    'selectedCountSemibold',
    ['frontend/src/components/admin/lodging/UnitBulkBar.tsx'],
    ['toolbar.text-selected-count'],
    'bulk bar "N selected", semibold foreground',
  ],
  [
    'leadRest',
    [
      'frontend/src/components/camperships/money/ToPlaceTab.tsx',
      'frontend/src/components/camperships/season/scenarios/ScenarioControls.tsx',
    ],
    ['toolbar.lead'],
    "the lead's muted rest",
  ],
]

const ROW_ENTRIES: KitEntry[] = ROWS.map(([variant, origin, nearest, note]) =>
  make(
    `toolbar.row-${kebab(variant)}`,
    'ToolbarRow',
    variant,
    'provisional',
    [...origin],
    [...nearest],
    note,
    () => (
      <ToolbarRow variant={variant}>
        <span>12 of 40</span>
      </ToolbarRow>
    )
  )
)

const TEXT_ENTRIES: KitEntry[] = TEXTS.map(([variant, origin, nearest, note]) =>
  make(
    `toolbar.text-${kebab(variant)}`,
    'ToolbarText',
    variant,
    'provisional',
    [...origin],
    [...nearest],
    note,
    () => <ToolbarText variant={variant}>12 of 40</ToolbarText>
  )
)

const DIVIDER_ENTRIES: KitEntry[] = [
  make(
    'toolbar.divider-bar',
    'ToolbarDivider',
    'bar',
    'provisional',
    [
      'frontend/src/components/LockGroupActionBar.tsx',
      'frontend/src/components/weekend/FriendGroupActionBar.tsx',
    ],
    ['toolbar.divider-well', 'toolbar.divider-geo'],
    'a 24px rule between bulk-bar groups',
    () => <ToolbarDivider variant="bar" />
  ),
  make(
    'toolbar.divider-well',
    'ToolbarDivider',
    'well',
    'provisional',
    ['frontend/src/components/admin/SyncTab.tsx'],
    ['toolbar.divider-bar', 'toolbar.divider-geo'],
    'a softer rule inside the Sync well',
    () => <ToolbarDivider variant="well" />
  ),
  make(
    'toolbar.divider-geo',
    'ToolbarDivider',
    'geo',
    'provisional',
    ['frontend/src/components/metrics/geo/GeoLayerToggles.tsx'],
    ['toolbar.divider-bar', 'toolbar.divider-well'],
    'a 20px rule, hidden below sm',
    () => <ToolbarDivider variant="geo" />
  ),
]

const PILL_ENTRIES: KitEntry[] = [
  make(
    'toolbar.filter-pill-users-role',
    'FilterPill',
    'usersRole',
    'provisional',
    ['frontend/src/components/admin/users/UsersTable.tsx'],
    ['chip.filter-chip'],
    'the Users role filter: a primary-tinted pill with an icon-only clear button',
    () => (
      <FilterPill variant="usersRole" clear={{ type: 'button', 'aria-label': 'Clear' }}>
        Admin
      </FilterPill>
    )
  ),
]

const SEARCHES: ReadonlyArray<
  readonly [ToolbarSearchVariant, readonly string[], readonly string[], string]
> = [
  [
    'hero',
    ['frontend/src/components/CampersView.tsx'],
    ['toolbar.search-hero-unpaired-clear', 'toolbar.search-config'],
    'Campers hero search: white box on the forest band, paired dark clear button',
  ],
  [
    'heroUnpairedClear',
    ['frontend/src/components/AllCampersView.tsx'],
    ['toolbar.search-hero', 'toolbar.search-config'],
    'All-campers hero search: same box, clear button without dark: partners (kept as today)',
  ],
  [
    'requests',
    ['frontend/src/components/RequestReviewPanel.tsx'],
    ['toolbar.search-drill-down', 'toolbar.search-audit'],
    'Requests panel search on the input-lodge look',
  ],
  [
    'audit',
    ['frontend/src/components/admin/audit/AuditLogTab.tsx'],
    ['toolbar.search-drill-down', 'toolbar.search-users'],
    'Audit log search: muted box, glyph top-aligned',
  ],
  [
    'users',
    ['frontend/src/components/admin/users/UsersTable.tsx'],
    ['toolbar.search-audit', 'toolbar.search-drill-down'],
    'Users search: 34px high, 15rem wide',
  ],
  [
    'drillDown',
    ['frontend/src/components/metrics/DrillDownModal.tsx'],
    ['toolbar.search-audit', 'toolbar.search-requests'],
    'Drill-down modal search',
  ],
  [
    'parse',
    ['frontend/src/components/debug/ParseAnalysisFilters.tsx'],
    ['toolbar.search-pipeline', 'toolbar.search-config'],
    'Parse analysis search: bark border, rounded-xl, with clear button',
  ],
  [
    'pipeline',
    ['frontend/src/components/pipeline-debug/PipelineBatchList.tsx'],
    ['toolbar.search-parse', 'toolbar.search-kit-fixed'],
    'Pipeline batch search: compact xs box',
  ],
  [
    'config',
    ['frontend/src/components/admin/SummerSetupPage.tsx'],
    ['toolbar.search-hero', 'toolbar.search-parse'],
    'Config tab search: large muted box with clear button',
  ],
  [
    'canonical',
    ['frontend/src/components/admin/geo/CanonicalReferenceList.tsx'],
    ['toolbar.search-drill-down', 'toolbar.search-aliases'],
    'Canonical list search: the module passes the glyph (Search while typing, Compass when empty)',
  ],
  [
    'aliases',
    ['frontend/src/components/admin/lodging/LodgingAliasesPanel.tsx'],
    ['toolbar.search-canonical', 'toolbar.search-drill-down'],
    'Lodging aliases filter: FIELD_INLINE restated, narrower',
  ],
  [
    'kitForm',
    ['frontend/src/components/camperships/season/HistoryFilters.tsx'],
    ['toolbar.search-kit-fixed', 'toolbar.search-pipeline', 'table.data-table'],
    'Camperships history search: a form carrying the grid search look',
  ],
  [
    'kitFixed',
    ['frontend/src/components/camperships/intake/FindUnlistedPanel.tsx'],
    ['toolbar.search-kit-form', 'toolbar.search-pipeline', 'table.data-table'],
    'Camperships find-unlisted search: 220px box with the grid search look',
  ],
]

const SEARCH_ENTRIES: KitEntry[] = SEARCHES.map(([variant, origin, nearest, note]) =>
  make(
    `toolbar.search-${kebab(variant)}`,
    'ToolbarSearch',
    variant,
    'provisional',
    [...origin],
    [...nearest],
    note,
    () => (
      <ToolbarSearch
        variant={variant}
        placeholder="Search"
        glyph={variant === 'canonical' ? <span>?</span> : undefined}
      />
    )
  )
)

export const entries: KitEntry[] = [
  make(
    'toolbar.status',
    'ToolbarStatus',
    undefined,
    'final',
    [],
    ['toolbar.status-ok-strong'],
    'the status words, muted, truncating, the full words in the title',
    () => <ToolbarStatus>Copied 3 rows</ToolbarStatus>
  ),
  make(
    'toolbar.status-warn',
    'ToolbarStatus',
    'warn',
    'final',
    [],
    ['toolbar.status-warn-strong'],
    'the status words in amber, for a refusal',
    () => <ToolbarStatus tone="warn">Not from this season</ToolbarStatus>
  ),
  make(
    'toolbar.status-ok-strong',
    'ToolbarStatus',
    'okStrong',
    'provisional',
    [STATUS_SLOT],
    ['toolbar.status'],
    'requests slot, done: forest ink, semibold',
    () => <ToolbarStatus tone="okStrong">Marked 3 requests</ToolbarStatus>
  ),
  make(
    'toolbar.status-warn-strong',
    'ToolbarStatus',
    'warnStrong',
    'provisional',
    [STATUS_SLOT],
    ['toolbar.status-warn'],
    'requests slot, refusal: amber-300 dark ink, semibold',
    () => <ToolbarStatus tone="warnStrong">Could not mark 2 requests</ToolbarStatus>
  ),
  make(
    'toolbar.status-hold',
    'ToolbarStatus',
    'hold',
    'final',
    ['frontend/src/components/camperships/season/rules/LeadLine.tsx'],
    ['toolbar.status-warn'],
    'why the page is held: amber, two short lines, never cut (owner, 2026-12-24)',
    () => <ToolbarStatus tone="hold">Save or cancel the edit first.</ToolbarStatus>
  ),
  make(
    'toolbar.lead',
    'ToolbarLead',
    undefined,
    'final',
    [],
    [],
    'the semibold lead count line at the toolbar row start',
    () => <ToolbarLead>12 of 40</ToolbarLead>
  ),
  make(
    'toolbar.lead-sized',
    'ToolbarLead',
    'sized',
    'provisional',
    [SCENARIO_CONTROLS],
    ['toolbar.lead'],
    'the lead re-stating 12.5px / 18px, as Scenarios does outside a Toolbar',
    () => <ToolbarLead variant="sized">12 of 40</ToolbarLead>
  ),
  make(
    'toolbar.toolbar-label-plain',
    'ToolbarLabel',
    'plain',
    'final',
    [],
    ['toolbar.toolbar-label'],
    'a span label around a segmented well, so the well keeps its buttons’ names',
    () => (
      <ToolbarLabel text="Round" plain>
        <span>R1</span>
      </ToolbarLabel>
    )
  ),
  make(
    'toolbar.label-split',
    'ToolbarLabel',
    'split',
    'provisional',
    [GRID_FILTERS, LEDGER_FAMILIES],
    ['toolbar.toolbar-label'],
    'the label classes on the inner text span, the host a bare inline-flex span',
    () => (
      <ToolbarLabel text="Program" variant="split">
        <span>Summer</span>
      </ToolbarLabel>
    )
  ),
  ...ROW_ENTRIES,
  ...TEXT_ENTRIES,
  ...DIVIDER_ENTRIES,
  ...PILL_ENTRIES,
  ...SEARCH_ENTRIES,
]

export const captured: readonly KitFamily[] = ['toolbar']
