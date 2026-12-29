/**
 * /weekend/:sessionRef/:view? — one weekend's lodging roster.
 *
 * The reference is a readable slug (`fc1`, `ww`, `mw`) falling back to the
 * CampMinder id when two weekends would slug alike; the view is a path
 * segment so a tab can be linked and reloaded. See `weekendNames.ts`.
 *
 * Laid out as the summer session view is, one program over: a title that is
 * itself the session switcher, a sticky pill-tab nav with the figures beside it,
 * then the content. What diverges is the domain — parties into spaces rather
 * than campers into bunks, and share/housing requirements rather than bunk
 * requests.
 *
 * Placements are editable by drag inside a scenario, for a user holding
 * `bunking.manage` (#1989); with none selected the board is read-only for
 * everyone. WHERE they come from depends on the scenario picker — with none selected this is the
 * CampMinder mirror, and inside a scenario it is that scenario's own draft
 * rows, with the mirror not read at all (#1974). The registry behind it IS
 * editable, though — Phase C added the editor that is now Weekend › Setup
 * (spec §3.8), which is where corrections to units, areas and cabin-name
 * aliases belong. The header no longer shortcuts to it, as summer's does not.
 *
 * Everything rendered here is READ from ingest-derived columns. If a share
 * preference, proximity mode or request text looks wrong, the fix belongs in
 * the Go ingest so every surface sees the correction at once.
 */
import { Heart, Home, Link2, Map as MapIcon, Printer, Users } from 'lucide-react'
import { Activity, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate, useParams } from 'react-router'

import { WeekendLegendButton } from '../components/BunkingLegend'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { SubjectNotesScope } from '../components/notes/SubjectNotesScope'
import { QueryGuard } from '../kit/QueryGuard'
import { LoadingBlock } from '../kit/States'
import { PageTab, PAGE_TAB_BAR } from '../kit/PageTab'
import { StickyNav } from '../kit/AppNav'
import { SessionHead } from '../kit/SessionHead'
import { TitleSwitcher } from '../kit/TitleSwitcher'
import { KIT_QUIET_LINK_CELL, KIT_TABBAR } from '../kit/tokens'
import { Permission } from '../constants/permissions'
import {
  CabinWeekendEntry,
  cabinsWithoutSleeps,
  countBoardSlots,
  countMapUnits,
  countUnmeasuredSpaces,
  FamilyDetailsPanel,
  HouseholdRosterTable,
  indexUnitsByCode,
  partySpots,
  resolvePartyUnit,
  scenarioForWeekend,
  sortWeekendsByDate,
  weekendRef,
  WeekendFriendGroups,
  WeekendScenarioPicker,
  WeekendStatsBar,
  PushWriteInsEntry,
  ScenarioCompareEntry,
} from '../components/weekend'
import { useAppChromeHeight } from '../hooks/useAppChromeHeight'
import { useCurrentYear } from '../hooks/useCurrentYear'
import { useDismissOnDeadSpace } from '../hooks/useDismissOnDeadSpace'
import { useJotformWeekendQueue } from '../hooks/useJotformAdmin'
import { usePanelParty } from '../hooks/usePanelParty'
import { usePermissions } from '../hooks/usePermissions'
import { useScenario } from '../hooks/useScenario'
import { useWeekendFriendGroups } from '../hooks/useWeekendFriendGroups'
import { useWeekendRoster, useWeekendSessions } from '../hooks/useWeekendRoster'
import { useSessionForSeason } from '../hooks/useSessionForSeason'
import { SessionMissing } from '../components/SessionMissing'
import { withoutRosterFilters } from '../components/weekend/rosterFilters'
import { keepSeason } from '../utils/programUrls'
import { WEEKEND_ADDRESSES } from '../utils/sessionForSeason'
import { seasonNamer, sessionName } from '../utils/sessionName'
import { isAdultSessionType } from '../utils/sessionTypePredicates'
import { isRetired } from '../utils/retired'
import { Chip } from '../kit/Chip'

/**
 * Imported by DIRECT PATH, never through `../components/weekend` (#1964). A
 * `lazy()` that resolves through the barrel pulls the barrel's whole export
 * surface — and everything it re-exports — into the lazy chunk, which
 * defeats the split entirely: `WeekendSessionList` also imports from the
 * barrel, so anything reachable through it is hoisted into a chunk shared
 * with the lander and shipped there too.
 *
 * `countBoardSlots` / `countMapUnits` stay eager imports above, straight from
 * the barrel — pure functions the header needs on every tab, not components.
 */
const LodgingBoard = lazy(() =>
  import('../components/weekend/LodgingBoard').then((m) => ({ default: m.LodgingBoard }))
)
const PrintableLodgingBoard = lazy(() =>
  import('../components/weekend/PrintableLodgingBoard').then((m) => ({
    default: m.PrintableLodgingBoard,
  }))
)
const LodgingMap = lazy(() =>
  import('../components/weekend/LodgingMap').then((m) => ({ default: m.LodgingMap }))
)
/**
 * The adult weekend's Jotform queue (kindred#2828 ruling 2026-09-25). Split
 * like the board and the map: only `bunking.manage` staff on an adult weekend
 * ever see the tab, so nobody else should download it.
 */
const JotformQueue = lazy(() =>
  import('../components/admin/lodging/JotformQueue').then((m) => ({ default: m.JotformQueue }))
)

/**
 * A bare `null` fallback (the modal precedent elsewhere in this codebase) is
 * fine for something that pops over existing content; this is the whole tab
 * panel, open long enough on a slow connection to read as a broken page
 * without something in it. Same treatment as `FriendGroupsView`'s graph load.
 */
function TabLoadingFallback() {
  return <LoadingBlock className="min-h-[400px]" testId="lodging-view-loading" />
}

/**
 * `housing`, not `board`. Summer names its board tab after what is being
 * assigned — Bunks — rather than after the widget, and this follows it. The
 * COMPONENT stays `LodgingBoard`, exactly as summer's Bunks tab renders
 * `BunkingBoardByArea`: the board is still a board internally.
 *
 * The rename took the URL with it and left no alias, so a `/board` link just
 * falls through to `DEFAULT_VIEW`. Deliberate — the surface is young, and a
 * permanent redirect for a segment that lived a few weeks is a cost paid
 * forever. That the default is now Housing, the very tab `board` used to name,
 * is a happy accident rather than a route: the URL is left exactly as the
 * bookmark wrote it.
 */
type View = 'roster' | 'housing' | 'groups' | 'map' | 'requests'

/**
 * Tab order. `DEFAULT_VIEW` is a separate choice — see below.
 *
 * `requests` is last and is not offered everywhere: see `offeredViews`.
 */
const VIEWS: View[] = ['housing', 'roster', 'groups', 'map', 'requests']

/**
 * Housing, not the roster: the tab strip already leads with it, as summer's
 * leads with Bunks, and placing families is what staff open a weekend to do.
 * Landing on the second tab put the lead tab one click away from the work.
 *
 * `parseView` uses this for an unrecognised segment as well as a missing one,
 * deliberately — a typo should land where a fresh visit lands, not somewhere
 * else again.
 */
const DEFAULT_VIEW: View = 'housing'

/**
 * The view is a URL segment, as the analytics sub-navs are — `/analytics/
 * retention/flow`, not a query string. A tab held only in `useState` cannot be
 * linked, survive a reload, or be reopened where you left it.
 *
 * An unrecognised segment falls back rather than rendering nothing: it arrives
 * from a stale bookmark or a typo, and a blank panel reads as a broken page.
 */
function parseView(segment: string | undefined, offered: readonly View[]): View {
  return offered.find((candidate) => candidate === segment) ?? DEFAULT_VIEW
}

/**
 * Requests is summer's session Requests tab, one program over — and like
 * summer's it is shown only to `bunking.manage` (kindred#2828 ruling
 * 2026-09-25). It holds an adult weekend's Jotform queue.
 *
 * ADULT WEEKENDS ONLY, read off the session's own type and never inferred from
 * the parties' grain. DELIBERATELY NOT ON FAMILY CAMP, where summer's model
 * would suggest one: a Family Camp household's share requests come from
 * CampMinder, so there is no Jotform queue to review there, and an empty tab
 * would say "nothing needs you" about requests it never reads.
 *
 * A `requests` segment where the tab is not offered falls back as an unknown
 * one does, rather than rendering a panel the caller may not see.
 */
function offeredViews(showRequests: boolean): View[] {
  return showRequests ? VIEWS : VIEWS.filter((view) => view !== 'requests')
}

export default function WeekendRosterPage() {
  const { sessionRef, view: viewParam } = useParams<{ sessionRef: string; view: string }>()
  const navigate = useNavigate()
  const { search } = useLocation()
  const { currentYear } = useCurrentYear()
  const headerHeight = useAppChromeHeight()
  // Gated on bunking.manage, which is what the lodging_* write rules gate on —
  // an admin flag would let the wrong people in and keep bunking staff out.
  const { hasPermission } = usePermissions()
  const canManageLodging = hasPermission(Permission.BUNKING_MANAGE)

  const sessionsQuery = useWeekendSessions(currentYear)
  // Chronological, as the summer session picker is — CampMinder's sort_order
  // is manual and does not track the calendar.
  const sessions = sortWeekendsByDate(sessionsQuery.data?.sessions ?? [])

  // PENDING, NOT `isLoading`: on a cold load the year is 0 until the backend
  // reports it, and the sessions query sits DISABLED meanwhile -- `isLoading`
  // false with no data. "No list and no error" is TanStack's `isPending`,
  // spelled from the two fields so it holds on any query-shaped value.
  const sessionsPending = sessionsQuery.data === undefined && !sessionsQuery.error

  // A NUMERIC reference resolves without the list; a slug cannot. Reading the
  // number directly keeps the roster fetch off the back of the sessions fetch,
  // which would otherwise be a waterfall on every load.
  // Once the list is here it decides: an id from another season opens that weekend's
  // lineage in this one. A list that could not be read opens nothing: without it nobody
  // knows an adult weekend from a family one, and the figures would be the wrong kind.
  const numericRef = /^\d+$/.test(sessionRef ?? '') ? Number(sessionRef) : null
  const {
    session: opened,
    rewriteTo,
    missing,
  } = useSessionForSeason({
    segment: sessionRef,
    year: currentYear,
    sessions: sessionsQuery.data?.sessions?.map((session) => ({
      cm_id: session.session_cm_id,
      name: session.name,
      session_type: session.session_type,
      retired_at: session.retired_at,
    })),
    book: WEEKEND_ADDRESSES,
    listFailed: sessionsQuery.error && {
      error: sessionsQuery.error,
      retry: () => void sessionsQuery.refetch(),
    },
  })
  // Nor does the Try again after it, whose roster may be here at once.
  const firstRead = sessionsPending && !sessionsQuery.isFetched
  const selectedCmId = opened?.cm_id ?? (firstRead ? numericRef : null)

  // The season's own address, keeping the tab and the query -- except the
  // Roster tab's filters, once the weekend itself has changed: one picked on a
  // weekend must not narrow another (kindred#2138). The switcher leaves them
  // behind by itself; a season change keeps the whole query. Told by the YEAR
  // and the id, because CampMinder reuses session ids across years, and only
  // while the address stood still: arriving at another address (a link, Back)
  // brings that address's own filters.
  const openedWeekend =
    opened === undefined ? null : `${String(opened.year)}:${String(opened.cm_id)}`
  const lastOpened = useRef<{ address: string | undefined; weekend: string } | null>(null)
  useEffect(() => {
    if (openedWeekend === null) return
    const last = lastOpened.current
    lastOpened.current = { address: sessionRef, weekend: openedWeekend }
    const moved = last !== null && last.address === sessionRef && last.weekend !== openedWeekend
    const query = moved ? withoutRosterFilters(search) : search
    if (rewriteTo === null && query === search) return
    const tab = viewParam === undefined ? '' : `/${viewParam}`
    void navigate(`/weekend/${rewriteTo ?? sessionRef ?? ''}${tab}${query}`, { replace: true })
  }, [openedWeekend, rewriteTo, sessionRef, viewParam, search, navigate])

  // `useSavedScenarios` filters on `currentSessionId`. Left unset, the picker
  // would offer whatever session summer last looked at — the slot is global.
  const { currentScenario, loadScenarios } = useScenario()
  useEffect(() => {
    if (selectedCmId !== null) void loadScenarios(selectedCmId)
  }, [selectedCmId, loadScenarios])

  // SCOPED to this weekend: the context holds one selection for the whole app,
  // and a scenario belonging to another session must read as the mirror rather
  // than be passed through. See `weekendScenario.ts`.
  const scenario = scenarioForWeekend(currentScenario, selectedCmId)
  const rosterQuery = useWeekendRoster(currentYear, selectedCmId, scenario)

  // Read here as well as inside the Groups tab, for the tab strip's count —
  // React Query dedupes the two against one cache entry, so this costs no
  // second request. NO `scenario` argument, unlike the roster above: a friend
  // group has no scenario dimension (migration 1500000146).
  const friendGroupsQuery = useWeekendFriendGroups(currentYear, selectedCmId)

  const selectedSession = sessions.find((session) => session.session_cm_id === selectedCmId)
  // Computed ONCE and handed to every surface that grades capacity or wording
  // by weekend type (kindred#2765): the stats bar, the board (→ its cards →
  // the Assign modal), the map (→ its popover), the roster table and the
  // friend groups. Each reads it through `isAdultSessionType`, never through
  // the parties' grain.
  const sessionType = selectedSession?.session_type ?? ''
  const maleOnly = selectedSession?.male_only === true
  const showRequests = canManageLodging && isAdultSessionType(sessionType)
  // Whether Requests is offered turns on the weekend's type, which arrives
  // with the sessions list. Until then a `requests` URL is PENDING, not
  // refused: parsed as offered, so a hard refresh neither shows Housing nor
  // seeds `openedViews` with it (mounting the board for nothing). Nothing
  // renders for it meanwhile -- its tab and panel still wait on
  // `showRequests` -- and once the weekend is known the normal fallback
  // applies (Family Camp, say). A caller without `bunking.manage` is known
  // already, and falls back at once.
  //
  // A failed read is pending too: the page draws no tab until Try again brings
  // the list, and `requests` is still the tab the address names then.
  const resolving = missing?.status === 'loading'
  const requestsPending = canManageLodging && (resolving || missing?.status === 'failed')
  const view = parseView(viewParam, offeredViews(showRequests || requestsPending))

  // Read here for the tab's count as well as inside the tab — one cache entry
  // for both, as the Groups count above. IN THE VIEWED SCENARIO, as the tab
  // reads it: a write-in link's placement follows the scenario, though the
  // count (filings needing a guest) does not. Never read where the tab is not
  // offered — the endpoint is `bunking.manage`-gated and Family Camp has no queue.
  const requestsQuery = useJotformWeekendQueue(
    currentYear,
    selectedCmId ?? 0,
    scenario,
    showRequests
  )

  // The switcher must not OFFER a cancelled weekend (kindred#2333) — it stays
  // reachable by URL and still resolves `selectedSession` above from the full
  // `sessions` list, this filters only what the picker lists as destinations.
  //
  // Two things this deliberately does NOT do:
  //  - Filter on `status === 'active'`. `status` is staff-owned with no
  //    CampMinder equivalent (kindred#2092); its absence IS "active" (the
  //    migration seeds no row), so a positive check would empty the switcher
  //    of every weekend nobody has ever touched the status page for.
  //  - Drop `completed` weekends too. Staff plausibly switch into a finished
  //    weekend to look something up, which isn't true of a cancelled one —
  //    left visible on purpose, not an oversight.
  //
  // The weekend you are CURRENTLY viewing is the one exception: if it is
  // itself cancelled it stays in this list, or the control would carry a
  // `value` matching no `option` and read as "Weekend not found".
  //
  // A RETIRED weekend (CampMinder stopped returning it, OD-08) is hidden here the same
  // way, and only here: the server returns it so its link and every slug still resolve.
  const switcherSessions = sessions.filter(
    (session) =>
      (session.status !== 'cancelled' && !isRetired(session.retired_at)) ||
      session.session_cm_id === selectedCmId
  )

  // Memoised on the payload, not left to run per render. The `?? []` fallbacks
  // are inside the memo on purpose: a bare `?? []` mints a new array every
  // render while the roster is loading, which would defeat every dependency
  // list below it.
  const parties = useMemo(() => rosterQuery.data?.parties ?? [], [rosterQuery.data])
  const units = useMemo(() => rosterQuery.data?.units ?? [], [rosterQuery.data])
  // The weekend as its title prints it; the Adult Reg labels reuse it (OD-52).
  const nameOf = seasonNamer(sessions, 'short', currentYear)
  const weekendName = selectedSession ? nameOf(selectedSession) : ''

  // These two build a whole model to read a length — `countBoardSlots` indexes
  // the entire board, and `countMapUnits` builds the board AND the map model on
  // top of it. The header needs both counts on every tab, so unmemoised they
  // ran twice per render of this page no matter which view was showing.
  const boardSlotCount = useMemo(() => countBoardSlots(parties, units), [parties, units])
  const mapUnitCount = useMemo(() => countMapUnits(parties, units), [parties, units])
  const spotsNeeded = useMemo(
    () => parties.reduce((sum, party) => sum + partySpots(party), 0),
    [parties]
  )
  const spacesUnmeasured = useMemo(() => countUnmeasuredSpaces(units), [units])
  const unmeasuredCabins = useMemo(() => cabinsWithoutSleeps(units), [units])

  // A FOURTH `FamilyDetailsPanel` call site (kindred#2139's shared hook was
  // built to make exactly this trivial) — `LodgingBoard`, `LodgingMap` and
  // `HouseholdRosterTable` each wire their own for a card/row click; this one
  // is for a family-name click inside the cabin-weekend attribution chip
  // (kindred#2650), which lives in the stats bar rather than inside any one
  // tab, so it gets its OWN panel state here rather than borrowing a tab's.
  const unitsByCode = useMemo(() => indexUnitsByCode(units), [units])
  const {
    panelParty: familyPanelParty,
    requestClose: familyPanelRequestClose,
    openParty: openFamilyPanel,
    closePanel: closeFamilyPanel,
    requestPanelClose: requestFamilyPanelClose,
  } = usePanelParty(parties)
  useDismissOnDeadSpace(familyPanelParty !== null, requestFamilyPanelClose)

  // Housing and Map each draw their own list of families still to place, in the corner, and both stay mounted: this is
  // which one is open. The amber words beside the tabs open the tab's own, and take the other tabs to Housing's.
  const [queueView, setQueueView] = useState<'housing' | 'map' | null>(null)

  // Closed when the weekend changes, during render, as the three tabs close
  // theirs (kindred#2138): a family enrolled in both weekends still matches, so
  // the hook's own guard never fires. THE YEAR AND THE ID, because CampMinder
  // reuses a weekend's id across seasons.
  const weekend = `${String(currentYear)}:${String(selectedCmId)}`
  const [lastWeekend, setLastWeekend] = useState(weekend)
  if (weekend !== lastWeekend) {
    setLastWeekend(weekend)
    closeFamilyPanel()
    setQueueView(null)
  }

  /**
   * A view is added the first time it becomes active and never removed —
   * mirroring what `<Activity mode="hidden">` itself does below: once a tab
   * has been opened, it stays mounted rather than being torn down and
   * rebuilt on every switch away (#2004).
   *
   * Adjusted DURING render, not in a `useEffect` — the "storing information
   * from previous renders" pattern the React docs give for exactly this
   * shape (https://react.dev/reference/react/useState#storing-information-from-previous-renders):
   * deriving state from a prop that just changed, without paying for an
   * extra commit-then-effect-then-rerender round trip that would flash the
   * newly-opened tab's panel empty for a frame first. `openedViews.has(view)`
   * is already self-terminating — once `view` has been added, the condition
   * is false on the very next render, so it doubles as its own "did this
   * change since last render" check with nothing extra to track. (An earlier
   * draft kept a separate `renderedView` state purely to notice the change;
   * that state read nothing else and existed only to gate a call that already
   * gates itself, so it's gone.)
   *
   * GATING ON THIS, rather than wrapping all three panels in `Activity`
   * unconditionally, is what keeps a never-opened tab from paying for its
   * lazy chunk: `Activity`'s hidden mode still mounts and commits hidden
   * content (that is the point — it is what lets a return to it skip the
   * fallback), so an ungated `Activity` around `LodgingBoard`/`LodgingMap`
   * would fetch BOTH chunks on first paint no matter which tab is showing,
   * silently undoing the code-split #2057 built.
   */
  const [openedViews, setOpenedViews] = useState<Set<View>>(() => new Set([view]))
  if (!openedViews.has(view)) {
    setOpenedViews(new Set(openedViews).add(view))
  }

  // REPLACE, not push. Three tabs and a habit of clicking through them would turn Back into a tour of the tabs you
  // just left; the weekend is the destination, the tab is where you are standing in it.
  //
  // THE WHOLE QUERY, not just the season: the tabs stay mounted, so coming back has to find the roster's filters and
  // the board's folded areas as they were.
  const openView = (next: View) => {
    void navigate(`/weekend/${sessionRef ?? ''}/${next}${search}`, { replace: true })
  }

  const queueOn = (tab: 'housing' | 'map') => ({
    queueOpen: queueView === tab,
    onQueueOpenChange: (open: boolean) => setQueueView(open ? tab : null),
  })
  const showUnplaced = () => {
    const tab = view === 'map' ? 'map' : 'housing'
    setQueueView(view === tab && queueView === tab ? null : tab)
    if (view !== tab) openView(tab)
  }

  // Housing first, as summer leads with Bunks. A count shows no number until it is read, never 0.
  const TABS: Array<{ id: View; label: string; icon: typeof Users; count?: number | undefined }> = [
    // Counts the SLOT CARDS the board draws, not the raw unit count: a
    // container carries the beds its halves already report, so it never gets
    // a card and never counts.
    //
    // The house is summer's icon for the same tab — its Bunks tab is `Home`.
    { id: 'housing', label: 'Housing', icon: Home, count: boardSlotCount },
    { id: 'roster', label: 'Roster', icon: Users, count: parties.length },
    // The heart is summer's icon for the same idea — `LockGroupActionBar`'s
    // create button wears it (kindred#1913).
    {
      id: 'groups',
      label: 'Groups',
      icon: Heart,
      count: friendGroupsQuery.data?.groups?.length,
    },
    { id: 'map', label: 'Map', icon: MapIcon, count: mapUnitCount },
    // Summer's Requests tab wears the same icon and counts what needs staff;
    // here that is the Jotform filings still needing a guest.
    ...(showRequests
      ? [
          {
            id: 'requests' as const,
            label: 'Requests',
            icon: Link2,
            count: requestsQuery.data?.unmatched?.length,
          },
        ]
      : []),
  ]

  return (
    <div>
      {/* The same band as summer's SessionHeader. Nothing here navigates AWAY from the
          weekend: the lander is the brand link in AppLayout, and the lodging
          editor is Setup, in the same bar. */}
      {/* Off the paper only for the Housing tab's printed board (OD-52); every
          other tab prints with its title and chrome, as it did before. */}
      <SessionHead
        icon={Home}
        printHidden={view === 'housing'}
        tabsBelow={rosterQuery.data !== undefined}
        // The weekend IS the title, and the title IS the switcher: summer's own component.
        title={
          <TitleSwitcher
            label={
              selectedSession
                ? nameOf(selectedSession)
                : resolving
                  ? 'Loading weekends…'
                  : missing?.status === 'none'
                    ? sessionName(
                        missing.from.name,
                        missing.from.session_type,
                        'short',
                        missing.from.year
                      )
                    : missing?.status === 'failed'
                      ? 'Weekend not loaded'
                      : 'Weekend not found'
            }
            value={selectedSession ? weekendRef(selectedSession, sessions) : ''}
            options={switcherSessions.map((session) => ({
              // Disambiguated against the FULL list, not `switcherSessions`
              // — a slug's uniqueness must not shift depending on which
              // other weekends happen to be cancelled this season.
              value: weekendRef(session, sessions),
              label: nameOf(session),
            }))}
            onChange={(value: string) => {
              // CARRIES THE TAB. Switching weekends from inside one is how
              // you compare the same view across two of them; landing back
              // on the roster every time is what makes you use the lander
              // instead. PUSH, unlike the tabs: the weekend is the
              // destination, so Back belongs to it.
              void navigate(keepSeason(`/weekend/${value}/${view}`, search))
            }}
            optionsClassName="min-w-[220px]"
          />
        }
        tag={
          selectedSession && (
            <Chip
              shape="pill"
              tone={selectedSession.session_type === 'adult' ? 'amber-on-dark' : 'forest-on-dark'}
            >
              {selectedSession.session_type === 'adult' ? 'Adult' : 'Family'}
            </Chip>
          )
        }
        // The line says for everyone which plan is on screen (a viewer needs to know it is CampMinder's);
        // the menu itself is gated.
        line={
          selectedCmId !== null && (
            <WeekendScenarioPicker
              sessionCmId={selectedCmId}
              canManage={canManageLodging}
              scenario={scenario}
              sessionType={sessionType}
            />
          )
        }
        actions={
          <>
            {/* Compare sits BEFORE push: it reports and changes nothing, so it
                    is the safe thing to reach for first, and the push is the
                    consequential one. Each hides itself where it would mean
                    nothing, so the group collapses to the legend button alone. */}
            <ScenarioCompareEntry
              year={currentYear}
              sessionCmId={selectedCmId ?? 0}
              scenario={scenario}
              canManage={canManageLodging}
              sessionType={sessionType}
            />
            {/* No `units` prop: kindred#2589 moved the badge's count onto
                    `usePushPreview`, so the entry no longer needs the registry
                    handed to it. */}
            <PushWriteInsEntry
              year={currentYear}
              sessionCmId={selectedCmId ?? 0}
              scenario={scenario}
              canManage={canManageLodging}
              sessionType={sessionType}
            />
            {/* One guide for every tab — the same move summer's SessionHeader
                    makes, mounted here rather than on the map tab alone so the
                    others can reach it too (kindred#1997). TAB-SCOPED CONTENT
                    since 2026-09-02: the Housing tab gets the board's own marks,
                    because one list could not be honest about the board and the
                    map at once — a dashed edge means an empty room on one and
                    staff housing on the other. */}
            <WeekendLegendButton view={view} />
          </>
        }
      />

      {missing && selectedCmId === null ? (
        <SessionMissing missing={missing} program="weekend" />
      ) : (
        <QueryGuard
          // Not `isLoading`: at year 0 the read is not asked for yet, and that is no empty roster.
          isLoading={rosterQuery.data === undefined && !rosterQuery.error}
          error={rosterQuery.error}
          data={rosterQuery.data}
          label="weekend roster"
          onRetry={() => void rosterQuery.refetch()}
        >
          {(roster) => (
            <>
              {/* Unified navigation region: the tabs with the weekend's figures at the end of their
                row, sticky, as the summer session view draws them. */}
              <StickyNav printHidden={view === 'housing'} headerHeight={headerHeight}>
                <nav className={KIT_TABBAR} aria-label="View">
                  <div className={PAGE_TAB_BAR['row-figures']} role="tablist">
                    {TABS.map((tab) => (
                      <PageTab
                        key={tab.id}
                        look="pill"
                        type="button"
                        role="tab"
                        id={`weekend-tab-${tab.id}`}
                        aria-selected={view === tab.id}
                        aria-controls={`weekend-panel-${tab.id}`}
                        active={view === tab.id}
                        icon={tab.icon}
                        onClick={() => openView(tab.id)}
                      >
                        {tab.count === undefined ? tab.label : `${tab.label} (${tab.count})`}
                      </PageTab>
                    ))}
                    <WeekendStatsBar
                      counts={roster.counts ?? {}}
                      spotsNeeded={spotsNeeded}
                      spacesUnmeasured={spacesUnmeasured}
                      unmeasuredCabins={unmeasuredCabins}
                      setupLink={
                        canManageLodging ? (path: string) => keepSeason(path, search) : undefined
                      }
                      sessionType={sessionType}
                      parties={parties}
                      units={units}
                      onShowUnplaced={showUnplaced}
                      attributionChip={
                        <CabinWeekendEntry
                          sessionCmId={selectedCmId ?? 0}
                          weekendLabel={weekendName}
                          canManage={canManageLodging}
                          parties={parties}
                          onOpenFamily={openFamilyPanel}
                        />
                      }
                    />
                    {view === 'housing' && (
                      // The printed board (OD-52) is the Housing tab's paper copy.
                      <button
                        type="button"
                        data-testid="weekend-print-board"
                        onClick={() => window.print()}
                        className={`${KIT_QUIET_LINK_CELL} inline-flex items-center gap-2 px-3 py-2`}
                      >
                        <Printer className="h-4 w-4 max-xl:hidden" />
                        <span>Print</span>
                      </button>
                    )}
                  </div>
                </nav>
              </StickyNav>

              {/* FOUR STATIC PANELS (five where Requests is offered: its panel
                exists exactly while its tab does), not one panel whose id follows `view`.
                Under `Activity` all four subtrees stay mounted at once, so a
                single dynamic id would either collide across them (all four
                claiming `weekend-panel-${view}` — impossible, there is
                only one `view`) or leave three tabs' `aria-controls` pointing
                at an id that only the fourth panel currently wears. Each tab's
                `aria-controls` (above) targets one of these four fixed ids,
                which exist for the lifetime of the page.

                Each container also carries `hidden={view !== id}`. `Activity`
                sets `display:none` on the panel's CHILDREN when hidden, not
                on this container — so without it, every panel that has ever
                been opened stays exposed to the accessibility tree at once
                (a screen reader would land in an empty region for a tab that
                isn't selected). The native `hidden` attribute nests OVER
                `Activity`'s own display toggle rather than replacing it, so
                state preservation is untouched; it only controls what's
                exposed, not what's mounted.

                Each panel ALSO gets its own `ErrorBoundary`, inside the
                `Activity` so it guards the panel's actual content rather than
                the visibility mechanism around it. Reason it has to be
                per-panel rather than one shared boundary: once a tab has been
                opened, `Activity` keeps it mounted — hidden, not torn down —
                so a crash in a BACKGROUND tab (its chunk still loading while
                the user has already switched away) would otherwise climb to
                the route-level boundary in App.tsx and blank the header,
                scenario picker and tab strip along with the tabs that
                never broke. `ErrorBoundary`'s default fallback supplies the
                retry — the ONLY way back for a panel that already crashed,
                since `Activity` no longer remounts it on a tab switch. */}
              <div className="pt-4">
                <div
                  role="tabpanel"
                  id="weekend-panel-housing"
                  aria-labelledby="weekend-tab-housing"
                  hidden={view !== 'housing'}
                >
                  {/* The board takes the scenario AND the manage permission
                    because it WRITES now (#1989) — main's note that drag
                    placement "is what earns plumbing it back down" is this.
                    The map and roster table still take neither; they only
                    read. All three take `sessionCmId` regardless (#2138) —
                    every surface needs to know which weekend it is showing
                    so a party panel left open across a weekend switch can
                    be told apart from one that merely refetched the same
                    household.

                    Each is its own Suspense boundary, not one wrapping the
                    whole panel: `Activity` keeps a previously-opened tab
                    mounted (just hidden) rather than unmounting it on switch,
                    so the board's chunk can genuinely still be loading in the
                    background at the same moment the map's Suspense starts —
                    one loading must not hold up the other. */}
                  {openedViews.has('housing') && (
                    <Activity mode={view === 'housing' ? 'visible' : 'hidden'}>
                      <ErrorBoundary>
                        {/* Board notes: one read per board, in the SAME
                          scoped scenario the roster reads (never another
                          weekend's -- scenarioForWeekend above). */}
                        <SubjectNotesScope
                          year={currentYear}
                          sessionCmId={selectedCmId ?? 0}
                          scenarioId={scenario}
                          scenarioName={scenario === '' ? '' : (currentScenario?.name ?? '')}
                          canManage={canManageLodging}
                        >
                          <Suspense fallback={<TabLoadingFallback />}>
                            <div className="print:hidden">
                              <LodgingBoard
                                parties={parties}
                                units={units}
                                year={currentYear}
                                scenario={scenario}
                                sessionCmId={selectedCmId ?? 0}
                                canManage={canManageLodging}
                                sessionType={sessionType}
                                maleOnly={maleOnly}
                                weekendName={weekendName}
                                {...queueOn('housing')}
                              />
                            </div>
                          </Suspense>
                          {/* The printed sheet (OD-52) mounts ONLY while Housing
                            is showing: `Activity` keeps this tab mounted once
                            opened, and the print rule in index.css drops the app
                            chrome whenever the sheet is in the DOM -- so a
                            sheet left mounted would strip Roster's or Map's
                            print too. Its own boundary draws nothing, because
                            the sheet is hidden on screen and its chunk must
                            never hold up the board's. */}
                          {view === 'housing' && (
                            <Suspense fallback={null}>
                              <PrintableLodgingBoard
                                parties={parties}
                                units={units}
                                weekendName={weekendName}
                                year={currentYear}
                                sessionType={sessionType}
                              />
                            </Suspense>
                          )}
                        </SubjectNotesScope>
                      </ErrorBoundary>
                    </Activity>
                  )}
                </div>

                <div
                  role="tabpanel"
                  id="weekend-panel-roster"
                  aria-labelledby="weekend-tab-roster"
                  hidden={view !== 'roster'}
                >
                  {openedViews.has('roster') && (
                    <Activity mode={view === 'roster' ? 'visible' : 'hidden'}>
                      <ErrorBoundary>
                        <HouseholdRosterTable
                          parties={parties}
                          units={units}
                          year={currentYear}
                          sessionCmId={selectedCmId ?? 0}
                          /* The roster export (kindred#2433) is family-only and
                           gated on bunking.manage, same pair `WeekendFriendGroups`
                           below already takes. */
                          sessionType={sessionType}
                          canManage={canManageLodging}
                          weekendName={weekendName}
                        />
                      </ErrorBoundary>
                    </Activity>
                  )}
                </div>

                <div
                  role="tabpanel"
                  id="weekend-panel-groups"
                  aria-labelledby="weekend-tab-groups"
                  hidden={view !== 'groups'}
                >
                  {openedViews.has('groups') && (
                    <Activity mode={view === 'groups' ? 'visible' : 'hidden'}>
                      <ErrorBoundary>
                        {/* No `Suspense`: this tab is not code-split. The board
                          and the map are, because each carries a large
                          dependency (dnd-kit, the map model) that a visitor who
                          never opens the tab should not download. This one is
                          a list and a picker over data the page already has.

                          NO `scenario` prop, unlike the board. A friend group
                          has no scenario dimension (migration 1500000146): it
                          records what households asked for, which is true of
                          the weekend in every plan for it. */}
                        <WeekendFriendGroups
                          year={currentYear}
                          sessionCmId={selectedCmId ?? 0}
                          parties={parties}
                          canManage={canManageLodging}
                          sessionType={sessionType}
                        />
                      </ErrorBoundary>
                    </Activity>
                  )}
                </div>

                <div
                  role="tabpanel"
                  id="weekend-panel-map"
                  aria-labelledby="weekend-tab-map"
                  hidden={view !== 'map'}
                >
                  {openedViews.has('map') && (
                    <Activity mode={view === 'map' ? 'visible' : 'hidden'}>
                      <ErrorBoundary>
                        <Suspense fallback={<TabLoadingFallback />}>
                          <LodgingMap
                            parties={parties}
                            units={units}
                            year={currentYear}
                            sessionCmId={selectedCmId ?? 0}
                            sessionType={sessionType}
                            maleOnly={maleOnly}
                            weekendName={weekendName}
                            {...queueOn('map')}
                          />
                        </Suspense>
                      </ErrorBoundary>
                    </Activity>
                  )}
                </div>

                {showRequests && (
                  <div
                    role="tabpanel"
                    id="weekend-panel-requests"
                    aria-labelledby="weekend-tab-requests"
                    hidden={view !== 'requests'}
                  >
                    {/* In the scenario being viewed, as the board is: a write-in
                      link says whether THIS scenario places it. */}
                    {openedViews.has('requests') && (
                      <Activity mode={view === 'requests' ? 'visible' : 'hidden'}>
                        <ErrorBoundary>
                          <Suspense fallback={<TabLoadingFallback />}>
                            <JotformQueue
                              year={currentYear}
                              sessionCmId={selectedCmId ?? 0}
                              scenario={scenario}
                              parties={parties}
                              units={units}
                            />
                          </Suspense>
                        </ErrorBoundary>
                      </Activity>
                    )}
                  </div>
                )}
              </div>

              {familyPanelParty !== null &&
                // ⚠️ DIVERGES FROM THE OTHER THREE `FamilyDetailsPanel` CALL
                // SITES, in THREE ways, all downstream of the same fact: this
                // opener is the first to open the panel FROM INSIDE an
                // already-open `ui/Modal` (`CabinWeekendModal`, via a
                // family-name click in `SessionAttributionRow` — kindred#2650)
                // instead of beside a board.
                //
                // 1. PORTALED to `document.body`, unlike every other
                // `FamilyDetailsPanel` (a plain descendant of `#root`).
                // `ui/Modal` marks `#root` `inert` while open
                // (`acquireBackgroundInert`, documented in `frontend/CLAUDE.md`
                // as blocking MOUSE CLICKS, not merely an a11y label) — that is
                // correct for the direction every other call site uses (a
                // modal opening ON TOP of an already-visible panel should make
                // that panel non-interactive), but exactly backwards here,
                // where the PANEL is what opens on top. Left un-portaled, the
                // panel would still PAINT above the modal (z-[110] below still
                // handles that) but be entirely unclickable underneath its own
                // pixels — `inert` ignores z-index, it is a DOM-tree property —
                // measured against real Chromium: `elementFromPoint` over the
                // panel's own visible close button resolved to the modal's
                // backdrop instead, and a real click there did nothing.
                // `position: relative` (not `fixed`) on the wrapper is still
                // deliberate: it creates the z-[110] stacking context WITHOUT
                // becoming a containing block for the panel's own `fixed`
                // children, so `FamilyDetailsPanel`'s `inset-0`/
                // `top-0 right-0 bottom-0` still resolve against the viewport.
                //
                // 2. `backdropInteractive` — the panel's click-outside layer is
                // `pointer-events-none` everywhere else so a click can pass
                // through it to a board card underneath and switch families
                // directly. There is no board here, only the modal this panel
                // sits on top of, so the backdrop must catch a genuine outside
                // click itself; left `pointer-events-none`, that click would
                // fall through to the MODAL's own backdrop instead — which
                // cannot tell "outside both" apart from "inside this panel",
                // since inert already erased the distinction once, and
                // `event.target` cannot recover it. See
                // `FamilyDetailsPanel.tsx`'s prop doc for the fuller version.
                //
                // 3. Escape ordering, fixed at the source: see
                // `FamilyDetailsPanel.tsx`'s `ui/modalStack` token
                // participation and its own "Escape when opened ON TOP of an
                // existing overlay" tests.
                createPortal(
                  <div className="relative z-[110]">
                    <FamilyDetailsPanel
                      party={familyPanelParty}
                      unit={resolvePartyUnit(familyPanelParty, unitsByCode)}
                      parties={parties}
                      units={units}
                      onOpenParty={openFamilyPanel}
                      year={currentYear}
                      requestClose={familyPanelRequestClose}
                      onClose={closeFamilyPanel}
                      backdropInteractive
                      sessionType={sessionType}
                      weekendName={weekendName}
                    />
                  </div>,
                  document.body
                )}
            </>
          )}
        </QueryGuard>
      )}
    </div>
  )
}
