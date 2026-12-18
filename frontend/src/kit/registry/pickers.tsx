import { createElement } from 'react'
import type { KitEntry } from './types'
import type { KitFamily } from './families'
import { NativeSelect, type NativeSelectLook } from '../NativeSelect'
import {
  ListPicker,
  ListPickerButton,
  ListPickerGroup,
  ListPickerHeading,
  ListPickerOption,
  ListPickerOptions,
  type ListPickerFace,
  type ListPickerOptionLook,
} from '../ListPicker'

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

/** A whole ListPicker, open in place; each part entry sets the one thing it shows. */
function listSpecimen(
  opts: {
    face?: ListPickerFace
    look?: ListPickerOptionLook
    list?: 'app' | 'kit'
    group?: boolean
    heading?: boolean
  } = {}
) {
  const { face = 'filter', look = 'snug', list = 'app', group, heading } = opts
  return () => (
    <ListPicker<string> value="a" onChange={() => {}}>
      <ListPickerButton face={face} aria-label="Fictional choices">
        Emma Johnson
      </ListPickerButton>
      <ListPickerOptions look={list} static>
        {heading && <ListPickerHeading>Draft scenarios</ListPickerHeading>}
        {group ? (
          <ListPickerGroup id="picker-specimen-group" label="Fictional group">
            <ListPickerOption<string> value="a" look={look}>
              Emma Johnson
            </ListPickerOption>
          </ListPickerGroup>
        ) : (
          <ListPickerOption<string> value="a" look={look}>
            Emma Johnson
          </ListPickerOption>
        )}
        {!group && !heading && (
          <ListPickerOption<string> value="b" look={look}>
            Liam Garcia
          </ListPickerOption>
        )}
      </ListPickerOptions>
    </ListPicker>
  )
}

function list(
  id: string,
  exportName: string,
  variant: string | undefined,
  origin: string[],
  nearest: string[],
  note: string,
  specimen: () => React.JSX.Element
): KitEntry {
  return {
    id,
    family: 'picker',
    export: exportName,
    ...(variant ? { variant } : {}),
    status: 'provisional',
    origin: origin.map((p) => SRC + p),
    nearest,
    note,
    specimen,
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
  list(
    'picker.list',
    'ListPicker',
    undefined,
    [
      'components/AllCampersView.tsx',
      'components/CampersView.tsx',
      'pages/ScenarioComparisonPage.tsx',
      'components/YearSelector.tsx',
      'components/admin/lodging/JotformQueue.tsx',
      'components/session/SessionHeader.tsx',
      'components/weekend/WeekendScenarioPicker.tsx',
    ],
    ['picker.picker', 'page-head.title-switcher'],
    'The Listbox wrapper: optional caption, relative box unless wrap is false.',
    listSpecimen()
  ),
  list(
    'picker.list-button-filter',
    'ListPickerButton',
    'filter',
    ['components/AllCampersView.tsx', 'components/CampersView.tsx'],
    ['picker.list-button-filter-plain', 'picker.list-button-scenario'],
    'filter: listbox-button-compact, truncating words, flex-shrink-0 chevron.',
    listSpecimen({ face: 'filter' })
  ),
  list(
    'picker.list-button-filter-plain',
    'ListPickerButton',
    'filterPlain',
    ['components/AllCampersView.tsx', 'components/CampersView.tsx'],
    ['picker.list-button-filter', 'picker.list-button-season'],
    'filterPlain: listbox-button-compact, words span without a class, bare chevron.',
    listSpecimen({ face: 'filterPlain' })
  ),
  list(
    'picker.list-button-season',
    'ListPickerButton',
    'season',
    ['components/YearSelector.tsx'],
    ['picker.list-button-filter-plain'],
    'season: listbox-button-compact with disabled cursor-wait and opacity-50.',
    listSpecimen({ face: 'season' })
  ),
  list(
    'picker.list-button-scenario',
    'ListPickerButton',
    'scenario',
    ['components/session/SessionHeader.tsx', 'components/weekend/WeekendScenarioPicker.tsx'],
    ['picker.list-button-filter'],
    'scenario: listbox-button-compact, words flex-1 truncate text-left.',
    listSpecimen({ face: 'scenario' })
  ),
  list(
    'picker.list-button-compare',
    'ListPickerButton',
    'compare',
    ['pages/ScenarioComparisonPage.tsx'],
    ['picker.list-button-filter'],
    'compare: full-size listbox-button, medium weight, 20px chevron.',
    listSpecimen({ face: 'compare' })
  ),
  list(
    'picker.list-button-row',
    'ListPickerButton',
    'row',
    ['components/admin/lodging/JotformQueue.tsx'],
    ['picker.native-lodging-field'],
    'row: the lodging inline field dress as a button.',
    listSpecimen({ face: 'row' })
  ),
  list(
    'picker.list-button-kit-season',
    'ListPickerButton',
    'kitSeason',
    ['components/YearSelector.tsx'],
    ['picker.picker'],
    'kitSeason: KIT_PICKER face with disabled cursor-wait, 14px chevron.',
    listSpecimen({ face: 'kitSeason' })
  ),
  list(
    'picker.list-options-app',
    'ListPickerOptions',
    'app',
    [
      'components/AllCampersView.tsx',
      'components/CampersView.tsx',
      'pages/ScenarioComparisonPage.tsx',
      'components/YearSelector.tsx',
      'components/admin/lodging/JotformQueue.tsx',
      'components/session/SessionHeader.tsx',
      'components/weekend/WeekendScenarioPicker.tsx',
    ],
    ['picker.list-options-kit', 'page-head.title-switcher'],
    'The global .listbox-options list; width comes in as a literal className.',
    listSpecimen()
  ),
  list(
    'picker.list-options-kit',
    'ListPickerOptions',
    'kit',
    ['components/YearSelector.tsx'],
    ['picker.picker'],
    'KIT_PICKER_OPTIONS, the white card list.',
    listSpecimen({ face: 'kitSeason', look: 'kit', list: 'kit' })
  ),
  list(
    'picker.list-option-snug',
    'ListPickerOption',
    'snug',
    [
      'components/AllCampersView.tsx',
      'components/CampersView.tsx',
      'pages/ScenarioComparisonPage.tsx',
      'components/YearSelector.tsx',
      'components/admin/lodging/JotformQueue.tsx',
      'components/session/SessionHeader.tsx',
      'components/weekend/WeekendScenarioPicker.tsx',
    ],
    ['picker.list-option-roomy', 'page-head.title-switcher'],
    'snug: listbox-option py-1.5.',
    listSpecimen({ look: 'snug' })
  ),
  list(
    'picker.list-option-roomy',
    'ListPickerOption',
    'roomy',
    ['pages/ScenarioComparisonPage.tsx'],
    ['picker.list-option-snug'],
    'roomy: listbox-option with its default padding.',
    listSpecimen({ look: 'roomy' })
  ),
  list(
    'picker.list-option-action',
    'ListPickerOption',
    'action',
    ['components/session/SessionHeader.tsx', 'components/weekend/WeekendScenarioPicker.tsx'],
    ['picker.list-option-snug'],
    'action: the "+ New Scenario" row, primary ink over a top rule.',
    listSpecimen({ look: 'action' })
  ),
  list(
    'picker.list-option-draft',
    'ListPickerOption',
    'draft',
    ['pages/ScenarioComparisonPage.tsx'],
    ['picker.list-option-roomy'],
    'draft: dashed amber border for the production row.',
    listSpecimen({ look: 'draft' })
  ),
  list(
    'picker.list-option-rich',
    'ListPickerOption',
    'rich',
    ['components/admin/lodging/JotformQueue.tsx'],
    ['picker.list-option-snug'],
    'rich: flex row with a tooltip glyph and detail.',
    listSpecimen({ look: 'rich' })
  ),
  list(
    'picker.list-option-kit',
    'ListPickerOption',
    'kit',
    ['components/YearSelector.tsx'],
    ['picker.picker'],
    'kit: KIT_PICKER_OPTION with a tick on the selected row.',
    listSpecimen({ look: 'kit', face: 'kitSeason', list: 'kit' })
  ),
  list(
    'picker.list-group',
    'ListPickerGroup',
    undefined,
    ['components/AllCampersView.tsx'],
    ['picker.list-heading'],
    'A labelled role=group with a rule and a small caps label.',
    listSpecimen({ group: true })
  ),
  list(
    'picker.list-heading',
    'ListPickerHeading',
    undefined,
    ['pages/ScenarioComparisonPage.tsx'],
    ['picker.list-group'],
    'A heading row inside the list (Draft Scenarios).',
    listSpecimen({ face: 'compare', heading: true })
  ),
]
export const captured: readonly KitFamily[] = []
