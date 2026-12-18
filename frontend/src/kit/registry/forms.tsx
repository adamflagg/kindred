import { Checkbox, ColorSwatchRadio, Radio, type CheckboxLook, type RadioLook } from '../Checkbox'
import { TickCheck, TickMark } from '../Tick'
import { Toggle } from '../Toggle'
import type { KitFamily } from './families'
import type { KitEntry } from './types'

// Forms families (C1). Checkbox family first (09a); field and editor follow in 09b and 09c.
// Every entry is provisional. Specimens pass no className and use fictional words.

const C = 'frontend/src/components/'
const CAMP = `${C}camperships/`
const PG = 'frontend/src/pages/'
const noop = () => undefined

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)
}

function make(
  id: string,
  exportName: string,
  variant: string | undefined,
  origin: string[],
  nearest: string[],
  note: string,
  specimen: KitEntry['specimen']
): KitEntry {
  return {
    id,
    family: 'checkbox',
    export: exportName,
    ...(variant === undefined ? {} : { variant }),
    status: 'provisional',
    origin,
    nearest,
    note,
    specimen,
  }
}

const BOXES: ReadonlyArray<readonly [CheckboxLook, readonly string[], readonly string[], string]> =
  [
    [
      'native',
      [
        `${PG}summer/SolverDebugPage/SolverFiltersBar.tsx`,
        `${CAMP}money/FundersTab.tsx`,
        `${CAMP}reports/StatisticsTab.tsx`,
        `${CAMP}reports/YearOverYear.tsx`,
        `${CAMP}reports/DevelopmentReport.tsx`,
        `${CAMP}season/HistoryFilters.tsx`,
        `${CAMP}season/rules/ApproveForm.tsx`,
        `${CAMP}season/rules/ProgramsCostsEditor.tsx`,
        `${CAMP}season/rules/RuleControl.tsx`,
        `${CAMP}requests/GridFiltersBar.tsx`,
        `${C}admin/lodging/AliasUnitPicker.tsx`,
        `${C}admin/lodging/LodgingUnitRow.tsx`,
        `${C}admin/lodging/UnitMapPositionField.tsx`,
        `${C}admin/lodging/LodgingUnitForm.tsx`,
        `${C}admin/lodging/UnitAmenityFieldset.tsx`,
        `${C}admin/lodging/JotformFormCard.tsx`,
        `${C}weekend/LodgingMap.tsx`,
      ],
      ['checkbox.rounded'],
      'browser default box, no class',
    ],
    [
      'accent',
      [
        `${C}ViewAsPermissionPicker.tsx`,
        `${C}admin/users/UserDrawer.tsx`,
        `${C}admin/users/RoleDrawer.tsx`,
      ],
      ['checkbox.editor-check', 'checkbox.accent13'],
      'accent only; EditorCheck/DataTable boxes add flex-none / align-[-2px]',
    ],
    [
      'accentSm',
      [
        `${PG}metrics/trends/TrendsOverview.tsx`,
        `${C}metrics/MetricsTypeTabs.tsx`,
        `${C}OptimizeBunksButton.tsx`,
      ],
      ['checkbox.accent-md', 'checkbox.graph-leaf'],
      '14px rounded accent',
    ],
    [
      'accentMd',
      [`${C}velocity/VelocityControls.tsx`],
      ['checkbox.accent-sm', 'checkbox.process'],
      '16px rounded accent',
    ],
    [
      'accent13',
      [
        `${CAMP}season/scenarios/CompareTable.tsx`,
        `${CAMP}season/scenarios/MakeRulesDraftDialog.tsx`,
      ],
      ['checkbox.kit-check'],
      '13px, no cursor/disabled rules',
    ],
    [
      'kitCheck',
      [`${CAMP}season/scenarios/SandboxEquityCard.tsx`],
      ['checkbox.accent13'],
      'the .cf-ck check; `changed` adds the amber outline',
    ],
    [
      'rounded',
      [
        `${C}BunkSocialGraphModal.tsx`,
        `${C}RequestRowDesktop.tsx`,
        `${C}RequestReviewPanel.tsx`,
        `${C}graph/GraphDisplayMenu.tsx`,
        `${C}SplitRequestModal.tsx`,
      ],
      ['checkbox.rounded-gray', 'checkbox.native'],
      'plain rounded box',
    ],
    ['roundedLocked', [`${C}SplitRequestModal.tsx`], ['checkbox.rounded'], 'primary link in Split'],
    [
      'roundedGray',
      [`${C}admin/SyncTab.tsx`],
      ['checkbox.geo-layer'],
      'light border, no dark partner',
    ],
    [
      'graphTree',
      [`${C}graph/filter/GraphFilterTree.tsx`],
      ['checkbox.geo-layer'],
      'focus:ring-ring',
    ],
    [
      'graphLeaf',
      [`${C}graph/filter/GraphFilterTree.tsx`],
      ['checkbox.accent-sm'],
      'text-primary, 14px',
    ],
    [
      'geoLayer',
      [`${C}metrics/geo/GeoLayerToggles.tsx`],
      ['checkbox.graph-tree', 'checkbox.process'],
      'gray border',
    ],
    ['amber', [`${C}pipeline-debug/NewTraceModal.tsx`], ['checkbox.rounded'], 'debug amber'],
    [
      'process',
      [`${C}admin/ProcessRequestOptions.tsx`],
      ['checkbox.geo-layer'],
      'ring /30, offset 0',
    ],
    [
      'lodge',
      [
        `${C}admin/geo/GeoManagementPage.tsx`,
        `${C}admin/geo/MergeDialog.tsx`,
        `${C}admin/geo/ResolveDialog.tsx`,
      ],
      ['checkbox.process'],
      '.checkbox-lodge (index.css)',
    ],
  ]

const RADIOS: ReadonlyArray<readonly [RadioLook, readonly string[], readonly string[], string]> = [
  [
    'native',
    [`${C}BunkSwapModal.tsx`, `${CAMP}money/PlaceEditor.tsx`],
    ['checkbox.native'],
    'browser default radio',
  ],
  ['scenario', [`${C}NewScenarioModal.tsx`], ['checkbox.geo-layer'], 'text-primary ring-2 radio'],
  [
    'hidden',
    [`${C}MergeRequestsModal.tsx`],
    ['checkbox.swatch-md'],
    'sr-only on purpose (kindred#2379)',
  ],
  ['accent', [`${CAMP}intake/LinkResponseEditor.tsx`], ['checkbox.accent'], 'accent-primary radio'],
]

export const entries: KitEntry[] = [
  ...BOXES.map(([look, origin, nearest, note]) =>
    make(`checkbox.${kebab(look)}`, 'Checkbox', look, [...origin], [...nearest], note, () => (
      <label>
        <Checkbox look={look} defaultChecked /> Show empty rooms
      </label>
    ))
  ),
  ...RADIOS.map(([look, origin, nearest, note]) =>
    make(`checkbox.radio-${kebab(look)}`, 'Radio', look, [...origin], [...nearest], note, () => (
      <label>
        <Radio look={look} name="forms-specimen" defaultChecked /> Oak Valley
      </label>
    ))
  ),
  make(
    'checkbox.swatch-md',
    'ColorSwatchRadio',
    'md',
    [`${C}weekend/FriendGroupActionBar.tsx`],
    ['checkbox.swatch-sm'],
    '24px swatch (action bar)',
    () => (
      <ColorSwatchRadio
        name="forms-swatch-md"
        color="#6366f1"
        label="Indigo"
        checked
        onSelect={noop}
        size="md"
      />
    )
  ),
  make(
    'checkbox.swatch-sm',
    'ColorSwatchRadio',
    'sm',
    [`${C}weekend/WeekendFriendGroups.tsx`],
    ['checkbox.swatch-md'],
    '20px swatch (group card)',
    () => (
      <ColorSwatchRadio
        name="forms-swatch-sm"
        color="#6366f1"
        label="Indigo"
        checked
        onSelect={noop}
        size="sm"
      />
    )
  ),
  make(
    'checkbox.tick',
    'TickCheck',
    undefined,
    [`${CAMP}household/RoundActions.tsx`],
    ['checkbox.tick-mark', 'checkbox.kit-check'],
    'forest 14px box + check overlay',
    () => (
      <TickCheck label="Called family" aside="Jun 15" checked disabled={false} onChange={noop} />
    )
  ),
  make(
    'checkbox.tick-mark',
    'TickMark',
    undefined,
    [`${CAMP}household/DecisionPanel.tsx`],
    ['checkbox.tick'],
    'read-only, no input',
    () => <TickMark on label="Called family" aside="Jun 15" testId="forms-tick-mark" />
  ),
  make(
    'checkbox.toggle',
    'Toggle',
    undefined,
    [`${C}admin/ConfigInputs.tsx`],
    [],
    'the only switch in the app',
    () => <Toggle checked onToggle={noop} />
  ),
]

export const captured: readonly KitFamily[] = ['checkbox']
