import { Globe, Tent, User } from 'lucide-react'

import { DisclosureButton, DisclosureDetails, DisclosureSection } from '../Disclosure'
import { Avatar, InitialTile, type InitialTileSize } from '../Avatar'
import { Keycap } from '../Keycap'
import { KeyValueBlock, KeyValueGroup, KeyValueList, KeyValueRow } from '../KeyValue'
import {
  LanderFigure,
  LanderFigureStrip,
  LanderGroup,
  LanderRow,
  LanderStatusHead,
  type LanderFigureColumn,
  type LanderTone,
} from '../Lander'
import { PagerInline } from '../PagerInline'
import { SplitPane } from '../SplitPane'
import { TimelineDot, TimelineGrid, TimelineRail, type TimelineRow } from '../Timeline'
import type { KitFamily } from './families'
import type { KitEntry } from './types'

// Registry file: specimens are functions returning elements, no class strings, no network.

const SUMMER_LIST = 'frontend/src/components/SessionList.tsx'
const WEEKEND_LIST = 'frontend/src/pages/WeekendSessionList.tsx'

const figure = (
  column: LanderFigureColumn,
  kebab: string,
  origin: string,
  nearest: string[],
  note: string,
  body: string | undefined
): KitEntry => ({
  id: `lander.figure-${kebab}`,
  family: 'lander',
  export: 'LanderFigure',
  variant: column,
  status: 'provisional',
  origin: [origin],
  nearest,
  note,
  specimen: () => (
    <LanderFigure column={column}>
      {body === undefined ? undefined : <span>{body}</span>}
    </LanderFigure>
  ),
})

const tile = (
  id: string,
  size: InitialTileSize,
  origin: string,
  nearest: string[],
  note: string
): KitEntry => ({
  id,
  family: 'avatar',
  export: 'InitialTile',
  variant: size,
  status: 'provisional',
  origin: [origin],
  nearest,
  note,
  specimen: () => (
    <InitialTile size={size} toneClass="bg-sky-500">
      E
    </InitialTile>
  ),
})

const journeyRows: readonly TimelineRow[] = [
  {
    key: '2026',
    year: 2026,
    showYear: true,
    isCurrentYear: true,
    session: 'Session 2',
    subtitle: undefined,
    cabin: 'Cedar',
    cabinRecorded: undefined,
    status: undefined,
    showNow: true,
  },
  {
    key: '2025',
    year: 2025,
    showYear: true,
    isCurrentYear: false,
    session: 'Session 2',
    subtitle: undefined,
    cabin: 'Birch',
    cabinRecorded: undefined,
    status: undefined,
    showNow: false,
  },
  {
    key: '2024',
    year: 2024,
    showYear: true,
    isCurrentYear: false,
    session: 'Session 1',
    subtitle: undefined,
    cabin: undefined,
    cabinRecorded: undefined,
    status: {
      letter: 'W',
      tone: 'amber-100.amber-800.d-amber-900_30.amber-300',
      title: 'Waitlisted',
    },
    showNow: false,
  },
]

const landerTone: LanderTone = {
  bg: 'bg-forest-50 dark:bg-forest-900/50',
  border: 'border-forest-200 dark:border-forest-700',
  text: 'text-forest-700 dark:text-forest-200',
  iconBg: 'bg-forest-100 dark:bg-forest-700',
}

// className is a required prop but a specimen passes no class strings (registry.guard), so it is spread.
const noExtras = { className: '' }

const seasonRow = (year: number, session: string): TimelineRow => ({
  key: String(year),
  year,
  showYear: true,
  isCurrentYear: false,
  session,
  subtitle: undefined,
  cabin: undefined,
  cabinRecorded: undefined,
  status: undefined,
  showNow: false,
  endAction: <button type="button">See members</button>,
})

export const entries: KitEntry[] = [
  {
    id: 'avatar.user',
    family: 'avatar',
    export: 'Avatar',
    variant: 'user',
    status: 'provisional',
    origin: ['frontend/src/components/admin/users/UserAvatar.tsx'],
    nearest: ['avatar.nav-bar'],
    note: 'round, hash tone, px size, falls back on load error',
    specimen: () => (
      <Avatar variant="user" src="" alt="" fallback="E" toneClass="bg-sky-100 text-sky-700" />
    ),
  },
  {
    id: 'avatar.nav-bar',
    family: 'avatar',
    export: 'Avatar',
    variant: 'navBar',
    status: 'provisional',
    origin: ['frontend/src/layouts/AppLayout.tsx'],
    nearest: ['avatar.nav-menu', 'avatar.user'],
    note: 'white-on-forest rounded-xl, icon fallback',
    specimen: () => <Avatar variant="navBar" src="" alt="Emma Johnson" fallback={<User />} />,
  },
  {
    id: 'avatar.nav-menu',
    family: 'avatar',
    export: 'Avatar',
    variant: 'navMenu',
    status: 'provisional',
    origin: ['frontend/src/layouts/AppLayout.tsx'],
    nearest: ['avatar.nav-bar'],
    note: 'primary/10 tint, h-10',
    specimen: () => <Avatar variant="navMenu" src="" alt="Emma Johnson" fallback={<User />} />,
  },
  tile(
    'avatar.tile-hero',
    'hero',
    'frontend/src/components/camper/HeroHeader.tsx',
    ['avatar.tile-panel-hero'],
    'h-20 → sm:h-24, ring-4'
  ),
  tile(
    'avatar.tile-panel-hero',
    'panelHero',
    'frontend/src/components/CamperDetailsPanel.tsx',
    ['avatar.tile-hero'],
    'same as hero at h-16, text-2xl, no sm step'
  ),
  tile(
    'avatar.tile-panel-head',
    'panelHead',
    'frontend/src/components/CamperDetailsPanel.tsx',
    ['avatar.tile-panel-hero'],
    'h-12 rounded-xl ring-2'
  ),
  tile(
    'avatar.tile-sibling',
    'sibling',
    'frontend/src/components/camper/SiblingsPanel.tsx',
    ['avatar.tile-sibling-sm'],
    'h-10, no shadow'
  ),
  tile(
    'avatar.tile-sibling-sm',
    'siblingSm',
    'frontend/src/components/CamperDetailsPanel.tsx',
    ['avatar.tile-sibling'],
    'h-8 rounded-lg shadow-sm'
  ),
  {
    id: 'timeline.grid-full',
    family: 'timeline',
    export: 'TimelineGrid',
    variant: 'full',
    status: 'provisional',
    origin: ['frontend/src/components/camper/JourneyRows.tsx'],
    nearest: ['timeline.grid-compact'],
    note: 'one 5-column grid, gradient rail',
    specimen: () => <TimelineGrid rows={journeyRows} />,
  },
  {
    id: 'timeline.grid-compact',
    family: 'timeline',
    export: 'TimelineGrid',
    variant: 'compact',
    status: 'provisional',
    origin: ['frontend/src/components/camper/JourneyRows.tsx'],
    nearest: ['timeline.grid-full'],
    note: 'one size down, flat rail, no subtitle',
    specimen: () => <TimelineGrid variant="compact" rows={journeyRows} />,
  },
  {
    id: 'timeline.grid-end-action',
    family: 'timeline',
    export: 'TimelineGrid',
    variant: 'compact',
    status: 'final',
    origin: ['frontend/src/components/weekend/HouseholdHistorySection.tsx'],
    nearest: ['timeline.grid-compact'],
    note: 'one line a season: a control at the end of the line, words where there is no cabin',
    specimen: () => (
      <TimelineGrid
        variant="compact"
        rows={[
          { ...seasonRow(2026, 'FC1'), cabin: 'Cedar Lodge', isCurrentYear: true },
          { ...seasonRow(2025, 'FC2'), noCabin: 'No cabin on file' },
        ]}
      />
    ),
  },
  {
    id: 'timeline.rail-gradient',
    family: 'timeline',
    export: 'TimelineRail',
    variant: 'gradient',
    status: 'provisional',
    origin: ['frontend/src/components/camper/JourneyRows.tsx'],
    nearest: ['timeline.rail-flat'],
    note: "identical line to grid-full's",
    specimen: () => (
      <TimelineRail line="gradient">
        <span>Emma Johnson, 2026</span>
      </TimelineRail>
    ),
  },
  {
    id: 'timeline.rail-flat',
    family: 'timeline',
    export: 'TimelineRail',
    variant: 'flat',
    status: 'provisional',
    origin: ['frontend/src/components/camper/JourneyRows.tsx'],
    nearest: ['timeline.rail-gradient'],
    note: "compact's solid line",
    specimen: () => (
      <TimelineRail line="flat">
        <span>Emma Johnson, 2026</span>
      </TimelineRail>
    ),
  },
  {
    id: 'timeline.dot',
    family: 'timeline',
    export: 'TimelineDot',
    status: 'provisional',
    origin: ['frontend/src/components/camper/JourneyRows.tsx'],
    nearest: [],
    note: 'four tones',
    specimen: () => <TimelineDot tone="current" />,
  },
  {
    id: 'lander.group',
    family: 'lander',
    export: 'LanderGroup',
    status: 'provisional',
    origin: [
      'frontend/src/components/SessionList.tsx',
      'frontend/src/pages/WeekendSessionList.tsx',
    ],
    nearest: [],
    note: 'row-group rule, identical in both programs',
    specimen: () => (
      <LanderGroup>
        <span>Session 2</span>
      </LanderGroup>
    ),
  },
  {
    id: 'lander.head-summer',
    family: 'lander',
    export: 'LanderStatusHead',
    variant: 'summer',
    status: 'provisional',
    origin: ['frontend/src/components/SessionList.tsx'],
    nearest: ['lander.head-weekend', 'page-head.section-head'],
    note: 'inline subtitle, count right',
    specimen: () => (
      <LanderStatusHead
        variant="summer"
        tone={landerTone}
        icon={Tent}
        label="Upcoming"
        subtitle="Ready for bunking"
        count={2}
      />
    ),
  },
  {
    id: 'lander.head-weekend',
    family: 'lander',
    export: 'LanderStatusHead',
    variant: 'weekend',
    status: 'provisional',
    origin: ['frontend/src/pages/WeekendSessionList.tsx'],
    nearest: ['lander.head-summer'],
    note: 'h-7 icon box, count after label, subtitle below',
    specimen: () => (
      <LanderStatusHead
        variant="weekend"
        tone={landerTone}
        icon={Tent}
        label="Upcoming"
        subtitle="Ready for bunking"
        count={2}
      />
    ),
  },
  {
    id: 'lander.row-summer',
    family: 'lander',
    export: 'LanderRow',
    variant: 'summer',
    status: 'provisional',
    origin: ['frontend/src/components/SessionList.tsx'],
    nearest: ['lander.row-weekend'],
    note: 'chevron h-4 → sm:h-5, nudges on hover',
    specimen: () => (
      <LanderRow
        variant="summer"
        to="/summer/session/session-2"
        {...noExtras}
        tileClass="bg-forest-100 dark:bg-forest-800/60"
        icon={<Tent />}
      >
        <div>Session 2</div>
      </LanderRow>
    ),
  },
  {
    id: 'lander.row-weekend',
    family: 'lander',
    export: 'LanderRow',
    variant: 'weekend',
    status: 'provisional',
    origin: ['frontend/src/pages/WeekendSessionList.tsx'],
    nearest: ['lander.row-summer'],
    note: 'chevron h-5, colour-only hover',
    specimen: () => (
      <LanderRow
        variant="weekend"
        to="/weekend/family-camp-1"
        {...noExtras}
        tileClass="bg-forest-100 dark:bg-forest-800/60"
        icon={<Tent />}
      >
        <div>Family Camp 1</div>
      </LanderRow>
    ),
  },
  figure(
    'campers',
    'campers',
    SUMMER_LIST,
    ['lander.figure-placed'],
    'w-[200px], right-aligned, gap-3',
    '12/14'
  ),
  figure('cabins', 'cabins', SUMMER_LIST, ['lander.figure-spaces'], 'w-[160px], centred', '4 · 48'),
  figure(
    'newRet',
    'new-ret',
    SUMMER_LIST,
    ['lander.figure-cabins'],
    'w-[140px], muted text-xs, left-aligned',
    '5 new / 9 ret'
  ),
  figure(
    'pending',
    'pending',
    SUMMER_LIST,
    ['lander.figure-blank'],
    'w-[500px] stand-in for the three columns while statistics load',
    undefined
  ),
  figure(
    'blank',
    'blank',
    SUMMER_LIST,
    ['lander.figure-pending'],
    'w-[500px] empty block when a card has no statistics',
    undefined
  ),
  figure(
    'badges',
    'badges',
    SUMMER_LIST,
    ['lander.figure-need-cabin'],
    'w-[140px] chip column, no flex-shrink-0',
    '2 review'
  ),
  figure(
    'placed',
    'placed',
    WEEKEND_LIST,
    ['lander.figure-campers'],
    'w-[150px], right-aligned, gap-1.5',
    '50/60 placed'
  ),
  figure(
    'spaces',
    'spaces',
    WEEKEND_LIST,
    ['lander.figure-cabins'],
    'w-[120px], centred',
    '79 spaces'
  ),
  figure(
    'needCabin',
    'need-cabin',
    WEEKEND_LIST,
    ['lander.figure-badges'],
    'w-[110px] chip column, no flex-shrink-0, no gap',
    '10 need a cabin'
  ),
  {
    id: 'lander.figure-strip',
    family: 'lander',
    export: 'LanderFigureStrip',
    status: 'provisional',
    origin: [SUMMER_LIST],
    nearest: ['lander.figure-campers'],
    note: 'summer mobile stats line under the dates, sm:hidden',
    specimen: () => (
      <LanderFigureStrip>
        <span>12/14</span>
        <span>4</span>
      </LanderFigureStrip>
    ),
  },
  {
    id: 'keyvalue.debug',
    family: 'keyvalue',
    export: 'KeyValueRow',
    variant: 'debug',
    status: 'provisional',
    origin: ['frontend/src/components/pipeline-debug/panels/DataRow.tsx'],
    nearest: ['keyvalue.split', 'field.editor-field'],
    note: 'baseline-aligned label · value',
    specimen: () => (
      <KeyValueRow variant="debug" label="Camper">
        Emma Johnson
      </KeyValueRow>
    ),
  },
  {
    id: 'keyvalue.stacked',
    family: 'keyvalue',
    export: 'KeyValueRow',
    variant: 'stacked',
    status: 'provisional',
    origin: ['frontend/src/components/camper/ParsedRequestsPanel.tsx'],
    nearest: ['keyvalue.debug'],
    note: 'label above value, warning tone',
    specimen: () => (
      <KeyValueRow variant="stacked" label="Target" warning>
        Liam Garcia
      </KeyValueRow>
    ),
  },
  {
    id: 'keyvalue.split',
    family: 'keyvalue',
    export: 'KeyValueRow',
    variant: 'split',
    status: 'provisional',
    origin: ['frontend/src/components/weekend/MapUnitPopover.tsx'],
    nearest: ['keyvalue.debug'],
    note: 'dt left, dd right, in a dl',
    specimen: () => (
      <KeyValueList>
        <KeyValueRow variant="split" label="Area">
          Cedar
        </KeyValueRow>
      </KeyValueList>
    ),
  },
  {
    id: 'keyvalue.list',
    family: 'keyvalue',
    export: 'KeyValueList',
    status: 'provisional',
    origin: ['frontend/src/components/weekend/MapUnitPopover.tsx'],
    nearest: ['keyvalue.group'],
    note: 'the dl, text-xs',
    specimen: () => (
      <KeyValueList>
        <KeyValueRow variant="split" label="Sleeps">
          4
        </KeyValueRow>
      </KeyValueList>
    ),
  },
  {
    id: 'keyvalue.group',
    family: 'keyvalue',
    export: 'KeyValueGroup',
    status: 'provisional',
    origin: ['frontend/src/components/pipeline-debug/panels/DataRow.tsx'],
    nearest: ['page-head.section-head'],
    note: '10px tracked uppercase label',
    specimen: () => (
      <KeyValueGroup label="Input">
        <span>Olivia Chen</span>
      </KeyValueGroup>
    ),
  },
  {
    id: 'keyvalue.block',
    family: 'keyvalue',
    export: 'KeyValueBlock',
    status: 'provisional',
    origin: ['frontend/src/components/camper/RawDataPanel.tsx'],
    nearest: ['keyvalue.stacked'],
    note: 'label + meta line, value in a muted box',
    specimen: () => (
      <dl>
        <KeyValueBlock label="Notes" meta={<span>Synced: today</span>}>
          Cabin with Olivia Chen
        </KeyValueBlock>
      </dl>
    ),
  },
  {
    id: 'disclosure.section',
    family: 'disclosure',
    export: 'DisclosureSection',
    status: 'provisional',
    origin: ['frontend/src/components/pipeline-debug/panels/CollapsibleSection.tsx'],
    nearest: ['table.fold-toggle', 'disclosure.row-end'],
    note: 'owns its open state',
    specimen: () => (
      <DisclosureSection title="Raw" defaultOpen>
        <span>Emma Johnson</span>
      </DisclosureSection>
    ),
  },
  {
    id: 'disclosure.accent',
    family: 'disclosure',
    export: 'DisclosureButton',
    variant: 'accent',
    status: 'provisional',
    origin: ['frontend/src/components/CamperDetailsPanel.tsx'],
    nearest: ['disclosure.band'],
    note: 'tinted pill, hover scale',
    specimen: () => (
      <DisclosureButton
        variant="accent"
        open={false}
        onToggle={() => {}}
        title="Notes"
        icon={Globe}
        note={2}
        toneClass="bg-forest-50 dark:bg-forest-900/60 text-forest-700 dark:text-forest-100"
      />
    ),
  },
  {
    id: 'disclosure.band',
    family: 'disclosure',
    export: 'DisclosureButton',
    variant: 'band',
    status: 'provisional',
    origin: [
      'frontend/src/components/metrics/geo/GeoDetailList.tsx',
      'frontend/src/components/metrics/geo/GeoComparisonDetailList.tsx',
    ],
    nearest: ['card.fold-card', 'disclosure.section'],
    note: 'muted band, caret first',
    specimen: () => (
      <DisclosureButton variant="band" open={false} onToggle={() => {}} title="Cedar" note={3} />
    ),
  },
  {
    id: 'disclosure.phase',
    family: 'disclosure',
    export: 'DisclosureButton',
    variant: 'phase',
    status: 'provisional',
    origin: ['frontend/src/components/admin/SyncTab.tsx'],
    nearest: ['disclosure.row-end'],
    note: '-rotate-90 caret',
    specimen: () => (
      <DisclosureButton
        variant="phase"
        open={false}
        onToggle={() => {}}
        title="Phase 1"
        icon={Globe}
        note="3 jobs"
      />
    ),
  },
  {
    id: 'disclosure.row-end',
    family: 'disclosure',
    export: 'DisclosureButton',
    variant: 'rowEnd',
    status: 'provisional',
    origin: ['frontend/src/components/admin/SyncTab.tsx'],
    nearest: ['disclosure.phase'],
    note: 'caret at the end, rotate-180',
    specimen: () => (
      <DisclosureButton
        variant="rowEnd"
        open
        onToggle={() => {}}
        title="Global"
        icon={Globe}
        note="auto-synced"
      />
    ),
  },
  {
    id: 'disclosure.icon-only',
    family: 'disclosure',
    export: 'DisclosureButton',
    variant: 'iconOnly',
    status: 'provisional',
    origin: ['frontend/src/pages/summer/SolverDebugPage/SweepPanel.tsx'],
    nearest: ['table.fold-toggle'],
    note: 'gray caret, aria-label',
    specimen: () => <DisclosureButton variant="iconOnly" open={false} onToggle={() => {}} />,
  },
  {
    id: 'disclosure.details-danger',
    family: 'disclosure',
    export: 'DisclosureDetails',
    variant: 'danger',
    status: 'provisional',
    origin: ['frontend/src/components/PreValidationResultsModal.tsx'],
    nearest: ['disclosure.details-warn'],
    note: 'red box, count pill',
    specimen: () => (
      <DisclosureDetails variant="danger" summary="Olivia Chen" count={1} open>
        <span>Detail</span>
      </DisclosureDetails>
    ),
  },
  {
    id: 'disclosure.details-warn',
    family: 'disclosure',
    export: 'DisclosureDetails',
    variant: 'warn',
    status: 'provisional',
    origin: ['frontend/src/components/PreValidationResultsModal.tsx'],
    nearest: ['disclosure.details-danger'],
    note: 'amber twin',
    specimen: () => (
      <DisclosureDetails variant="warn" summary="Liam Garcia" count={1} open>
        <span>Detail</span>
      </DisclosureDetails>
    ),
  },
  {
    id: 'disclosure.details-plain',
    family: 'disclosure',
    export: 'DisclosureDetails',
    variant: 'plain',
    status: 'provisional',
    origin: ['frontend/src/pages/summer/SolverDebugPage/DrillDownDrawer.tsx'],
    nearest: ['disclosure.section'],
    note: 'gray box, uppercase summary',
    specimen: () => (
      <DisclosureDetails variant="plain" summary="Config snapshot">
        <span>Detail</span>
      </DisclosureDetails>
    ),
  },
  {
    id: 'kbd.in-field',
    family: 'kbd',
    export: 'Keycap',
    variant: 'inField',
    status: 'provisional',
    origin: ['frontend/src/components/camperships/shell/JumpBox.tsx'],
    nearest: ['kbd.inline'],
    note: 'bordered, absolute right-2',
    specimen: () => <Keycap variant="inField">/</Keycap>,
  },
  {
    id: 'kbd.inline',
    family: 'kbd',
    export: 'Keycap',
    variant: 'inline',
    status: 'provisional',
    origin: ['frontend/src/components/debug/PromptEditorTab.tsx'],
    nearest: ['kbd.in-field'],
    note: 'bark fill',
    specimen: () => <Keycap variant="inline">Ctrl+S</Keycap>,
  },
  {
    id: 'kbd.key',
    family: 'kbd',
    export: 'Keycap',
    variant: 'key',
    status: 'final',
    origin: [],
    nearest: ['kbd.in-field'],
    note: 'one key in a legend line: bordered, a heavier foot',
    specimen: () => <Keycap variant="key">←</Keycap>,
  },
  {
    id: 'layout.split',
    family: 'layout',
    export: 'SplitPane',
    status: 'provisional',
    origin: ['frontend/src/components/admin/geo/GeoManagementPage.tsx'],
    nearest: [],
    note: 'two scroll columns, rule between',
    specimen: () => <SplitPane left={<span>Left column</span>} right={<span>Right column</span>} />,
  },
  {
    id: 'pager.inline',
    family: 'pager',
    export: 'PagerInline',
    status: 'provisional',
    origin: ['frontend/src/components/admin/users/UsersTable.tsx'],
    nearest: ['table.pagination'],
    note: 'chevron ends, bold range, no rows-per-page, unclassed gap',
    specimen: () => (
      <PagerInline
        count={
          <>
            <b>1–20</b> of <b>45</b>
          </>
        }
        page={2}
        pages={3}
        onPageChange={() => undefined}
        placementClass="ml-auto"
      />
    ),
  },
]
export const captured: readonly KitFamily[] = [
  'avatar',
  'timeline',
  'lander',
  'keyvalue',
  'disclosure',
  'kbd',
  'layout',
  'pager',
]
