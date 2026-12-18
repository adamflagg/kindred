import { createElement } from 'react'
import { Checkbox, ColorSwatchRadio, Radio, type CheckboxLook, type RadioLook } from '../Checkbox'
import { KIT_CAPTION_LOOKS, KIT_FORM_SECTION, type CaptionLook } from '../captionLooks'
import { KIT_FIELD_LOOKS, KIT_FIELD_MARKS, type FieldLook, type FieldMark } from '../fieldLooks'
import { RangeField } from '../RangeField'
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
  family: KitFamily,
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
    family,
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

const TEXTAREAS: ReadonlySet<FieldLook> = new Set([
  'lodgeArea',
  'notePlan',
  'noteSaved',
  'permissionNote',
  'scenarioArea',
  'traceArea',
])

// A token specimen is built through createElement with the kit constant and no literal classes.
function fieldSpecimen(look: FieldLook, mark?: FieldMark): KitEntry['specimen'] {
  return () =>
    createElement(TEXTAREAS.has(look) ? 'textarea' : 'input', {
      className: mark ? `${KIT_FIELD_LOOKS[look]} ${KIT_FIELD_MARKS[mark]}` : KIT_FIELD_LOOKS[look],
      ...(look === 'file' ? { type: 'file' } : { defaultValue: 'Riverside Elementary' }),
    })
}

const FIELDS: ReadonlyArray<readonly [FieldLook, readonly string[], readonly string[], string]> = [
  [
    'adminMuted',
    [
      'frontend/src/components/admin/RegistrationDatesConfig.tsx',
      'frontend/src/components/admin/SessionConfigTable.tsx',
    ],
    ['field.geo-dialog', 'field.config-text'],
    'muted admin field (registration date, session config)',
  ],
  [
    'adminCell',
    ['frontend/src/components/admin/SessionConfigTable.tsx'],
    ['field.sweep', 'field.admin-muted'],
    'compact centred admin cell',
  ],
  [
    'configText',
    ['frontend/src/components/admin/ConfigInputs.tsx'],
    ['field.config-number', 'field.admin-muted'],
    'mono config text input',
  ],
  [
    'configNumber',
    ['frontend/src/components/admin/ConfigInputs.tsx'],
    ['field.config-text', 'field.admin-cell'],
    'mono centred config number input',
  ],
  [
    'geoDialog',
    ['frontend/src/components/admin/geo/ResolveDialog.tsx'],
    ['field.admin-muted', 'field.geo-dialog-search'],
    'geo dialog field',
  ],
  [
    'geoDialogSearch',
    [
      'frontend/src/components/admin/geo/MergeDialog.tsx',
      'frontend/src/components/admin/geo/ResolveDialog.tsx',
    ],
    ['field.geo-dialog', 'field.target-search'],
    'geo dialog search, left room for the glyph',
  ],
  [
    'bare',
    ['frontend/src/components/admin/lodging/AliasUnitPicker.tsx'],
    ['field.stepper', 'field.lodging'],
    'borderless input inside a picker frame',
  ],
  [
    'stepper',
    ['frontend/src/components/admin/lodging/BedInventoryEditor.tsx'],
    ['field.bare', 'field.config-number'],
    'bed-count stepper number, no spinner',
  ],
  [
    'lodging',
    [
      'frontend/src/components/admin/lodging/JotformFormCard.tsx',
      'frontend/src/components/admin/lodging/LodgingAliasForm.tsx',
      'frontend/src/components/admin/lodging/LodgingAreasDrawer.tsx',
      'frontend/src/components/admin/lodging/LodgingUnitForm.tsx',
      'frontend/src/components/admin/lodging/UnitAmenityFieldset.tsx',
      'frontend/src/components/admin/lodging/UnitCapacityFields.tsx',
      'frontend/src/components/admin/lodging/UnitIdentityFields.tsx',
      'frontend/src/components/admin/lodging/UnresolvedAliasQueue.tsx',
    ],
    ['field.group-name', 'field.weekend-inline'],
    'lodging admin field (the FIELD_INLINE look)',
  ],
  [
    'process',
    ['frontend/src/components/admin/ProcessRequestOptions.tsx'],
    ['field.feedback', 'field.geo-dialog'],
    'process-options field, focus ring /30',
  ],
  [
    'permissionNote',
    ['frontend/src/components/admin/users/PermissionsTab.tsx'],
    ['field.drawer', 'field.lodging'],
    'permission note textarea, primary border',
  ],
  [
    'drawer',
    ['frontend/src/components/admin/users/RoleDrawer.tsx'],
    ['field.permission-note', 'field.lodging'],
    'role drawer field',
  ],
  [
    'lodgeIcon',
    ['frontend/src/components/CreateRequestModal.tsx'],
    ['field.lodge-area', 'field.jump'],
    '.input-lodge with room for a leading glyph',
  ],
  [
    'lodgeArea',
    ['frontend/src/components/CreateRequestModal.tsx'],
    ['field.lodge-icon', 'field.trace-area'],
    '.input-lodge textarea',
  ],
  [
    'targetSearch',
    ['frontend/src/components/EditableRequestTarget.tsx'],
    ['field.jump', 'field.geo-dialog-search'],
    'request-target search, glyph at left',
  ],
  [
    'feedback',
    ['frontend/src/components/FeedbackModal.tsx'],
    ['field.process', 'field.geo-dialog'],
    'feedback modal field',
  ],
  [
    'file',
    ['frontend/src/components/FeedbackModal.tsx'],
    ['field.feedback', 'field.process'],
    'native file input with styled button',
  ],
  [
    'graphSearch',
    ['frontend/src/components/graph/filter/GraphFilterTree.tsx'],
    ['field.target-search', 'field.jump'],
    'graph filter search',
  ],
  [
    'groupName',
    [
      'frontend/src/components/LockGroupActionBar.tsx',
      'frontend/src/components/LockGroupPanel.tsx',
      'frontend/src/components/weekend/FriendGroupActionBar.tsx',
      'frontend/src/components/weekend/WeekendFriendGroups.tsx',
    ],
    ['field.lodging', 'field.weekend-inline'],
    'friend and lock group name field',
  ],
  [
    'scenario',
    [
      'frontend/src/components/NewScenarioModal.tsx',
      'frontend/src/components/ScenarioEditModal.tsx',
    ],
    ['field.scenario-area', 'field.feedback'],
    'scenario modal field',
  ],
  [
    'notePlan',
    ['frontend/src/components/notes/SubjectNoteEditor.tsx'],
    ['field.note-saved', 'field.permission-note'],
    'plan note textarea (dashed yellow)',
  ],
  [
    'traceSearch',
    ['frontend/src/components/pipeline-debug/NewTraceModal.tsx'],
    ['field.trace-number', 'field.trace-area'],
    'trace modal search',
  ],
  [
    'traceArea',
    ['frontend/src/components/pipeline-debug/NewTraceModal.tsx'],
    ['field.trace-search', 'field.trace-number'],
    'trace modal textarea',
  ],
  [
    'traceNumber',
    ['frontend/src/components/pipeline-debug/NewTraceModal.tsx'],
    ['field.batch-number', 'field.trace-search'],
    'trace modal number',
  ],
  [
    'batchNumber',
    ['frontend/src/components/pipeline-debug/PipelineBatchList.tsx'],
    ['field.trace-number', 'field.trace-search'],
    'pipeline batch number',
  ],
  [
    'sweep',
    ['frontend/src/pages/summer/SolverDebugPage/SweepPanel.tsx'],
    ['field.sweep-wide', 'field.admin-cell'],
    'solver sweep small field',
  ],
  [
    'sweepWide',
    ['frontend/src/pages/summer/SolverDebugPage/SweepPanel.tsx'],
    ['field.sweep', 'field.group-name'],
    'solver sweep wide field',
  ],
  [
    'weekendInline',
    [
      'frontend/src/components/weekend/AssignFamilyModal.tsx',
      'frontend/src/components/weekend/WriteInCard.tsx',
    ],
    ['field.lodging', 'field.weekend-inline-normal'],
    'weekend inline field',
  ],
  [
    'reason',
    ['frontend/src/components/camperships/household/UseFormControls.tsx'],
    ['field.sandbox', 'field.feedback'],
    'household reason field',
  ],
  [
    'jump',
    ['frontend/src/components/camperships/shell/JumpBox.tsx'],
    ['field.target-search', 'field.geo-dialog-search'],
    'camperships jump box',
  ],
  [
    'splitUnderline',
    ['frontend/src/components/camperships/season/EditPlan.tsx'],
    ['field.sandbox', 'field.stepper'],
    'dashed-underline split amount',
  ],
  [
    'lodgingMono',
    ['frontend/src/components/admin/lodging/LodgingAliasForm.tsx'],
    ['field.lodging', 'field.drawer-mono'],
    'lodging look + font-mono',
  ],
  [
    'drawerMono',
    ['frontend/src/components/admin/users/RoleDrawer.tsx'],
    ['field.drawer', 'field.lodging-mono'],
    'drawer look, disabled mono',
  ],
  [
    'scenarioArea',
    [
      'frontend/src/components/NewScenarioModal.tsx',
      'frontend/src/components/ScenarioEditModal.tsx',
    ],
    ['field.scenario', 'field.feedback'],
    'scenario look + resize-none',
  ],
  [
    'noteSaved',
    ['frontend/src/components/notes/SubjectNoteEditor.tsx'],
    ['field.note-plan', 'field.permission-note'],
    'saved note textarea (yellow)',
  ],
  [
    'weekendInlineNormal',
    ['frontend/src/components/weekend/AssignFamilyModal.tsx'],
    ['field.weekend-inline', 'field.weekend-inline-flag'],
    'weekend inline + font-normal',
  ],
  [
    'weekendInlineFlag',
    ['frontend/src/components/weekend/WriteInCard.tsx'],
    ['field.weekend-inline', 'field.weekend-inline-normal'],
    'weekend inline + amber on aria-invalid',
  ],
  [
    'sandbox',
    ['frontend/src/components/camperships/season/scenarios/SandboxBox.tsx'],
    ['field.split-underline', 'field.reason'],
    'sandbox box, the whole face',
  ],
]

const MARKS: ReadonlyArray<readonly [FieldMark, readonly string[], readonly string[], string]> = [
  [
    'blocked',
    ['frontend/src/components/admin/lodging/LodgingAliasForm.tsx'],
    ['field.mark-invalid'],
    'state add-on: blocked alias',
  ],
  [
    'invalid',
    [
      'frontend/src/components/admin/lodging/UnresolvedAliasQueue.tsx',
      'frontend/src/components/camperships/season/scenarios/SandboxBox.tsx',
    ],
    ['field.mark-blocked'],
    'state add-on: invalid value',
  ],
  [
    'changed',
    ['frontend/src/components/camperships/season/scenarios/SandboxBox.tsx'],
    ['field.mark-invalid'],
    'state add-on: changed amber',
  ],
  [
    'readOnly',
    ['frontend/src/components/camperships/season/EditPlan.tsx'],
    ['field.sandbox'],
    'state add-on: read-only wash',
  ],
]

const ADM = `${C}admin/`
const CAPTIONS: ReadonlyArray<
  readonly [CaptionLook, readonly string[], readonly string[], string]
> = [
  [
    'stack',
    [`${ADM}geo/ResolveDialog.tsx`, `${C}FeedbackModal.tsx`],
    ['editor.caption-stack-plain'],
    'block caption, foreground ink (resolve dialog, feedback)',
  ],
  [
    'stackPlain',
    [
      `${C}LockGroupPanel.tsx`,
      `${C}MergeRequestsModal.tsx`,
      `${C}NewScenarioModal.tsx`,
      `${C}ScenarioEditModal.tsx`,
      `${ADM}ProcessRequestOptions.tsx`,
    ],
    ['editor.caption-stack'],
    'block caption, no ink class (inherits)',
  ],
  [
    'stackBold',
    [`${C}CreateRequestModal.tsx`],
    ['editor.caption-stack-plain'],
    'block caption, semibold (create request)',
  ],
  [
    'stackXs',
    [`${C}SplitRequestModal.tsx`],
    ['editor.caption-compact'],
    'block caption, xs (split request)',
  ],
  [
    'stackIcon',
    [`${C}FeedbackModal.tsx`],
    ['editor.caption-stack'],
    'caption with a leading icon (feedback)',
  ],
  [
    'inline',
    [
      `${ADM}RegistrationDatesConfig.tsx`,
      `${ADM}SessionConfigTable.tsx`,
      `${C}pipeline-debug/NewTraceModal.tsx`,
    ],
    ['editor.caption-compact'],
    'inline caption, sm medium',
  ],
  [
    'compact',
    [`${ADM}users/RoleDrawer.tsx`],
    ['editor.caption-inline', 'editor.caption-muted'],
    'xs medium caption (role drawer)',
  ],
  [
    'muted',
    [
      `${C}pipeline-debug/PipelineBatchList.tsx`,
      `${PG}metrics/trends/VelocityPage.tsx`,
      `${PG}metrics/trends/CancellationVelocityPage.tsx`,
    ],
    ['editor.caption-lodging', 'editor.caption-compact'],
    'xs muted caption (pipeline batches, velocity)',
  ],
  [
    'upper',
    [`${PG}summer/SolverDebugPage/SweepPanel.tsx`],
    ['editor.caption-muted'],
    'uppercase tracked caption (solver sweep)',
  ],
  [
    'column',
    [`${C}weekend/AssignFamilyModal.tsx`],
    ['editor.caption-compact'],
    'caption that stacks its field in a column',
  ],
  [
    'lodging',
    [`${ADM}lodging/lodgingStyles.ts`],
    ['editor.caption-muted'],
    'muted block caption, the lodging forms LABEL',
  ],
  [
    'reason',
    [`${CAMP}household/UseFormControls.tsx`],
    ['editor.caption-set'],
    'inline reason caption (household forms)',
  ],
  [
    'set',
    [`${CAMP}season/scenarios/SandboxTierCard.tsx`],
    ['editor.caption-reason'],
    'inline set caption (sandbox tiers)',
  ],
  [
    'kv',
    [`${CAMP}season/scenarios/SandboxIncomeCard.tsx`],
    ['editor.caption-set'],
    'key-value row caption with its rule (sandbox income)',
  ],
]

export const entries: KitEntry[] = [
  ...BOXES.map(([look, origin, nearest, note]) =>
    make(
      'checkbox',
      `checkbox.${kebab(look)}`,
      'Checkbox',
      look,
      [...origin],
      [...nearest],
      note,
      () => (
        <label>
          <Checkbox look={look} defaultChecked /> Show empty rooms
        </label>
      )
    )
  ),
  ...RADIOS.map(([look, origin, nearest, note]) =>
    make(
      'checkbox',
      `checkbox.radio-${kebab(look)}`,
      'Radio',
      look,
      [...origin],
      [...nearest],
      note,
      () => (
        <label>
          <Radio look={look} name="forms-specimen" defaultChecked /> Oak Valley
        </label>
      )
    )
  ),
  make(
    'checkbox',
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
    'checkbox',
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
    'checkbox',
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
    'checkbox',
    'checkbox.tick-mark',
    'TickMark',
    undefined,
    [`${CAMP}household/DecisionPanel.tsx`],
    ['checkbox.tick'],
    'read-only, no input',
    () => <TickMark on label="Called family" aside="Jun 15" testId="forms-tick-mark" />
  ),
  make(
    'checkbox',
    'checkbox.toggle',
    'Toggle',
    undefined,
    [`${C}admin/ConfigInputs.tsx`],
    [],
    'the only switch in the app',
    () => <Toggle checked onToggle={noop} />
  ),

  ...FIELDS.map(([look, origin, nearest, note]) =>
    make(
      'field',
      `field.${kebab(look)}`,
      'KIT_FIELD_LOOKS',
      look,
      [...origin],
      [...nearest],
      note,
      fieldSpecimen(look)
    )
  ),
  ...MARKS.map(([mark, origin, nearest, note]) =>
    make(
      'field',
      `field.mark-${kebab(mark)}`,
      'KIT_FIELD_MARKS',
      mark,
      [...origin],
      [...nearest],
      note,
      fieldSpecimen('lodging', mark)
    )
  ),
  make(
    'field',
    'field.range',
    'RangeField',
    undefined,
    [`${C}admin/ConfigInputs.tsx`],
    [],
    'slider + readout',
    () => (
      <RangeField
        value={42}
        min={0}
        max={100}
        step={1}
        readout="42"
        onInput={noop}
        onCommit={noop}
      />
    )
  ),

  ...CAPTIONS.map(([look, origin, nearest, note]) =>
    make(
      'editor',
      `editor.caption-${kebab(look)}`,
      'KIT_CAPTION_LOOKS',
      look,
      [...origin],
      [...nearest],
      note,
      () => createElement('label', { className: KIT_CAPTION_LOOKS[look] }, 'Session name')
    )
  ),
  make(
    'editor',
    'editor.section',
    'KIT_FORM_SECTION',
    undefined,
    [`${ADM}lodging/UnitMapPositionField.tsx`, `${ADM}lodging/JotformFormCard.tsx`],
    ['editor.caption-upper'],
    'form section heading; first: ties the margin to the rule',
    () => createElement('h3', { className: KIT_FORM_SECTION }, 'Map position')
  ),
]

export const captured: readonly KitFamily[] = ['checkbox', 'field']
