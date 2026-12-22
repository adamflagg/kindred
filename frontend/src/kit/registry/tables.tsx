import { createElement, type ReactNode } from 'react'
import type { KitEntry } from './types'
import type { KitFamily } from './families'
import { TableSortHeader } from '../TableSortHeader'
import { TABLE_LOOK, type TableLook } from '../tableLooks'

/** Kebab-case registry id of a TABLE_LOOK key. */
const idOf = (key: string) =>
  // 'table.report' is already the Camperships ReportTable component, so the Analytics look takes another id.
  key === 'report'
    ? 'table.analytics-report'
    : 'table.' + key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())

/**
 * A specimen built only from values read out of TABLE_LOOK (no class literal here: the registry is
 * outside Tailwind's sources and the guard forbids the attribute text).
 */
type Slot =
  | 'table'
  | 'thead'
  | 'headRow'
  | 'th'
  | 'thNum'
  | 'tbody'
  | 'row'
  | 'td'
  | 'tdLabel'
  | 'tdNum'
  | 'totalRow'
  | 'totalCell'
  | 'head'
  | 'headCell'
  | 'cell'
type Slots = Readonly<Partial<Record<Slot, string>>>

function tableSpecimen(look: TableLook): () => ReactNode {
  return () => {
    const l: Slots = TABLE_LOOK[look]
    const el = (tag: string, slot: string | undefined, ...kids: ReactNode[]) =>
      createElement(tag, { className: slot }, ...kids)
    if (l.head !== undefined) {
      const cells = (slot: string | undefined, a: ReactNode, b: ReactNode) => [
        el('div', slot, a),
        el('div', slot, b),
      ]
      return el(
        'div',
        undefined,
        el('div', l.head, ...cells(l.headCell, 'Camper', 'Nights')),
        el('div', l.row, ...cells(l.cell, 'Emma Johnson', '4')),
        el('div', l.row, ...cells(l.cell, 'Liam Garcia', '7'))
      )
    }
    const head = el('tr', l.headRow, el('th', l.th, 'Camper'), el('th', l.thNum ?? l.th, 'Nights'))
    const body = (name: string, nights: string) =>
      el('tr', l.row, el('td', l.tdLabel ?? l.td, name), el('td', l.tdNum ?? l.td, nights))
    const total =
      l.totalRow === undefined
        ? []
        : [
            el(
              'tr',
              l.totalRow,
              el('td', l.totalCell ?? l.td, 'Total'),
              el('td', l.totalCell ?? l.td, '11')
            ),
          ]
    return el(
      'table',
      l.table,
      el('thead', l.thead, head),
      el('tbody', l.tbody, body('Emma Johnson', '4'), body('Liam Garcia', '7'), ...total)
    )
  }
}

function look(key: TableLook, nearest: string[], note: string, origin: string[]): KitEntry {
  return {
    id: idOf(key),
    family: 'table',
    export: 'TABLE_LOOK',
    variant: key,
    status: 'provisional',
    origin,
    nearest,
    note,
    specimen: tableSpecimen(key),
  }
}

export const entries: KitEntry[] = [
  look(
    'report',
    ['table.report-tight', 'table.report-compact', 'table.report-sticky'],
    'Analytics report table with a hover row and a muted total; the ruled title bar above it in its card is the head bar',
    [
      'frontend/src/components/metrics/SessionDetailsTable.tsx',
      'frontend/src/components/metrics/ComparisonSummaryTable.tsx',
      'frontend/src/components/metrics/ComparisonTable.tsx',
      'frontend/src/components/velocity/SessionBreakdownTable.tsx',
      'frontend/src/components/velocity/WeeklyDeltaTable.tsx',
      'frontend/src/pages/metrics/trends/VelocityPage.tsx',
      'frontend/src/pages/metrics/trends/CancellationVelocityPage.tsx',
    ]
  ),
  look(
    'reportTight',
    ['table.analytics-report'],
    'report with tighter side padding so fifteen columns fit',
    ['frontend/src/components/metrics/YearByYearTable.tsx']
  ),
  look(
    'reportSticky',
    ['table.drill-down', 'table.retention-gender'],
    'Geo detail: solid sticky head, shorter rows, top-ruled rows',
    [
      'frontend/src/components/metrics/geo/GeoDetailList.tsx',
      'frontend/src/components/metrics/geo/GeoComparisonDetailList.tsx',
    ]
  ),
  look(
    'drillDown',
    ['table.report-sticky', 'table.analytics-report'],
    'drill-down: header buttons darken on hover, cells never wrap',
    ['frontend/src/components/metrics/DrillDownModal.tsx']
  ),
  look(
    'reportCompact',
    ['table.retention-gender', 'table.analytics-report'],
    'shorter rows, plain header ink, rule before a column group',
    [
      'frontend/src/pages/metrics/registration/CancellationAnalysis.tsx',
      'frontend/src/pages/metrics/registration/WaitlistAnalysis.tsx',
    ]
  ),
  look(
    'retentionGender',
    ['table.report-compact', 'table.report-sticky'],
    'same header as Geo detail; plain total row',
    ['frontend/src/components/metrics/RetentionGenderTable.tsx']
  ),
  look(
    'sideTable',
    ['table.report-compact'],
    'content-width side table beside a donut, smallest type',
    ['frontend/src/components/metrics/ChartSideTable.tsx']
  ),
  look('yearGrid', ['table.forecast'], 'Day 1: collapsed borders, a year column group', [
    'frontend/src/pages/metrics/registration/Day1Page.tsx',
  ]),
  look(
    'forecast',
    ['table.year-grid', 'table.analytics-report'],
    'collapsed borders in a framed box, bold total row',
    ['frontend/src/pages/metrics/registration/forecastParts.tsx']
  ),
  look(
    'heatmap',
    ['table.heatmap-staff', 'table.availability'],
    'retention matrix with tinted cells',
    ['frontend/src/components/metrics/SessionBunkHeatmap.tsx']
  ),
  look(
    'heatmapStaff',
    ['table.heatmap'],
    'heatmap with a soft row head and a pinned overall column',
    ['frontend/src/pages/metrics/retention/StaffCabinAnalysisPage.tsx']
  ),
  look('availability', ['table.heatmap'], 'session availability: tinted gender column groups', [
    'frontend/src/pages/metrics/registration/SessionAvailability.tsx',
  ]),
  look(
    'reportMid',
    ['table.report', 'table.data-table', 'table.ruled'],
    'kit report cells, middle-aligned',
    ['frontend/src/pages/metrics/today/SessionFillCard.tsx']
  ),
  look(
    'scenarioChanges',
    ['table.sheets', 'table.analytics-report'],
    'uppercase tracked header, divided body',
    ['frontend/src/pages/ScenarioComparisonPage.tsx']
  ),
  look('solverRuns', ['table.solver-pinned'], 'debug runs table in the raw gray palette', [
    'frontend/src/pages/summer/SolverDebugPage/SolverRunsTable.tsx',
  ]),
  look('solverPinned', ['table.solver-runs'], 'pinned comparison in the raw gray palette', [
    'frontend/src/pages/summer/SolverDebugPage/PinnedComparisonPanel.tsx',
  ]),
  look('diagnostics', ['table.disposition'], 'solver diagnostics in the raw stone palette', [
    'frontend/src/components/SolverDiagnosticsModal.tsx',
    'frontend/src/components/SolverDebugImpossibilityModal.tsx',
  ]),
  look(
    'trace',
    ['table.pipeline-grid', 'table.disposition'],
    'pipeline trace candidates, parchment and bark palette',
    ['frontend/src/components/pipeline-debug/NewTraceModal.tsx']
  ),
  look('disposition', ['table.trace', 'table.lodging'], 'list table with no left padding', [
    'frontend/src/components/pipeline-debug/panels/DispositionDetail.tsx',
  ]),
  look('requestGrid', ['table.pipeline-grid'], 'request review div grid under a forest head band', [
    'frontend/src/components/RequestReviewPanel.tsx',
    'frontend/src/components/RequestRowDesktop.tsx',
  ]),
  look(
    'pipelineGrid',
    ['table.request-grid', 'table.trace'],
    'pipeline batch div grid with focus-ring rows',
    ['frontend/src/components/pipeline-debug/PipelineBatchList.tsx']
  ),
  look(
    'permissionsGrid',
    ['table.users', 'table.pipeline-grid'],
    'permissions div grid: small uppercase bold header over carded rows',
    ['frontend/src/components/admin/users/PermissionsTab.tsx']
  ),
  look('roster', ['table.lodging'], 'weekend roster: uppercase header, forest group band', [
    'frontend/src/components/weekend/HouseholdRosterTable.tsx',
    'frontend/src/components/weekend/HouseholdRosterRow.tsx',
  ]),
  look(
    'lodging',
    ['table.lodging-status', 'table.roster'],
    'lodging admin header row, no side padding',
    [
      'frontend/src/components/admin/lodging/LodgingAliasesPanel.tsx',
      'frontend/src/components/admin/lodging/LodgingUnitsPanel.tsx',
      'frontend/src/components/admin/lodging/UnitsTableHeader.tsx',
      'frontend/src/components/admin/lodging/UnitAreaGroup.tsx',
      'frontend/src/components/admin/lodging/LodgingUnitRow.tsx',
    ]
  ),
  look(
    'lodgingStatus',
    ['table.lodging', 'table.populate'],
    'lodging header row, taller cells with a right gap',
    ['frontend/src/components/admin/lodging/WeekendStatusPanel.tsx']
  ),
  look('sheets', ['table.audit'], 'Sheets workbooks: clickable rows on a soft head', [
    'frontend/src/components/admin/SheetsTab.tsx',
  ]),
  look('audit', ['table.sheets'], 'audit log: fixed layout in a clipped card', [
    'frontend/src/components/admin/audit/AuditLogTab.tsx',
    'frontend/src/components/admin/audit/auditStyles.ts',
  ]),
  look(
    'populate',
    ['table.session-config', 'table.lodging-status'],
    'populate previews, first column with a right gap',
    ['frontend/src/components/admin/PopulateFromPreviousYear.tsx']
  ),
  look('sessionConfig', ['table.populate'], 'session config grid with uppercase section rows', [
    'frontend/src/components/admin/SessionConfigTable.tsx',
  ]),
  look('users', ['table.roles-matrix', 'table.audit'], 'users table: small uppercase header', [
    'frontend/src/components/admin/users/UsersTable.tsx',
  ]),
  look('rolesMatrix', ['table.users'], 'roles by permissions with a pinned shadowed first column', [
    'frontend/src/components/admin/users/RolesMatrix.tsx',
  ]),
  look(
    'ruled',
    ['table.data-table', 'table.compare'],
    'the kit grid re-aligned and group-ruled, Camperships cards and ledgers',
    [
      'frontend/src/components/camperships/season/rules/CardTables.tsx',
      'frontend/src/components/camperships/season/RoundsTable.tsx',
      'frontend/src/components/camperships/money/ApartTable.tsx',
    ]
  ),
  look('settings', ['table.ruled'], 'Rules settings table, narrower side padding', [
    'frontend/src/components/camperships/season/rules/SectionView.tsx',
  ]),
  look(
    'compact',
    ['table.ruled', 'table.data-table'],
    'History panels: the kit grid at a shorter row',
    ['frontend/src/components/camperships/season/HistoryPanels.tsx']
  ),
  look('history', ['table.ruled'], 'History ledger: sticky header, opened-row detail cell', [
    'frontend/src/components/camperships/season/HistoryTable.tsx',
  ]),
  look('compare', ['table.ruled'], 'scenario compare: pinned labels, group-ruled options', [
    'frontend/src/components/camperships/season/scenarios/CompareTable.tsx',
  ]),
  look('share', ['table.decision', 'table.household'], 'household share table', [
    'frontend/src/components/camperships/household/RequestCard.tsx',
  ]),
  look(
    'decision',
    ['table.household', 'table.share'],
    'household decision panel with an actionable row tint',
    ['frontend/src/components/camperships/household/DecisionPanel.tsx']
  ),
  look('household', ['table.decision'], 'household answers table with band rows', [
    'frontend/src/components/camperships/household/HouseholdSections.tsx',
    'frontend/src/components/camperships/household/IncomeFormBand.tsx',
  ]),
  {
    id: 'table.sort-header',
    family: 'table',
    export: 'TableSortHeader',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/MetricSortHeader.tsx'],
    nearest: ['table.sortable-column-header'],
    note: 'Analytics sortable header with a faint two-way arrow',
    specimen: () => (
      <table>
        <thead>
          <tr>
            <TableSortHeader label="Nights" direction={null} onSort={() => {}} />
          </tr>
        </thead>
      </table>
    ),
  },
]
export const captured: readonly KitFamily[] = ['table']
