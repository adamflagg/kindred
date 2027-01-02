/**
 * Call-site checklist for the `table` family (kit capture 04). Each listed file draws its table classes
 * from `TABLE_LOOK`: it imports it, and no class string of its looks (3 or more tokens) is still written
 * as a quoted literal. A literal that is not a table class but happens to equal one goes in `allow`.
 */
import { globSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { TABLE_LOOK, type TableLook } from '../tableLooks'

interface CallSite {
  readonly file: string
  readonly looks: readonly TableLook[]
  /** Strings that equal a look value but are not table classes; name the line in a comment. */
  readonly allow?: readonly string[]
}

const CALL_SITES: readonly CallSite[] = [
  // Analytics components (Task 5)
  { file: 'components/metrics/SessionDetailsTable.tsx', looks: ['list'] },
  { file: 'components/metrics/ComparisonSummaryTable.tsx', looks: ['figures'] },
  { file: 'components/metrics/YearByYearTable.tsx', looks: ['figures'] },
  { file: 'components/metrics/DrillDownModal.tsx', looks: ['list'] },
  { file: 'components/metrics/RetentionGenderTable.tsx', looks: ['figures'] },
  { file: 'components/metrics/ChartSideTable.tsx', looks: ['sideTable'] },
  { file: 'components/metrics/SessionBunkHeatmap.tsx', looks: ['figures'] },
  { file: 'components/velocity/SessionBreakdownTable.tsx', looks: ['figures'] },
  { file: 'components/velocity/WeeklyDeltaTable.tsx', looks: ['figures'] },
  // Analytics pages (Task 6)
  { file: 'pages/metrics/registration/Day1Page.tsx', looks: ['figures'] },
  { file: 'pages/metrics/registration/forecastParts.tsx', looks: ['figures'] },
  { file: 'pages/metrics/registration/ForecastSessionTable.tsx', looks: ['figures'] },
  { file: 'pages/metrics/registration/ForecastLengthTable.tsx', looks: ['figures'] },
  { file: 'pages/metrics/registration/ForecastPrograms.tsx', looks: ['figures'] },
  { file: 'pages/metrics/today/fillCells.tsx', looks: ['figures'] },
  { file: 'pages/metrics/registration/CancellationAnalysis.tsx', looks: ['figures'] },
  { file: 'pages/metrics/registration/WaitlistAnalysis.tsx', looks: ['figures'] },
  { file: 'pages/metrics/registration/SessionAvailability.tsx', looks: ['figures'] },
  { file: 'pages/metrics/retention/StaffCabinAnalysisPage.tsx', looks: ['figures'] },
  { file: 'pages/metrics/today/SessionFillCard.tsx', looks: ['figures'] },
  // Summer and debug (Task 7)
  { file: 'pages/ScenarioComparisonPage.tsx', looks: ['list'] },
  { file: 'pages/summer/SolverDebugPage/SolverRunsTable.tsx', looks: ['figures'] },
  { file: 'pages/summer/SolverDebugPage/PinnedComparisonPanel.tsx', looks: ['figures'] },
  { file: 'components/SolverDiagnosticsModal.tsx', looks: ['figures'] },
  { file: 'components/SolverDebugImpossibilityModal.tsx', looks: ['figures'] },
  { file: 'components/RequestReviewPanel.tsx', looks: ['list'] },
  { file: 'components/RequestRowDesktop.tsx', looks: ['list'] },
  { file: 'components/pipeline-debug/NewTraceModal.tsx', looks: ['figures'] },
  { file: 'components/pipeline-debug/PipelineBatchList.tsx', looks: ['figures'] },
  { file: 'components/pipeline-debug/panels/DispositionDetail.tsx', looks: ['figures'] },
  // Family Camp (Task 8)
  { file: 'components/weekend/HouseholdRosterTable.tsx', looks: ['list'] },
  { file: 'components/weekend/HouseholdRosterRow.tsx', looks: ['list'] },
  { file: 'components/admin/lodging/LodgingAliasesPanel.tsx', looks: ['figures'] },
  { file: 'components/admin/lodging/LodgingUnitsPanel.tsx', looks: ['figures'] },
  { file: 'components/admin/lodging/UnitsTableHeader.tsx', looks: ['figures'] },
  { file: 'components/admin/lodging/UnitAreaGroup.tsx', looks: ['figures'] },
  { file: 'components/admin/lodging/LodgingUnitRow.tsx', looks: ['figures'] },
  // Admin / Manage (Task 9)
  { file: 'components/admin/SheetsTab.tsx', looks: ['figures'] },
  { file: 'components/admin/season/CopyPanel.tsx', looks: ['list'] },
  { file: 'components/admin/audit/AuditLogTab.tsx', looks: ['list'] },
  { file: 'components/admin/users/UsersTable.tsx', looks: ['list'] },
  { file: 'components/admin/users/RolesMatrix.tsx', looks: ['list'] },
  { file: 'components/admin/users/AccessMapParts.tsx', looks: ['permissionsGrid'] },
  // Camperships (Task 10)
  { file: 'components/camperships/season/BudgetFoldLines.tsx', looks: ['ruled'] },
  { file: 'components/camperships/season/BudgetTypeLines.tsx', looks: ['ruled'] },
  { file: 'components/camperships/season/ForwardDemand.tsx', looks: ['ruled'] },
  { file: 'components/camperships/season/RoundsTable.tsx', looks: ['ruled'] },
  { file: 'components/camperships/season/rules/CardTables.tsx', looks: ['ruled'] },
  { file: 'components/camperships/season/rules/TierGridCard.tsx', looks: ['ruled'] },
  { file: 'components/camperships/season/scenarios/SandboxEquityCard.tsx', looks: ['ruled'] },
  { file: 'components/camperships/season/scenarios/SandboxTierCard.tsx', looks: ['ruled'] },
  { file: 'components/camperships/money/ApartTable.tsx', looks: ['ruled'] },
  { file: 'components/camperships/season/rules/SectionView.tsx', looks: ['settings'] },
  { file: 'components/camperships/season/HistoryPanels.tsx', looks: ['compact'] },
  { file: 'components/camperships/season/HistoryTable.tsx', looks: ['history'] },
  { file: 'components/camperships/season/scenarios/CompareTable.tsx', looks: ['compare'] },
  { file: 'components/camperships/household/RequestCard.tsx', looks: ['share'] },
  { file: 'components/camperships/household/DecisionPanel.tsx', looks: ['decision'] },
  { file: 'components/camperships/household/HouseholdSections.tsx', looks: ['household'] },
  { file: 'components/camperships/household/IncomeFormBand.tsx', looks: ['household'] },
]

const SRC = resolve(__dirname, '../..')

function literals(value: string): string[] {
  return [`'${value}'`, `"${value}"`, `\`${value}\``]
}

describe('table call sites draw from TABLE_LOOK', () => {
  for (const site of CALL_SITES) {
    it(site.file, () => {
      const source = readFileSync(resolve(SRC, site.file), 'utf8')
      expect(source).toMatch(
        /import\s*\{[^}]*\bTABLE_LOOK\b[^}]*\}\s*from\s*'[^']*kit\/tableLooks'/
      )
      // Each look a page is listed with is the one it wears: nothing else says which of the two it is.
      for (const look of site.looks) expect(source).toMatch(new RegExp(`TABLE_LOOK\\.${look}\\b`))
      const allow = new Set(site.allow ?? [])
      const offenders: string[] = []
      for (const look of site.looks) {
        for (const [slot, value] of Object.entries(TABLE_LOOK[look] as Record<string, string>)) {
          if (value.split(/\s+/).length < 3 || allow.has(value)) continue
          if (literals(value).some((l) => source.includes(l))) offenders.push(`${look}.${slot}`)
        }
      }
      expect(offenders).toEqual([])
    })
  }
})

describe('one sort arrow in the whole app (owner, 2027-01-01, 462 a)', () => {
  const sources = globSync('**/*.{ts,tsx}', { cwd: SRC }).filter(
    (file) => !/\.test\.|__fixtures__|^test\//.test(file)
  )
  const sorting = sources.filter((file) =>
    /<(SortableColumnHeader|TableSortHeader)\b/.test(readFileSync(resolve(SRC, file), 'utf8'))
  )

  it('finds the tables that sort', () => {
    expect(sorting.length).toBeGreaterThan(10)
  })

  it.each(sorting)('%s leaves the arrow to SortableColumnHeader', (file) => {
    const source = readFileSync(resolve(SRC, file), 'utf8')
    expect(source).not.toMatch(/['">][↑↓↕]['"<]/)
    expect(source).not.toMatch(/<(ArrowUp|ArrowDown|ArrowUpDown|ChevronUp|SortIcon)\b/)
  })
})
