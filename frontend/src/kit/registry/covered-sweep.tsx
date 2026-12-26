import { createElement } from 'react'

import { BUTTON_LOOK, type ButtonLook } from '../buttonLooks'
import { CsvButton, type CsvLook } from '../CsvButton'
import {
  formatCampMoment,
  formatDateLook,
  formatDayRange,
  formatPrintStamp,
  type DateLook,
} from '../dateFormats'
import { formatCampDateTime, formatLongDate, formatShortDate } from '../dates'
import { DefRef, type DefRefLook } from '../DefinitionNotes'
import { KIT_OK_INK } from '../kitStyles'
import { formatWholeMoney } from '../money'
import { formatDollarsLocale, formatRoundDollars, formatSignedDollarsLocale } from '../moneyFormats'
import { TEXT_LOOK, type TextLook } from '../textLooks'
import {
  KIT_AMBER_NOTE,
  KIT_BTN,
  KIT_BTN2,
  KIT_BTN_DANGER,
  KIT_BTN_DANGER2,
  KIT_BTN_SM,
  KIT_GLYPH_BTN,
  KIT_GLYPH_BTN_DANGER,
  KIT_GLYPH_BTN_ON,
  KIT_GLYPH_BTN_ON_GREEN,
  KIT_LINK_SM,
  KIT_PHEAD,
  KIT_QUIET_LINK_SM,
  KIT_ROW_BTN,
  KIT_ROW_BTN_MAIN,
  KIT_SMALL,
} from '../tokens'
import type { KitFamily } from './families'
import { entries as seedEntries } from './seed'
import type { KitEntry } from './types'

// Registry file (kit capture 12a: button named vocabularies, csv, note; 12b: bespoke filled
// buttons, cut, type; 12c: date). Specimens are functions
// returning elements with fictional data and no class-name attribute: class constants go through
// createElement's props, as plans 08 and 10 do.

const noop = () => {}

/** A full repo path for a call site under frontend/src/components/. */
const c = (path: string) => `frontend/src/components/${path}`
const LODGING = (file: string) => c(`admin/lodging/${file}.tsx`)
const USERS = (file: string) => c(`admin/users/${file}.tsx`)
const HOUSEHOLD = (file: string) => c(`camperships/household/${file}.tsx`)
const AUDIT_TAB = c('admin/audit/AuditLogTab.tsx')
const POST_VALIDATION = c('PostValidationResultsModal.tsx')

const buttonSpecimen = (className: string) => () =>
  createElement('button', { className }, 'Save Changes')
const textSpecimen = (className: string) => () =>
  createElement('span', { className }, 'Emma Johnson')

/** Final entries for the existing kit tokens and helpers this plan names as `nearest` (plan 00 seeds components only). */
const FINAL_BASE: KitEntry[] = [
  {
    id: 'button.kit-btn',
    family: 'button',
    export: 'KIT_BTN',
    status: 'final',
    origin: [],
    nearest: ['button.kit-btn2'],
    note: 'the primary button: forest fill, 12.5/600, radius 8; 26px, 32px in a dialog',
    specimen: buttonSpecimen(KIT_BTN),
  },
  {
    id: 'button.kit-btn2',
    family: 'button',
    export: 'KIT_BTN2',
    status: 'final',
    origin: [],
    nearest: ['button.kit-btn'],
    note: 'the secondary button: card white with a border; 26px, 32px in a dialog',
    specimen: buttonSpecimen(KIT_BTN2),
  },
  {
    id: 'button.kit-btn-sm',
    family: 'button',
    export: 'KIT_BTN_SM',
    status: 'final',
    origin: [],
    nearest: ['button.kit-btn2'],
    note: "the household card's small outline button",
    specimen: buttonSpecimen(KIT_BTN_SM),
  },
  {
    id: 'button.kit-row-btn',
    family: 'button',
    export: 'KIT_ROW_BTN',
    status: 'final',
    origin: [],
    nearest: ['button.kit-btn2'],
    note: 'the 20px row button inside a grid cell (design language rule 20)',
    specimen: buttonSpecimen(KIT_ROW_BTN),
  },
  {
    id: 'button.kit-btn-danger',
    family: 'button',
    export: 'KIT_BTN_DANGER',
    status: 'final',
    origin: [],
    nearest: ['button.kit-btn'],
    note: 'the primary button that deletes, clears or turns down: red fill',
    specimen: buttonSpecimen(KIT_BTN_DANGER),
  },
  {
    id: 'button.kit-btn-danger2',
    family: 'button',
    export: 'KIT_BTN_DANGER2',
    status: 'final',
    origin: [],
    nearest: ['button.kit-btn2'],
    note: 'the white button with red words',
    specimen: buttonSpecimen(KIT_BTN_DANGER2),
  },
  {
    id: 'button.kit-row-btn-main',
    family: 'button',
    export: 'KIT_ROW_BTN_MAIN',
    status: 'final',
    origin: [],
    nearest: ['button.kit-row-btn'],
    note: 'the 20px row button, filled (rule 29)',
    specimen: buttonSpecimen(KIT_ROW_BTN_MAIN),
  },
  {
    id: 'button.kit-glyph-btn',
    family: 'button',
    export: 'KIT_GLYPH_BTN',
    status: 'final',
    origin: [],
    nearest: ['button.kit-btn2'],
    note: 'an icon with no words: a 26px square with no box',
    specimen: buttonSpecimen(KIT_GLYPH_BTN),
  },
  {
    id: 'button.kit-glyph-btn-on',
    family: 'button',
    export: 'KIT_GLYPH_BTN_ON',
    status: 'final',
    origin: [],
    nearest: ['button.kit-glyph-btn'],
    note: 'the icon button while what it turns on is on',
    specimen: buttonSpecimen(KIT_GLYPH_BTN_ON),
  },
  {
    id: 'button.kit-glyph-btn-danger',
    family: 'button',
    export: 'KIT_GLYPH_BTN_DANGER',
    status: 'final',
    origin: [],
    nearest: ['button.kit-glyph-btn'],
    note: 'the icon button that deletes, clears or turns down',
    specimen: buttonSpecimen(KIT_GLYPH_BTN_DANGER),
  },
  {
    id: 'button.kit-glyph-btn-on-green',
    family: 'button',
    export: 'KIT_GLYPH_BTN_ON_GREEN',
    status: 'final',
    origin: [],
    nearest: ['button.kit-glyph-btn'],
    note: 'the icon button on a green head',
    specimen: buttonSpecimen(KIT_GLYPH_BTN_ON_GREEN),
  },
  {
    id: 'button.kit-link-sm',
    family: 'button',
    export: 'KIT_LINK_SM',
    status: 'final',
    origin: [],
    nearest: ['button.kit-quiet-link-sm'],
    note: 'words that act or open: green, underlined on hover',
    specimen: buttonSpecimen(KIT_LINK_SM),
  },
  {
    id: 'button.kit-quiet-link-sm',
    family: 'button',
    export: 'KIT_QUIET_LINK_SM',
    status: 'final',
    origin: [],
    nearest: ['button.kit-link-sm'],
    note: 'the same in grey, for a small action',
    specimen: buttonSpecimen(KIT_QUIET_LINK_SM),
  },
  {
    id: 'type.kit-ok-ink',
    family: 'type',
    export: 'KIT_OK_INK',
    status: 'final',
    origin: [],
    nearest: ['type.kit-amber-note'],
    note: 'the forest ink for a good outcome, paired for dark',
    specimen: textSpecimen(KIT_OK_INK),
  },
  {
    id: 'type.kit-amber-note',
    family: 'type',
    export: 'KIT_AMBER_NOTE',
    status: 'final',
    origin: [],
    nearest: ['type.kit-ok-ink'],
    note: 'the amber note line under a figure or field',
    specimen: textSpecimen(KIT_AMBER_NOTE),
  },
  {
    id: 'type.kit-phead',
    family: 'type',
    export: 'KIT_PHEAD',
    status: 'final',
    origin: [],
    nearest: ['type.kit-small'],
    note: "a panel section's small heading",
    specimen: textSpecimen(KIT_PHEAD),
  },
  {
    id: 'type.kit-small',
    family: 'type',
    export: 'KIT_SMALL',
    status: 'final',
    origin: [],
    nearest: ['type.kit-phead'],
    note: 'meta text at 12/16, muted',
    specimen: textSpecimen(KIT_SMALL),
  },
  {
    id: 'type.whole-money',
    family: 'type',
    export: 'formatWholeMoney',
    status: 'final',
    origin: [],
    nearest: ['type.money'],
    note: 'whole dollars with grouping, en-US',
    specimen: () => <span>{formatWholeMoney(1250)}</span>,
  },
  {
    id: 'date.short-date',
    family: 'date',
    export: 'formatShortDate',
    status: 'final',
    origin: [],
    nearest: ['date.long-date'],
    note: 'a calendar day as "Apr 1", read from its day part',
    specimen: () => <span>{formatShortDate('2026-07-04')}</span>,
  },
  {
    id: 'date.long-date',
    family: 'date',
    export: 'formatLongDate',
    status: 'final',
    origin: [],
    nearest: ['date.short-date'],
    note: 'a calendar day with its year, "Apr 1, 2027"',
    specimen: () => <span>{formatLongDate('2026-07-04')}</span>,
  },
  {
    id: 'date.camp-date-time',
    family: 'date',
    export: 'formatCampDateTime',
    status: 'final',
    origin: [],
    nearest: ['date.short-date'],
    note: 'a stored time on camp time, 24-hour, "Apr 9 16:05"',
    specimen: () => <span>{formatCampDateTime('2026-07-04T19:00:00Z')}</span>,
  },
]

/** The id of the entry with that export and no variant, in `seedEntries` or `FINAL_BASE`; throws if absent. */
function finalId(exportName: string): string {
  const found = [...seedEntries, ...FINAL_BASE].find(
    (e) => e.export === exportName && e.variant === undefined
  )
  if (found === undefined) throw new Error(`no final registry entry exports ${exportName}`)
  return found.id
}

/** `lodgePrimaryRoundedIcon` → `lodge-primary-rounded-icon`. */
const kebab = (key: string) => key.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase()
const buttonId = (key: ButtonLook) => `button.${kebab(key)}`

/** The other half of a pair. */
const SIBLING: Partial<Record<ButtonLook, ButtonLook>> = {
  hubActive: 'hubIdle',
  hubIdle: 'hubActive',
  smallNoteFull: 'smallNoteCut',
  smallNoteCut: 'smallNoteFull',
  primaryLinkSm: 'primaryLinkXxsRolesMatrix',
  primaryLinkXxsRolesMatrix: 'primaryLinkSm',
}

/** The kit part closest to a look: a filled face, an icon, or words you click. */
const NEAREST_KIND: ReadonlyArray<
  readonly [finals: readonly string[], keys: readonly ButtonLook[]]
> = [
  [
    ['KIT_BTN'],
    [
      'graphZoom',
      'graphZoomSmHidden',
      'solidTextSm',
      'onHeroWhite',
      'mutedSoftSm',
      'mutedSoftUnitAreaGroup',
    ],
  ],
  [['KIT_GLYPH_BTN'], ['plainIconXxs', 'foldRowIconXs', 'amberIconXxs']],
  [
    ['KIT_LINK_SM', 'KIT_QUIET_LINK_SM'],
    [
      'foldHeadBaseline',
      'labelFold',
      'groupHeadingFold',
      'pointer',
      'smallNoteFull',
      'smallNoteCut',
      'amberGlyph',
      'reportTitleFold',
      'labelLink',
      'pointerBlock',
      'inkLinkSm',
      'primaryLinkXsCancellationVelocity',
      'plainTextXs',
      'stoneNameRed',
      'detailsFoldRow',
      'nameLinkCut',
      'dottedNameLink',
      'inkLink',
      'holdersCount',
      'primaryLinkRolesMatrix',
      'primaryLinkSm',
      'primaryLinkXxsRolesMatrix',
      'inkSemibold',
      'inkTextParseAnalysisGrouped',
      'foldRowXs',
    ],
  ],
  [
    ['KIT_BTN'],
    [
      'lodgePrimary',
      'lodgePrimaryNav',
      'lodgeSplitMain',
      'lodgeSplitCaret',
      'lodgeAccentIcon',
      'loginHero',
      'hubActive',
      'hubIdle',
    ],
  ],
  [
    ['KIT_BTN2'],
    [
      'lodgeSecondary',
      'lodgeSecondaryNav',
      'lodgeSecondaryIcon',
      'lodgeSecondaryIconMuted',
      'lodgeSecondaryIconDim',
      'lodgeGhostSm',
    ],
  ],
  [['KIT_GLYPH_BTN'], ['lodgeGhostIcon', 'lodgeGhostIconMuted']],
]

function buttonNearest(key: ButtonLook): string[] {
  const sibling = SIBLING[key]
  const finals = NEAREST_KIND.find(([, keys]) => keys.includes(key))?.[0] ?? []
  return [
    ...(sibling === undefined ? [] : [buttonId(sibling)]),
    ...finals.map((name) => finalId(name)),
  ]
}

const BUTTON_META: Record<ButtonLook, { origin: string[]; note: string }> = {
  lodgePrimary: {
    origin: [c('admin/SyncTab.tsx')],
    note: 'the bare global btn-primary',
  },
  lodgePrimaryNav: {
    origin: [
      'frontend/src/layouts/AppLayout.tsx',
      c('weekend/RefreshHousingButton.tsx'),
      c('weekend/RefreshJotformButton.tsx'),
    ],
    note: 'btn-primary in the nav bar, icon-only below sm',
  },
  lodgeSplitMain: {
    origin: [c('OptimizeBunksButton.tsx')],
    note: "the split button's left half: btn-primary, square right edge",
  },
  lodgeSplitCaret: {
    origin: [c('OptimizeBunksButton.tsx')],
    note: "the split button's caret: btn-primary, square left edge",
  },
  lodgeSecondary: {
    origin: [c('admin/SyncTab.tsx')],
    note: 'the bare global btn-secondary',
  },
  lodgeSecondaryNav: {
    origin: [c('BunkRequestsUpload.tsx')],
    note: 'btn-secondary in the nav bar, icon-only below sm',
  },
  lodgeSecondaryIcon: {
    origin: [
      c('session/SessionHeader.tsx'),
      c('weekend/PushWriteInsEntry.tsx'),
      c('weekend/ScenarioCompareEntry.tsx'),
    ],
    note: 'btn-secondary with an icon at px-3 py-2 text-sm',
  },
  lodgeSecondaryIconMuted: {
    origin: [c('weekend/PushWriteInsEntry.tsx')],
    note: 'the secondary icon button in muted ink (nothing to push)',
  },
  lodgeSecondaryIconDim: {
    origin: [c('ValidateBunkingButton.tsx')],
    note: 'btn-secondary with an icon that dims when disabled',
  },
  lodgeGhostSm: { origin: [c('admin/SyncTab.tsx')], note: 'btn-ghost at text-sm' },
  lodgeGhostIcon: {
    origin: ['frontend/src/kit/LegendGuide.tsx'],
    note: "btn-ghost at p-2: a board header's guide button, Summer's and Weekend's",
  },
  lodgeGhostIconMuted: {
    origin: [c('session/SessionHeader.tsx'), c('weekend/WeekendScenarioPicker.tsx')],
    note: 'btn-ghost icon at p-1.5 in muted ink',
  },
  lodgeAccentIcon: {
    origin: [c('PreValidateRequestsButton.tsx')],
    note: 'the global btn-accent with an icon, wider gap from sm',
  },
  loginHero: {
    origin: ['frontend/src/pages/LoginPage.tsx'],
    note: "the login page's large primary fill that lifts on hover",
  },
  hubActive: {
    origin: [c('LockGroupsHub.tsx')],
    note: "the lock groups hub's trigger once there are groups: primary fill",
  },
  hubIdle: {
    origin: [c('LockGroupsHub.tsx')],
    note: "the lock groups hub's trigger with no groups: muted glass",
  },
  foldHeadBaseline: {
    origin: [c('camperships/money/FundersTab.tsx')],
    note: 'a fold head laid out on the baseline, no padding',
  },
  labelFold: {
    origin: [c('camperships/money/LedgerTab.tsx')],
    note: 'a row label as a fold button that underlines on hover',
  },
  groupHeadingFold: {
    origin: [c('camperships/money/ToPlaceParts.tsx')],
    note: 'a group heading drawn as a fold button',
  },
  pointer: {
    origin: [c('camperships/season/RoundsTable.tsx'), c('metrics/DrillDownModal.tsx')],
    note: 'nothing but the pointer cursor',
  },
  smallNoteFull: {
    origin: [c('camperships/season/rules/SectionCard.tsx')],
    note: 'small muted note that wraps, as a toggle',
  },
  smallNoteCut: {
    origin: [c('camperships/season/rules/SectionCard.tsx')],
    note: 'small muted note cut to one line, as a toggle',
  },
  amberGlyph: {
    origin: [c('camperships/season/rules/TierGridCard.tsx')],
    note: 'amber warning glyph as a pointer button',
  },
  reportTitleFold: {
    origin: [c('camperships/season/scenarios/SpendTable.tsx')],
    note: 'a report title as a fold button',
  },
  labelLink: {
    origin: [c('metrics/ChartSideTable.tsx')],
    note: 'left-aligned label that underlines on hover',
  },
  pointerBlock: {
    origin: [c('metrics/geo/GeoDetailList.tsx')],
    note: 'block left-aligned pointer button',
  },
  inkLinkSm: {
    origin: [c('weekend/WriteInCard.tsx')],
    note: 'ink link in a card, semibold, left aligned',
  },
  primaryLinkXsCancellationVelocity: {
    origin: [
      'frontend/src/components/velocity/WeeklyDeltaTable.tsx',
      'frontend/src/pages/metrics/trends/CancellationVelocityPage.tsx',
      'frontend/src/pages/metrics/trends/VelocityPage.tsx',
    ],
    note: 'primary xs underlined link: velocity pages',
  },
  graphZoom: {
    origin: [c('BunkSocialGraphModal.tsx')],
    note: 'filled face drawn in Summer (BunkSocialGraphModal)',
  },
  graphZoomSmHidden: {
    origin: [c('BunkSocialGraphModal.tsx')],
    note: 'filled face drawn in Summer (BunkSocialGraphModal)',
  },
  plainIconXxs: {
    origin: [c('CsvPipelineIndicator.tsx')],
    note: 'icon face drawn in Summer (CsvPipelineIndicator)',
  },
  plainTextXs: {
    origin: [c('CsvPipelineIndicator.tsx')],
    note: 'text or link face drawn in Summer (CsvPipelineIndicator)',
  },
  solidTextSm: {
    origin: [c('LockGroupActionBar.tsx')],
    note: 'filled face drawn in Summer (LockGroupActionBar)',
  },
  foldRowIconXs: {
    origin: [c('LockGroupPanel.tsx')],
    note: 'icon face drawn in Summer (LockGroupPanel)',
  },
  stoneNameRed: {
    origin: [c('PostValidationResultsModal.tsx')],
    note: 'text or link face drawn in Summer (PostValidationResultsModal)',
  },
  detailsFoldRow: {
    origin: [c('PostValidationResultsModal.tsx'), c('PreValidationResultsModal.tsx')],
    note: 'text or link face drawn in Summer (PostValidationResultsModal and 1 more)',
  },
  nameLinkCut: {
    origin: [c('RequestRowDesktop.tsx')],
    note: 'text or link face drawn in Summer (RequestRowDesktop)',
  },
  onHeroWhite: {
    origin: [c('camper/HeroHeader.tsx')],
    note: 'filled face drawn in Summer (HeroHeader)',
  },
  dottedNameLink: {
    origin: [c('impossibility/CamperNameButton.tsx')],
    note: 'text or link face drawn in Summer (CamperNameButton)',
  },
  amberIconXxs: {
    origin: [c('admin/SyncTab.tsx')],
    note: 'icon face drawn in admin (SyncTab)',
  },
  mutedSoftSm: {
    origin: [c('admin/SyncTab.tsx')],
    note: 'filled face drawn in admin (SyncTab)',
  },
  inkLink: {
    origin: [c('admin/lodging/SessionAttributionRow.tsx')],
    note: 'text or link face drawn in admin (SessionAttributionRow)',
  },
  mutedSoftUnitAreaGroup: {
    origin: [c('admin/lodging/UnitAreaGroup.tsx')],
    note: 'filled face drawn in admin (UnitAreaGroup)',
  },
  holdersCount: {
    origin: [c('admin/users/PermissionsTab.tsx')],
    note: 'text or link face drawn in admin (PermissionsTab; was file-local HOLDERS_COUNT)',
  },
  primaryLinkRolesMatrix: {
    origin: [c('admin/users/RolesMatrix.tsx')],
    note: 'text or link face drawn in admin (RolesMatrix)',
  },
  primaryLinkSm: {
    origin: [c('admin/users/RolesMatrix.tsx')],
    note: 'text or link face drawn in admin (RolesMatrix)',
  },
  primaryLinkXxsRolesMatrix: {
    origin: [c('admin/users/RolesMatrix.tsx')],
    note: 'text or link face drawn in admin (RolesMatrix)',
  },
  inkSemibold: {
    origin: [c('admin/users/UsersTable.tsx')],
    note: 'text or link face drawn in admin (UsersTable)',
  },
  inkTextParseAnalysisGrouped: {
    origin: [c('debug/ParseAnalysisGroupedList.tsx')],
    note: 'text or link face drawn in debug tool (ParseAnalysisGroupedList)',
  },
  foldRowXs: {
    origin: [c('pipeline-debug/sidebar/StageNav.tsx')],
    note: 'text or link face drawn in debug tool (StageNav)',
  },
}

const buttonEntries: KitEntry[] = (Object.keys(BUTTON_META) as ButtonLook[]).map((key) => ({
  id: buttonId(key),
  family: 'button',
  export: 'BUTTON_LOOK',
  variant: key,
  status: 'provisional',
  origin: BUTTON_META[key].origin,
  nearest: buttonNearest(key),
  note: BUTTON_META[key].note,
  specimen: buttonSpecimen(BUTTON_LOOK[key]),
}))

const CSV_META: Record<Exclude<CsvLook, 'kit'>, { id: string; origin: string[]; note: string }> = {
  ghostIcon: {
    id: 'csv.ghost-icon',
    origin: [c('BunkCard.tsx')],
    note: "the icon button with no words: the cabin card's alone",
  },
}

const csvEntries: KitEntry[] = (Object.keys(CSV_META) as Array<Exclude<CsvLook, 'kit'>>).map(
  (look) => ({
    id: CSV_META[look].id,
    family: 'csv',
    export: 'CsvButton',
    variant: look,
    status: 'final',
    origin: CSV_META[look].origin,
    nearest: [finalId('CsvButton'), finalId('KIT_GLYPH_BTN')],
    note: CSV_META[look].note,
    specimen: () => (
      <CsvButton look={look} onDownload={noop} title="Export to CSV" label="Download Postings" />
    ),
  })
)

const NOTE_META: Record<
  Exclude<DefRefLook, 'kit'>,
  { id: string; origin: string[]; note: string }
> = {
  em80: {
    id: 'note.em80',
    origin: [c('metrics/genderIdentityNotes.tsx'), c('metrics/DrillDownModal.tsx')],
    note: 'a plain sup at 0.8em',
  },
  chartTitle: {
    id: 'note.chart-title',
    origin: ['frontend/src/kit/charts/VerticalStackedBarChart.tsx'],
    note: "a chart title's mark at 0.6em, aria-hidden",
  },
  onForestBand: {
    id: 'note.on-forest-band',
    origin: [HOUSEHOLD('HouseholdTotals')],
    note: 'a 9px bold forest-200 mark on the forest totals band',
  },
}

const noteEntries: KitEntry[] = (Object.keys(NOTE_META) as Array<Exclude<DefRefLook, 'kit'>>).map(
  (look) => ({
    id: NOTE_META[look].id,
    family: 'note',
    export: 'DefRef',
    variant: look,
    status: 'provisional',
    origin: NOTE_META[look].origin,
    nearest: [finalId('DefRef')],
    note: NOTE_META[look].note,
    specimen: () =>
      look === 'onForestBand' ? (
        <span style={{ background: 'var(--color-forest-800)' }}>
          Campers
          <DefRef n={2} look={look} />
        </span>
      ) : (
        <span>
          Campers
          <DefRef n={2} look={look} />
        </span>
      ),
  })
)

const AMBER_NOTE_ORIGIN = [
  LODGING('JotformQueue'),
  LODGING('JotformFormCard'),
  c('camperships/editor/RequestEditor.tsx'),
  HOUSEHOLD('HouseholdSections'),
  c('camperships/money/BulkPlaceDialog.tsx'),
  c('camperships/requests/BulkConfirmDialog.tsx'),
  c('camperships/requests/RequestsGrid.tsx'),
  c('camperships/season/rules/RulesSectionEditor.tsx'),
  c('camperships/season/rules/RulesTab.tsx'),
  'frontend/src/pages/camperships/AidHouseholdPage.tsx',
]

const TEXT_META: Record<
  TextLook,
  { family: 'type' | 'cut'; origin: string[]; nearest: () => string[]; note: string }
> = {
  amberNote: {
    family: 'type',
    origin: AMBER_NOTE_ORIGIN,
    nearest: () => [finalId('KIT_AMBER_NOTE')],
    note: 'the lodging amber note at text-xs (was lodgingStyles AMBER_NOTE)',
  },
  groupHeading: {
    family: 'type',
    origin: [LODGING('AliasUnitPicker'), LODGING('UnitAreaGroup'), LODGING('JotformQueue')],
    nearest: () => [finalId('KIT_PHEAD')],
    note: "lodging admin's uppercase group heading (was lodgingStyles GROUP_HEADING)",
  },
  okText: {
    family: 'type',
    origin: [USERS('CanDo'), USERS('UserDrawer'), USERS('RoleDrawer')],
    nearest: () => [finalId('KIT_OK_INK')],
    note: "the users page's emerald yes ink (was users/styles OK_TEXT)",
  },
  warnText: {
    family: 'type',
    origin: [USERS('CanDo'), USERS('UserDrawer'), USERS('RoleDrawer')],
    nearest: () => [finalId('KIT_OK_INK')],
    note: "the users page's rose no ink (was users/styles WARN_TEXT)",
  },
  drawerSectionHead: {
    family: 'type',
    origin: [USERS('UserDrawer'), USERS('RoleDrawer')],
    nearest: () => [finalId('KIT_PHEAD')],
    note: "the users drawers' 11px uppercase section head (was users/styles SECTION_HEAD)",
  },
  sectionCount: {
    family: 'type',
    origin: [USERS('UserDrawer'), USERS('RoleDrawer')],
    nearest: () => ['type.drawer-section-head', finalId('KIT_PHEAD')],
    note: 'the count beside a users drawer section head (was users/styles SECTION_COUNT)',
  },
  monoNote: {
    family: 'type',
    origin: [AUDIT_TAB],
    nearest: () => [finalId('KIT_SMALL')],
    note: "the audit log's muted mono note (was auditStyles MONO_NOTE)",
  },
  oldValue: {
    family: 'type',
    origin: [AUDIT_TAB],
    nearest: () => ['type.new-value'],
    note: "the audit log's red before-value mark, composed into the before block (was auditStyles OLD_VALUE)",
  },
  newValue: {
    family: 'type',
    origin: [AUDIT_TAB],
    nearest: () => ['type.old-value'],
    note: "the audit log's emerald after-value mark, composed into the after block (was auditStyles NEW_VALUE)",
  },
  oldValueBlock: {
    family: 'type',
    origin: [AUDIT_TAB],
    nearest: () => ['type.old-value', 'type.new-value-block'],
    note: "the audit log's full before value: a scrolling mono block (was auditStyles OLD_VALUE_BLOCK)",
  },
  newValueBlock: {
    family: 'type',
    origin: [AUDIT_TAB],
    nearest: () => ['type.new-value', 'type.old-value-block'],
    note: "the audit log's full after value: a scrolling mono block (was auditStyles NEW_VALUE_BLOCK)",
  },
  valueWrap: {
    family: 'cut',
    origin: [AUDIT_TAB],
    nearest: () => [finalId('Cut')],
    note: 'a value that wraps anywhere instead of cutting (was auditStyles VALUE_WRAP)',
  },
  valueClamp: {
    family: 'cut',
    origin: [AUDIT_TAB],
    nearest: () => ['cut.value-wrap', finalId('Cut')],
    note: 'a value clamped to three lines (was auditStyles VALUE_CLAMP)',
  },
}

const textEntries: KitEntry[] = (Object.keys(TEXT_META) as TextLook[]).map((key) => ({
  id: `${TEXT_META[key].family}.${kebab(key)}`,
  family: TEXT_META[key].family,
  export: 'TEXT_LOOK',
  variant: key,
  status: 'provisional',
  origin: TEXT_META[key].origin,
  nearest: TEXT_META[key].nearest(),
  note: TEXT_META[key].note,
  specimen: textSpecimen(TEXT_LOOK[key]),
}))

const FORECAST_PAGE = 'frontend/src/pages/metrics/registration/ForecastSessionTable.tsx'
const TODAY = (file: string) => c(`camperships/today/${file}`)

const moneyEntries: KitEntry[] = [
  {
    id: 'type.dollars-locale',
    family: 'type',
    export: 'formatDollarsLocale',
    status: 'provisional',
    origin: [FORECAST_PAGE],
    nearest: [finalId('formatWholeMoney')],
    note: "the forecast's whole dollars in the browser locale, --- for none (was fmtCurrency)",
    specimen: () => <span>{formatDollarsLocale(1250)}</span>,
  },
  {
    id: 'type.signed-dollars-locale',
    family: 'type',
    export: 'formatSignedDollarsLocale',
    status: 'provisional',
    origin: [FORECAST_PAGE],
    nearest: [finalId('formatWholeMoney')],
    note: "the forecast's signed dollar change, the kit minus (was fmtSignedCurrency)",
    specimen: () => <span>{formatSignedDollarsLocale(-1250)}</span>,
  },
  {
    id: 'type.round-dollars',
    family: 'type',
    export: 'formatRoundDollars',
    status: 'provisional',
    origin: [
      TODAY('todayModel.ts'),
      TODAY('TodayHeroes.tsx'),
      'frontend/src/pages/camperships/AidTodayPage.tsx',
    ],
    nearest: [finalId('formatWholeMoney')],
    note: "Today's rounded whole dollars, en-US (was todayModel money)",
    specimen: () => <span>{formatRoundDollars(1250)}</span>,
  },
]

const s = (path: string) => `frontend/src/${path}`
const AUDIT_SENTENCES = c('admin/audit/auditSentences.ts')

const DATE_META: Record<DateLook, { origin: string[]; note: string }> = {
  usMonthDayYearTime: {
    origin: [
      c('ScenarioManagementModal.tsx'),
      c('camper/ParsedRequestsPanel.tsx'),
      POST_VALIDATION,
      c('debug/PromptEditorTab.tsx'),
      c('session/SessionUploadChangesModal.tsx'),
    ],
    note: 'en-US "Jul 4, 2026, 4:05 PM"',
  },
  usMonthDayTime: {
    origin: [
      s('utils/formatTimestamp.ts'),
      s('pages/summer/SolverDebugPage/runTitle.ts'),
      c('pipeline-debug/PipelineRunSelector.tsx'),
      c('admin/SheetsTab.tsx'),
      c('admin/SyncTab.tsx'),
      s('layouts/AppLayout.tsx'),
      // The Check Bunking PDF prints 12-hour times (owner, 2026-12-23).
      c('PdfExport/BunkPlanReport.tsx'),
      c('PdfExport/cabinRosters.ts'),
      c('admin/lodging/SessionAttributionRow.tsx'),
    ],
    note: 'en-US "Jul 4, 4:05 PM" (formatTimestamp swaps in " at ")',
  },
  usMonthDayYear: {
    origin: [
      c('weekend/PrintableLodgingBoard.tsx'),
      c('RequestReviewPanel.tsx'),
      c('SplitRequestModal.tsx'),
      s('utils/rawDataDates.ts'),
      USERS('UsersTable'),
      USERS('UserDrawer'),
    ],
    note: 'en-US "Jul 4, 2026"',
  },
  usMonthDay: {
    origin: [
      s('pages/metrics/trends/VelocityPage.tsx'),
      s('pages/metrics/trends/CancellationVelocityPage.tsx'),
      s('utils/chartFormatters.ts'),
      s('hooks/useVelocityChartData.ts'),
    ],
    note: 'en-US "Jul 4", a plain day built at local midnight, so never shifted to camp time',
  },
  usWeekdayMonthDay: {
    origin: [AUDIT_SENTENCES],
    note: 'en-US "Sat, Jul 4"',
  },
  usWeekdayYearMonthDay: {
    origin: [AUDIT_SENTENCES],
    note: 'en-US "Sat, Jul 4, 2026"',
  },
  usClock24: {
    origin: [AUDIT_SENTENCES],
    note: 'en-US 24-hour clock, 2-digit hour and minute',
  },
  usClock24Seconds: {
    origin: [AUDIT_SENTENCES],
    note: 'en-US 24-hour clock with seconds',
  },
  usWeekdayLongMonthDay: {
    origin: [s('hooks/useRegistrationDates.ts')],
    note: 'en-US long weekday, short month, day',
  },
  usLongMonthDayYear: {
    origin: [c('PdfExport/BunkPlanReport.tsx')],
    note: 'en-US long month, "July 4, 2026" (PDF text)',
  },
  fnsAgo: {
    origin: [
      c('User.tsx'),
      c('ScenarioManagementModal.tsx'),
      USERS('UserDrawer'),
      USERS('UsersTable'),
      c('weekend/ScenarioCompareModal.tsx'),
      c('weekend/RefreshHousingButton.tsx'),
    ],
    note: 'date-fns relative time with a suffix, "3 days ago"; the kit has no designed relative format yet',
  },
}

/** Section 3: a time → formatCampDateTime; a year → formatLongDate; a month and day → formatShortDate; ago → none. */
function dateNearest(key: DateLook): string[] {
  if (key === 'fnsAgo') return []
  if (/Time|Clock/.test(key)) return [finalId('formatCampDateTime')]
  if (key.includes('Year')) return [finalId('formatLongDate')]
  return [finalId('formatShortDate')]
}

/** 2026-07-04 16:05 UTC: one fixed instant for every date specimen. */
const SPECIMEN_AT = new Date(Date.UTC(2026, 6, 4, 16, 5))

const dateEntries: KitEntry[] = (Object.keys(DATE_META) as DateLook[]).map((key) => ({
  id: `date.${kebab(key)}`,
  family: 'date',
  export: 'formatDateLook',
  variant: key,
  status: 'provisional',
  origin: DATE_META[key].origin,
  nearest: dateNearest(key),
  note: DATE_META[key].note,
  specimen: () => <span>{formatDateLook(SPECIMEN_AT, key)}</span>,
}))

const movedDateEntries: KitEntry[] = [
  {
    id: 'date.day-range',
    family: 'date',
    export: 'formatDayRange',
    status: 'provisional',
    origin: [
      s('pages/WeekendSessionList.tsx'),
      LODGING('WeekendStatusPanel'),
      s('hooks/useSessionAttributionQueue.ts'),
    ],
    nearest: [finalId('formatLongDate')],
    note: 'a session\'s days as "Sep 4–7, 2026" (was weekend/sessionDates formatSessionDates)',
    specimen: () => (
      <span>{formatDayRange('2026-09-04 07:00:00.000Z', '2026-09-07 07:00:00.000Z')}</span>
    ),
  },
  {
    id: 'date.print-stamp',
    family: 'date',
    export: 'formatPrintStamp',
    status: 'provisional',
    origin: [c('metrics/AnalyticsPrintFrame.tsx')],
    nearest: ['date.us-weekday-year-month-day'],
    note: 'the printed page\'s stamp, "Thu Oct 15, 2026, 4:12 PM" on camp time (was metrics/printStamp)',
    specimen: () => <span>{formatPrintStamp(SPECIMEN_AT)}</span>,
  },
  {
    id: 'date.camp-moment',
    family: 'date',
    export: 'formatCampMoment',
    status: 'provisional',
    origin: [c('camperships/season/scenarios/controlsModel.ts')],
    nearest: [finalId('formatCampDateTime')],
    note: 'a stored moment on camp time, "Feb 3, 2:10 pm" (was controlsModel formatPileMoment)',
    specimen: () => <span>{formatCampMoment('2026-07-04T19:00:00Z')}</span>,
  },
]

export const entries: KitEntry[] = [
  ...FINAL_BASE,
  ...buttonEntries,
  ...csvEntries,
  ...noteEntries,
  ...textEntries,
  ...moneyEntries,
  ...dateEntries,
  ...movedDateEntries,
]
export const captured: readonly KitFamily[] = ['csv', 'note', 'cut', 'type', 'date', 'button']
