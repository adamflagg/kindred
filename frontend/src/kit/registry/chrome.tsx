import { ClipboardList, Shield, Tent } from 'lucide-react'

import { BackBand, BandLink, BandStat, BandText, PageBand, PageBandFrame } from '../PageBand'
import type { KitFamily } from './families'
import type { KitEntry } from './types'

// Registry file: specimens are functions returning elements, no class strings, no network.
// The guard, gallery and fingerprint wrap every specimen in a MemoryRouter.

const SESSION_LIST = 'frontend/src/components/SessionList.tsx'
const WEEKEND_LIST = 'frontend/src/pages/WeekendSessionList.tsx'

export const entries: KitEntry[] = [
  {
    id: 'page-head.band-lander',
    family: 'page-head',
    export: 'PageBand',
    variant: 'lander',
    status: 'provisional',
    origin: [SESSION_LIST, WEEKEND_LIST, 'frontend/src/components/ManageLayout.tsx'],
    nearest: ['page-head.band-aid', 'page-head.band-bar', 'page-head.page-head'],
    note: 'Sessions/Weekends/Manage band; sm:py-5, p-1.5 sm:p-2 tile; no justify row without stats',
    specimen: () => (
      <PageBand
        variant="lander"
        icon={Tent}
        title="Pine Sessions"
        subtitle="2026 Summer Season"
        stats={<BandStat variant="tiny-label" tone="white" value={120} label="campers" />}
      />
    ),
  },
  {
    id: 'page-head.band-aid',
    family: 'page-head',
    export: 'PageBand',
    variant: 'aid',
    status: 'provisional',
    origin: ['frontend/src/components/camperships/shell/AidPageBand.tsx'],
    nearest: ['page-head.band-lander'],
    note: 'as lander but sm:py-4, 38px centred tile, h1 is a flex row for the as-of pill, note slot',
    specimen: () => (
      <PageBand
        variant="aid"
        icon={Tent}
        title="Season"
        titleAside={<span>As of 1 Jun</span>}
        subtitle="Season 2026"
        note={<p>A note under the subtitle</p>}
      />
    ),
  },
  {
    id: 'page-head.band-bar',
    family: 'page-head',
    export: 'PageBand',
    variant: 'bar',
    status: 'provisional',
    origin: ['frontend/src/components/Users.tsx'],
    nearest: ['page-head.band-lander'],
    note: 'one-row band with right slot (Users tabs); py-3, text-xl always, no sm: steps',
    specimen: () => (
      <PageBand
        variant="bar"
        icon={Shield}
        title="System Access"
        subtitle="Who can sign in"
        stats={<span>Tabs</span>}
      />
    ),
  },
  {
    id: 'page-head.band-frame',
    family: 'page-head',
    export: 'PageBandFrame',
    status: 'provisional',
    origin: [
      'frontend/src/components/AllCampersView.tsx',
      'frontend/src/components/CampersView.tsx',
    ],
    nearest: ['page-head.band-lander'],
    note: 'gradient only, px-6 py-5, holds a search row (C2: toolbar under the band, rule 5)',
    specimen: () => (
      <PageBandFrame>
        <span>Search row</span>
      </PageBandFrame>
    ),
  },
  {
    id: 'page-head.band-stat-tiny',
    family: 'page-head',
    export: 'BandStat',
    variant: 'tiny-label',
    status: 'provisional',
    origin: [SESSION_LIST],
    nearest: ['page-head.band-stat-xs'],
    note: 'label text-[10px] sm:text-xs; C2 hint: plan 02 figure tiles',
    specimen: () => <BandStat variant="tiny-label" tone="white" value={120} label="campers" />,
  },
  {
    id: 'page-head.band-stat-xs',
    family: 'page-head',
    export: 'BandStat',
    variant: 'xs-label',
    status: 'provisional',
    origin: [WEEKEND_LIST],
    nearest: ['page-head.band-stat-tiny'],
    note: 'label text-xs; otherwise identical (accidental difference); C2 hint: plan 02 figure tiles',
    specimen: () => <BandStat variant="xs-label" tone="amber" value={4} label="cabin" />,
  },
  {
    id: 'page-head.band-link',
    family: 'page-head',
    export: 'BandLink',
    status: 'provisional',
    origin: [
      'frontend/src/components/camperships/intake/IntakeBandLink.tsx',
      'frontend/src/pages/camperships/AidFormIntakePage.tsx',
    ],
    nearest: ['page-head.band-text'],
    note: 'forest-200 link in the band right slot',
    specimen: () => (
      <BandLink to="/" title="Go to the intake list">
        Form intake
      </BandLink>
    ),
  },
  {
    id: 'page-head.band-text',
    family: 'page-head',
    export: 'BandText',
    status: 'provisional',
    origin: ['frontend/src/pages/camperships/AidSeasonPage.tsx'],
    nearest: ['page-head.band-link', 'page-head.band-stat-xs'],
    note: 'right-aligned two-line text in the band',
    specimen: () => (
      <BandText>
        <div>Allocated 1,000</div>
        <div>priced by rules v1</div>
      </BandText>
    ),
  },
  {
    id: 'page-head.back-band',
    family: 'page-head',
    export: 'BackBand',
    status: 'provisional',
    origin: ['frontend/src/pages/ScenarioComparisonPage.tsx'],
    nearest: ['page-head.band-bar'],
    note: 'solid forest-800, sticky, rounded-2xl, back arrow; only band with a dark: partner',
    specimen: () => (
      <BackBand
        backTo="/"
        icon={ClipboardList}
        title="Scenario Comparison"
        subtitle="Compare bunk assignments between scenarios"
        right={<span>Toggle</span>}
      />
    ),
  },
]

export const captured: readonly KitFamily[] = []
