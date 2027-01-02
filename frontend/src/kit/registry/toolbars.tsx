import { createElement } from 'react'
import { ToolbarLabel, ToolbarLead, ToolbarStatus } from '../Toolbar'
import {
  FilterPill,
  ToolbarDivider,
  ToolbarRow,
  ToolbarText,
  type ToolbarRowVariant,
  type ToolbarTextVariant,
} from '../ToolbarParts'
import { ToolbarSearch } from '../ToolbarSearch'
import { KIT_TOOLBAR_PAGE } from '../tokens'
import type { KitFamily } from './families'
import type { KitEntry } from './types'

// Toolbar family. Final: the row above a list, the box for ticked rows, the search boxes, the split-out status and lead,
// a page's own header row and the plain label. Provisional: the rest.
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

/** Settled by the owner on 2026-12-31: one row above a list, one box for ticked rows, two search boxes. */
const SETTLED = new Set<string>([
  'list',
  'listCard',
  'listCardEdge',
  'listDialog',
  'listTitle',
  'listLead',
  'listCount',
  'picked',
  'heroBand',
])

const ROWS: ReadonlyArray<
  readonly [ToolbarRowVariant, readonly string[], readonly string[], string]
> = [
  [
    'list',
    [
      'frontend/src/components/admin/users/UsersTable.tsx',
      'frontend/src/components/admin/audit/AuditLogTab.tsx',
      'frontend/src/components/weekend/HouseholdRosterTable.tsx',
      'frontend/src/pages/ScenarioComparisonPage.tsx',
    ],
    ['toolbar.toolbar', 'toolbar.page'],
    'the one row above a list: filters, then counts, the small search and the buttons at the right',
  ],
  [
    'listCard',
    [
      'frontend/src/components/RequestReviewPanel.tsx',
      'frontend/src/components/CampersView.tsx',
      'frontend/src/components/AllCampersView.tsx',
    ],
    ['toolbar.row-list'],
    "the same row as the first line of the list's own card",
  ],
  [
    'listCardEdge',
    ['frontend/src/components/admin/lodging/LodgingAliasesPanel.tsx'],
    ['toolbar.row-list-card'],
    'the same row over a table whose end columns stand 16px in',
  ],
  [
    'listDialog',
    ['frontend/src/components/metrics/DrillDownModal.tsx'],
    ['toolbar.row-list'],
    "the same row in a dialog, level with the dialog's own padding",
  ],
  [
    'picked',
    [
      'frontend/src/components/RequestReviewPanel.tsx',
      'frontend/src/components/admin/lodging/UnitBulkBar.tsx',
      'frontend/src/components/LockGroupActionBar.tsx',
      'frontend/src/components/weekend/FriendGroupActionBar.tsx',
    ],
    ['toolbar.row-floating-save'],
    'the one box after ticking rows: bottom middle, as wide as what it holds',
  ],
  [
    'heroBand',
    ['frontend/src/components/CampersView.tsx', 'frontend/src/components/AllCampersView.tsx'],
    ['page-head.band-frame'],
    'Campers hero band row inside PageBandFrame: search and filters in a column then a row',
  ],
  [
    'graphHead',
    ['frontend/src/components/SocialNetworkGraph.tsx'],
    [],
    'Social graph head: z-30 so its menus clear the canvas',
  ],
  [
    'geoLayers',
    ['frontend/src/components/metrics/geo/GeoLayerToggles.tsx'],
    [],
    'Geo layer toggles row: gap-x-4 gap-y-2',
  ],
  [
    'auditCountLine',
    ['frontend/src/components/admin/audit/AuditLogTab.tsx'],
    [],
    'Audit count line below the card: muted, justify-between',
  ],
  [
    'floatingSave',
    ['frontend/src/components/admin/SummerSetupPage.tsx'],
    ['toolbar.row-picked'],
    'Config floating Save/Discard: fixed bottom-right, slides in',
  ],
  [
    'introActions',
    [
      'frontend/src/components/admin/lodging/LodgingUnitsPanel.tsx',
      'frontend/src/components/admin/lodging/LodgingAliasesPanel.tsx',
      'frontend/src/components/admin/users/RolesMatrix.tsx',
    ],
    ['toolbar.row-list'],
    'a sentence about the page, and its buttons at the right',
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
    'listTitle',
    ['frontend/src/components/RequestReviewPanel.tsx'],
    ['toolbar.text-list-lead'],
    "the list's name",
  ],
  [
    'listLead',
    ['frontend/src/components/CampersView.tsx', 'frontend/src/components/AllCampersView.tsx'],
    ['toolbar.text-list-title', 'toolbar.lead'],
    'how many are in the list, first on its row',
  ],
  [
    'listCount',
    [
      'frontend/src/components/RequestReviewPanel.tsx',
      'frontend/src/components/weekend/HouseholdRosterTable.tsx',
      'frontend/src/components/admin/lodging/LodgingAliasesPanel.tsx',
    ],
    ['toolbar.text-muted-sm'],
    '"N of M" or "N total" at the right of the row',
  ],
  [
    'picked',
    [
      'frontend/src/components/RequestReviewPanel.tsx',
      'frontend/src/components/admin/lodging/UnitBulkBar.tsx',
      'frontend/src/components/LockGroupActionBar.tsx',
      'frontend/src/components/weekend/FriendGroupActionBar.tsx',
    ],
    ['toolbar.text-list-lead'],
    '"N selected" in the box for ticked rows',
  ],
  [
    'bulkPreview',
    ['frontend/src/components/RequestReviewPanel.tsx'],
    [],
    'Requests bulk bar names preview, truncating',
  ],
  ['graphTitle', ['frontend/src/components/SocialNetworkGraph.tsx'], [], 'Social graph title h3'],
  [
    'mutedSm',
    [
      'frontend/src/components/LockGroupActionBar.tsx',
      'frontend/src/components/weekend/FriendGroupActionBar.tsx',
      'frontend/src/components/admin/users/RolesMatrix.tsx',
    ],
    ['toolbar.text-list-count'],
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
    'flabel',
    [
      'frontend/src/components/metrics/DrillDownModal.tsx',
      'frontend/src/components/camperships/reports/ZipCodes.tsx',
    ],
    ['toolbar.toolbar-label'],
    'the KIT_FLABEL label as a span',
  ],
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
    SETTLED.has(variant) ? 'final' : 'provisional',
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
    SETTLED.has(variant) ? 'final' : 'provisional',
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
    [],
    'a 24px rule between bulk-bar groups',
    () => <ToolbarDivider variant="bar" />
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

const SEARCH_ENTRIES: KitEntry[] = [
  make(
    'toolbar.search-small',
    'ToolbarSearch',
    'small',
    'final',
    [
      'frontend/src/components/RequestReviewPanel.tsx',
      'frontend/src/components/admin/users/UsersTable.tsx',
      'frontend/src/components/metrics/DrillDownModal.tsx',
      'frontend/src/components/camperships/season/HistoryFilters.tsx',
    ],
    ['table.data-table'],
    'the search at the right of the row above a list',
    () => <ToolbarSearch placeholder="Search" />
  ),
  make(
    'toolbar.search-big',
    'ToolbarSearch',
    'big',
    'final',
    ['frontend/src/components/CampersView.tsx', 'frontend/src/components/AllCampersView.tsx'],
    ['toolbar.search-small'],
    "the camper lists' search, in their green bar",
    () => <ToolbarSearch size="big" placeholder="Search" />
  ),
]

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
    'toolbar.page',
    'KIT_TOOLBAR_PAGE',
    undefined,
    'final',
    [],
    ['toolbar.row-kit-bare'],
    "a page's own header row on the page itself, no card, wrapping (Sync; owner, 2026-12-23)",
    () => createElement('div', { className: KIT_TOOLBAR_PAGE }, 'Season 2027 · All Services')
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
    'toolbar.label-field',
    'ToolbarLabel',
    'field',
    'final',
    [],
    ['toolbar.label-split'],
    'the dark field label beside a filter (Pipeline Debug)',
    () => (
      <ToolbarLabel text="Status" variant="field">
        <span>All</span>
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
