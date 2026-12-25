import { createElement } from 'react'
import { Search } from 'lucide-react'
import { Checkbox, ColorSwatchRadio, Radio, type CheckboxLook, type RadioLook } from '../Checkbox'
import { KIT_CAPTION_LOOKS, KIT_FORM_SECTION, type CaptionLook } from '../captionLooks'
import { KIT_FIELD_LOOKS, KIT_FIELD_MARKS, type FieldLook, type FieldMark } from '../fieldLooks'
import { RangeField } from '../RangeField'
import { TickCheck, TickMark } from '../Tick'
import { Toggle } from '../Toggle'
import {
  KIT_FIELD,
  KIT_FIELD_AREA,
  KIT_FIELD_GLYPH,
  KIT_FIELD_LABEL,
  KIT_FIELD_SEARCH,
} from '../tokens'
import type { KitFamily } from './families'
import type { KitEntry } from './types'

// Forms families (C1). Checkbox family first (09a); field and editor follow in 09b and 09c.
// Every entry is provisional but the one field and its label (#3799). Specimens pass no className and use fictional words.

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
        `${C}admin/season/CopyPanel.tsx`,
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
    ['frontend/src/kit/SwapDialog.tsx', `${CAMP}money/PlaceEditor.tsx`],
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

const TEXTAREAS: ReadonlySet<FieldLook> = new Set(['notePlan', 'noteSaved'])

// A token specimen is built through createElement with the kit constant and no literal classes.
function fieldSpecimen(look: FieldLook): KitEntry['specimen'] {
  return () =>
    createElement(TEXTAREAS.has(look) ? 'textarea' : 'input', {
      className: KIT_FIELD_LOOKS[look],
      ...(look === 'file' ? { type: 'file' } : { defaultValue: 'Riverside Elementary' }),
    })
}

/** The app's one field (owner 2026-12-23, #3799), with a state add-on or as a text area when asked. */
function kitField(face: string, tag: 'input' | 'textarea' = 'input'): KitEntry['specimen'] {
  return () => createElement(tag, { className: face, defaultValue: 'Riverside Elementary' })
}

function settled(
  family: KitFamily,
  id: string,
  exportName: string,
  nearest: string[],
  note: string,
  specimen: KitEntry['specimen']
): KitEntry {
  return {
    ...make(family, id, exportName, undefined, [], nearest, note, specimen),
    status: 'final',
  }
}

const FIELDS: ReadonlyArray<readonly [FieldLook, readonly string[], readonly string[], string]> = [
  [
    'bare',
    ['frontend/src/components/admin/lodging/AliasUnitPicker.tsx'],
    ['field.stepper', 'field.field'],
    'borderless input inside a picker frame',
  ],
  [
    'stepper',
    ['frontend/src/components/admin/lodging/BedInventoryEditor.tsx'],
    ['field.bare', 'field.field'],
    'bed-count stepper number, no spinner',
  ],
  [
    'file',
    ['frontend/src/components/FeedbackModal.tsx'],
    ['field.field'],
    'native file input with styled button',
  ],
  [
    'notePlan',
    ['frontend/src/components/notes/SubjectNoteEditor.tsx'],
    ['field.note-saved', 'field.area'],
    'plan note textarea (dashed yellow)',
  ],
  [
    'splitUnderline',
    ['frontend/src/components/camperships/season/EditPlan.tsx'],
    ['field.sandbox', 'field.stepper'],
    'dashed-underline split amount',
  ],
  [
    'noteSaved',
    ['frontend/src/components/notes/SubjectNoteEditor.tsx'],
    ['field.note-plan', 'field.area'],
    'saved note textarea (yellow)',
  ],
  [
    'sandbox',
    ['frontend/src/components/camperships/season/scenarios/SandboxBox.tsx'],
    ['field.split-underline', 'field.field'],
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
    'column',
    [`${C}weekend/AssignFamilyModal.tsx`],
    ['editor.label'],
    'caption that stacks its field in a column',
  ],
  [
    'kv',
    [`${CAMP}season/scenarios/SandboxIncomeCard.tsx`],
    ['editor.label'],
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

  settled(
    'field',
    'field.field',
    'KIT_FIELD',
    ['field.search', 'field.area'],
    'the one text or number field: 30px, 13.5px, card white',
    kitField(KIT_FIELD)
  ),
  settled(
    'field',
    'field.search',
    'KIT_FIELD_SEARCH',
    ['field.field'],
    'the field with a KIT_FIELD_GLYPH in front',
    () => (
      <span style={{ position: 'relative', display: 'inline-block' }}>
        {createElement(Search, { className: KIT_FIELD_GLYPH })}
        {createElement('input', { className: KIT_FIELD_SEARCH, defaultValue: 'Oak Valley' })}
      </span>
    )
  ),
  settled(
    'field',
    'field.area',
    'KIT_FIELD_AREA',
    ['field.field'],
    'the field over several lines',
    kitField(KIT_FIELD_AREA, 'textarea')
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
      kitField(`${KIT_FIELD} ${KIT_FIELD_MARKS[mark]}`)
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

  settled(
    'editor',
    'editor.label',
    'KIT_FIELD_LABEL',
    ['editor.caption-column'],
    "a field's label: 12.5px, dark and semibold",
    () => createElement('label', { className: KIT_FIELD_LABEL }, 'Session name')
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
    ['editor.label'],
    'form section heading; first: ties the margin to the rule',
    () => createElement('h3', { className: KIT_FORM_SECTION }, 'Map position')
  ),
]

export const captured: readonly KitFamily[] = ['checkbox', 'field', 'editor']
