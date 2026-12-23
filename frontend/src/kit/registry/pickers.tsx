import { createElement } from 'react'
import type { KitEntry } from './types'
import type { KitFamily } from './families'
import { NativeSelect, type NativeSelectLook } from '../NativeSelect'
import {
  FilterListPicker,
  ListPicker,
  ListPickerButton,
  ListPickerGroup,
  ListPickerHeading,
  ListPickerOption,
  ListPickerOptions,
  type ListPickerFace,
  type ListPickerOptionLook,
} from '../ListPicker'
import {
  SearchDrop,
  SearchDropRow,
  SearchPanel,
  SearchPanelEmpty,
  SearchPanelInput,
  SearchPanelList,
  SearchPanelRow,
  SearchPickList,
  SearchPickRow,
  SearchResults,
  SearchResultsEmpty,
  SearchResultsRow,
} from '../SearchPanel'

import { Picker } from '../Picker'
import {
  PopPickerBox,
  PopPickerButton,
  PopPickerFieldRow,
  PopPickerPanel,
  PopPickerRow,
} from '../PopPicker'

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

const searchDropSpecimen = () => (
  <SearchDrop>
    <SearchDropRow>Emma Johnson</SearchDropRow>
    <SearchDropRow active>Liam Garcia</SearchDropRow>
  </SearchDrop>
)

const searchPickSpecimen = () => (
  <SearchPickList>
    <SearchPickRow>Emma Johnson</SearchPickRow>
    <SearchPickRow picked>Liam Garcia</SearchPickRow>
  </SearchPickList>
)

const IN_PLACE = { position: 'static' } as const

/** A search panel rendered in place (no portal); the inline style exists only in the specimen. */
function panelSpecimen(parts: {
  look?: 'drop' | 'lift'
  input?: boolean
  empty?: boolean
  swatch?: boolean
}) {
  const { look = 'drop', input, empty, swatch } = parts
  return () => (
    <SearchPanel look={look} style={IN_PLACE}>
      {input && <SearchPanelInput placeholder="Filter campers…" defaultValue="" />}
      <SearchPanelList aria-label="Fictional choices">
        {empty ? (
          <SearchPanelEmpty>No campers match.</SearchPanelEmpty>
        ) : (
          <>
            <SearchPanelRow {...(swatch ? { swatch: '#4f7f5f' } : {})}>Emma Johnson</SearchPanelRow>
            <SearchPanelRow {...(swatch ? { swatch: '#b45f3c' } : {})}>Liam Garcia</SearchPanelRow>
          </>
        )}
      </SearchPanelList>
    </SearchPanel>
  )
}

const resultsSpecimen = (empty?: boolean) => () => (
  <SearchResults>
    {empty ? (
      <SearchResultsEmpty>No campers found</SearchResultsEmpty>
    ) : (
      <>
        <SearchResultsRow>Emma Johnson</SearchResultsRow>
        <SearchResultsRow picked>Liam Garcia</SearchResultsRow>
      </>
    )}
  </SearchResults>
)

/** A whole PopPicker, open in place: box, button, panel and rows. */
const popSpecimen =
  (
    look: 'kit' | 'inline',
    panel: 'choices' | 'dates' | 'inline',
    row: 'choice' | 'clear' | 'inline',
    field?: boolean
  ) =>
  () => (
    <PopPickerBox look={look} style={{ minHeight: 140 }}>
      <PopPickerButton look={look} type="button">
        Emma Johnson
      </PopPickerButton>
      <PopPickerPanel look={panel}>
        <PopPickerRow look={row} type="button" picked>
          Liam Garcia
        </PopPickerRow>
        {field ? (
          <PopPickerFieldRow>Olivia Chen</PopPickerFieldRow>
        ) : (
          <PopPickerRow look={row} type="button">
            Olivia Chen
          </PopPickerRow>
        )}
      </PopPickerPanel>
    </PopPickerBox>
  )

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
    ['picker.native-forecast-week', 'picker.native-compare-year'],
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
  list(
    'picker.search-panel',
    'SearchPanel',
    'drop',
    ['components/LockGroupPanel.tsx', 'components/weekend/AddHouseholdPicker.tsx'],
    ['picker.search-panel-lift'],
    'drop: the portal panel under its trigger, bg-background with a shadow.',
    panelSpecimen({ input: true })
  ),
  list(
    'picker.search-panel-lift',
    'SearchPanel',
    'lift',
    ['components/weekend/AddToGroupPicker.tsx'],
    ['picker.search-panel'],
    'lift: the same panel sitting above its trigger (-translate-y-full).',
    panelSpecimen({ look: 'lift' })
  ),
  list(
    'picker.search-input',
    'SearchPanelInput',
    undefined,
    ['components/LockGroupPanel.tsx', 'components/weekend/AddHouseholdPicker.tsx'],
    [],
    'The panel filter input: top-rounded, bottom rule, no outline.',
    panelSpecimen({ input: true })
  ),
  list(
    'picker.search-list',
    'SearchPanelList',
    undefined,
    [
      'components/LockGroupPanel.tsx',
      'components/weekend/AddHouseholdPicker.tsx',
      'components/weekend/AddToGroupPicker.tsx',
    ],
    ['picker.search-results'],
    'The role=listbox column: max-h-48, scrolls.',
    panelSpecimen({})
  ),
  list(
    'picker.search-empty',
    'SearchPanelEmpty',
    undefined,
    ['components/LockGroupPanel.tsx', 'components/weekend/AddHouseholdPicker.tsx'],
    ['picker.search-results-empty'],
    'The muted paragraph shown when nothing matches.',
    panelSpecimen({ empty: true })
  ),
  list(
    'picker.search-row',
    'SearchPanelRow',
    undefined,
    ['components/LockGroupPanel.tsx', 'components/weekend/AddHouseholdPicker.tsx'],
    ['picker.search-row-swatch', 'picker.search-results-row'],
    'A type=button role=option row, hover:bg-muted.',
    panelSpecimen({})
  ),
  list(
    'picker.search-row-swatch',
    'SearchPanelRow',
    'swatch',
    ['components/weekend/AddToGroupPicker.tsx'],
    ['picker.search-row'],
    'swatch: a leading colour dot, laid out in a row.',
    panelSpecimen({ swatch: true })
  ),
  list(
    'picker.search-results',
    'SearchResults',
    undefined,
    ['components/CreateRequestModal.tsx'],
    ['picker.search-list'],
    'The inline card list under a search field.',
    resultsSpecimen()
  ),
  list(
    'picker.search-results-empty',
    'SearchResultsEmpty',
    undefined,
    ['components/CreateRequestModal.tsx'],
    ['picker.search-empty'],
    'The muted empty line inside the card list.',
    resultsSpecimen(true)
  ),
  list(
    'picker.search-results-row',
    'SearchResultsRow',
    undefined,
    ['components/CreateRequestModal.tsx'],
    ['picker.search-row'],
    'A row with no type attribute; picked takes bg-primary/10 text-primary.',
    resultsSpecimen()
  ),
  list(
    'picker.search-drop',
    'SearchDrop',
    undefined,
    ['components/camperships/shell/JumpBox.tsx'],
    ['picker.search-results', 'picker.search-panel'],
    'JumpBox results: a ul card-lodge under the box.',
    searchDropSpecimen
  ),
  list(
    'picker.search-drop-row',
    'SearchDropRow',
    undefined,
    ['components/camperships/shell/JumpBox.tsx'],
    ['picker.search-row', 'picker.search-results-row'],
    'li > button row; the active row takes bg-muted/60.',
    searchDropSpecimen
  ),
  list(
    'picker.search-pick-list',
    'SearchPickList',
    undefined,
    ['components/admin/geo/ResolveDialog.tsx', 'components/admin/geo/MergeDialog.tsx'],
    ['picker.search-list'],
    'The geo dialogs search-and-pick list: max-h-48 with space-y-1.',
    searchPickSpecimen
  ),
  list(
    'picker.search-pick-row',
    'SearchPickRow',
    undefined,
    ['components/admin/geo/ResolveDialog.tsx', 'components/admin/geo/MergeDialog.tsx'],
    ['picker.search-results-row'],
    'A rounded row; picked draws the forest ring, else hover:bg-muted/50.',
    searchPickSpecimen
  ),
  list(
    'picker.pop-box',
    'PopPickerBox',
    'kit',
    [
      'components/camperships/reports/RequestSetPicker.tsx',
      'components/camperships/season/HistoryFilters.tsx',
    ],
    ['picker.pop-box-inline'],
    'kit: relative inline-flex flex-none, the Camperships pickers box.',
    popSpecimen('kit', 'choices', 'choice')
  ),
  list(
    'picker.pop-box-inline',
    'PopPickerBox',
    'inline',
    ['components/EditableRequestType.tsx'],
    ['picker.pop-box'],
    'inline: a bare relative box, the request-row type cell.',
    popSpecimen('inline', 'inline', 'inline')
  ),
  list(
    'picker.pop-button',
    'PopPickerButton',
    'kit',
    [
      'components/camperships/reports/RequestSetPicker.tsx',
      'components/camperships/season/HistoryFilters.tsx',
    ],
    ['picker.picker', 'picker.list-button-kit-season'],
    'kit: KIT_PICKER face, truncating words, muted chevron.',
    popSpecimen('kit', 'choices', 'choice')
  ),
  list(
    'picker.pop-button-inline',
    'PopPickerButton',
    'inline',
    ['components/EditableRequestType.tsx'],
    ['picker.list-button-filter-plain'],
    'inline: borderless request-row face; disabled dims with cursor-not-allowed opacity-50.',
    popSpecimen('inline', 'inline', 'inline')
  ),
  list(
    'picker.pop-panel-choices',
    'PopPickerPanel',
    'choices',
    ['components/camperships/reports/RequestSetPicker.tsx'],
    ['picker.pop-panel-dates', 'picker.list-options-kit'],
    'choices: p-1 card, at least as wide as its button.',
    popSpecimen('kit', 'choices', 'choice')
  ),
  list(
    'picker.pop-panel-dates',
    'PopPickerPanel',
    'dates',
    ['components/camperships/season/HistoryFilters.tsx'],
    ['picker.pop-panel-choices'],
    'dates: p-1.5 card, as wide as its content.',
    popSpecimen('kit', 'dates', 'clear')
  ),
  list(
    'picker.pop-panel-inline',
    'PopPickerPanel',
    'inline',
    ['components/EditableRequestType.tsx'],
    ['picker.search-panel'],
    'inline: bg-popover w-48 card around a py-1 div.',
    popSpecimen('inline', 'inline', 'inline')
  ),
  list(
    'picker.pop-row-choice',
    'PopPickerRow',
    'choice',
    ['components/camperships/reports/RequestSetPicker.tsx'],
    ['picker.list-option-kit', 'picker.pop-row-field'],
    'choice: the picker option button, tick gutter at pl-[22px].',
    popSpecimen('kit', 'choices', 'choice')
  ),
  list(
    'picker.pop-row-field',
    'PopPickerFieldRow',
    undefined,
    ['components/camperships/reports/RequestSetPicker.tsx'],
    ['picker.pop-row-choice'],
    'A label row: the choice row plus cursor-default, holds a date input.',
    popSpecimen('kit', 'choices', 'choice', true)
  ),
  list(
    'picker.pop-row-clear',
    'PopPickerRow',
    'clear',
    ['components/camperships/season/HistoryFilters.tsx'],
    ['picker.list-option-action'],
    'clear: the Any date reset, muted ink over a top rule.',
    popSpecimen('kit', 'dates', 'clear')
  ),
  list(
    'picker.pop-row-inline',
    'PopPickerRow',
    'inline',
    ['components/EditableRequestType.tsx'],
    ['picker.search-row', 'picker.list-option-snug'],
    'inline: full-width request-row option; picked takes bg-muted font-medium.',
    popSpecimen('inline', 'inline', 'inline')
  ),
  {
    id: 'picker.analytics',
    family: 'picker',
    export: 'Picker',
    variant: 'analytics',
    status: 'provisional',
    origin: [SRC + 'components/metrics/MetricsSessionSelector.tsx'],
    nearest: ['picker.picker', 'picker.list-button-compare'],
    note: "analytics: summer's .listbox-button face at the Season picker's compact size (px-2.5, 14px) and a max-h-[270px] list (about ten rows). Two sit in Analytics' row (Who, Length): `align=\"end\"` opens a list from its right edge, `footnote` and `PickerOption.note` are muted lines in the list that are not choices.",
    specimen: () => (
      <Picker
        label="Sessions"
        value="a"
        look="analytics"
        options={[{ value: 'a', label: 'Emma Johnson' }]}
        onChange={() => {}}
      />
    ),
  },
  {
    id: 'picker.picker-field',
    family: 'picker',
    export: 'Picker',
    variant: 'size="field"',
    status: 'final',
    origin: [SRC + 'kit/Picker.tsx'],
    nearest: ['picker.picker'],
    note: "the editor's 30px, 13.5px face (KIT_PICKER_FIELD); PickerMulti takes it too",
    specimen: () => (
      <Picker
        label="Sessions"
        value="a"
        size="field"
        options={[{ value: 'a', label: 'Emma Johnson' }]}
        onChange={() => {}}
      />
    ),
  },
  {
    id: 'picker.picker-fill',
    family: 'picker',
    export: 'Picker',
    variant: 'fill',
    status: 'final',
    origin: [SRC + 'kit/Picker.tsx'],
    nearest: ['picker.picker'],
    note: 'fills its column: face + w-full min-w-0 justify-between, wrap flex w-full min-w-0',
    specimen: () => (
      <Picker
        label="Sessions"
        value="a"
        fill
        options={[{ value: 'a', label: 'Emma Johnson' }]}
        onChange={() => {}}
      />
    ),
  },
  {
    id: 'picker.filter-list',
    family: 'picker',
    export: 'FilterListPicker',
    status: 'final',
    origin: [SRC + 'kit/ListPicker.tsx'],
    nearest: ['picker.list-button-row', 'picker.list-option-rich'],
    note: 'a ListPicker staff type into: closed it is the same box; open, the box takes the typing and the matches are listed underneath. For a list too long to scan (guests, write-ins, rooms).',
    specimen: () => (
      <FilterListPicker
        face="row"
        aria-label="Fictional choices"
        placeholder="Choose a guest…"
        noMatch="No guest matches"
        value="b"
        choices={[
          { value: 'a', label: 'Emma Johnson' },
          { value: 'b', label: 'Liam Garcia', detail: 'Cabin 5' },
        ]}
        onChange={() => {}}
      />
    ),
  },
]
export const captured: readonly KitFamily[] = ['picker']
