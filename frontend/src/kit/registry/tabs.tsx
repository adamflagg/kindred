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
  sub: 'sub-well',
  'on-band': 'on-band',
  'on-band-icon': 'on-band-well',
  fold: 'fold',
  jump: 'jump',
  'tint-strip': 'tint-strip',
  'tint-side': 'tint-side',
}

const WITH_COUNT: readonly PageTabLook[] = ['pill', 'on-band', 'tint-strip']
const WITH_ICON: readonly PageTabLook[] = [
  'pill',
  'sub',
  'on-band',
  'on-band-icon',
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

/** The bars of the two settled rows (C2). */
const SETTLED_BARS: readonly PageTabBarLook[] = ['row', 'rule-row', 'sub-rule', 'sub-well']

function bar(key: PageTabBarLook, origin: string[], nearest: string[], note: string): KitEntry {
  return {
    id: `page-tabs.bar-${key}`,
    family: 'page-tabs',
    export: 'PAGE_TAB_BAR',
    variant: key,
    status: SETTLED_BARS.includes(key) ? 'final' : 'provisional',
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
      'components/ManageLayout.tsx',
      'components/admin/lodging/WeekendSetupPage.tsx',
      'components/session/SessionTabs.tsx',
      'pages/WeekendRosterPage.tsx',
      'components/metrics/MetricsTypeTabs.tsx',
      'components/debug/DebugTabs.tsx',
      'components/pipeline-debug/panels/IntentTabs.tsx',
      'components/pipeline-debug/NewTraceModal.tsx',
    ],
    ['page-tabs.sub'],
    'the standard tab (KIT_TAB_ACTIVE / KIT_TAB_IDLE, which have no seed entry); C2 merged pill-session and the four underline looks into it'
  ),
  look(
    'sub',
    'final',
    [
      'components/metrics/MetricsSubNav.tsx',
      'components/admin/geo/GeoManagementPage.tsx',
      'components/admin/lodging/JotformPanel.tsx',
    ],
    ['switch.segmented'],
    'a row of tabs under another: small green in the grey well (owner, 2026-12-22)'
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
      'components/metrics/MetricsTypeTabs.tsx',
    ],
    ['page-tabs.bar-rule-row'],
    'inner tab row, gap 1.5, centred'
  ),
  bar(
    'rule-row',
    [
      'components/camperships/shell/AidTabNav.tsx',
      'components/ManageLayout.tsx',
      'components/admin/lodging/WeekendSetupPage.tsx',
      'components/debug/DebugTabs.tsx',
      'components/pipeline-debug/panels/IntentTabs.tsx',
      'components/pipeline-debug/NewTraceModal.tsx',
    ],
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
    ['switch.segmented'],
    'the grey well around a second row of tabs'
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
  'well-icon': 'well-wrap',
  joined: 'joined',
  check: null,
  'check-caps': null,
}

const SWITCH_LABELS = ['All', 'Open', 'Closed'] as const

/** Three switches, the second on, in the well its call sites use. */
function switches(variant: SwitchLook): ReactNode {
  const items = SWITCH_LABELS.map((label, i) => (
    <SwitchButton
      key={label}
      look={variant}
      on={i === 1}
      onClick={noop}
      icon={variant === 'well-icon' ? Info : undefined}
    >
      {label}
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
        <SwitchButton look="joined" on onClick={noop}>
          {`Well ${key}`}
        </SwitchButton>,
        <SwitchButton look="joined" on={false} onClick={noop}>
          Other
        </SwitchButton>
      ),
  }
}

/** What the one pick-one strip (`Segmented`, `switch.segmented`) left behind (C2, owner 2026-12-23). */
export const switchEntries: KitEntry[] = [
  swLook(
    'well-icon',
    ['components/weekend/HouseholdRosterTable.tsx'],
    ['switch.segmented'],
    'several can be ticked, each with a leading icon'
  ),
  swLook(
    'joined',
    ['pages/metrics/trends/VelocityPage.tsx'],
    ['switch.segmented'],
    'joined bordered buttons; the page is out of the switch pass'
  ),
  swLook(
    'check',
    ['components/RequestReviewPanel.tsx'],
    ['switch.check-caps'],
    'several can be ticked; check icon when on'
  ),
  swLook(
    'check-caps',
    ['components/RequestReviewPanel.tsx'],
    ['switch.check'],
    'several can be ticked; check icon when on, capitalised'
  ),
  swWell(
    'well-wrap',
    ['components/weekend/HouseholdRosterTable.tsx'],
    ['switch.segmented'],
    'muted well that wraps'
  ),
  swWell(
    'joined',
    ['pages/metrics/trends/VelocityPage.tsx'],
    ['switch.segmented'],
    'bordered strip of joined buttons'
  ),
]

entries.push(...switchEntries)

export const captured: readonly KitFamily[] = ['page-tabs', 'switch']
