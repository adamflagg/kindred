import { createElement, type ReactNode } from 'react'
import type { KitEntry } from './types'
import type { KitFamily } from './families'
import { TableSortHeader } from '../TableSortHeader'
import { TABLE_LOOK, type TableLook } from '../tableLooks'

/** Kebab-case registry id of a TABLE_LOOK key. */
const idOf = (key: string) => 'table.' + key.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())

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

function look(
  key: TableLook,
  nearest: string[],
  note: string,
  origin: string[],
  status: KitEntry['status'] = 'provisional'
): KitEntry {
  return {
    id: idOf(key),
    family: 'table',
    export: 'TABLE_LOOK',
    variant: key,
    status,
    origin,
    nearest,
    note,
    specimen: tableSpecimen(key),
  }
}

export const entries: KitEntry[] = [
  look(
    'figures',
    ['table.list', 'table.data-table'],
    "a table read down its columns: the kit grid's cells, a light line between columns, close rows; a heat map is this with `tdTint` cells",
    [
      'frontend/src/components/admin/lodging/LodgingUnitsPanel.tsx',
      'frontend/src/components/admin/lodging/UnitsTableHeader.tsx',
      'frontend/src/components/admin/lodging/UnitAreaGroup.tsx',
      'frontend/src/components/admin/lodging/LodgingUnitRow.tsx',
      'frontend/src/components/admin/SheetsTab.tsx',
      'frontend/src/pages/summer/SolverDebugPage/SolverRunsTable.tsx',
      'frontend/src/pages/summer/SolverDebugPage/PinnedComparisonPanel.tsx',
      'frontend/src/components/SolverDebugImpossibilityModal.tsx',
      'frontend/src/components/SolverDiagnosticsModal.tsx',
      'frontend/src/components/pipeline-debug/NewTraceModal.tsx',
      'frontend/src/components/pipeline-debug/PipelineBatchList.tsx',
      'frontend/src/components/pipeline-debug/panels/DispositionDetail.tsx',
      'frontend/src/components/admin/lodging/LodgingAliasesPanel.tsx',
      'frontend/src/components/metrics/ComparisonSummaryTable.tsx',
      'frontend/src/components/metrics/YearByYearTable.tsx',
      'frontend/src/components/metrics/RetentionGenderTable.tsx',
      'frontend/src/components/metrics/SessionBunkHeatmap.tsx',
      'frontend/src/components/velocity/SessionBreakdownTable.tsx',
      'frontend/src/components/velocity/WeeklyDeltaTable.tsx',
      'frontend/src/pages/metrics/registration/Day1Page.tsx',
      'frontend/src/pages/metrics/registration/forecastParts.tsx',
      'frontend/src/pages/metrics/registration/ForecastSessionTable.tsx',
      'frontend/src/pages/metrics/registration/ForecastLengthTable.tsx',
      'frontend/src/pages/metrics/registration/ForecastPrograms.tsx',
      'frontend/src/pages/metrics/registration/CancellationAnalysis.tsx',
      'frontend/src/pages/metrics/registration/WaitlistAnalysis.tsx',
      'frontend/src/pages/metrics/registration/SessionAvailability.tsx',
      'frontend/src/pages/metrics/retention/StaffCabinAnalysisPage.tsx',
      'frontend/src/pages/metrics/today/SessionFillCard.tsx',
      'frontend/src/pages/metrics/today/fillCells.tsx',
    ],
    'final'
  ),
  look(
    'list',
    ['table.figures', 'table.data-table'],
    'a table read along its rows, names and words: `figures` without the lines; `airy` gives either 8px of air, on the pages he picked',
    [
      'frontend/src/components/admin/users/UsersTable.tsx',
      'frontend/src/components/admin/users/RolesMatrix.tsx',
      'frontend/src/components/admin/season/CopyPanel.tsx',
      'frontend/src/components/RequestReviewPanel.tsx',
      'frontend/src/components/RequestRowDesktop.tsx',
      'frontend/src/components/weekend/HouseholdRosterTable.tsx',
      'frontend/src/components/weekend/HouseholdRosterRow.tsx',
      'frontend/src/components/admin/audit/AuditLogTab.tsx',
      'frontend/src/components/metrics/SessionDetailsTable.tsx',
      'frontend/src/components/metrics/DrillDownModal.tsx',
      'frontend/src/pages/ScenarioComparisonPage.tsx',
    ],
    'final'
  ),
  look(
    'sideTable',
    ['table.figures'],
    "the legend beside a donut: no fill, no lines between its columns or rows, so it blends into the chart's card",
    ['frontend/src/components/metrics/ChartSideTable.tsx']
  ),
  look(
    'permissionsGrid',
    ['table.list'],
    'permissions div grid: small uppercase bold header over carded rows',
    ['frontend/src/components/admin/users/AccessMapParts.tsx']
  ),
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
