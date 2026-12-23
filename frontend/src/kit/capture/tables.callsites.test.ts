/**
 * Call-site checklist for the `table` family (kit capture 04). Each listed file draws its table classes
 * from `TABLE_LOOK`: it imports it, and no class string of its looks (3 or more tokens) is still written
 * as a quoted literal. A literal that is not a table class but happens to equal one goes in `allow`.
 */
import { readFileSync } from 'node:fs'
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
  { file: 'components/metrics/SessionDetailsTable.tsx', looks: ['report'] },
  { file: 'components/metrics/ComparisonSummaryTable.tsx', looks: ['report'] },
  { file: 'components/metrics/ComparisonTable.tsx', looks: ['report'] },
  { file: 'components/metrics/YearByYearTable.tsx', looks: ['reportTight'] },
  { file: 'components/metrics/DrillDownModal.tsx', looks: ['drillDown'] },
  { file: 'components/metrics/RetentionGenderTable.tsx', looks: ['retentionGender'] },
  { file: 'components/metrics/ChartSideTable.tsx', looks: ['sideTable'] },
  { file: 'components/metrics/SessionBunkHeatmap.tsx', looks: ['heatmap'] },
  { file: 'components/metrics/geo/GeoDetailList.tsx', looks: ['reportSticky'] },
  { file: 'components/metrics/geo/GeoComparisonDetailList.tsx', looks: ['reportSticky'] },
  { file: 'components/velocity/SessionBreakdownTable.tsx', looks: ['report'] },
  { file: 'components/velocity/WeeklyDeltaTable.tsx', looks: ['report'] },
  // Analytics pages (Task 6)
  { file: 'pages/metrics/registration/Day1Page.tsx', looks: ['yearGrid'] },
  { file: 'pages/metrics/trends/VelocityPage.tsx', looks: ['report'] },
  { file: 'pages/metrics/trends/CancellationVelocityPage.tsx', looks: ['report'] },
  { file: 'pages/metrics/registration/forecastParts.tsx', looks: ['forecast'] },
  { file: 'pages/metrics/registration/ForecastSessionTable.tsx', looks: ['forecast'] },
  { file: 'pages/metrics/registration/ForecastLengthTable.tsx', looks: ['forecast'] },
  { file: 'pages/metrics/registration/ForecastNewAndBoysTable.tsx', looks: ['forecast'] },
  { file: 'pages/metrics/registration/CancellationAnalysis.tsx', looks: ['reportCompact'] },
  { file: 'pages/metrics/registration/WaitlistAnalysis.tsx', looks: ['reportCompact'] },
  { file: 'pages/metrics/registration/SessionAvailability.tsx', looks: ['availability'] },
  { file: 'pages/metrics/retention/StaffCabinAnalysisPage.tsx', looks: ['heatmapStaff'] },
  { file: 'pages/metrics/today/SessionFillCard.tsx', looks: ['reportMid'] },
  // Summer and debug (Task 7)
  { file: 'pages/ScenarioComparisonPage.tsx', looks: ['scenarioChanges'] },
  { file: 'pages/summer/SolverDebugPage/SolverRunsTable.tsx', looks: ['solverRuns'] },
  { file: 'pages/summer/SolverDebugPage/PinnedComparisonPanel.tsx', looks: ['solverPinned'] },
  { file: 'components/SolverDiagnosticsModal.tsx', looks: ['diagnostics'] },
  { file: 'components/SolverDebugImpossibilityModal.tsx', looks: ['diagnostics'] },
  { file: 'components/RequestReviewPanel.tsx', looks: ['requestGrid'] },
  { file: 'components/RequestRowDesktop.tsx', looks: ['requestGrid'] },
  { file: 'components/pipeline-debug/NewTraceModal.tsx', looks: ['trace'] },
  { file: 'components/pipeline-debug/PipelineBatchList.tsx', looks: ['pipelineGrid'] },
  { file: 'components/pipeline-debug/panels/DispositionDetail.tsx', looks: ['disposition'] },
  // Family Camp (Task 8)
  { file: 'components/weekend/HouseholdRosterTable.tsx', looks: ['roster'] },
  { file: 'components/weekend/HouseholdRosterRow.tsx', looks: ['roster'] },
  { file: 'components/admin/lodging/LodgingAliasesPanel.tsx', looks: ['lodging'] },
  { file: 'components/admin/lodging/LodgingUnitsPanel.tsx', looks: ['lodging'] },
  { file: 'components/admin/lodging/UnitsTableHeader.tsx', looks: ['lodging'] },
  { file: 'components/admin/lodging/UnitAreaGroup.tsx', looks: ['lodging'] },
  { file: 'components/admin/lodging/LodgingUnitRow.tsx', looks: ['lodging'] },
  { file: 'components/admin/lodging/WeekendStatusPanel.tsx', looks: ['lodgingStatus'] },
  // Admin / Manage (Task 9)
  { file: 'components/admin/SheetsTab.tsx', looks: ['sheets'] },
  { file: 'components/admin/PopulateFromPreviousYear.tsx', looks: ['populate'] },
  { file: 'components/admin/SessionConfigTable.tsx', looks: ['sessionConfig'] },
  { file: 'components/admin/audit/AuditLogTab.tsx', looks: ['audit'] },
  { file: 'components/admin/users/UsersTable.tsx', looks: ['users'] },
  { file: 'components/admin/users/RolesMatrix.tsx', looks: ['rolesMatrix'] },
  { file: 'components/admin/users/PermissionsTab.tsx', looks: ['permissionsGrid'] },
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
