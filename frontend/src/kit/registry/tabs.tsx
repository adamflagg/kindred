import { createElement, type ReactNode } from 'react'
import { Info } from 'lucide-react'
import type { KitEntry } from './types'
import type { KitFamily } from './families'
import {
  PAGE_TAB_BAR,
  PAGE_TAB_PART,
  PageTab,
  type PageTabBarLook,
  type PageTabLook,
} from '../PageTab'
import { SWITCH_WELL, SwitchButton, type SwitchLook, type SwitchWellLook } from '../SwitchButton'

const noop = () => undefined
const LABELS = ['Overview', 'Details', 'History'] as const
const COUNTS = [12, 3, undefined] as const
const SRC = 'frontend/src/'

/** The bar a look's call sites draw around its tabs. */
const BAR_OF: Readonly<Record<PageTabLook, PageTabBarLook>> = {
  pill: 'rule-row',
  'pill-session': 'row',
  sub: 'sub-well',
  raised: 'raised-well',
  'on-band': 'on-band',
  'on-band-icon': 'on-band-well',
  'underline-forest': 'underline-forest',
  'underline-filled': 'underline-filled',
  'underline-blue': 'underline-blue',
  'underline-amber': 'underline-amber',
  fold: 'fold',
  jump: 'jump',
  'tint-strip': 'tint-strip',
  'tint-side': 'tint-side',
}

const WITH_COUNT: readonly PageTabLook[] = ['pill', 'on-band', 'tint-strip']
const WITH_ICON: readonly PageTabLook[] = [
  'pill',
  'pill-session',
  'sub',
  'raised',
  'on-band',
  'on-band-icon',
  'underline-filled',
  'tint-strip',
  'tint-side',
]

/** Three tabs, the second on, in the bar its call sites use. */
function tabs(look: PageTabLook): ReactNode {
  return createElement(
    'nav',
    { className: PAGE_TAB_BAR[BAR_OF[look]] },
    LABELS.map((label, i) => (
      <PageTab
        key={label}
        look={look}
        active={i === 1}
        onClick={noop}
        icon={WITH_ICON.includes(look) ? Info : undefined}
        count={WITH_COUNT.includes(look) ? COUNTS[i] : undefined}
        meta={look === 'tint-side' ? 'Fictional meta' : undefined}
      >
        {label}
      </PageTab>
    ))
  )
}

function look(
  variant: PageTabLook,
  status: KitEntry['status'],
  origin: string[],
  nearest: string[],
  note: string
): KitEntry {
  return {
    id: `page-tabs.${variant}`,
    family: 'page-tabs',
    export: 'PageTab',
    variant,
    status,
    origin: origin.map((p) => SRC + p),
    nearest,
    note,
    specimen: () => tabs(variant),
  }
}

function bar(key: PageTabBarLook, origin: string[], nearest: string[], note: string): KitEntry {
  return {
    id: `page-tabs.bar-${key}`,
    family: 'page-tabs',
    export: 'PAGE_TAB_BAR',
    variant: key,
    status: 'provisional',
    origin: origin.map((p) => SRC + p),
    nearest,
    note,
    specimen: () =>
      createElement(
        'nav',
        { className: PAGE_TAB_BAR[key] },
        <PageTab look="pill" active onClick={noop}>
          {`Bar ${key}`}
        </PageTab>
      ),
  }
}

function part(
  key: keyof typeof PAGE_TAB_PART,
  slug: string,
  origin: string[],
  nearest: string[],
  note: string
): KitEntry {
  return {
    id: `page-tabs.part-${slug}`,
    family: 'page-tabs',
    export: 'PAGE_TAB_PART',
    variant: key,
    status: 'provisional',
    origin: origin.map((p) => SRC + p),
    nearest,
    note,
    specimen: () => createElement('span', { className: PAGE_TAB_PART[key] }, 'Fictional meta'),
  }
}

export const entries: KitEntry[] = [
  look(
    'pill',
    'final',
    [
      'components/camperships/shell/AidTabNav.tsx',
      'components/admin/lodging/LodgingSettingsTab.tsx',
      'components/admin/lodging/JotformPanel.tsx',
    ],
    ['page-tabs.pill-session'],
    "the kit's own tab look (KIT_TAB_ACTIVE / KIT_TAB_IDLE, which have no seed entry)"
  ),
  look(
    'pill-session',
    'provisional',
    [
      'components/session/SessionTabs.tsx',
      'components/metrics/MetricsTypeTabs.tsx',
      'pages/WeekendRosterPage.tsx',
    ],
    ['page-tabs.pill'],
    'dark hover forest-950/30 emits no rule (the scale stops at 900)'
  ),
  look(
    'sub',
    'provisional',
    ['components/metrics/MetricsSubNav.tsx'],
    ['switch.well'],
    'same item as switch.well plus icon and flex; the well has w-fit (nearest also switch.well)'
  ),
  look(
    'raised',
    'provisional',
    ['components/ManageLayout.tsx'],
    ['switch.mini', 'switch.raised-lead'],
    'raised card on a muted well, responsive sizes (nearest also switch.mini, switch.raised-lead)'
  ),
  look(
    'on-band',
    'provisional',
    ['components/Users.tsx'],
    ['page-tabs.on-band-icon'],
    'white on a forest band, count at 500'
  ),
  look(
    'on-band-icon',
    'provisional',
    ['pages/ScenarioComparisonPage.tsx'],
    ['page-tabs.on-band'],
    'label hidden below sm'
  ),
  look(
    'underline-forest',
    'provisional',
    ['components/debug/DebugTabs.tsx'],
    ['page-tabs.underline-filled'],
    'raw gray off state'
  ),
  look(
    'underline-filled',
    'provisional',
    ['components/admin/geo/GeoManagementPage.tsx'],
    ['page-tabs.underline-forest'],
    'filled forest-100 tab on a rule'
  ),
  look(
    'underline-blue',
    'provisional',
    ['components/pipeline-debug/panels/IntentTabs.tsx'],
    ['page-tabs.underline-amber'],
    'blue rule, no dark partner on the border'
  ),
  look(
    'underline-amber',
    'provisional',
    ['components/pipeline-debug/NewTraceModal.tsx'],
    ['page-tabs.underline-blue'],
    'bark palette'
  ),
  look(
    'fold',
    'provisional',
    ['components/camperships/household/HouseholdTabs.tsx'],
    ['page-tabs.tint-side'],
    'toggles closed; draws its own caret; 13.5px bold'
  ),
  look(
    'jump',
    'provisional',
    ['components/camperships/season/rules/ChapterBar.tsx'],
    ['switch.segmented'],
    'Segmented geometry, px-2, gap-1, 600 when on'
  ),
  look(
    'tint-strip',
    'provisional',
    ['components/admin/ConfigTab.tsx'],
    ['page-tabs.tint-side'],
    'mobile strip, count in parentheses'
  ),
  look(
    'tint-side',
    'provisional',
    ['components/admin/ConfigTab.tsx'],
    ['page-tabs.tint-strip'],
    'sidebar card with a meta line'
  ),
  bar(
    'row',
    [
      'components/session/SessionTabs.tsx',
      'pages/WeekendRosterPage.tsx',
      'components/admin/lodging/LodgingSettingsTab.tsx',
      'components/admin/lodging/JotformPanel.tsx',
    ],
    ['page-tabs.bar-row-top'],
    'inner tab row, gap 1.5, centred'
  ),
  bar(
    'row-top',
    ['components/metrics/MetricsTypeTabs.tsx'],
    ['page-tabs.bar-row'],
    'inner tab row, gap 1.5, top-aligned'
  ),
  bar(
    'rule-row',
    ['components/camperships/shell/AidTabNav.tsx'],
    ['page-tabs.bar-row'],
    'KIT_TABBAR rule plus the pill row'
  ),
  bar(
    'sub-rule',
    ['components/metrics/MetricsSubNav.tsx'],
    ['page-tabs.bar-rule-row'],
    'rule under the sub-nav, py-2.5'
  ),
  bar(
    'sub-well',
    ['components/metrics/MetricsSubNav.tsx'],
    ['page-tabs.bar-raised-well'],
    'muted well with a border, w-fit'
  ),
  bar(
    'raised-well',
    ['components/ManageLayout.tsx'],
    ['page-tabs.bar-sub-well'],
    'muted well for raised tabs, full width on small screens'
  ),
  bar(
    'on-band',
    ['components/Users.tsx'],
    ['page-tabs.bar-on-band-well'],
    'row of tabs on the forest band'
  ),
  bar(
    'on-band-well',
    ['pages/ScenarioComparisonPage.tsx'],
    ['page-tabs.bar-on-band'],
    'translucent white well on the forest band'
  ),
  bar(
    'underline-forest-rule',
    ['components/debug/DebugTabs.tsx'],
    ['page-tabs.bar-underline-forest'],
    'rule under the debug tabs'
  ),
  bar(
    'underline-forest',
    ['components/debug/DebugTabs.tsx'],
    ['page-tabs.bar-underline-forest-rule'],
    'debug tab row'
  ),
  bar(
    'underline-filled',
    ['components/admin/geo/GeoManagementPage.tsx'],
    ['page-tabs.bar-underline-blue'],
    'rule with padded tab row'
  ),
  bar(
    'underline-blue',
    ['components/pipeline-debug/panels/IntentTabs.tsx'],
    ['page-tabs.bar-underline-filled'],
    'plain rule, gap 1'
  ),
  bar(
    'underline-amber',
    ['components/pipeline-debug/NewTraceModal.tsx'],
    ['page-tabs.bar-underline-blue'],
    'bark rule, px-6'
  ),
  bar(
    'fold',
    ['components/camperships/household/HouseholdTabs.tsx'],
    ['page-tabs.bar-row'],
    'negative-margin row of fold tabs'
  ),
  bar(
    'jump-bar',
    ['components/camperships/season/rules/ChapterBar.tsx'],
    ['page-tabs.bar-jump'],
    'sticky scrolling bar of jump strips'
  ),
  bar(
    'jump',
    ['components/camperships/season/rules/ChapterBar.tsx'],
    ['page-tabs.bar-jump-bar'],
    '26px strip of 20px chips'
  ),
  bar(
    'tint-strip',
    ['components/admin/ConfigTab.tsx'],
    ['page-tabs.bar-tint-side'],
    'horizontally scrolling strip'
  ),
  bar(
    'tint-side',
    ['components/admin/ConfigTab.tsx'],
    ['page-tabs.bar-tint-strip'],
    'sticky sidebar column'
  ),
  part(
    'foldMeta',
    'fold-meta',
    ['components/camperships/household/HouseholdTabs.tsx'],
    ['page-tabs.part-fold-meta-pills'],
    'meta text beside a fold tab label'
  ),
  part(
    'foldMetaPills',
    'fold-meta-pills',
    ['components/camperships/household/HouseholdTabs.tsx'],
    ['page-tabs.part-fold-meta'],
    'small pill spans inside a fold tab'
  ),
  part(
    'jumpLabel',
    'jump-label',
    ['components/camperships/season/rules/ChapterBar.tsx'],
    ['page-tabs.part-fold-meta'],
    'group label before a jump strip'
  ),
]

/** The well a look's call sites draw around it; none where the group sits in a toolbar row. */
const WELL_OF: Readonly<Record<SwitchLook, SwitchWellLook | null>> = {
  well: 'well',
  'well-icon': 'well-wrap',
  'well-small': 'well-wrap',
  outline: 'outline',
  joined: 'joined',
  loose: null,
  compact: 'inset',
  'tint-left': 'tint',
  'tint-right': 'tint',
  grid: 'grid',
  count: 'count',
  'icon-count': null,
  mini: 'mini',
  'tone-amber': 'bark',
  'tone-forest': 'bark',
  'raised-lead': 'raised',
  stone: null,
  check: null,
  'check-caps': null,
}

const SWITCH_LABELS = ['All', 'Open', 'Closed'] as const
const SWITCH_COUNTS = [12, 3, 0] as const
const WITH_SWITCH_COUNT: readonly SwitchLook[] = ['count', 'stone']
const WITH_SWITCH_ICON: readonly SwitchLook[] = [
  'well-icon',
  'tint-left',
  'tint-right',
  'tone-amber',
  'tone-forest',
]

/** Three switches, the second on, in the well its call sites use. */
function switches(variant: SwitchLook): ReactNode {
  const items = SWITCH_LABELS.map((label, i) => (
    <SwitchButton
      key={label}
      look={variant}
      on={i === 1}
      onClick={noop}
      icon={WITH_SWITCH_ICON.includes(variant) ? Info : undefined}
      count={WITH_SWITCH_COUNT.includes(variant) ? SWITCH_COUNTS[i] : undefined}
      lead={variant === 'raised-lead' ? `Version ${label}` : undefined}
    >
      {variant === 'icon-count' ? SWITCH_COUNTS[i] : label}
    </SwitchButton>
  ))
  const well = WELL_OF[variant]
  return createElement('div', well ? { className: SWITCH_WELL[well] } : null, items)
}

function swLook(variant: SwitchLook, origin: string[], nearest: string[], note: string): KitEntry {
  return {
    id: `switch.${variant}`,
    family: 'switch',
    export: 'SwitchButton',
    variant,
    status: 'provisional',
    origin: origin.map((p) => SRC + p),
    nearest,
    note,
    specimen: () => switches(variant),
  }
}

function swWell(key: SwitchWellLook, origin: string[], nearest: string[], note: string): KitEntry {
  return {
    id: `switch.wells-${key}`,
    family: 'switch',
    export: 'SWITCH_WELL',
    variant: key,
    status: 'provisional',
    origin: origin.map((p) => SRC + p),
    nearest,
    note,
    specimen: () =>
      createElement(
        'div',
        { className: SWITCH_WELL[key] },
        <SwitchButton look="well" on onClick={noop}>
          {`Well ${key}`}
        </SwitchButton>,
        <SwitchButton look="well" on={false} onClick={noop}>
          Other
        </SwitchButton>
      ),
  }
}

export const switchEntries: KitEntry[] = [
  swLook(
    'well',
    ['components/session/AreaFilterBar.tsx'],
    ['page-tabs.sub', 'switch.well-icon'],
    'muted well, primary fill when on'
  ),
  swLook(
    'well-icon',
    ['components/weekend/HouseholdRosterTable.tsx'],
    ['switch.well'],
    'multi-select with a leading icon'
  ),
  swLook(
    'well-small',
    ['components/weekend/HouseholdYearMembersModal.tsx'],
    ['switch.well', 'switch.count'],
    'xs text, px-2.5 py-1'
  ),
  swLook(
    'outline',
    ['components/graph/GenderTabBar.tsx'],
    ['switch.well'],
    'background well, no shadow'
  ),
  swLook(
    'joined',
    ['pages/metrics/trends/VelocityPage.tsx'],
    ['switch.segmented'],
    'joined bordered buttons'
  ),
  swLook(
    'loose',
    ['pages/ScenarioComparisonPage.tsx'],
    ['switch.grid'],
    'no well; muted idle fill'
  ),
  swLook(
    'compact',
    ['components/admin/SyncTab.tsx', 'components/admin/audit/AuditLogTab.tsx'],
    ['switch.segmented', 'switch.mini'],
    'small rounded-md buttons'
  ),
  swLook(
    'tint-left',
    ['components/admin/geo/CanonicalReferenceList.tsx'],
    ['switch.tint-right'],
    'left corner of a tinted pair'
  ),
  swLook(
    'tint-right',
    ['components/admin/geo/CanonicalReferenceList.tsx'],
    ['switch.tint-left'],
    'right corner of a tinted pair'
  ),
  swLook(
    'grid',
    ['components/FeedbackModal.tsx'],
    ['switch.loose'],
    'two-column grid of rounded-xl buttons'
  ),
  swLook(
    'count',
    ['components/admin/users/UsersTable.tsx'],
    ['switch.segmented'],
    'count inside, 13px'
  ),
  swLook(
    'icon-count',
    ['components/weekend/FloatingUnplacedBadge.tsx', 'components/weekend/AssignFamilyModal.tsx'],
    ['switch.well-icon'],
    'icon-only chips, dim at zero'
  ),
  swLook(
    'mini',
    ['components/weekend/FloatingUnplacedBadge.tsx'],
    ['switch.compact', 'page-tabs.raised'],
    'tiny raised-when-on switch'
  ),
  swLook(
    'tone-amber',
    ['components/debug/ParseAnalysisDetail.tsx'],
    ['switch.tone-forest'],
    '10px, amber when on'
  ),
  swLook(
    'tone-forest',
    ['components/debug/ParseAnalysisDetail.tsx'],
    ['switch.tone-amber'],
    '10px, forest when on'
  ),
  swLook(
    'raised-lead',
    ['components/camperships/household/ReceiptVersions.tsx'],
    ['page-tabs.raised'],
    'multi-part version label'
  ),
  swLook(
    'stone',
    ['components/SolverDebugImpossibilityModal.tsx'],
    ['switch.check'],
    'raw stone, no dark partners'
  ),
  swLook(
    'check',
    ['components/RequestReviewPanel.tsx'],
    ['switch.check-caps'],
    'check icon when on'
  ),
  swLook(
    'check-caps',
    ['components/RequestReviewPanel.tsx'],
    ['switch.check'],
    'check icon when on, capitalised'
  ),
  swWell(
    'well',
    ['components/session/AreaFilterBar.tsx'],
    ['switch.wells-well-wrap'],
    'muted well'
  ),
  swWell(
    'well-wrap',
    [
      'components/weekend/HouseholdRosterTable.tsx',
      'components/weekend/HouseholdYearMembersModal.tsx',
    ],
    ['switch.wells-well'],
    'muted well that wraps'
  ),
  swWell(
    'outline',
    ['components/graph/GenderTabBar.tsx'],
    ['switch.wells-well'],
    'background well, hidden below sm'
  ),
  swWell(
    'joined',
    ['pages/metrics/trends/VelocityPage.tsx'],
    ['switch.wells-outline'],
    'bordered strip of joined buttons'
  ),
  swWell('inset', ['components/admin/SyncTab.tsx'], ['switch.wells-well-55'], 'background inset'),
  swWell(
    'well-55',
    ['components/admin/audit/AuditLogTab.tsx'],
    ['switch.wells-well-wrap'],
    'muted well at 55 percent'
  ),
  swWell(
    'tint',
    ['components/admin/geo/CanonicalReferenceList.tsx'],
    ['switch.wells-outline'],
    'stone-bordered pair'
  ),
  swWell('grid', ['components/FeedbackModal.tsx'], ['switch.wells-well'], 'two-column grid'),
  swWell(
    'count',
    ['components/admin/users/UsersTable.tsx'],
    ['switch.wells-well'],
    'muted well for count switches'
  ),
  swWell(
    'mini',
    ['components/weekend/FloatingUnplacedBadge.tsx'],
    ['switch.wells-well'],
    'tiny well pushed right'
  ),
  swWell('bark', ['components/debug/ParseAnalysisDetail.tsx'], ['switch.wells-mini'], 'bark well'),
  swWell(
    'raised',
    ['components/camperships/household/ReceiptVersions.tsx'],
    ['switch.wells-well-55'],
    'tinted well for raised switches'
  ),
]

entries.push(...switchEntries)

export const captured: readonly KitFamily[] = ['page-tabs', 'switch']
