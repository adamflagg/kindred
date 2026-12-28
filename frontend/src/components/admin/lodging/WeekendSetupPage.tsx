/**
 * Weekend › Setup: the settings only Weekend uses (#3511). Was Manage › Family Camp Lodging.
 *
 * The lodging registry is seeded from the camp map, but every row is editable
 * here: a seed nobody can correct is worthless (spec §3.8). Nothing in it lives
 * in source code — not the area list, the unit list, the alias mapping, the
 * parent relations, the staff-default flags, or any amenity.
 */
import {
  AlertCircle,
  Ban,
  BedDouble,
  CalendarCheck,
  CalendarPlus,
  ClipboardList,
  Home,
  Link2,
  Users,
} from 'lucide-react'
import { useLayoutEffect, useState } from 'react'
import { useLocation, useNavigationType, useParams } from 'react-router'

import { CabinConflictQueue } from './CabinConflictQueue'
import { CabinWeekendsQueue } from './CabinWeekendsQueue'
import { JotformPanel } from './JotformPanel'
import { LodgingAliasesPanel } from './LodgingAliasesPanel'
import { LodgingUnitsPanel } from './LodgingUnitsPanel'
import { WEEKEND_SETUP_PATH, cabinsToMeasure } from '../../../config/weekendSetup'
import { useUnresolvedNames } from '../../../hooks/useUnresolvedNames'
import { PageBand } from '../../../kit/PageBand'
import { PageTab, PAGE_TAB_BAR } from '../../../kit/PageTab'
import { keepSeason } from '../../../utils/programUrls'
import { SeasonRollForwardPanel } from './SeasonRollForwardPanel'
import { UnresolvedAliasQueue } from './UnresolvedAliasQueue'
import { WeekendStatusPanel } from './WeekendStatusPanel'

// The standard page tabs, as Manage's own row draws them.
// An icon per section for the same reason they have them: eight pills of similar
// length are hard to reacquire after looking away at a 93-row table.
//
// `status` is here rather than on the weekend lander because every other
// season-grain fact is edited on this screen, behind the route's single
// `bunking.manage` gate — the lander badges a cancelled weekend and never sets
// it (kindred#2092).
const SECTIONS = [
  { id: 'units', label: 'Units', icon: BedDouble },
  { id: 'aliases', label: 'Cabin name aliases', icon: Link2 },
  { id: 'unresolved', label: 'Unresolved names', icon: AlertCircle },
  // kindred#2648 UI half. Which weekend an ambiguous CampMinder cabin value
  // belongs to — distinct from `unresolved` above (which unit a raw string
  // means) and from `status` below (whether a weekend is running at all).
  { id: 'attribution', label: 'Cabin Weekends', icon: CalendarCheck },
  // OD-52: an Adult Reg adult on their family's card whose CampMinder cabin is
  // not the family's. Beside the other two CampMinder-cabin queues.
  { id: 'conflicts', label: 'Cabin conflicts', icon: Users },
  { id: 'season', label: 'Season', icon: CalendarPlus },
  { id: 'status', label: 'Weekend status', icon: Ban },
  // kindred#2759: adult-weekend Jotform forms and the pull. The unmatched queue
  // is each adult weekend's Requests tab (kindred#2828 ruling 2026-09-25).
  { id: 'jotform', label: 'Jotform', icon: ClipboardList },
] as const

type SectionId = (typeof SECTIONS)[number]['id']

function isSectionId(value: string | undefined): value is SectionId {
  return SECTIONS.some((section) => section.id === value)
}

export function WeekendSetupPage() {
  const { section } = useParams<{ section?: string }>()
  const { search } = useLocation()
  // An unknown section falls back to units rather than rendering an empty
  // page — a mistyped URL should not look like a broken feature.
  const active: SectionId = isSectionId(section) ? section : 'units'

  const namesWaiting = useUnresolvedNames().data?.length ?? 0

  // A board's notes stay in view while it scrolls, and the browser keeps the scroll of the page that was left: without
  // this a link from far down a board opened the end of this page. Back, Forward and a reload keep their own place.
  const [arrivedBy] = useState(useNavigationType())
  useLayoutEffect(() => {
    if (arrivedBy !== 'POP') window.scrollTo({ top: 0, behavior: 'instant' })
  }, [arrivedBy])

  return (
    <div className="space-y-4 sm:space-y-6">
      <PageBand
        variant="lander"
        icon={Home}
        title="Weekend Setup"
        subtitle="Cabins, their CampMinder names, the season and Jotform"
      />

      <nav className={PAGE_TAB_BAR['rule-row']} aria-label="Weekend setup sections">
        {SECTIONS.map((entry) => {
          const isActive = entry.id === active
          return (
            <PageTab
              key={entry.id}
              look="pill"
              to={keepSeason(`${WEEKEND_SETUP_PATH}/${entry.id}`, search)}
              active={isActive}
              aria-current={isActive ? 'page' : undefined}
              icon={entry.icon}
              count={entry.id === 'unresolved' && namesWaiting > 0 ? namesWaiting : undefined}
            >
              {entry.label}
            </PageTab>
          )
        })}
      </nav>

      {active === 'units' && <LodgingUnitsPanel cabinsToMeasure={cabinsToMeasure(search)} />}
      {active === 'aliases' && <LodgingAliasesPanel />}
      {active === 'unresolved' && <UnresolvedAliasQueue />}
      {active === 'attribution' && <CabinWeekendsQueue />}
      {active === 'conflicts' && <CabinConflictQueue />}
      {active === 'season' && <SeasonRollForwardPanel />}
      {active === 'status' && <WeekendStatusPanel />}
      {active === 'jotform' && <JotformPanel />}
    </div>
  )
}
