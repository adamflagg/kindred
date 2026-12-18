import { Bug, ClipboardList, Globe, Home, Shield, Tent, User } from 'lucide-react'

import { BackBand, BandLink, BandText, PageBand, PageBandFrame } from '../PageBand'
import { ModalHead, PanelHeadFrame, UnitHead } from '../PanelHead'
import { PageTitle, TitleTrees } from '../PageTitle'
import { PrintFrame } from '../PrintFrame'
import { RecordCardHead, RecordHero, RecordHeroFact, RecordHeroLine } from '../RecordHero'
import { SessionHead } from '../SessionHead'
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
        stats={<span>120 campers</span>}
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
    nearest: ['page-head.band-link'],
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
  {
    id: 'page-head.title-debug',
    family: 'page-head',
    export: 'PageTitle',
    variant: 'debug',
    status: 'provisional',
    origin: [
      'frontend/src/pages/summer/ParseAnalysisPage.tsx',
      'frontend/src/pages/summer/PromptEditorPage.tsx',
      'frontend/src/pages/summer/SolverDebugPage/index.tsx',
      'frontend/src/pages/summer/PipelineDebugPage.tsx',
    ],
    nearest: ['page-head.title-geo', 'page-head.title-account'],
    note: 'amber gradient 56px tile, text-2xl Fraunces; C2 hint: the tile resembles empty-state icon tiles',
    specimen: () => (
      <PageTitle
        variant="debug"
        icon={Bug}
        title="Solver Debug"
        subtitle="Internals across past solver runs"
        action={<span>Action</span>}
      />
    ),
  },
  {
    id: 'page-head.title-metrics',
    family: 'page-head',
    export: 'PageTitle',
    variant: 'metrics',
    status: 'provisional',
    origin: ['frontend/src/pages/metrics/MetricsLayout.tsx'],
    nearest: ['page-head.title-geo'],
    note: 'no icon, text-xl sans, scope line',
    specimen: () => (
      <PageTitle variant="metrics" title="Registration" subtitle="2026 season · Summer only" />
    ),
  },
  {
    id: 'page-head.title-geo',
    family: 'page-head',
    export: 'PageTitle',
    variant: 'geo',
    status: 'provisional',
    origin: ['frontend/src/pages/metrics/registration/GeoAnalysis.tsx'],
    nearest: ['page-head.title-metrics', 'page-head.title-account'],
    note: 'inline primary icon, text-2xl sans, no font-display',
    specimen: () => (
      <PageTitle
        variant="geo"
        icon={Globe}
        title="Geographic Analysis"
        subtitle="Explore where your campers come from"
      />
    ),
  },
  {
    id: 'page-head.title-account',
    family: 'page-head',
    export: 'PageTitle',
    variant: 'account',
    status: 'provisional',
    origin: ['frontend/src/components/User.tsx'],
    nearest: ['page-head.title-geo'],
    note: 'in a card-lodge, font-display, sm:text-3xl',
    specimen: () => (
      <PageTitle
        variant="account"
        icon={User}
        title="My Account"
        subtitle="View and manage your profile information"
      />
    ),
  },
  {
    id: 'page-head.title-trees',
    family: 'page-head',
    export: 'TitleTrees',
    status: 'provisional',
    origin: [
      'frontend/src/pages/summer/ParseAnalysisPage.tsx',
      'frontend/src/pages/summer/PromptEditorPage.tsx',
      'frontend/src/pages/summer/SolverDebugPage/index.tsx',
    ],
    nearest: ['page-head.title-debug'],
    note: 'decorative trees behind debug titles; the page root must be relative',
    specimen: () => <TitleTrees />,
  },
  {
    id: 'page-head.record-hero',
    family: 'page-head',
    export: 'RecordHero',
    status: 'provisional',
    origin: ['frontend/src/components/camper/HeroHeader.tsx'],
    nearest: ['page-head.record-card-head', 'page-head.band-lander'],
    note: 'via-forest-800 to-forest-900 hero, facts bar',
    specimen: () => (
      <RecordHero
        back={{ to: '/campers', label: 'Back to All Campers' }}
        avatar={<span>A</span>}
        title="Ada Fern"
        action={<span>Action</span>}
        facts={<RecordHeroFact icon={Home}>Pine Cabin</RecordHeroFact>}
      >
        <RecordHeroLine variant="info">She/her</RecordHeroLine>
      </RecordHero>
    ),
  },
  {
    id: 'page-head.record-hero-line-alias',
    family: 'page-head',
    export: 'RecordHeroLine',
    variant: 'alias',
    status: 'provisional',
    origin: ['frontend/src/components/camper/HeroHeader.tsx'],
    nearest: ['page-head.record-hero-line-info'],
    note: 'text-forest-200 mt-0.5 text-lg',
    specimen: () => <RecordHeroLine variant="alias">Goes by Fern</RecordHeroLine>,
  },
  {
    id: 'page-head.record-hero-line-info',
    family: 'page-head',
    export: 'RecordHeroLine',
    variant: 'info',
    status: 'provisional',
    origin: ['frontend/src/components/camper/HeroHeader.tsx'],
    nearest: ['page-head.record-hero-line-alias'],
    note: 'text-forest-100 mt-2 text-base sm:text-lg',
    specimen: () => <RecordHeroLine variant="info">She/her</RecordHeroLine>,
  },
  {
    id: 'page-head.record-hero-fact',
    family: 'page-head',
    export: 'RecordHeroFact',
    status: 'provisional',
    origin: ['frontend/src/components/camper/HeroHeader.tsx'],
    nearest: ['page-head.record-hero'],
    note: 'icon + text-sm fact, optional link',
    specimen: () => <RecordHeroFact icon={Home}>Pine Cabin</RecordHeroFact>,
  },
  {
    id: 'page-head.record-card-head',
    family: 'page-head',
    export: 'RecordCardHead',
    status: 'provisional',
    origin: ['frontend/src/components/CamperDetail.tsx'],
    nearest: ['page-head.record-hero', 'page-head.title-account'],
    note: 'light card head for a person with no enrolment',
    specimen: () => (
      <RecordCardHead
        back={{ to: '/campers', label: '← Back to All Campers' }}
        title="Person #1000002"
        subtitle="Person ID: 1000002"
      />
    ),
  },
  {
    id: 'page-head.panel-head-embedded',
    family: 'page-head',
    export: 'PanelHeadFrame',
    variant: 'embedded',
    status: 'provisional',
    origin: ['frontend/src/components/CamperDetailsPanel.tsx'],
    nearest: ['page-head.panel-head-slide-in', 'page-head.record-hero'],
    note: 'embedded record panel head; p-4 on the frame, no inner wrapper',
    specimen: () => (
      <PanelHeadFrame variant="embedded">
        <span>Ada Fern</span>
      </PanelHeadFrame>
    ),
  },
  {
    id: 'page-head.panel-head-slide-in',
    family: 'page-head',
    export: 'PanelHeadFrame',
    variant: 'slide-in',
    status: 'provisional',
    origin: ['frontend/src/components/CamperDetailsPanel.tsx'],
    nearest: ['page-head.panel-head-embedded', 'page-head.record-hero'],
    note: 'slide-in record panel head; p-5 inner wrapper',
    specimen: () => (
      <PanelHeadFrame variant="slide-in">
        <span>Ada Fern</span>
      </PanelHeadFrame>
    ),
  },
  {
    id: 'page-head.modal-head',
    family: 'page-head',
    export: 'ModalHead',
    status: 'provisional',
    origin: ['frontend/src/components/weekend/HouseholdYearMembersModal.tsx'],
    nearest: ['page-head.panel-head-embedded', 'page-head.unit-head'],
    note: 'modal header slot, p-4 pr-12 diagonal gradient, truncated title',
    specimen: () => (
      <ModalHead titleId="specimen-modal-head" title="The Fern Family" subtitle="2026 · 3 people" />
    ),
  },
  {
    id: 'page-head.unit-head',
    family: 'page-head',
    export: 'UnitHead',
    status: 'provisional',
    origin: ['frontend/src/components/admin/lodging/LodgingUnitsPanel.tsx'],
    nearest: ['page-head.band-lander', 'page-head.modal-head'],
    note: 'modal header slot in the lander band shape: glyph chip, display title',
    specimen: () => (
      <UnitHead
        icon={Home}
        titleId="specimen-unit-head"
        title="Add a unit"
        subtitle="A cabin, tent, yurt or room"
      />
    ),
  },
  {
    id: 'page-head.session-head-summer',
    family: 'page-head',
    export: 'SessionHead',
    variant: 'summer',
    status: 'provisional',
    origin: ['frontend/src/components/session/SessionHeader.tsx'],
    nearest: ['page-head.session-head-weekend', 'page-head.title-switcher'],
    note: 'div root, no wrap; the card-lodge wrapper is plan 02 Card territory',
    specimen: () => (
      <SessionHead variant="summer" actions={<span>Actions</span>}>
        <span>Pine Session</span>
      </SessionHead>
    ),
  },
  {
    id: 'page-head.session-head-weekend',
    family: 'page-head',
    export: 'SessionHead',
    variant: 'weekend',
    status: 'provisional',
    origin: ['frontend/src/pages/WeekendRosterPage.tsx'],
    nearest: ['page-head.session-head-summer'],
    note: 'header root, flex-wrap, print:hidden on Housing',
    specimen: () => (
      <SessionHead variant="weekend" actions={<span>Actions</span>}>
        <span>Fern Weekend</span>
      </SessionHead>
    ),
  },
  {
    id: 'page-head.print-frame',
    family: 'page-head',
    export: 'PrintFrame',
    status: 'provisional',
    origin: ['frontend/src/components/metrics/AnalyticsPrintFrame.tsx'],
    nearest: [],
    note: 'print-only head line plus light-theme flip; the module passes its stamp formatter',
    specimen: () => (
      <PrintFrame
        path="Analytics › Registration"
        season={2026}
        scope="Summer only"
        stamp={(at) => at.toISOString()}
      >
        <span>Page body</span>
      </PrintFrame>
    ),
  },
]

export const captured: readonly KitFamily[] = []
