import type { KitEntry } from './types'
import type { KitFamily } from './families'
import {
  FilterListPicker,
  ListPicker,
  ListPickerButton,
  ListPickerOption,
  ListPickerOptions,
  type ListPickerFace,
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

/** A whole ListPicker, open in place; each part entry sets the one thing it shows. */
function listSpecimen(face: ListPickerFace = 'band', look: 'choice' | 'action' = 'choice') {
  return () => (
    <div style={{ position: 'relative' }}>
      <ListPicker<string> value="a" onChange={() => {}}>
        <ListPickerButton face={face} aria-label="Fictional choices">
          Emma Johnson
        </ListPickerButton>
        <ListPickerOptions static>
          <ListPickerOption<string> value="a">Emma Johnson</ListPickerOption>
          <ListPickerOption<string> value="b" look={look}>
            Liam Garcia
          </ListPickerOption>
        </ListPickerOptions>
      </ListPicker>
    </div>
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
  list(
    'picker.list',
    'ListPicker',
    undefined,
    ['components/ScenarioLine.tsx'],
    ['picker.picker', 'page-head.title-switcher'],
    "The Listbox wrapper of the band's scenario picker.",
    listSpecimen()
  ),
  list(
    'picker.list-button-band',
    'ListPickerButton',
    'band',
    ['components/ScenarioLine.tsx'],
    ['picker.picker'],
    "band: 22px on a board's green band, holding a BandPlace.",
    listSpecimen()
  ),
  list(
    'picker.list-button-row',
    'ListPickerButton',
    'row',
    ['components/admin/lodging/JotformQueue.tsx'],
    ['picker.picker-field'],
    'row: the one field (KIT_FIELD_SELECT) as a button, FilterListPicker closed.',
    listSpecimen('row')
  ),
  list(
    'picker.list-options-kit',
    'ListPickerOptions',
    undefined,
    ['components/ScenarioLine.tsx'],
    ['picker.picker'],
    'KIT_PICKER_OPTIONS, the white card list.',
    listSpecimen()
  ),
  list(
    'picker.list-option-kit',
    'ListPickerOption',
    'choice',
    ['components/ScenarioLine.tsx'],
    ['picker.picker'],
    'choice: KIT_PICKER_OPTION with a tick on the selected row.',
    listSpecimen()
  ),
  list(
    'picker.list-option-action',
    'ListPickerOption',
    'action',
    ['components/ScenarioLine.tsx'],
    ['picker.list-option-kit'],
    'action: the "+ New Scenario" row, primary ink under a rule.',
    listSpecimen('band', 'action')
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
    ['picker.picker', 'picker.list-button-band'],
    'kit: KIT_PICKER face, truncating words, muted chevron.',
    popSpecimen('kit', 'choices', 'choice')
  ),
  list(
    'picker.pop-button-inline',
    'PopPickerButton',
    'inline',
    ['components/EditableRequestType.tsx'],
    ['picker.list-button-band'],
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
    ['picker.search-row', 'picker.list-option-kit'],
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
    nearest: ['picker.picker', 'picker.list-button-row'],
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
    id: 'picker.picker-pinned',
    family: 'picker',
    export: 'Picker',
    variant: 'pinned',
    status: 'final',
    origin: [SRC + 'kit/Picker.tsx'],
    nearest: ['picker.picker'],
    note: "choices kept in view under a rule at the foot of the list, while the options scroll above them under headings that stay; a labelled row holds its choices side by side (Forecast's weeks and key dates)",
    specimen: () => (
      <Picker
        label="Week"
        value="final"
        options={[
          { value: 'w7', label: 'Week 7', group: 'December 2026' },
          { value: 'w6', label: 'Week 6', group: 'December 2026' },
        ]}
        pinned={[
          {
            label: 'Early Reg · Dec 3',
            choices: [{ value: 'day1', label: 'Early Day 1', short: 'Day 1' }],
          },
          { choices: [{ value: 'final', label: 'Final' }] },
        ]}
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
    nearest: ['picker.list-button-row', 'picker.list-option-kit'],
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
