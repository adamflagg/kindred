import { createElement } from 'react'
import type { KitEntry } from './types'
import type { KitFamily } from './families'
import { NativeSelect, type NativeSelectLook } from '../NativeSelect'

const SRC = 'frontend/src/'

function native(
  id: string,
  variant: NativeSelectLook,
  origin: string[],
  nearest: string[],
  note: string
): KitEntry {
  return {
    id,
    family: 'picker',
    export: 'NativeSelect',
    variant,
    status: 'provisional',
    origin: origin.map((p) => SRC + p),
    nearest,
    note,
    specimen: () =>
      createElement(
        NativeSelect,
        { look: variant, 'aria-label': 'Fictional choices', defaultValue: 'b' },
        createElement('option', { value: 'a' }, 'Emma Johnson'),
        createElement('option', { value: 'b' }, 'Liam Garcia')
      ),
  }
}

export const entries: KitEntry[] = [
  native(
    'picker.native-solver-filter',
    'solverFilter',
    ['pages/summer/SolverDebugPage/SolverFiltersBar.tsx'],
    ['picker.native-solver-field'],
    'Captured native select look solverFilter.'
  ),
  native(
    'picker.native-solver-field',
    'solverField',
    ['pages/summer/SolverDebugPage/SweepPanel.tsx'],
    ['picker.native-solver-filter'],
    'Captured native select look solverField.'
  ),
  native(
    'picker.native-chart-zoom',
    'chartZoom',
    ['pages/metrics/trends/VelocityPage.tsx', 'pages/metrics/trends/CancellationVelocityPage.tsx'],
    ['picker.native-forecast-week', 'picker.native-grade-cell'],
    'Captured native select look chartZoom.'
  ),
  native(
    'picker.native-lodge-input',
    'lodgeInput',
    ['components/CreateRequestModal.tsx'],
    ['picker.native-process-session'],
    'Captured native select look lodgeInput.'
  ),
  native(
    'picker.native-request-type',
    'requestType',
    ['components/MergeRequestsModal.tsx'],
    ['picker.native-request-type-sm'],
    'Captured native select look requestType.'
  ),
  native(
    'picker.native-request-type-sm',
    'requestTypeSm',
    ['components/SplitRequestModal.tsx'],
    ['picker.native-request-type', 'picker.native-audit-person'],
    'Captured native select look requestTypeSm.'
  ),
  native(
    'picker.native-forecast-week',
    'forecastWeek',
    ['components/metrics/SnapshotDateSelector.tsx'],
    ['picker.native-compare-year'],
    'Captured native select look forecastWeek.'
  ),
  native(
    'picker.native-compare-year',
    'compareYear',
    ['components/metrics/CompareYearSelector.tsx'],
    ['picker.native-forecast-week', 'picker.native-config-input'],
    'Captured native select look compareYear.'
  ),
  native(
    'picker.native-parse-filter',
    'parseFilter',
    ['components/debug/ParseAnalysisFilters.tsx'],
    ['picker.native-process-session'],
    'Captured native select look parseFilter.'
  ),
  native(
    'picker.native-trace-filter',
    'traceFilter',
    ['components/pipeline-debug/NewTraceModal.tsx'],
    ['picker.native-batch-filter', 'picker.native-run-select'],
    'Captured native select look traceFilter.'
  ),
  native(
    'picker.native-batch-filter',
    'batchFilter',
    ['components/pipeline-debug/PipelineBatchList.tsx'],
    ['picker.native-trace-filter'],
    'Captured native select look batchFilter.'
  ),
  native(
    'picker.native-run-select',
    'runSelect',
    ['components/pipeline-debug/PipelineRunSelector.tsx'],
    ['picker.native-trace-filter'],
    'Captured native select look runSelect.'
  ),
  native(
    'picker.native-process-session',
    'processSession',
    ['components/admin/ProcessRequestOptions.tsx'],
    ['picker.native-parse-filter'],
    'Captured native select look processSession.'
  ),
  native(
    'picker.native-config-input',
    'configInput',
    ['components/admin/ConfigInputs.tsx'],
    ['picker.native-compare-year'],
    'Captured native select look configInput.'
  ),
  native(
    'picker.native-sync-control',
    'syncControl',
    ['components/admin/SyncTab.tsx'],
    ['picker.native-audit-person'],
    'Captured native select look syncControl.'
  ),
  native(
    'picker.native-grade-cell',
    'gradeCell',
    ['components/admin/SessionConfigTable.tsx'],
    ['picker.native-chart-zoom'],
    'Captured native select look gradeCell.'
  ),
  native(
    'picker.native-audit-person',
    'auditPerson',
    ['components/admin/audit/AuditLogTab.tsx', 'components/admin/audit/auditStyles.ts'],
    ['picker.native-sync-control', 'picker.native-request-type-sm'],
    'Captured native select look auditPerson.'
  ),
  native(
    'picker.native-lodging-field',
    'lodgingField',
    [
      'components/admin/lodging/UnitIdentityFields.tsx',
      'components/admin/lodging/UnitAmenityFieldset.tsx',
      'components/admin/lodging/JotformFormCard.tsx',
      'components/admin/lodging/lodgingStyles.ts',
    ],
    ['picker.native-lodging-field-snug'],
    'Captured native select look lodgingField.'
  ),
  native(
    'picker.native-lodging-field-snug',
    'lodgingFieldSnug',
    ['components/admin/lodging/BedInventoryEditor.tsx'],
    ['picker.native-lodging-field', 'picker.native-lodging-field-snug-dim'],
    'Captured native select look lodgingFieldSnug.'
  ),
  native(
    'picker.native-lodging-field-snug-dim',
    'lodgingFieldSnugDim',
    ['components/admin/lodging/UnitAmenityFieldset.tsx'],
    ['picker.native-lodging-field-snug'],
    'Captured native select look lodgingFieldSnugDim.'
  ),
  native(
    'picker.native-party-size',
    'partySize',
    ['components/weekend/WriteInCard.tsx'],
    ['picker.native-assign-field'],
    'Captured native select look partySize.'
  ),
  native(
    'picker.native-assign-field',
    'assignField',
    ['components/weekend/AssignFamilyModal.tsx'],
    ['picker.native-party-size'],
    'Captured native select look assignField.'
  ),
]
export const captured: readonly KitFamily[] = []
