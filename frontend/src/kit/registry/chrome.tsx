import {
  Bug,
  ClipboardList,
  Eye,
  FlaskConical,
  Globe,
  HelpCircle,
  Home,
  Package,
  Settings,
  Shield,
  Tent,
  Trash2,
  User,
} from 'lucide-react'
import { createElement, type ReactNode } from 'react'

import {
  AppBar,
  NAV_MENU_ICON,
  NavIconButton,
  NavLinkItem,
  NavLinkRow,
  NavMenuCheck,
  NavMenuHead,
  NavMenuTrigger,
  PreviewStrip,
  PreviewStripButton,
  StickyNav,
  SubBar,
  SubBarField,
  SubBarGroup,
} from '../AppNav'

import { BandButton, BandPlace, BandRule, BandWord, BandWordLink } from '../BandActions'
import { BackBand, BandLink, BandText, PageBand, PageBandFrame } from '../PageBand'
import {
  ModalHead,
  PanelFact,
  PanelFactStrip,
  PanelFoot,
  PanelHeadFrame,
  PanelFacts,
  PanelHeadSubject,
  UnitHead,
} from '../PanelHead'
import { PageTitle, TitleTrees } from '../PageTitle'
import { PrintFrame } from '../PrintFrame'
import { RecordCardHead, RecordHero, RecordHeroFact, RecordHeroLine } from '../RecordHero'
import { SessionHead } from '../SessionHead'
import { Step, StepButton, StepStrip } from '../StepStrip'
import { TitleSwitcher } from '../TitleSwitcher'
import type { KitFamily } from './families'
import type { KitEntry } from './types'

// Registry file: specimens are functions returning elements, no class strings, no network.
// The guard, gallery and fingerprint wrap every specimen in a MemoryRouter.

const SESSION_LIST = 'frontend/src/components/SessionList.tsx'
const WEEKEND_LIST = 'frontend/src/pages/WeekendSessionList.tsx'
const SESSION_HEADER = 'frontend/src/components/session/SessionHeader.tsx'
const WEEKEND_ROSTER = 'frontend/src/pages/WeekendRosterPage.tsx'

const SWITCHER = (
  <TitleSwitcher
    label="Session 1"
    value="a"
    options={[{ value: 'a', label: 'Session 1' }]}
    onChange={() => {}}
  />
)
const STRIP = (
  <StepStrip>
    <Step tone="gold">
      <StepButton icon={<ClipboardList size={15} />}>Pre-Check</StepButton>
    </Step>
    <Step tone="sky">
      <StepButton icon={<Eye size={15} />}>Check Bunking</StepButton>
    </Step>
  </StepStrip>
)

/** One part of a board's band, shown on the green it is drawn for. */
const bandPart = (
  id: string,
  name: string,
  note: string,
  draw: () => ReactNode,
  variant?: string
): KitEntry[] => [
  {
    id: `page-head.${id}`,
    family: 'page-head',
    export: name,
    ...(variant !== undefined && { variant }),
    status: 'final',
    origin: ['frontend/src/components/ScenarioLine.tsx', SESSION_HEADER, WEEKEND_ROSTER],
    nearest: ['page-head.session-head'],
    note,
    specimen: () => <PageBandFrame>{draw()}</PageBandFrame>,
  },
]

export const entries: KitEntry[] = [
  {
    id: 'page-head.band-lander',
    family: 'page-head',
    export: 'PageBand',
    variant: 'lander',
    status: 'provisional',
    origin: [
      SESSION_LIST,
      WEEKEND_LIST,
      'frontend/src/components/ManageLayout.tsx',
      'frontend/src/components/admin/lodging/WeekendSetupPage.tsx',
      'frontend/src/components/admin/SummerSetupPage.tsx',
    ],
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
    note: 'solid forest-800, rounded-2xl, back arrow; only band with a dark: partner',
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
    note: 'inline primary icon, text-2xl; the page’s controls end the line (look review 4, 2026-12-26)',
    specimen: () => (
      <PageTitle
        variant="geo"
        icon={Globe}
        title="Where campers come from"
        action={<span>Cities · Schools</span>}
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
    note: 'light card head for a person with no enrollment',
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
    id: 'page-head.panel-head-subject',
    family: 'page-head',
    export: 'PanelHeadSubject',
    status: 'final',
    origin: ['frontend/src/components/camper/PersonPanelParts.tsx'],
    nearest: ['page-head.panel-head-slide-in'],
    note: 'who a slide-in panel is about: letter tile, name, facts with dots between, X',
    specimen: () => (
      <PanelHeadSubject
        letter="J"
        name="The Johnson Family"
        facts={['2 adults', '1 child']}
        onClose={() => {}}
      />
    ),
  },
  {
    id: 'page-head.panel-facts',
    family: 'page-head',
    export: 'PanelFacts',
    status: 'final',
    origin: ['frontend/src/components/CamperDetailsPanel.tsx'],
    nearest: ['page-head.panel-head-subject'],
    note: 'the facts under a panel head name, a dot between each two; a blank one brings no dot',
    specimen: () => <PanelFacts facts={['2 adults', '1 child']} />,
  },
  {
    id: 'page-head.panel-fact-strip',
    family: 'page-head',
    export: 'PanelFactStrip',
    status: 'final',
    origin: ['frontend/src/components/weekend/GuestDetailsPanel.tsx'],
    nearest: ['page-head.panel-head-subject'],
    note: 'dark strip of quick facts under the head',
    specimen: () => (
      <PanelFactStrip>
        <PanelFact icon={Home}>Cabin 1</PanelFact>
      </PanelFactStrip>
    ),
  },
  {
    id: 'page-head.panel-fact',
    family: 'page-head',
    export: 'PanelFact',
    status: 'final',
    origin: ['frontend/src/components/weekend/GuestDetailsPanel.tsx'],
    nearest: ['page-head.panel-fact-strip', 'page-head.record-hero-fact'],
    note: 'one quick fact; amber for something staff should notice',
    specimen: () => (
      <PanelFact icon={Home} amber>
        No cabin yet
      </PanelFact>
    ),
  },
  {
    id: 'page-head.panel-foot',
    family: 'page-head',
    export: 'PanelFoot',
    status: 'final',
    origin: ['frontend/src/components/camper/PersonPanelParts.tsx'],
    nearest: ['page-head.panel-head-subject'],
    note: 'the bar at the foot of a slide-in panel: its links, then Close',
    specimen: () => <PanelFoot onClose={() => {}} />,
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
    id: 'page-head.session-head',
    family: 'page-head',
    export: 'SessionHead',
    status: 'final',
    origin: [SESSION_HEADER, WEEKEND_ROSTER],
    nearest: ['page-head.band-aid', 'page-head.title-switcher'],
    note: "a board's head: the green band at 80px with the switcher, the scenario line and the actions",
    specimen: () => (
      <SessionHead
        icon={Tent}
        title={SWITCHER}
        line={
          <>
            <BandPlace icon={FlaskConical} word="Draft" label="Draft mode: Plan C" name="Plan C" />
            <BandWord>Manage</BandWord>
          </>
        }
        actions={
          <>
            {STRIP}
            <BandRule />
            <BandButton tone="red" icon={<Trash2 size={15} />}>
              Clear
            </BandButton>
          </>
        }
      />
    ),
  },
  {
    id: 'page-head.session-head-alert',
    family: 'page-head',
    export: 'SessionHead',
    variant: 'alert',
    status: 'final',
    origin: [SESSION_HEADER],
    nearest: ['page-head.session-head'],
    note: 'an action failed: the words stand under the band',
    specimen: () => (
      <SessionHead
        icon={Tent}
        title={SWITCHER}
        line={<BandPlace live icon={Package} label="Viewing CampMinder data" name="CampMinder" />}
        actions={STRIP}
        alert="Pre-Check couldn't run. Try again in a minute."
      />
    ),
  },
  {
    id: 'page-head.band-board',
    family: 'page-head',
    export: 'PageBand',
    variant: 'board',
    status: 'final',
    origin: ['frontend/src/kit/SessionHead.tsx'],
    nearest: ['page-head.band-aid'],
    note: 'aid with a 20px line under the title and buttons at the right; SessionHead draws it',
    specimen: () => <PageBand variant="board" icon={Tent} title="Session 1" />,
  },
  ...bandPart(
    'band-place',
    'BandPlace',
    'which scenario is open, in the menu button or alone',
    () => <BandPlace live icon={Package} label="Viewing CampMinder data" name="CampMinder" />
  ),
  ...bandPart('band-word', 'BandWord', 'a word to press beside the scenario', () => (
    <BandWord>Manage</BandWord>
  )),
  ...bandPart('band-word-link', 'BandWordLink', 'a word that goes to another page', () => (
    <BandWordLink to="/">Compare</BandWordLink>
  )),
  ...bandPart('band-rule', 'BandRule', 'the thin line before a button that stands apart', () => (
    <BandRule />
  )),
  ...(
    [
      ['sky', 'only reports', 'Compare with CampMinder'],
      ['white', 'does the work', 'Push write-ins'],
      ['red', 'throws work away', 'Clear'],
      ['outline', 'nothing to do, still opens', 'Push write-ins'],
    ] as const
  ).flatMap(([tone, note, words]) =>
    bandPart(
      `band-button-${tone}`,
      'BandButton',
      note,
      () => (
        <BandButton tone={tone} count={tone === 'white' ? 3 : tone === 'outline' ? 0 : undefined}>
          {words}
        </BandButton>
      ),
      tone
    )
  ),
  {
    id: 'button.step-strip',
    family: 'button',
    export: 'StepStrip',
    status: 'final',
    origin: [SESSION_HEADER],
    nearest: ['page-head.band-button-white'],
    note: 'buttons that come in an order, in one arrow shape, with no numbers',
    specimen: () => <PageBandFrame>{STRIP}</PageBandFrame>,
  },
  {
    id: 'button.step',
    family: 'button',
    export: 'Step',
    status: 'final',
    origin: ['frontend/src/components/PreValidateRequestsButton.tsx'],
    nearest: ['button.step-strip'],
    note: 'one step: gold, white or sky; it dims while it runs',
    specimen: () => (
      <PageBandFrame>
        <StepStrip>
          {(['gold', 'white', 'sky'] as const).map((tone) => (
            <Step key={tone} tone={tone} busy={tone === 'white'}>
              <StepButton>{tone}</StepButton>
            </Step>
          ))}
        </StepStrip>
      </PageBandFrame>
    ),
  },
  {
    id: 'button.step-button',
    family: 'button',
    export: 'StepButton',
    status: 'final',
    origin: ['frontend/src/components/OptimizeBunksButton.tsx'],
    nearest: ['button.step'],
    note: "a step's button; parts main and more share a step with a menu",
    specimen: () => (
      <PageBandFrame>
        <StepStrip>
          <Step tone="white">
            <StepButton part="main">Optimize</StepButton>
            <StepButton part="more">1m</StepButton>
          </Step>
        </StepStrip>
      </PageBandFrame>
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
  {
    id: 'nav.app-bar',
    family: 'nav',
    export: 'AppBar',
    status: 'provisional',
    origin: ['frontend/src/layouts/AppLayout.tsx'],
    nearest: ['nav.sub-bar'],
    note: 'h-16 backdrop-lodge bar; the module passes brand, switcher, links and menus in',
    specimen: () => <AppBar left={<span>Left</span>} right={<span>Right</span>} />,
  },
  {
    id: 'nav.link-row',
    family: 'nav',
    export: 'NavLinkRow',
    status: 'provisional',
    origin: ['frontend/src/layouts/AppLayout.tsx'],
    nearest: ['nav.link'],
    note: 'flex gap-1',
    specimen: () => (
      <NavLinkRow>
        <span>Sessions</span>
      </NavLinkRow>
    ),
  },
  {
    id: 'nav.link',
    family: 'nav',
    export: 'NavLinkItem',
    status: 'provisional',
    origin: [
      'frontend/src/layouts/AppLayout.tsx',
      'frontend/src/components/camperships/shell/AidNavLinks.tsx',
    ],
    nearest: ['nav.link-row'],
    note: "nav-link-lodge (index.css); C2 hint: plan 08's account menu rows",
    specimen: () => (
      <NavLinkItem to="/campers" active>
        Campers
      </NavLinkItem>
    ),
  },
  {
    id: 'nav.menu-trigger-program',
    family: 'nav',
    export: 'NavMenuTrigger',
    variant: 'program',
    status: 'provisional',
    origin: ['frontend/src/layouts/AppLayout.tsx'],
    nearest: ['nav.menu-trigger-user', 'nav.icon-button'],
    note: 'bg-white/10 pill with a rotating chevron',
    specimen: () => (
      <NavMenuTrigger variant="program" open={false} onClick={() => {}}>
        <span>Summer</span>
      </NavMenuTrigger>
    ),
  },
  {
    id: 'nav.menu-trigger-user',
    family: 'nav',
    export: 'NavMenuTrigger',
    variant: 'user',
    status: 'provisional',
    origin: ['frontend/src/layouts/AppLayout.tsx'],
    nearest: ['nav.menu-trigger-program'],
    note: 'avatar + name block (hidden below lg), transition-all',
    specimen: () => (
      <NavMenuTrigger
        variant="user"
        open={false}
        onClick={() => {}}
        avatar={<User />}
        name="Ada Fern"
        detail="ada@example.test"
      />
    ),
  },
  {
    id: 'nav.menu-head',
    family: 'nav',
    export: 'NavMenuHead',
    status: 'provisional',
    origin: ['frontend/src/layouts/AppLayout.tsx'],
    nearest: ['nav.menu-trigger-user'],
    note: "avatar + name + email, inside plan 08's account panel",
    specimen: () => <NavMenuHead avatar={<User />} name="Ada Fern" detail="ada@example.test" />,
  },
  {
    id: 'nav.menu-icon',
    family: 'nav',
    export: 'NAV_MENU_ICON',
    status: 'provisional',
    origin: [
      'frontend/src/layouts/AppLayout.tsx',
      'frontend/src/help/StaffGuideMenuItem.tsx',
      'frontend/src/components/VersionInfo.tsx',
    ],
    nearest: [],
    note: "muted h-4 w-4 icon in plan 08's menu rows",
    specimen: () => createElement(Settings, { className: NAV_MENU_ICON }),
  },
  {
    id: 'nav.menu-check',
    family: 'nav',
    export: 'NavMenuCheck',
    status: 'provisional',
    origin: ['frontend/src/components/ViewAsSwitcher.tsx'],
    nearest: ['nav.menu-icon'],
    note: 'view-as check slot',
    specimen: () => <NavMenuCheck on />,
  },
  {
    id: 'nav.icon-button',
    family: 'nav',
    export: 'NavIconButton',
    status: 'provisional',
    origin: ['frontend/src/layouts/AppLayout.tsx'],
    nearest: ['nav.menu-trigger-program'],
    note: 'h-10 w-10 white/70 square button (help, theme)',
    specimen: () => (
      <NavIconButton onClick={() => {}} label="Help menu">
        <HelpCircle />
      </NavIconButton>
    ),
  },
  {
    id: 'nav.sub-bar',
    family: 'nav',
    export: 'SubBar',
    status: 'provisional',
    origin: ['frontend/src/layouts/AppLayout.tsx'],
    nearest: ['nav.app-bar'],
    note: 'h-12 bg-muted/20 secondary bar',
    specimen: () => <SubBar left={<span>Season</span>} right={<span>Freshness</span>} />,
  },
  {
    id: 'nav.sub-bar-field',
    family: 'nav',
    export: 'SubBarField',
    status: 'provisional',
    origin: ['frontend/src/layouts/AppLayout.tsx'],
    nearest: ['nav.sub-bar-group-freshness'],
    note: "uppercase label + control; C2 hint: plan 08's view-as section label",
    specimen: () => (
      <SubBarField label="Season">
        <span>2026</span>
      </SubBarField>
    ),
  },
  {
    id: 'nav.sub-bar-group-freshness',
    family: 'nav',
    export: 'SubBarGroup',
    variant: 'freshness',
    status: 'provisional',
    origin: [
      'frontend/src/layouts/AppLayout.tsx',
      'frontend/src/components/camperships/shell/AidFreshness.tsx',
      'frontend/src/components/metrics/AnalyticsFreshness.tsx',
    ],
    nearest: ['nav.sub-bar-group-aid'],
    note: 'muted xs gap-3 line of freshness chips',
    specimen: () => (
      <SubBarGroup variant="freshness">
        <span>Synced 1h ago</span>
      </SubBarGroup>
    ),
  },
  {
    id: 'nav.sub-bar-group-aid',
    family: 'nav',
    export: 'SubBarGroup',
    variant: 'aid',
    status: 'provisional',
    origin: ['frontend/src/components/camperships/shell/AidSecondaryBarRight.tsx'],
    nearest: ['nav.sub-bar-group-freshness'],
    note: 'ml-4 gap-3.5',
    specimen: () => (
      <SubBarGroup variant="aid">
        <span>Right</span>
      </SubBarGroup>
    ),
  },
  {
    id: 'nav.sticky',
    family: 'nav',
    export: 'StickyNav',
    status: 'provisional',
    origin: [
      'frontend/src/pages/metrics/MetricsLayout.tsx',
      'frontend/src/components/SessionView.tsx',
      'frontend/src/pages/WeekendRosterPage.tsx',
    ],
    nearest: [],
    note: 'bg-background/95 sticky region with a blur; tabs and filters sit inside. Held under the app header (headerHeight), a solid band across the window',
    specimen: () => (
      <StickyNav>
        <span>Tabs</span>
      </StickyNav>
    ),
  },
  {
    id: 'nav.preview-strip-shell',
    family: 'nav',
    export: 'PreviewStrip',
    variant: 'shell',
    status: 'provisional',
    origin: ['frontend/src/components/ViewAsSwitcher.tsx'],
    nearest: ['nav.preview-strip-popout'],
    note: 'h-7 amber strip, dark: partners',
    specimen: () => (
      <PreviewStrip
        variant="shell"
        icon={Eye}
        message="Viewing as Staff"
        actions={<PreviewStripButton onClick={() => {}}>Exit preview</PreviewStripButton>}
      />
    ),
  },
  {
    id: 'nav.preview-strip-popout',
    family: 'nav',
    export: 'PreviewStrip',
    variant: 'popout',
    status: 'provisional',
    origin: ['frontend/src/components/ViewAsPreviewNote.tsx'],
    nearest: ['nav.preview-strip-shell'],
    note: 'px-3 py-1.5 font-bold, no dark: partner, no truncate',
    specimen: () => <PreviewStrip variant="popout" icon={Eye} message="Previewing as Staff" />,
  },
  {
    id: 'nav.preview-strip-button',
    family: 'nav',
    export: 'PreviewStripButton',
    status: 'provisional',
    origin: ['frontend/src/components/ViewAsSwitcher.tsx'],
    nearest: [],
    note: 'amber hover pill inside the strip',
    specimen: () => <PreviewStripButton onClick={() => {}}>Switch</PreviewStripButton>,
  },
]

export const captured: readonly KitFamily[] = ['page-head', 'nav']
