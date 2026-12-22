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
  KIT_BTN_SM,
  KIT_PHEAD,
  KIT_ROW_BTN,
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
const REVIEW_PANEL = c('RequestReviewPanel.tsx')
const PRE_VALIDATION = c('PreValidationResultsModal.tsx')
const POST_VALIDATION = c('PostValidationResultsModal.tsx')
const GRAPH_CONTROLS = c('graph/GraphControls.tsx')
const GRAPH_FILTER = c('graph/filter/GraphFilterButton.tsx')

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
    note: 'the 26px primary button: forest fill, 12.5/600, radius 8',
    specimen: buttonSpecimen(KIT_BTN),
  },
  {
    id: 'button.kit-btn2',
    family: 'button',
    export: 'KIT_BTN2',
    status: 'final',
    origin: [],
    nearest: ['button.kit-btn'],
    note: 'the 26px secondary button: card white with a border',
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

/**
 * 12b's closest sibling for a key (section 3): a red, amber, blue or reject face → the nearest face
 * of its colour; an on/off or good/neutral pair → its other half; an x…Dim → x.
 */
const SIBLING: Partial<Record<ButtonLook, ButtonLook>> = {
  retryRed: 'redMd',
  redIcon: 'redMd',
  redMd: 'redMdRounded',
  redMdRounded: 'redMd',
  rejectMd: 'approveMd',
  blueMdIcon: 'solidMdIcon',
  amberMd: 'amber600Md',
  amber600Md: 'amberMd',
  amber600MdIconDim: 'amber600Md',
  amberXs: 'amberMd',
  solidMdIconDim: 'solidMdIcon',
  forestSaveDim: 'forestSave',
  solidSmDim40: 'solidSm',
  hubActive: 'hubIdle',
  hubIdle: 'hubActive',
  outcomeGoodMd: 'outcomeNeutralMd',
  outcomeNeutralMd: 'outcomeGoodMd',
  graphLabelsOn: 'graphLabelsOff',
  graphLabelsOff: 'graphLabelsOn',
  graphHelpOn: 'graphHelpOff',
  graphHelpOff: 'graphHelpOn',
  graphExpandOn: 'graphExpandOff',
  graphExpandOff: 'graphExpandOn',
  graphFilterOn: 'graphFilterOff',
  graphFilterOff: 'graphFilterOn',
  smallNoteFull: 'smallNoteCut',
  smallNoteCut: 'smallNoteFull',
  pinOn: 'pinOff',
  pinOff: 'pinOn',
  reparseBusy: 'reparseIdle',
  reparseIdle: 'reparseBusy',
  primaryLinkSm: 'primaryLinkXxsRolesMatrix',
  primaryLinkXxsRolesMatrix: 'primaryLinkSm',
}

type FaceKind = 'O' | 'S' | 'F' | 'I' | 'T'

/** 12d's keys by face kind (E11); consulted first by buttonNearest. */
const FACE_KIND: Partial<Record<ButtonLook, FaceKind>> = {
  plainOutlineSmGroupConflict: 'O',
  plainOutlineSmLockGroupAction: 'O',
  hhLink: 'T',
  hhToggle: 'T',
  hhNoteDotted: 'T',
  hhClear: 'T',
  hhDetailsDim: 'S',
  linkCellFold: 'T',
  foldHeadBaseline: 'T',
  labelFold: 'T',
  groupHeadingFold: 'T',
  mutedTextXsStatusSlot: 'T',
  linkSmPointer: 'T',
  pointer: 'T',
  semibold: 'T',
  kitBtnSmDim: 'S',
  smallNoteFull: 'T',
  smallNoteCut: 'T',
  amberGlyph: 'T',
  smallPointer: 'T',
  linkSmNormal: 'T',
  mutedTextXsScenarioControls: 'T',
  reportTitleFold: 'T',
  labelLink: 'T',
  mutedIconXsCompareYear: 'I',
  compareTrigger: 'O',
  mutedIconMdDrillDown: 'I',
  primaryLinkSeasonEmptyState: 'T',
  pointerBlock: 'T',
  primaryTextSm: 'T',
  mutedTextSmAddHouseholdPicker: 'T',
  plainOutlineSmAddToGroupPicker: 'O',
  primaryLinkAssignFamily: 'T',
  plainOutlineXs: 'O',
  forestLinkXsHouseholdJourney: 'T',
  mutedOutlineXsLodgingUnit: 'O',
  mutedOutlineXsLodgingUnit2: 'O',
  mutedLinkXxs: 'T',
  primaryLinkXsMapUnitPopover: 'T',
  mutedLinkXsScenarioCompare: 'T',
  plainOutlineXsWeekendFriendGroups: 'O',
  dangerOutlineXs: 'O',
  plainIconXsWeekendFriendGroups: 'I',
  mutedTextXsWriteIn: 'T',
  inkLinkSm: 'T',
  mutedOutlineXxs: 'O',
  mutedTextSmWeekendRoster: 'T',
  linkSmPointerNowrap: 'T',
  primaryLinkXsCancellationVelocity: 'T',
  forestIconSm: 'I',
  dangerIconSm: 'I',
  onForestIconMd: 'I',
  forestText: 'T',
  campMinderIcon: 'I',
  graphHeadIcon: 'I',
  graphZoom: 'F',
  graphZoomSmHidden: 'F',
  plainOutlineSm: 'O',
  mutedOutlineSm: 'O',
  mutedTextXs: 'T',
  onDarkIconSm: 'I',
  onDarkIconMd: 'I',
  forestOutlineXs: 'O',
  plainIconXxs: 'I',
  plainTextXs: 'T',
  plainIconXs: 'I',
  solidTextSm: 'F',
  mutedTextSm: 'T',
  foldRowIconXs: 'I',
  quietIconXs: 'I',
  plainIconMd: 'I',
  plainOutlineSmMergeRequests: 'O',
  mutedSoft: 'F',
  stoneNameRed: 'T',
  detailsFoldRow: 'T',
  mutedIconMd: 'I',
  dangerFill: 'F',
  mutedTextSmRequestReview: 'T',
  mutedIconXxs: 'I',
  nameLinkCut: 'T',
  amberIconSm: 'I',
  forestIconSmRequestRowDesktop: 'I',
  dangerIconSmRequestRowDesktop: 'I',
  dangerIconMd: 'I',
  dangerFillScenarioManagement: 'F',
  grayOutlineXs: 'O',
  plainIconSm: 'I',
  forestTintSm: 'O',
  forestTintMd: 'O',
  onHeroWhite: 'F',
  plainOutlineLg: 'O',
  plainIconLgGraphControls: 'I',
  mutedIconLg: 'I',
  plainIconLg: 'I',
  mutedSoftSmGraphDisplayMenu: 'F',
  primaryTextXsGraphFilterTree: 'T',
  dottedNameLink: 'T',
  mutedIconXsSubjectNoteEditor: 'I',
  mutedOutlineXs: 'O',
  noteAddLink: 'T',
  dangerFillSm: 'F',
  redOutlineSm: 'O',
  redTextSm: 'T',
  mutedOutlineLg: 'O',
  plainOutlineSmProcessRequestOptions: 'O',
  primaryTextXs: 'T',
  mutedSoftXs: 'F',
  tealFillXs: 'F',
  amberIconXxs: 'I',
  mutedSoftSm: 'F',
  forestTextXs: 'T',
  forestTextXsAddCoords: 'T',
  forestIconXs: 'I',
  forestTextXsCanonicalReference: 'T',
  redFillXs: 'F',
  forestTextSm: 'T',
  mutedIconXs: 'I',
  primaryLinkLodgingAliasForm: 'T',
  mutedText: 'T',
  inkLink: 'T',
  mutedSoftUnitAreaGroup: 'F',
  mutedLinkSm: 'T',
  primaryLinkUnitCapacityFields: 'T',
  holdersCount: 'T',
  warnLinkXs: 'T',
  primaryLinkXxs: 'T',
  primaryLinkRolesMatrix: 'T',
  primaryLinkSm: 'T',
  primaryLinkXxsRolesMatrix: 'T',
  inkSemibold: 'T',
  roseOutlineSm: 'O',
  inkTextParseAnalysisGrouped: 'T',
  roseIconSm: 'I',
  forestIconSmParseAnalysisGrouped: 'I',
  reparseBusy: 'I',
  reparseIdle: 'I',
  barkIconXs: 'I',
  amberTextXs: 'T',
  barkTextSm: 'T',
  pinOn: 'I',
  pinOff: 'I',
  blueFillSm: 'F',
  amberFillSm: 'F',
  primaryTextXsRequestContext: 'T',
  amberTextXsRequestContext: 'T',
  mutedTextXsRequestContext: 'T',
  foldRowXs: 'T',
  mutedOutlineSmPipelineDebug: 'O',
  mutedTextSmPipelineDebug: 'T',
  grayOutlineXsDrillDownDrawer: 'O',
  grayTextDrillDownDrawer: 'T',
  grayOutlineXsPinnedComparison: 'O',
  grayOutlineXsSolverFilters: 'O',
  grayFillXs: 'F',
  grayIconSquare: 'I',
  grayTextSolverRuns: 'T',
  redOutlineXs: 'O',
  amberOutlineSm: 'O',
  grayOutlineSm: 'O',
  forestFillSmSweep: 'F',
}

const KIND_NEAREST: Record<FaceKind, () => string[]> = {
  O: () => [finalId('KIT_BTN2')],
  S: () => [finalId('KIT_BTN_SM')],
  F: () => [finalId('KIT_BTN')],
  I: () => [finalId('KIT_ROW_BTN'), 'button.lodge-ghost-icon'],
  T: () => [finalId('KIT_ROW_BTN'), 'button.action-link'],
}

/** The section 3 rule for a key's nearest entries. */
function buttonNearest(key: ButtonLook): string[] {
  const primary = buttonId('lodgePrimary')
  const sibling = SIBLING[key]
  const kind = FACE_KIND[key]
  if (kind !== undefined)
    return sibling === undefined
      ? KIND_NEAREST[kind]()
      : [buttonId(sibling), ...KIND_NEAREST[kind]()]
  if (sibling !== undefined)
    return key.startsWith('graph')
      ? [buttonId(sibling), finalId('Segmented')]
      : [buttonId(sibling), finalId('KIT_BTN')]
  if (key === 'lodgePrimary') return [finalId('KIT_BTN')]
  if (key.startsWith('lodgePrimary') || key.startsWith('lodgeSplit'))
    return [primary, finalId('KIT_BTN')]
  if (key === 'lodgeAccentIcon') return [primary, finalId('KIT_BTN')]
  // x…Dim → x, plus the family's final token.
  if (key === 'lodgeSecondaryDim') return [buttonId('lodgeSecondary'), finalId('KIT_BTN2')]
  if (key === 'lodgeSecondaryIconDim') return [buttonId('lodgeSecondaryIcon'), finalId('KIT_BTN2')]
  if (key.startsWith('lodgeSecondary') || key.startsWith('outline')) return [finalId('KIT_BTN2')]
  if (key === 'hhButton' || key === 'candidateOutlineXs' || key === 'mutedPill')
    return [finalId('KIT_BTN2')]
  if (
    key.startsWith('lodgeGhost') ||
    key.startsWith('quiet') ||
    key.startsWith('actionLink') ||
    key === 'linkXs'
  )
    return [finalId('KIT_ROW_BTN')]
  if (key === 'dangerSm') return [finalId('KIT_BTN'), buttonId('solidSm')]
  return [finalId('KIT_BTN')]
}

const BUTTON_META: Record<ButtonLook, { origin: string[]; note: string }> = {
  lodgePrimary: {
    origin: [
      c('BunkRequestsUpload.tsx'),
      'frontend/src/kit/LegendGuide.tsx',
      c('weekend/PushDecisionDeck.tsx'),
      c('weekend/PushWriteInsModal.tsx'),
      c('admin/SyncTab.tsx'),
    ],
    note: 'the bare global btn-primary',
  },
  lodgePrimarySm: { origin: ['frontend/src/pages/LoginPage.tsx'], note: 'btn-primary at text-sm' },
  lodgePrimaryIcon: {
    origin: ['frontend/src/pages/PermissionDeniedPage.tsx'],
    note: 'btn-primary with an icon, gap-2',
  },
  lodgePrimaryDim: {
    origin: [
      c('CreateRequestModal.tsx'),
      c('weekend/PushWriteInsModal.tsx'),
      c('FeedbackModal.tsx'),
    ],
    note: 'btn-primary with the disabled cursor and 50% dim',
  },
  lodgePrimaryBlock: {
    origin: [c('ScenarioManagementModal.tsx')],
    note: 'btn-primary, centred icon row at py-3',
  },
  lodgePrimaryTouch: {
    origin: [c('RequestReviewPanel.tsx')],
    note: 'btn-primary with touch-manipulation, px-3 py-2 text-sm',
  },
  lodgePrimaryCentered: {
    origin: [c('CamperDetailsPanel.tsx')],
    note: 'btn-primary link, centred, gap-1.5 py-2 text-sm',
  },
  lodgePrimaryLg: {
    origin: [c('SolverProgressModal.tsx')],
    note: 'btn-primary at px-4 py-3, semibold',
  },
  lodgePrimaryMd: {
    origin: [
      c('admin/geo/MergeDialog.tsx'),
      c('admin/geo/ResolveDialog.tsx'),
      c('weekend/RefreshHousingButton.tsx'),
    ],
    note: 'btn-primary at px-4 py-2 text-sm',
  },
  lodgePrimaryNav: {
    origin: [c('weekend/RefreshHousingButton.tsx'), 'frontend/src/layouts/AppLayout.tsx'],
    note: 'btn-primary in the nav bar, icon-only below sm',
  },
  lodgePrimary13: {
    origin: [USERS('RoleDrawer'), USERS('RolesMatrix')],
    note: "btn-primary at 13px, radius 10: the users page's medium button",
  },
  lodgePrimaryCompact: {
    origin: [c('notes/SubjectNoteEditor.tsx')],
    note: "btn-primary forced to 12.5px: the note editor's Save",
  },
  lodgePrimaryRounded: {
    origin: [c('debug/ParseAnalysisDetail.tsx')],
    note: 'btn-primary forced to rounded-xl, dims when disabled',
  },
  lodgePrimaryRoundedLg: {
    origin: [c('debug/ParseAnalysisFilters.tsx')],
    note: 'btn-primary rounded-xl at px-5 py-2.5',
  },
  lodgePrimaryRoundedIcon: {
    origin: [c('debug/PromptEditorTab.tsx')],
    note: 'btn-primary rounded-xl with an icon (not yet saved)',
  },
  lodgePrimaryRoundedIconSaved: {
    origin: [c('debug/PromptEditorTab.tsx')],
    note: 'the rounded icon button turned forest once saved',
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
    origin: [c('weekend/PushWriteInsModal.tsx'), c('admin/SyncTab.tsx')],
    note: 'the bare global btn-secondary',
  },
  lodgeSecondaryDim: {
    origin: [c('weekend/PushWriteInsModal.tsx')],
    note: 'btn-secondary that dims when disabled',
  },
  lodgeSecondaryCompact: {
    origin: [c('BunkRequestsUpload.tsx')],
    note: "btn-secondary at px-3 py-1.5: the upload's compact trigger",
  },
  lodgeSecondaryNav: {
    origin: [c('BunkRequestsUpload.tsx')],
    note: 'btn-secondary in the nav bar, icon-only below sm',
  },
  lodgeSecondaryMd: {
    origin: [c('weekend/RefreshHousingButton.tsx')],
    note: 'btn-secondary at px-4 py-2 text-sm',
  },
  lodgeSecondaryIcon: {
    origin: [
      c('session/SessionHeader.tsx'),
      c('weekend/ScenarioCompareEntry.tsx'),
      c('weekend/PushWriteInsEntry.tsx'),
    ],
    note: 'btn-secondary with an icon at px-3 py-2 text-sm',
  },
  lodgeSecondaryIconMuted: {
    origin: [c('weekend/PushWriteInsEntry.tsx')],
    note: 'the secondary icon button in muted ink (nothing to push)',
  },
  lodgeSecondaryIconDim: {
    origin: [c('ValidateBunkingButton.tsx'), c('weekend/RosterExportButton.tsx')],
    note: 'btn-secondary with an icon that dims when disabled',
  },
  lodgeSecondaryTouch: {
    origin: [c('RequestReviewPanel.tsx')],
    note: 'btn-secondary with touch-manipulation that dims when disabled',
  },
  lodgeSecondaryCentered: {
    origin: [c('CamperDetailsPanel.tsx')],
    note: 'btn-secondary link, centred, gap-1.5 py-2 text-sm',
  },
  lodgeGhost: { origin: [c('CreateRequestModal.tsx')], note: 'the bare global btn-ghost' },
  lodgeGhostSm: { origin: [c('admin/SyncTab.tsx')], note: 'btn-ghost at text-sm' },
  lodgeGhostTall: { origin: [c('BunkRequestsUpload.tsx')], note: 'btn-ghost at py-2.5' },
  lodgeGhostPy2: { origin: [c('ScenarioManagementModal.tsx')], note: 'btn-ghost at py-2' },
  lodgeGhostPy2Sm: {
    origin: [c('CamperDetailsPanel.tsx')],
    note: 'btn-ghost at py-2 text-sm',
  },
  lodgeGhostPad: {
    origin: [c('session/ClearAssignmentsDialog.tsx')],
    note: 'btn-ghost at px-4 py-2',
  },
  lodgeGhostMd: {
    origin: [c('admin/geo/MergeDialog.tsx'), c('admin/geo/ResolveDialog.tsx')],
    note: 'btn-ghost at px-4 py-2 text-sm',
  },
  lodgeGhostIcon: {
    origin: [
      c('BunkCard.tsx'),
      c('ScenarioManagementModal.tsx'),
      'frontend/src/kit/LegendGuide.tsx',
    ],
    note: "btn-ghost at p-2, the board's icon button",
  },
  lodgeGhostIconXs: { origin: [c('BunkSwapModal.tsx')], note: 'btn-ghost at p-1' },
  lodgeGhostIconMuted: {
    origin: [c('session/SessionHeader.tsx'), c('weekend/WeekendScenarioPicker.tsx')],
    note: 'btn-ghost icon at p-1.5 in muted ink',
  },
  lodgeGhostIconText: {
    origin: [c('AllCampersView.tsx'), c('CampersView.tsx')],
    note: "btn-ghost with an icon and a label: the campers lists' Export",
  },
  lodgeGhostCompact: {
    origin: [c('notes/SubjectNoteEditor.tsx')],
    note: "btn-ghost forced to 12.5px: the note editor's Cancel",
  },
  lodgeAccentIcon: {
    origin: [c('PreValidateRequestsButton.tsx')],
    note: 'the global btn-accent with an icon, wider gap from sm',
  },
  solidMd: {
    origin: [
      LODGING('LodgingAliasForm'),
      LODGING('LodgingUnitsPanel'),
      LODGING('LodgingAliasesPanel'),
      LODGING('SeasonRollForwardPanel'),
      LODGING('LodgingAreasDrawer'),
      LODGING('LodgingUnitForm'),
      LODGING('UnresolvedAliasQueue'),
      LODGING('JotformFormCard'),
      LODGING('UnitBulkBar'),
      c('weekend/CabinWeekendModal.tsx'),
    ],
    note: "lodging admin's primary fill (was lodgingStyles BUTTON_PRIMARY)",
  },
  outlineMd: {
    origin: [
      LODGING('LodgingAliasForm'),
      LODGING('LodgingUnitsPanel'),
      LODGING('CabinConflictQueue'),
      LODGING('SeasonRollForwardPanel'),
      LODGING('JotformQueue'),
      LODGING('LodgingUnitForm'),
      LODGING('CabinWeekendsQueue'),
      LODGING('UnresolvedAliasQueue'),
      LODGING('UnitAmenityFieldset'),
      c('weekend/CabinWeekendModal.tsx'),
    ],
    note: "lodging admin's outline button (was lodgingStyles BUTTON_SECONDARY)",
  },
  outlineMdTight: {
    origin: [LODGING('BedInventoryEditor'), LODGING('UnitAmenityFieldset')],
    note: 'the lodging outline button at px-2.5 py-1',
  },
  actionLink: {
    origin: [LODGING('UnitAmenityFieldset'), c('camperships/requests/GridEditorRow.tsx')],
    note: 'a text button at xs, underlined on hover (was lodgingStyles ACTION_LINK)',
  },
  actionLinkPrimary: {
    origin: [LODGING('LodgingAliasesPanel'), LODGING('LodgingUnitRow'), LODGING('JotformQueue')],
    note: 'the action link in primary ink',
  },
  actionLinkMuted: {
    origin: [
      LODGING('LodgingAliasesPanel'),
      LODGING('LodgingUnitRow'),
      LODGING('LodgingAreasDrawer'),
      c('admin/lodging/LodgingAliasForm.tsx'),
      c('admin/lodging/UnitIdentityFields.tsx'),
    ],
    note: 'the action link in muted ink',
  },
  actionLinkForest: {
    origin: [LODGING('LodgingUnitRow')],
    note: 'the action link in forest ink',
  },
  actionLinkIconPrimary: {
    origin: [LODGING('WeekendStatusPanel')],
    note: 'the action link with an icon, primary ink (reinstate)',
  },
  actionLinkIconAmber: {
    origin: [LODGING('WeekendStatusPanel')],
    note: 'the action link with an icon, amber ink (cancel)',
  },
  solidSm: {
    origin: [USERS('PermissionsTab'), USERS('UserDrawer'), USERS('RoleDrawer')],
    note: "the users page's small primary fill (was users/styles BTN_PRIMARY_SM)",
  },
  quietSm: {
    origin: [USERS('PermissionsTab'), USERS('UserDrawer'), USERS('RoleDrawer')],
    note: "the users page's small quiet button (was users/styles BTN_GHOST_SM)",
  },
  quietSm13: { origin: [USERS('RoleDrawer')], note: 'the small quiet button forced to 13px' },
  dangerSm: {
    origin: [USERS('RoleDrawer')],
    note: 'the small primary fill forced to rose: delete a role',
  },
  linkXs: {
    origin: [c('admin/audit/AuditLogTab.tsx')],
    note: "the audit log's xs text link (was auditStyles LINK_BUTTON)",
  },
  hhButton: {
    origin: [
      c('camperships/grants/HouseholdGrantForms.tsx'),
      HOUSEHOLD('HoldActions'),
      HOUSEHOLD('RoundActions'),
      HOUSEHOLD('UseFormControls'),
      HOUSEHOLD('WorkingRequestCard'),
      HOUSEHOLD('HouseholdTabs'),
    ],
    note: "the household page's outline button (was householdStyles HH_BUTTON)",
  },
  hhButtonPrimary: {
    origin: [HOUSEHOLD('RoundActions')],
    note: "the household page's forest fill (was householdStyles HH_BUTTON_PRIMARY)",
  },
  candidateSolidXs: {
    origin: [LODGING('SessionAttributionRow')],
    note: 'the suggested candidate: the lodging fill at px-3 py-1.5 text-xs',
  },
  candidateOutlineXs: {
    origin: [LODGING('SessionAttributionRow')],
    note: 'any other candidate: the lodging outline at px-3 py-1.5 text-xs',
  },
  mutedPill: {
    origin: ['frontend/src/pages/ScenarioComparisonPage.tsx'],
    note: "a muted pill with an icon: scenario compare's Export (CsvButton mutedPill)",
  },
  solidCsv: {
    origin: [c('metrics/DrillDownModal.tsx')],
    note: "a primary fill at radius md: the drill-down's Download (CsvButton primaryNote)",
  },
  loginHero: {
    origin: ['frontend/src/pages/LoginPage.tsx'],
    note: "the login page's large primary fill that lifts on hover",
  },
  retryRed: {
    origin: [
      'frontend/src/pages/CamperPopout/index.tsx',
      PRE_VALIDATION,
      POST_VALIDATION,
      c('SolverDebugImpossibilityModal.tsx'),
      c('SolverDiagnosticsModal.tsx'),
    ],
    note: "a plain red fill at px-3 py-1: an error state's Retry",
  },
  forestXs: {
    origin: ['frontend/src/pages/summer/SolverDebugPage/SolverFiltersBar.tsx'],
    note: 'a forest-500 fill at px-2 py-1 text-xs',
  },
  redIcon: {
    origin: [c('CampersView.tsx'), c('AllCampersView.tsx')],
    note: 'a red-500 icon button at p-2 with a small shadow',
  },
  redMd: {
    origin: [c('ManageLayout.tsx')],
    note: 'a red-600 fill at px-4 py-2 text-sm, radius lg',
  },
  redMdRounded: {
    origin: [c('ErrorBoundary.tsx')],
    note: 'a red-600 fill at px-4 py-2 text-sm, radius md, with a colour transition',
  },
  blueMdIcon: {
    origin: [c('ErrorBoundary.tsx')],
    note: 'a blue-600 fill with an icon at px-4 py-2 text-sm',
  },
  solidMdBase: {
    origin: [c('ScenarioEditModal.tsx'), c('NewScenarioModal.tsx')],
    note: 'a primary fill at px-4 py-2 in the base size, dims when disabled',
  },
  solidMdShadow: {
    origin: [c('BunkSwapModal.tsx')],
    note: 'a semibold primary fill with a small lodge shadow',
  },
  hubActive: {
    origin: [c('LockGroupsHub.tsx')],
    note: "the lock groups hub's trigger once there are groups: primary fill",
  },
  hubIdle: {
    origin: [c('LockGroupsHub.tsx')],
    note: "the lock groups hub's trigger with no groups: muted glass",
  },
  approveMd: {
    origin: [REVIEW_PANEL],
    note: "the bulk confirm's Approve: forest-600 fill with dark partners",
  },
  rejectMd: {
    origin: [REVIEW_PANEL],
    note: "the bulk confirm's Reject: red-600 fill with dark partners",
  },
  solidMdIcon: {
    origin: [REVIEW_PANEL],
    note: 'a primary fill with an icon at px-4 py-2 text-sm',
  },
  solidMdIconDim: {
    origin: [c('MergeRequestsModal.tsx'), c('SplitRequestModal.tsx')],
    note: 'the primary icon fill that dims when disabled',
  },
  amberMd: {
    origin: [REVIEW_PANEL],
    note: 'an amber-500 fill at px-4 py-2 text-sm',
  },
  forestTouch: {
    origin: [REVIEW_PANEL],
    note: 'a 44px forest-600 touch button with an icon',
  },
  solidTouch: {
    origin: [REVIEW_PANEL],
    note: 'a 44px primary touch button with an icon',
  },
  solidBar: {
    origin: [c('LockGroupActionBar.tsx'), c('weekend/FriendGroupActionBar.tsx')],
    note: "a group action bar's primary fill at py-1.5",
  },
  solidXsBold: {
    origin: [c('ViewAsSwitcher.tsx')],
    note: 'a bold primary fill at text-xs',
  },
  solidMdPlain: {
    origin: [c('GroupConflictDialog.tsx'), c('weekend/FriendGroupConflictDialog.tsx')],
    note: 'a primary fill at px-4 py-2 text-sm, regular weight',
  },
  solidSmPlain: {
    origin: [c('weekend/WeekendFriendGroups.tsx')],
    note: 'a primary fill at px-3 py-1.5 text-sm, regular weight',
  },
  emeraldSm: {
    origin: [c('PdfExport/LazyPdfExportButton.tsx')],
    note: "the PDF export's emerald-700 fill",
  },
  amber600Md: {
    origin: [c('pipeline-debug/NewTraceModal.tsx')],
    note: 'an amber-600 fill at px-4 py-2 text-sm',
  },
  amber600MdIconDim: {
    origin: [c('pipeline-debug/NewTraceModal.tsx')],
    note: 'the amber-600 fill with an icon that dims when disabled',
  },
  amberXs: {
    origin: [c('pipeline-debug/sidebar/RequestContext.tsx')],
    note: 'an amber-500 fill at px-3 py-1.5 text-xs',
  },
  forestSave: {
    origin: [c('admin/RegistrationDatesConfig.tsx'), c('admin/SessionConfigTable.tsx')],
    note: "admin's forest-600 Save with an icon",
  },
  forestSaveDim: {
    origin: [c('admin/PopulateFromPreviousYear.tsx')],
    note: "admin's forest Save that dims when disabled",
  },
  forestSaveLg: {
    origin: [c('admin/ConfigTab.tsx')],
    note: "admin's large forest Save at px-6 py-3 with a shadow",
  },
  forestXsIcon: {
    origin: [c('admin/geo/CanonicalReferenceList.tsx')],
    note: 'a forest-600 fill with an icon at text-xs',
  },
  solidXsIcon: {
    origin: [c('admin/SheetsTab.tsx')],
    note: 'a primary fill with an icon at text-xs, dims when disabled',
  },
  solidXs: {
    origin: [c('admin/SheetsTab.tsx')],
    note: 'a primary fill at px-3 py-1.5 text-xs',
  },
  tealBlock: {
    origin: [c('admin/ProcessRequestOptions.tsx')],
    note: 'a centred teal-600 fill at py-2.5',
  },
  solidXxs: {
    origin: [c('weekend/WriteInCard.tsx')],
    note: 'a primary fill at px-2 py-0.5 text-xs, dims to 40%',
  },
  solidSmDim40: {
    origin: [c('weekend/AssignFamilyModal.tsx')],
    note: 'a primary fill at px-3 py-1.5 text-sm, dims to 40%',
  },
  outcomeGoodMd: {
    origin: [PRE_VALIDATION, POST_VALIDATION],
    note: "a validation result's close button when it went well: forest fill",
  },
  outcomeNeutralMd: {
    origin: [PRE_VALIDATION, POST_VALIDATION],
    note: "a validation result's close button otherwise: muted fill",
  },
  graphLabelsOn: {
    origin: [GRAPH_CONTROLS],
    note: "the graph's labels toggle, on",
  },
  graphLabelsOff: {
    origin: [GRAPH_CONTROLS],
    note: "the graph's labels toggle, off",
  },
  graphHelpOn: { origin: [GRAPH_CONTROLS], note: "the graph's help toggle, on" },
  graphHelpOff: { origin: [GRAPH_CONTROLS], note: "the graph's help toggle, off" },
  graphExpandOn: {
    origin: [GRAPH_CONTROLS],
    note: "the graph's expand toggle, on",
  },
  graphExpandOff: {
    origin: [GRAPH_CONTROLS],
    note: "the graph's expand toggle, off (secondary fill)",
  },
  graphFilterOn: {
    origin: [GRAPH_FILTER],
    note: "the graph's filter button, active or open",
  },
  graphFilterOff: {
    origin: [GRAPH_FILTER],
    note: "the graph's filter button, idle",
  },
  plainOutlineSmGroupConflict: {
    origin: [c('weekend/FriendGroupConflictDialog.tsx'), c('GroupConflictDialog.tsx')],
    note: 'plain outline, roomy (px-4 py-2): the friend-group conflict dialog',
  },
  plainOutlineSmLockGroupAction: {
    origin: [
      c('weekend/FriendGroupActionBar.tsx'),
      c('weekend/WeekendFriendGroups.tsx'),
      c('LockGroupActionBar.tsx'),
    ],
    note: 'plain outline, px-3 py-1.5: lock-group actions',
  },
  hhLink: {
    origin: [
      c('camperships/household/CaseworkForms.tsx'),
      c('camperships/household/HoldActions.tsx'),
      c('camperships/household/GrantHoldFix.tsx'),
      c('camperships/household/OtherRequestLink.tsx'),
      c('camperships/household/RequestCard.tsx'),
    ],
    note: 'dotted-underline forest link, 12.5px: the household panel link, buttons and links alike',
  },
  hhToggle: {
    origin: [c('camperships/household/HouseholdSections.tsx')],
    note: 'forest 12.5px semibold toggle with no underline',
  },
  hhNoteDotted: {
    origin: [c('camperships/household/RequestCard.tsx')],
    note: 'household note text with a dotted underline',
  },
  hhClear: {
    origin: [c('camperships/household/WorkingRequestCard.tsx')],
    note: 'forest 12.5px clear action that underlines on hover',
  },
  hhDetailsDim: {
    origin: [c('camperships/household/WorkingRequestCard.tsx')],
    note: 'the household details button with a dimmed disabled state',
  },
  linkCellFold: {
    origin: [c('camperships/money/FundersTab.tsx')],
    note: 'a table cell link used as a fold line, indented',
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
  mutedTextXsStatusSlot: {
    origin: [c('camperships/requests/StatusSlot.tsx')],
    note: 'muted xs text button that darkens on hover: the status slot',
  },
  linkSmPointer: {
    origin: [
      c('camperships/season/HistoryPanels.tsx'),
      'frontend/src/pages/metrics/today/RecentSignupsCard.tsx',
    ],
    note: 'small primary link with a pointer cursor',
  },
  pointer: {
    origin: [c('camperships/season/RoundsTable.tsx'), c('metrics/DrillDownModal.tsx')],
    note: 'nothing but the pointer cursor',
  },
  semibold: {
    origin: [c('camperships/season/rules/ProgramsCostsCard.tsx')],
    note: 'nothing but semibold weight',
  },
  kitBtnSmDim: {
    origin: [c('camperships/season/rules/SectionCard.tsx')],
    note: 'the small outline button with a dimmed disabled state',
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
  smallPointer: {
    origin: [c('camperships/season/rules/TierGridCard.tsx')],
    note: 'small muted note with a pointer cursor',
  },
  linkSmNormal: {
    origin: [c('camperships/season/scenarios/CompareTable.tsx')],
    note: 'small primary link at normal weight',
  },
  mutedTextXsScenarioControls: {
    origin: [c('camperships/season/scenarios/ScenarioControls.tsx')],
    note: 'muted xs text button with side padding: scenario controls',
  },
  reportTitleFold: {
    origin: [c('camperships/season/scenarios/SpendTable.tsx')],
    note: 'a report title as a fold button',
  },
  labelLink: {
    origin: [c('metrics/ChartSideTable.tsx')],
    note: 'left-aligned label that underlines on hover',
  },
  mutedIconXsCompareYear: {
    origin: [c('metrics/CompareYearSelector.tsx')],
    note: 'muted icon button with a soft hover fill: compare year',
  },
  compareTrigger: {
    origin: [c('metrics/CompareYearSelector.tsx')],
    note: 'dashed outline compare-year trigger',
  },
  mutedIconMdDrillDown: {
    origin: [c('metrics/DrillDownModal.tsx')],
    note: 'muted roomy icon button with a hover fill: drill-down close',
  },
  primaryLinkSeasonEmptyState: {
    origin: [c('metrics/SeasonEmptyState.tsx')],
    note: 'primary link with a pointer cursor: empty season',
  },
  pointerBlock: {
    origin: [c('metrics/geo/GeoDetailList.tsx')],
    note: 'block left-aligned pointer button',
  },
  primaryTextSm: {
    origin: [c('metrics/geo/GeoDetailList.tsx')],
    note: 'primary text button that fades on hover',
  },
  mutedTextSmAddHouseholdPicker: {
    origin: [c('weekend/AddHouseholdPicker.tsx')],
    note: 'muted text button with an icon: add household',
  },
  plainOutlineSmAddToGroupPicker: {
    origin: [c('weekend/AddToGroupPicker.tsx')],
    note: 'plain outline with an icon, dimmed when disabled: add to group',
  },
  primaryLinkAssignFamily: {
    origin: [c('weekend/AssignFamilyModal.tsx')],
    note: 'primary link that dims when disabled: assign family',
  },
  plainOutlineXs: {
    origin: [c('weekend/FloatingUnplacedBadge.tsx')],
    note: 'bordered extra-small plain outline: unplaced badge',
  },
  forestLinkXsHouseholdJourney: {
    origin: [c('weekend/HouseholdJourneyCard.tsx')],
    note: 'forest extra-small link: household journey',
  },
  mutedOutlineXsLodgingUnit: {
    origin: [c('weekend/LodgingUnitCard.tsx')],
    note: 'muted pill outline: lodging unit',
  },
  mutedOutlineXsLodgingUnit2: {
    origin: [c('weekend/LodgingUnitCard.tsx')],
    note: 'muted pill outline that grabs: lodging unit drag handle',
  },
  mutedLinkXxs: {
    origin: [c('weekend/MapUnitPopover.tsx')],
    note: 'muted 11px link that underlines on hover',
  },
  primaryLinkXsMapUnitPopover: {
    origin: [c('weekend/MapUnitPopover.tsx')],
    note: 'ink link that turns primary on hover, right aligned: map popover',
  },
  mutedLinkXsScenarioCompare: {
    origin: [c('weekend/ScenarioCompareModal.tsx')],
    note: 'muted xs link that underlines on hover: scenario compare',
  },
  plainOutlineXsWeekendFriendGroups: {
    origin: [c('weekend/WeekendFriendGroups.tsx')],
    note: 'plain outline, extra small: friend groups',
  },
  dangerOutlineXs: {
    origin: [c('weekend/WeekendFriendGroups.tsx')],
    note: 'destructive outline, extra small, with an icon',
  },
  plainIconXsWeekendFriendGroups: {
    origin: [c('weekend/WeekendFriendGroups.tsx')],
    note: 'plain icon button: friend groups',
  },
  mutedTextXsWriteIn: {
    origin: [c('weekend/WriteInCard.tsx')],
    note: 'muted xs text button: write-in card',
  },
  inkLinkSm: {
    origin: [c('weekend/WriteInCard.tsx')],
    note: 'ink link in a card, semibold, left aligned',
  },
  mutedOutlineXxs: {
    origin: [c('weekend/WriteInCard.tsx')],
    note: 'muted 18px round outline icon button',
  },
  mutedTextSmWeekendRoster: {
    origin: ['frontend/src/pages/WeekendRosterPage.tsx'],
    note: 'muted text button, roomy radius: weekend roster',
  },
  linkSmPointerNowrap: {
    origin: ['frontend/src/pages/metrics/today/RecentSignupsCard.tsx'],
    note: 'small primary link, pointer cursor, no wrapping',
  },
  primaryLinkXsCancellationVelocity: {
    origin: [
      'frontend/src/components/velocity/WeeklyDeltaTable.tsx',
      'frontend/src/pages/metrics/trends/CancellationVelocityPage.tsx',
      'frontend/src/pages/metrics/trends/VelocityPage.tsx',
    ],
    note: 'primary xs underlined link: velocity pages',
  },
  forestIconSm: {
    origin: [c('AllCamperRequestsModal.tsx')],
    note: 'icon face drawn in Summer (AllCamperRequestsModal)',
  },
  dangerIconSm: {
    origin: [c('AllCamperRequestsModal.tsx')],
    note: 'icon face drawn in Summer (AllCamperRequestsModal)',
  },
  onForestIconMd: {
    origin: [c('AllCampersView.tsx')],
    note: 'icon face drawn in Summer (AllCampersView)',
  },
  forestText: {
    origin: [c('AllCampersView.tsx'), c('CampersView.tsx')],
    note: 'text or link face drawn in Summer (AllCampersView and 1 more)',
  },
  campMinderIcon: {
    origin: [c('AllCampersView.tsx'), c('CampersView.tsx')],
    note: 'icon face drawn in Summer (AllCampersView and 1 more)',
  },
  graphHeadIcon: {
    origin: [c('BunkSocialGraphModal.tsx')],
    note: 'icon face drawn in Summer (BunkSocialGraphModal)',
  },
  graphZoom: {
    origin: [c('BunkSocialGraphModal.tsx')],
    note: 'filled face drawn in Summer (BunkSocialGraphModal)',
  },
  graphZoomSmHidden: {
    origin: [c('BunkSocialGraphModal.tsx')],
    note: 'filled face drawn in Summer (BunkSocialGraphModal)',
  },
  plainOutlineSm: {
    origin: [c('BunkSwapModal.tsx')],
    note: 'outline face drawn in Summer (BunkSwapModal)',
  },
  mutedOutlineSm: {
    origin: [c('BunkingBoardByArea.tsx')],
    note: 'outline face drawn in Summer (BunkingBoardByArea)',
  },
  mutedTextXs: {
    origin: [c('CamperCohortsSection.tsx')],
    note: 'text or link face drawn in Summer (CamperCohortsSection)',
  },
  onDarkIconSm: {
    origin: [c('CamperDetailsPanel.tsx')],
    note: 'icon face drawn in Summer (CamperDetailsPanel)',
  },
  onDarkIconMd: {
    origin: [c('CamperDetailsPanel.tsx')],
    note: 'icon face drawn in Summer (CamperDetailsPanel)',
  },
  forestOutlineXs: {
    origin: [c('CamperRequestSummary.tsx')],
    note: 'outline face drawn in Summer (CamperRequestSummary)',
  },
  plainIconXxs: {
    origin: [c('CsvPipelineIndicator.tsx')],
    note: 'icon face drawn in Summer (CsvPipelineIndicator)',
  },
  plainTextXs: {
    origin: [c('CsvPipelineIndicator.tsx')],
    note: 'text or link face drawn in Summer (CsvPipelineIndicator)',
  },
  plainIconXs: {
    origin: [c('EditableRequestTarget.tsx')],
    note: 'icon face drawn in Summer (EditableRequestTarget)',
  },
  solidTextSm: {
    origin: [c('LockGroupActionBar.tsx')],
    note: 'filled face drawn in Summer (LockGroupActionBar)',
  },
  mutedTextSm: {
    origin: [c('LockGroupPanel.tsx')],
    note: 'text or link face drawn in Summer (LockGroupPanel)',
  },
  foldRowIconXs: {
    origin: [c('LockGroupPanel.tsx')],
    note: 'icon face drawn in Summer (LockGroupPanel)',
  },
  quietIconXs: {
    origin: [c('LockGroupPanel.tsx')],
    note: 'icon face drawn in Summer (LockGroupPanel)',
  },
  plainIconMd: {
    origin: [c('LockGroupPanel.tsx')],
    note: 'icon face drawn in Summer (LockGroupPanel)',
  },
  plainOutlineSmMergeRequests: {
    origin: [c('MergeRequestsModal.tsx'), c('RequestReviewPanel.tsx'), c('SplitRequestModal.tsx')],
    note: 'outline face drawn in Summer (MergeRequestsModal and 2 more)',
  },
  mutedSoft: {
    origin: [c('NewScenarioModal.tsx'), c('ScenarioEditModal.tsx')],
    note: 'filled face drawn in Summer (NewScenarioModal and 1 more)',
  },
  stoneNameRed: {
    origin: [c('PostValidationResultsModal.tsx')],
    note: 'text or link face drawn in Summer (PostValidationResultsModal)',
  },
  detailsFoldRow: {
    origin: [c('PostValidationResultsModal.tsx'), c('PreValidationResultsModal.tsx')],
    note: 'text or link face drawn in Summer (PostValidationResultsModal and 1 more)',
  },
  mutedIconMd: {
    origin: [c('PostValidationResultsModal.tsx')],
    note: 'icon face drawn in Summer (PostValidationResultsModal)',
  },
  dangerFill: {
    origin: [c('RequestReviewPanel.tsx')],
    note: 'filled face drawn in Summer (RequestReviewPanel)',
  },
  mutedTextSmRequestReview: {
    origin: [c('RequestReviewPanel.tsx')],
    note: 'text or link face drawn in Summer (RequestReviewPanel)',
  },
  mutedIconXxs: {
    origin: [c('RequestRowDesktop.tsx')],
    note: 'icon face drawn in Summer (RequestRowDesktop)',
  },
  nameLinkCut: {
    origin: [c('RequestRowDesktop.tsx')],
    note: 'text or link face drawn in Summer (RequestRowDesktop)',
  },
  amberIconSm: {
    origin: [c('RequestRowDesktop.tsx')],
    note: 'icon face drawn in Summer (RequestRowDesktop)',
  },
  forestIconSmRequestRowDesktop: {
    origin: [c('RequestRowDesktop.tsx')],
    note: 'icon face drawn in Summer (RequestRowDesktop)',
  },
  dangerIconSmRequestRowDesktop: {
    origin: [c('RequestRowDesktop.tsx')],
    note: 'icon face drawn in Summer (RequestRowDesktop)',
  },
  dangerIconMd: {
    origin: [c('ScenarioManagementModal.tsx')],
    note: 'icon face drawn in Summer (ScenarioManagementModal)',
  },
  dangerFillScenarioManagement: {
    origin: [c('ScenarioManagementModal.tsx')],
    note: 'filled face drawn in Summer (ScenarioManagementModal)',
  },
  grayOutlineXs: {
    origin: [c('SolverDebugImpossibilityModal.tsx')],
    note: 'outline face drawn in Summer (SolverDebugImpossibilityModal)',
  },
  plainIconSm: {
    origin: [c('SolverProgressModal.tsx')],
    note: 'icon face drawn in Summer (SolverProgressModal)',
  },
  forestTintSm: {
    origin: [c('camper/BunkingStatusPanel.tsx')],
    note: 'outline face drawn in Summer (BunkingStatusPanel)',
  },
  forestTintMd: {
    origin: [c('camper/BunkingStatusPanel.tsx')],
    note: 'outline face drawn in Summer (BunkingStatusPanel)',
  },
  onHeroWhite: {
    origin: [c('camper/HeroHeader.tsx')],
    note: 'filled face drawn in Summer (HeroHeader)',
  },
  plainOutlineLg: {
    origin: [c('graph/GraphControls.tsx')],
    note: 'outline face drawn in Summer (GraphControls)',
  },
  plainIconLgGraphControls: {
    origin: [c('graph/GraphControls.tsx')],
    note: 'icon face drawn in Summer (GraphControls)',
  },
  mutedIconLg: {
    origin: [c('graph/GraphControls.tsx')],
    note: 'icon face drawn in Summer (GraphControls)',
  },
  plainIconLg: {
    origin: [c('graph/GraphControls.tsx')],
    note: 'icon face drawn in Summer (GraphControls)',
  },
  mutedSoftSmGraphDisplayMenu: {
    origin: [c('graph/GraphDisplayMenu.tsx')],
    note: 'filled face drawn in Summer (GraphDisplayMenu)',
  },
  primaryTextXsGraphFilterTree: {
    origin: [c('graph/filter/GraphFilterTree.tsx')],
    note: 'text or link face drawn in Summer (GraphFilterTree)',
  },
  dottedNameLink: {
    origin: [c('impossibility/CamperNameButton.tsx')],
    note: 'text or link face drawn in Summer (CamperNameButton)',
  },
  mutedIconXsSubjectNoteEditor: {
    origin: [c('notes/SubjectNoteEditor.tsx')],
    note: 'icon face drawn in Summer (SubjectNoteEditor)',
  },
  mutedOutlineXs: {
    origin: [c('notes/SubjectNoteEditor.tsx')],
    note: 'outline face drawn in Summer (SubjectNoteEditor)',
  },
  noteAddLink: {
    origin: [c('notes/SubjectNoteEditor.tsx'), c('notes/SubjectNotesSection.tsx')],
    note: 'text or link face drawn in Summer (SubjectNoteEditor and 1 more)',
  },
  dangerFillSm: {
    origin: [c('session/ClearAssignmentsDialog.tsx')],
    note: 'filled face drawn in Summer (ClearAssignmentsDialog)',
  },
  redOutlineSm: {
    origin: [c('User.tsx')],
    note: 'outline face drawn in admin (User)',
  },
  redTextSm: {
    origin: [c('admin/ConfigTab.tsx')],
    note: 'text or link face drawn in admin (ConfigTab)',
  },
  mutedOutlineLg: {
    origin: [c('admin/ConfigTab.tsx')],
    note: 'outline face drawn in admin (ConfigTab)',
  },
  plainOutlineSmProcessRequestOptions: {
    origin: [c('admin/ProcessRequestOptions.tsx')],
    note: 'outline face drawn in admin (ProcessRequestOptions)',
  },
  primaryTextXs: {
    origin: [c('admin/SheetsTab.tsx')],
    note: 'text or link face drawn in admin (SheetsTab)',
  },
  mutedSoftXs: {
    origin: [c('admin/SyncTab.tsx')],
    note: 'filled face drawn in admin (SyncTab)',
  },
  tealFillXs: {
    origin: [c('admin/SyncTab.tsx')],
    note: 'filled face drawn in admin (SyncTab)',
  },
  amberIconXxs: {
    origin: [c('admin/SyncTab.tsx')],
    note: 'icon face drawn in admin (SyncTab)',
  },
  mutedSoftSm: {
    origin: [c('admin/SyncTab.tsx')],
    note: 'filled face drawn in admin (SyncTab)',
  },
  forestTextXs: {
    origin: [c('admin/geo/AddCoordsPanel.tsx')],
    note: 'text or link face drawn in admin (AddCoordsPanel)',
  },
  forestTextXsAddCoords: {
    origin: [c('admin/geo/AddCoordsPanel.tsx'), c('admin/geo/NonCanonicalsPanel.tsx')],
    note: 'text or link face drawn in admin (AddCoordsPanel and 1 more)',
  },
  forestIconXs: {
    origin: [c('admin/geo/CanonicalReferenceList.tsx')],
    note: 'icon face drawn in admin (CanonicalReferenceList)',
  },
  forestTextXsCanonicalReference: {
    origin: [c('admin/geo/CanonicalReferenceList.tsx')],
    note: 'text or link face drawn in admin (CanonicalReferenceList)',
  },
  redFillXs: {
    origin: [c('admin/geo/CanonicalReferenceList.tsx')],
    note: 'filled face drawn in admin (CanonicalReferenceList)',
  },
  forestTextSm: {
    origin: [c('admin/geo/ResolveDialog.tsx')],
    note: 'text or link face drawn in admin (ResolveDialog)',
  },
  mutedIconXs: {
    origin: [c('admin/lodging/BedInventoryEditor.tsx'), c('admin/lodging/UnitAmenityFieldset.tsx')],
    note: 'icon face drawn in admin (BedInventoryEditor and 1 more)',
  },
  primaryLinkLodgingAliasForm: {
    origin: [c('admin/lodging/LodgingAliasForm.tsx')],
    note: 'text or link face drawn in admin (LodgingAliasForm)',
  },
  mutedText: {
    origin: [c('admin/lodging/LodgingAreasDrawer.tsx'), c('admin/users/PermissionsTab.tsx')],
    note: 'text or link face drawn in admin (LodgingAreasDrawer and 1 more)',
  },
  inkLink: {
    origin: [c('admin/lodging/SessionAttributionRow.tsx')],
    note: 'text or link face drawn in admin (SessionAttributionRow)',
  },
  mutedSoftUnitAreaGroup: {
    origin: [c('admin/lodging/UnitAreaGroup.tsx')],
    note: 'filled face drawn in admin (UnitAreaGroup)',
  },
  mutedLinkSm: {
    origin: [c('admin/lodging/UnitBulkBar.tsx')],
    note: 'text or link face drawn in admin (UnitBulkBar)',
  },
  primaryLinkUnitCapacityFields: {
    origin: [c('admin/lodging/UnitCapacityFields.tsx')],
    note: 'text or link face drawn in admin (UnitCapacityFields)',
  },
  holdersCount: {
    origin: [c('admin/users/PermissionsTab.tsx')],
    note: 'text or link face drawn in admin (PermissionsTab; was file-local HOLDERS_COUNT)',
  },
  warnLinkXs: {
    origin: [c('admin/users/RoleDrawer.tsx')],
    note: 'text or link face drawn in admin (RoleDrawer)',
  },
  primaryLinkXxs: {
    origin: [c('admin/users/RolesMatrix.tsx')],
    note: 'text or link face drawn in admin (RolesMatrix)',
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
  roseOutlineSm: {
    origin: [c('debug/ParseAnalysisFilters.tsx')],
    note: 'outline face drawn in debug tool (ParseAnalysisFilters)',
  },
  inkTextParseAnalysisGrouped: {
    origin: [c('debug/ParseAnalysisGroupedList.tsx')],
    note: 'text or link face drawn in debug tool (ParseAnalysisGroupedList)',
  },
  roseIconSm: {
    origin: [c('debug/ParseAnalysisGroupedList.tsx')],
    note: 'icon face drawn in debug tool (ParseAnalysisGroupedList)',
  },
  forestIconSmParseAnalysisGrouped: {
    origin: [c('debug/ParseAnalysisGroupedList.tsx')],
    note: 'icon face drawn in debug tool (ParseAnalysisGroupedList)',
  },
  reparseBusy: {
    origin: [c('debug/ParseAnalysisList.tsx')],
    note: 'icon face drawn in debug tool (ParseAnalysisList)',
  },
  reparseIdle: {
    origin: [c('debug/ParseAnalysisList.tsx')],
    note: 'icon face drawn in debug tool (ParseAnalysisList)',
  },
  barkIconXs: {
    origin: [c('pipeline-debug/NewTraceModal.tsx')],
    note: 'icon face drawn in debug tool (NewTraceModal)',
  },
  amberTextXs: {
    origin: [c('pipeline-debug/NewTraceModal.tsx')],
    note: 'text or link face drawn in debug tool (NewTraceModal)',
  },
  barkTextSm: {
    origin: [c('pipeline-debug/NewTraceModal.tsx')],
    note: 'text or link face drawn in debug tool (NewTraceModal)',
  },
  pinOn: {
    origin: [c('pipeline-debug/PipelineRunSelector.tsx')],
    note: 'icon face drawn in debug tool (PipelineRunSelector)',
  },
  pinOff: {
    origin: [c('pipeline-debug/PipelineRunSelector.tsx')],
    note: 'icon face drawn in debug tool (PipelineRunSelector)',
  },
  blueFillSm: {
    origin: [c('pipeline-debug/panels/ActionButtons.tsx')],
    note: 'filled face drawn in debug tool (ActionButtons)',
  },
  amberFillSm: {
    origin: [c('pipeline-debug/panels/ActionButtons.tsx')],
    note: 'filled face drawn in debug tool (ActionButtons)',
  },
  primaryTextXsRequestContext: {
    origin: [c('pipeline-debug/sidebar/RequestContext.tsx')],
    note: 'text or link face drawn in debug tool (RequestContext)',
  },
  amberTextXsRequestContext: {
    origin: [c('pipeline-debug/sidebar/RequestContext.tsx')],
    note: 'text or link face drawn in debug tool (RequestContext)',
  },
  mutedTextXsRequestContext: {
    origin: [c('pipeline-debug/sidebar/RequestContext.tsx')],
    note: 'text or link face drawn in debug tool (RequestContext)',
  },
  foldRowXs: {
    origin: [c('pipeline-debug/sidebar/StageNav.tsx')],
    note: 'text or link face drawn in debug tool (StageNav)',
  },
  mutedOutlineSmPipelineDebug: {
    origin: ['frontend/src/pages/summer/PipelineDebugPage.tsx'],
    note: 'outline face drawn in debug tool (PipelineDebugPage)',
  },
  mutedTextSmPipelineDebug: {
    origin: ['frontend/src/pages/summer/PipelineDebugPage.tsx'],
    note: 'text or link face drawn in debug tool (PipelineDebugPage)',
  },
  grayOutlineXsDrillDownDrawer: {
    origin: ['frontend/src/pages/summer/SolverDebugPage/DrillDownDrawer.tsx'],
    note: 'outline face drawn in debug tool (DrillDownDrawer)',
  },
  grayTextDrillDownDrawer: {
    origin: ['frontend/src/pages/summer/SolverDebugPage/DrillDownDrawer.tsx'],
    note: 'text or link face drawn in debug tool (DrillDownDrawer)',
  },
  grayOutlineXsPinnedComparison: {
    origin: ['frontend/src/pages/summer/SolverDebugPage/PinnedComparisonPanel.tsx'],
    note: 'outline face drawn in debug tool (PinnedComparisonPanel)',
  },
  grayOutlineXsSolverFilters: {
    origin: ['frontend/src/pages/summer/SolverDebugPage/SolverFiltersBar.tsx'],
    note: 'outline face drawn in debug tool (SolverFiltersBar)',
  },
  grayFillXs: {
    origin: ['frontend/src/pages/summer/SolverDebugPage/SolverFiltersBar.tsx'],
    note: 'filled face drawn in debug tool (SolverFiltersBar)',
  },
  grayIconSquare: {
    origin: ['frontend/src/pages/summer/SolverDebugPage/SolverRunsTable.tsx'],
    note: 'icon face drawn in debug tool (SolverRunsTable)',
  },
  grayTextSolverRuns: {
    origin: ['frontend/src/pages/summer/SolverDebugPage/SolverRunsTable.tsx'],
    note: 'text or link face drawn in debug tool (SolverRunsTable)',
  },
  redOutlineXs: {
    origin: ['frontend/src/pages/summer/SolverDebugPage/SweepPanel.tsx'],
    note: 'outline face drawn in debug tool (SweepPanel)',
  },
  amberOutlineSm: {
    origin: ['frontend/src/pages/summer/SolverDebugPage/SweepPanel.tsx'],
    note: 'outline face drawn in debug tool (SweepPanel)',
  },
  grayOutlineSm: {
    origin: ['frontend/src/pages/summer/SolverDebugPage/SweepPanel.tsx'],
    note: 'outline face drawn in debug tool (SweepPanel)',
  },
  forestFillSmSweep: {
    origin: ['frontend/src/pages/summer/SolverDebugPage/SweepPanel.tsx'],
    note: 'filled face drawn in debug tool (SweepPanel)',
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

const CSV_META: Record<
  Exclude<CsvLook, 'kit'>,
  { id: string; button: ButtonLook; origin: string[]; note: string }
> = {
  ghostLabel: {
    id: 'csv.ghost-label',
    button: 'lodgeGhostIconText',
    origin: [c('AllCampersView.tsx'), c('CampersView.tsx')],
    note: 'a ghost icon button whose Export label hides below sm',
  },
  ghostIcon: {
    id: 'csv.ghost-icon',
    button: 'lodgeGhostIcon',
    origin: [c('BunkCard.tsx')],
    note: "the board's ghost icon button, icon only",
  },
  mutedPill: {
    id: 'csv.muted-pill',
    button: 'mutedPill',
    origin: ['frontend/src/pages/ScenarioComparisonPage.tsx'],
    note: 'a muted pill with an icon and a label',
  },
  primaryNote: {
    id: 'csv.primary-note',
    button: 'solidCsv',
    origin: [c('metrics/DrillDownModal.tsx')],
    note: 'a primary fill carrying a footnote mark (DefRef onPrimary)',
  },
  hhDownload: {
    id: 'csv.hh-download',
    button: 'hhButton',
    origin: [HOUSEHOLD('HouseholdTabs')],
    note: "the household page's outline button with a small icon and a bare label",
  },
}

const csvEntries: KitEntry[] = (Object.keys(CSV_META) as Array<Exclude<CsvLook, 'kit'>>).map(
  (look) => ({
    id: CSV_META[look].id,
    family: 'csv',
    export: 'CsvButton',
    variant: look,
    status: 'provisional',
    origin: CSV_META[look].origin,
    nearest: [finalId('CsvButton'), buttonId(CSV_META[look].button)],
    note: CSV_META[look].note,
    specimen: () => (
      <CsvButton
        look={look}
        onDownload={noop}
        title="Export to CSV"
        label="Download Postings"
        {...(look === 'primaryNote' ? { note: 2 } : {})}
      />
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
  onPrimary: {
    id: 'note.on-primary',
    origin: [c('metrics/DrillDownModal.tsx')],
    note: 'the kit mark at 75% opacity, inside a primary fill button',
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

const FORECAST_PAGE = 'frontend/src/pages/metrics/registration/ForecastPage.tsx'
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
  localeDate: {
    origin: [c('RequestReviewPanel.tsx'), c('SplitRequestModal.tsx'), s('utils/rawDataDates.ts')],
    note: "the browser locale's default date, 7/4/2026 in en-US",
  },
  localeDateTime: {
    origin: [c('camper/ParsedRequestsPanel.tsx'), POST_VALIDATION],
    note: "the browser locale's default date and time",
  },
  localeMonthDayTime: {
    origin: [s('pages/summer/SolverDebugPage/runTitle.ts')],
    note: 'browser locale: short month, day, hour, 2-digit minute',
  },
  localeMonthDayTime2: {
    origin: [c('pipeline-debug/PipelineRunSelector.tsx')],
    note: 'browser locale: short month, day, 2-digit hour and minute',
  },
  localeMonthDayTime2Date: {
    origin: [c('admin/SheetsTab.tsx')],
    note: 'as localeMonthDayTime2, through toLocaleDateString',
  },
  localeYearMonthDayTime2: {
    origin: [c('debug/PromptEditorTab.tsx')],
    note: 'browser locale: year, short month, day, 2-digit hour and minute',
  },
  usMonthDayYearTime2Date: {
    origin: [c('ScenarioManagementModal.tsx')],
    note: 'en-US short month, day, year, 2-digit hour and minute',
  },
  usMonthDayTime: {
    origin: [s('utils/formatTimestamp.ts')],
    note: 'en-US short month, day, hour, 2-digit minute (the caller swaps in " at ")',
  },
  usMonthDay: {
    origin: [
      s('pages/metrics/trends/VelocityPage.tsx'),
      s('pages/metrics/trends/CancellationVelocityPage.tsx'),
      s('utils/chartFormatters.ts'),
      s('hooks/useVelocityChartData.ts'),
      c('notes/subjectNoteModel.ts'),
    ],
    note: 'en-US "Jul 4" in the browser zone, or a passed time zone',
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
  usClock: {
    origin: [c('velocity/velocityLive.ts')],
    note: 'en-US 12-hour clock, 2-digit minute (the caller lowercases it)',
  },
  usWeekdayLongMonthDay: {
    origin: [s('hooks/useRegistrationDates.ts')],
    note: 'en-US long weekday, short month, day',
  },
  usMonthDayYear: {
    origin: [c('weekend/PrintableLodgingBoard.tsx')],
    note: 'en-US "Jul 4, 2026" in the browser zone',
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
  fnsMonthDayTime: {
    origin: [c('admin/SyncTab.tsx'), s('layouts/AppLayout.tsx')],
    note: 'date-fns "MMM d, h:mm a"',
  },
  fnsMonthDayYear: {
    origin: [USERS('UsersTable'), USERS('UserDrawer')],
    note: 'date-fns "MMM d, yyyy"',
  },
}

/** Section 3: a time → formatCampDateTime; a year → formatLongDate; a month and day → formatShortDate; ago → none. */
function dateNearest(key: DateLook): string[] {
  if (key === 'fnsAgo') return []
  if (/Time|Clock/.test(key)) return [finalId('formatCampDateTime')]
  if (key.includes('Year') || key === 'localeDate') return [finalId('formatLongDate')]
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
