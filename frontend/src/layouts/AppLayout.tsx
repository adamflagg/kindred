import { formatDateLook } from '../kit/dateFormats'
import { Spinner } from '../kit/States'
import { useState, useEffect, useRef } from 'react'
import { Avatar } from '../kit/Avatar'
import {
  AppBar,
  NavLinkRow,
  NavLinkItem,
  NavMenuTrigger,
  NavMenuHead,
  NAV_MENU_ICON,
  NavIconButton,
  SubBar,
  SubBarField,
  SubBarGroup,
} from '../kit/AppNav'
import { Link, useLocation, Outlet, useNavigate } from 'react-router'
import { useTheme } from '../hooks/useTheme'
import { useAuth } from '../contexts/AuthContext'
import { useApiWithAuth } from '../hooks/useApiWithAuth'
import { syncService } from '../services/sync'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  RefreshCw,
  User,
  ChevronDown,
  Sun,
  Moon,
  LogOut,
  Settings,
  Eye,
  Users,
  Wrench,
  HelpCircle,
  MessageSquareWarning,
} from 'lucide-react'
import toast from '../kit/toast'
import { SeasonGate } from '../components/SeasonGate'
import YearSelector from '../components/YearSelector'
import CacheStatus from '../components/CacheStatus'
import BunkRequestsUpload from '../components/BunkRequestsUpload'
import CsvPipelineIndicator from '../components/CsvPipelineIndicator'
import { BrandedLogo } from '../components/BrandedLogo'
import { useYear } from '../hooks/useCurrentYear'
import { usePermissions } from '../hooks/usePermissions'
import { Permission } from '../constants/permissions'
import { useSyncStatusAPI } from '../hooks/useSyncStatusAPI'
import { useRefreshWhenRequestsRead } from '../hooks/session/useRefreshWhenRequestsRead'
import { useWeekendShellSession } from '../hooks/useWeekendShellSession'
import { useSyncSequenceRun, BUNKING_REFRESH_CHAIN } from '../hooks/useSyncSequenceRun'
import { RefreshHousingButton } from '../components/weekend/RefreshHousingButton'
import { RefreshJotformButton } from '../components/weekend/RefreshJotformButton'
import { weekendHousingSyncedAt } from '../components/weekend/weekendFreshness'
import { invalidateBunkingQueries } from '../utils/queryInvalidation'
import { seasonToSync } from '../utils/syncSeason'
import { queryKeys } from '../utils/queryKeys'
import { type Program, useProgram } from '../contexts/ProgramContext'
import { canOpenProgram } from '../config/programAccess'
import { getProgramFromPath, getProgramHomeUrl, keepSeason } from '../utils/programUrls'
import { pb } from '../lib/pocketbase'
import { StaffGuideMenuItem } from '../help/StaffGuideMenuItem'
import { VersionMenuRow } from '../components/VersionInfo'
import { MenuPanel } from '../kit/MenuPanel'
import { menuDividerClass, menuItemClass } from '../kit/menuStyles'
import { MANAGE_TABS, canSeeTab } from '../config/manageTabs'
import { SUMMER_SETUP_ACCESS, SUMMER_SETUP_PATH } from '../config/summerSetup'
import { WEEKEND_SETUP_ACCESS, WEEKEND_SETUP_PATH } from '../config/weekendSetup'
import { AidNavLinks } from '../components/camperships/shell/AidNavLinks'
import { PROGRAM_BUTTONS } from '../config/programButtons'
import { useTour } from '../hooks/useTour'
import { FeedbackModal } from '../components/FeedbackModal'
import { ViewAsSwitcher } from '../components/ViewAsSwitcher'
import { useCanViewAs } from '../hooks/useCanViewAs'
import type { SeasonUpload } from '../hooks/useSyncStatusAPI'
import { buildSyncTooltip } from '../utils/syncTooltip'
import { AidFreshness } from '../components/camperships/shell/AidFreshness'
import { AnalyticsFreshness } from '../components/metrics/AnalyticsFreshness'
import { FreshnessChip } from '../kit/FreshnessChip'
import { freshnessRun } from '../utils/syncFreshness'
import { AidSecondaryBarRight } from '../components/camperships/shell/AidSecondaryBarRight'
import { BUTTON_LOOK } from '../kit/buttonLooks'

/**
 * The weekend surface's freshness pair — kindred#2570 (`Bunk notes uploaded`)
 * and kindred#2478 §4 (`Housing synced` to its left).
 *
 * A four-for-four mirror of summer's pair in `AppLayout` below: Housing first,
 * request text second, each verb naming its own noun. Both are `FreshnessChip`,
 * the grammar every secondary bar shares: `text-xs`/`gap-3`, compact age inline
 * with the absolute time in the tooltip (#1706). GREY ALWAYS — no
 * amber threshold, no dot, no banner: these are conditions, not events.
 *
 * Extracted rather than inlined only because the two independent visibility
 * conditions (no attributable housing run, and no-CSV-ever) do not compose into
 * one readable JSX guard — `false ?? x` does not fall through, which an inline version got
 * wrong first.
 */
function WeekendFreshness({
  upload,
  session,
}: {
  /** The viewed season's newest CSV upload; undefined when it never had one. */
  upload: SeasonUpload | undefined
  /**
   * The weekend on screen. Freshness is per-weekend (kindred#2601) and rides on
   * the weekend's own payload, resolved server-side from `sync_runs` history
   * (kindred#2617) — so this component is handed the answer rather than
   * deriving one.
   */
  session: { housing_synced_at?: string } | undefined
}) {
  // SHOWN ON ADULT WEEKENDS TOO (kindred#2760, owner ruling 2026-09-23,
  // reversing kindred#2478 §5.1). The bounded daily PERSON pass now covers
  // adult-program attendees, and the server dates an adult weekend from that
  // pass's history rather than the household pass's, so its
  // `housing_synced_at` is a claim about the adult weekend's own data. A
  // weekend no covering run has reached still arrives as "" and stays quiet.
  // ⚠️ NOT `lodging_assignments`, and not this weekend's business to re-derive:
  // `weekendHousingSyncedAt` is the SAME read the Refresh Housing modal makes,
  // off the SAME weekend object. The two sit inches apart, so a divergence
  // would be self-contradicting on one screen — one going quiet while the other
  // claims two minutes (kindred#2601). It returns undefined for a weekend no
  // run has ever covered, which is a withheld answer rather than a missing one
  // (kindred#2617).
  //
  // An unresolved `session` (the loading window) has no timestamp to read, so
  // it renders nothing here without a guard of its own.
  const housingSyncedAt = weekendHousingSyncedAt(session)

  // No empty row: with neither half to show there is nothing to lay out.
  if (housingSyncedAt === undefined && upload === undefined) return null

  return (
    <SubBarGroup variant="freshness">
      {housingSyncedAt !== undefined && (
        <FreshnessChip
          noun="Housing"
          verb="synced"
          at={housingSyncedAt}
          // The hover names the SAME run as the relative time beside it
          // (kindred#2760). `lodging_assignments` is a different, year-wide
          // job, so its time and counts could contradict the "N ago".
          // 12-hour, like the "Bunk notes uploaded" note beside it (owner,
          // 2026-12-24). Summer's sync hover (`buildSyncTooltip`) is still
          // 24-hour: he was asked about this one only.
          title={`Last housing sync • ${formatDateLook(new Date(housingSyncedAt), 'usMonthDayTime')}`}
        />
      )}
      {/*
        "Bunk notes uploaded", NOT summer's "Requests uploaded", and the
        difference is DELIBERATE (kindred#2570). One CSV, one
        `_bunk_requests_uploads` timestamp; each program reads a different
        COLUMN of it, so each names what it reads. Do not tidy the two labels
        into one string.

        And NO FALLBACK to `bunk_requests.end_time`. `bunking_notes` arrives
        ONLY by CSV, so the daily job's `success created=0 updated=0
        skipped=2354` is precisely the lie kindred#2570 is about — it would
        report a job that RAN as data that ARRIVED. Render the upload branch or
        nothing.

        Summer's block below now follows the SAME rule (owner ruling
        2026-08-28); it used to carry the fallback, and the reasoning that
        removed it is written out at that site.
      */}
      {upload !== undefined && (
        <FreshnessChip
          noun="Bunk notes"
          verb="uploaded"
          at={upload.uploaded_at}
          title={`Uploaded ${formatDateLook(new Date(upload.uploaded_at), 'usMonthDayTime')} • ${
            upload.filename
          }`}
        />
      )}
    </SubBarGroup>
  )
}

export const AppLayout = () => {
  const location = useLocation()
  const navigate = useNavigate()
  const { theme, toggleTheme } = useTheme()
  const { user, isAuthenticated, logout } = useAuth()
  const { hasPermission, isAdmin } = usePermissions()
  const canAccessManage = MANAGE_TABS.some((tab) =>
    canSeeTab(tab.access, { hasPermission, isAdmin })
  )
  const { fetchWithAuth } = useApiWithAuth()
  const [isProgramMenuOpen, setIsProgramMenuOpen] = useState(false)
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false)
  const [isViewAsOpen, setIsViewAsOpen] = useState(false)
  const canViewAs = useCanViewAs()
  const currentYear = useYear()
  const { currentProgram, setProgram, clearProgram } = useProgram()
  const programMenuRef = useRef<HTMLDivElement>(null)
  const userMenuRef = useRef<HTMLDivElement>(null)
  const [isHelpMenuOpen, setIsHelpMenuOpen] = useState(false)
  const [isFeedbackOpen, setIsFeedbackOpen] = useState(false)
  const helpMenuRef = useRef<HTMLDivElement>(null)
  const canSeeSync = hasPermission(Permission.BUNKING_MANAGE)
  const { data: syncStatus } = useSyncStatusAPI({ enabled: canSeeSync })
  useRefreshWhenRequestsRead(syncStatus?.process_requests)
  // The run "Assignments synced" dates by. A dry run dates nothing: freshnessRun answers it with
  // the job's last real run, or nothing, and the line's time and hover then name that one run.
  const assignmentsRun = freshnessRun(syncStatus?.bunk_assignments)
  // The viewed season's own upload: a season that never had one says nothing, whatever another had.
  const requestsUpload = syncStatus?._bunk_requests_uploads?.[currentYear]
  const { tourId, replay } = useTour()
  // Which weekend the shell is on, and whether it is an ADULT one — the shell
  // is the parent route, so `useParams` gives it nothing and this reads the
  // pathname. Costs no request: `WeekendRosterPage` already holds this query.
  const { session: weekendSession, isAdultWeekend } = useWeekendShellSession()

  // Determine current program from URL if not set. A saved program the user can no longer open
  // (Camperships after a role is removed) doesn't steer the shell (spec §3.1).
  // A pasted /aid link from someone who can't open Camperships gets summer's shell, not a half-drawn one.
  const pathProgram = getProgramFromPath(location.pathname)
  const urlProgram =
    pathProgram && canOpenProgram(pathProgram, { hasPermission }) ? pathProgram : null
  const savedProgram =
    currentProgram && canOpenProgram(currentProgram, { hasPermission }) ? currentProgram : null
  // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- intentional || to fall through on empty string
  const activeProgram = urlProgram || savedProgram || 'summer'
  // The switcher lists only the programs this user can open (D5, D65).
  const programButtons = PROGRAM_BUTTONS.filter((btn) =>
    canOpenProgram(btn.program, { hasPermission })
  )

  // Close program menu on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (programMenuRef.current && !programMenuRef.current.contains(event.target as Node)) {
        setIsProgramMenuOpen(false)
      }
    }

    if (isProgramMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside)
      return () => document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isProgramMenuOpen])

  // Close user menu on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setIsUserMenuOpen(false)
      }
    }

    if (isUserMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside)
      return () => document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isUserMenuOpen])

  // Close help menu on click outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (helpMenuRef.current && !helpMenuRef.current.contains(event.target as Node)) {
        setIsHelpMenuOpen(false)
      }
    }

    if (isHelpMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside)
      return () => document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isHelpMenuOpen])

  const handleLogout = () => {
    setIsUserMenuOpen(false)
    logout()
    // Full page load: any other in-memory state goes with the signed-out account.
    window.location.assign('/login')
  }

  const handleProgramSwitch = (program: Program) => {
    setProgram(program)
    setIsProgramMenuOpen(false)
    void navigate(keepSeason(getProgramHomeUrl(program), location.search))
  }

  /**
   * kindred#2587 — the summer half of the same completion-detection primitive
   * `Refresh Housing` uses.
   *
   * ⛔ THERE IS DELIBERATELY NO `onSuccess` ON THE MUTATION BELOW.
   * `POST /refresh-bunking` answers `200 {"status":"started"}` immediately and
   * `RunSyncSequence` then runs bunks -> bunk_plans -> bunk_assignments ->
   * stranded_assignment_cleanup in a goroutine for ~4.7 s. An invalidation
   * hung off the mutation resolving would fire within milliseconds, refetch the
   * OLD rows and re-mark them fresh for another thirty minutes — worse than the
   * bug it was meant to fix. The invalidation therefore hangs off the CUTOVER,
   * which only the job statuses can report.
   */
  const queryClient = useQueryClient()
  const bunkingRun = useSyncSequenceRun({
    chain: BUNKING_REFRESH_CHAIN,
    enabled: canSeeSync,
    onComplete: (outcome) => {
      if (outcome === 'failed') {
        // The press already promised "Refreshing bunks & assignments for ...".
        // Returning in silence leaves that promise standing over pre-refresh
        // rows. Nothing landed, so there is nothing to invalidate — but there
        // is something to say. `RefreshHousingButton` says the same thing in
        // the same case, and weekend models summer rather than the reverse.
        toast.error('Refreshing cabin assignments failed. The board still shows the previous data.')
        return
      }
      invalidateBunkingQueries(queryClient)
      void queryClient.invalidateQueries({ queryKey: queryKeys.syncStatus() })
    },
  })

  // Refresh bunking mutation
  const refreshBunkingMutation = useMutation({
    // The season on screen: the one the press names, and the one the board reloads.
    mutationFn: () =>
      syncService.refreshBunking(fetchWithAuth, seasonToSync(queryClient, currentYear)),
    onError: (error: Error) => {
      // Nothing started, so the detector must not sit armed waiting for a
      // cutover that will never come.
      bunkingRun.abandon()
      toast.error(`Failed to refresh cabin assignments: ${error.message}`)
    },
  })

  const isActiveRoute = (path: string) => {
    // Special case: Campers nav should NOT be active on session-level campers tab
    if (path === '/camper') {
      return location.pathname === '/campers' || location.pathname.startsWith('/camper/')
    }
    return location.pathname.includes(path)
  }

  return (
    <div className={`min-h-screen ${activeProgram === 'aid' ? '' : 'bg-background'}`}>
      {/* One sticky block: the admin preview strip (only while previewing) sits
          above the nav and never scrolls away or overlaps it. */}
      <div data-app-chrome className="sticky top-0 z-50">
        {/* Admin "View as": the strip above the nav while previewing, plus its
            menu, opened from the user menu's "View as…" item. */}
        <ViewAsSwitcher open={isViewAsOpen} onOpenChange={setIsViewAsOpen} />
        {/* Primary Navigation */}
        <AppBar
          left={
            <>
              {/* Logo with subtle white outline for visibility on dark nav */}
              <Link
                to={keepSeason(
                  activeProgram === 'aid'
                    ? '/aid'
                    : activeProgram === 'analytics'
                      ? '/analytics'
                      : activeProgram === 'weekend'
                        ? '/weekend/'
                        : '/summer/sessions',
                  location.search
                )}
                className="flex flex-shrink-0 items-center"
              >
                <BrandedLogo
                  size="small"
                  className="drop-shadow-[0_0_1px_rgba(255,255,255,0.9)] drop-shadow-[0_0_2px_rgba(255,255,255,0.6)]"
                />
              </Link>

              {/* Program Switcher */}
              <div className="relative" ref={programMenuRef}>
                <NavMenuTrigger
                  variant="program"
                  open={isProgramMenuOpen}
                  onClick={() => setIsProgramMenuOpen(!isProgramMenuOpen)}
                >
                  {(() => {
                    const active = PROGRAM_BUTTONS.find((b) => b.program === activeProgram)
                    if (!active) return null
                    const Icon = active.icon
                    return (
                      <>
                        <Icon className={`h-4 w-4 ${active.triggerColorClass}`} />
                        <span>{active.label}</span>
                      </>
                    )
                  })()}
                </NavMenuTrigger>

                {isProgramMenuOpen && (
                  <MenuPanel variant="nav-left">
                    {programButtons.map((btn) => {
                      const Icon = btn.icon
                      return (
                        <button
                          key={btn.program}
                          onClick={() => handleProgramSwitch(btn.program)}
                          className={menuItemClass(
                            'program',
                            activeProgram === btn.program ? btn.activeClass : btn.inactiveClass
                          )}
                        >
                          <Icon className="h-4 w-4" />
                          {btn.dropdownLabel}
                        </button>
                      )
                    })}
                    <div className={menuDividerClass('nav')} />
                    <button
                      onClick={() => {
                        clearProgram()
                        setIsProgramMenuOpen(false)
                        void navigate('/')
                      }}
                      className={menuItemClass('account-muted')}
                    >
                      <ChevronDown className="h-4 w-4 rotate-90" />
                      Switch Programs
                    </button>
                  </MenuPanel>
                )}
              </div>

              {/* Desktop navigation */}
              <NavLinkRow>
                {activeProgram === 'summer' && (
                  <NavLinkItem
                    to={keepSeason('/summer/sessions', location.search)}
                    active={isActiveRoute('/session')}
                  >
                    Sessions
                  </NavLinkItem>
                )}
                {activeProgram === 'analytics' && (
                  <NavLinkItem
                    to={keepSeason('/analytics', location.search)}
                    active={isActiveRoute('/analytics')}
                  >
                    Dashboard
                  </NavLinkItem>
                )}
                {activeProgram === 'aid' ? (
                  <AidNavLinks />
                ) : (
                  <NavLinkItem
                    to={keepSeason('/campers', location.search)}
                    active={isActiveRoute('/camper')}
                  >
                    Campers
                  </NavLinkItem>
                )}
                {activeProgram === 'weekend' &&
                  canSeeTab(WEEKEND_SETUP_ACCESS, { hasPermission, isAdmin }) && (
                    <NavLinkItem
                      to={keepSeason(WEEKEND_SETUP_PATH, location.search)}
                      active={isActiveRoute(WEEKEND_SETUP_PATH)}
                    >
                      Setup
                    </NavLinkItem>
                  )}
                {activeProgram === 'summer' &&
                  canSeeTab(SUMMER_SETUP_ACCESS, { hasPermission, isAdmin }) && (
                    <NavLinkItem
                      to={keepSeason(SUMMER_SETUP_PATH, location.search)}
                      active={isActiveRoute(SUMMER_SETUP_PATH)}
                    >
                      Setup
                    </NavLinkItem>
                  )}
                {activeProgram === 'summer' && isAdmin && (
                  <NavLinkItem to="/summer/debug" active={isActiveRoute('/debug')}>
                    Debug
                  </NavLinkItem>
                )}
              </NavLinkRow>
            </>
          }
          right={
            <>
              {/* User Menu Dropdown */}
              {isAuthenticated && user && (
                <div className="relative" ref={userMenuRef}>
                  <NavMenuTrigger
                    variant="user"
                    open={isUserMenuOpen}
                    onClick={() => setIsUserMenuOpen(!isUserMenuOpen)}
                    avatar={
                      <Avatar
                        variant="navBar"
                        src={user['avatar'] ? pb.files.getURL(user, user['avatar']) : ''}
                        alt={(user['name'] ?? user['email']) as string}
                        fallback={<User className="h-4 w-4 text-white" />}
                      />
                    }
                    name={
                      // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- intentional || for display name fallback on empty string
                      (user['name'] as string) || (user['email'] as string).split('@')[0] || 'User'
                    }
                    detail={typeof user['email'] === 'string' ? user['email'] : 'Profile'}
                  />

                  {isUserMenuOpen && (
                    <MenuPanel variant="nav-right">
                      {/* User info header */}
                      <NavMenuHead
                        avatar={
                          <Avatar
                            variant="navMenu"
                            src={user['avatar'] ? pb.files.getURL(user, user['avatar']) : ''}
                            alt={(user['name'] ?? user['email']) as string}
                            fallback={<User className="text-primary h-5 w-5" />}
                          />
                        }
                        name={
                          (user['name'] as string) ||
                          // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- intentional || for display name fallback on empty string
                          (user['email'] as string).split('@')[0] ||
                          'User'
                        }
                        detail={user['email']}
                      />

                      {/* Menu items */}
                      <Link
                        to="/user"
                        onClick={() => setIsUserMenuOpen(false)}
                        className={menuItemClass('account')}
                      >
                        <Settings className={NAV_MENU_ICON} />
                        My Account
                      </Link>
                      <Link
                        to="/users"
                        onClick={() => setIsUserMenuOpen(false)}
                        className={menuItemClass(
                          'account',
                          isActiveRoute('/users') ? 'bg-muted/50' : undefined
                        )}
                      >
                        <Users className={NAV_MENU_ICON} />
                        Users
                      </Link>
                      {canAccessManage && (
                        <Link
                          to="/manage"
                          onClick={() => setIsUserMenuOpen(false)}
                          className={menuItemClass(
                            'account',
                            isActiveRoute('/manage') ? 'bg-muted/50' : undefined
                          )}
                        >
                          <Wrench className={NAV_MENU_ICON} />
                          Manage
                        </Link>
                      )}
                      {canViewAs && (
                        <button
                          onClick={() => {
                            setIsUserMenuOpen(false)
                            setIsViewAsOpen(true)
                          }}
                          className={menuItemClass('account')}
                        >
                          <Eye className={NAV_MENU_ICON} />
                          View as…
                        </button>
                      )}

                      <div className={menuDividerClass('nav')} />

                      <button onClick={handleLogout} className={menuItemClass('account-danger')}>
                        <LogOut className="h-4 w-4" />
                        Sign Out
                      </button>
                    </MenuPanel>
                  )}
                </div>
              )}

              {/* Help Menu */}
              <div className="relative" ref={helpMenuRef}>
                <NavIconButton onClick={() => setIsHelpMenuOpen(!isHelpMenuOpen)} label="Help menu">
                  <HelpCircle className="h-5 w-5" />
                </NavIconButton>

                {isHelpMenuOpen && (
                  <MenuPanel variant="nav-right">
                    <StaffGuideMenuItem onNavigate={() => setIsHelpMenuOpen(false)} />

                    <button
                      onClick={() => {
                        setIsHelpMenuOpen(false)
                        setIsFeedbackOpen(true)
                      }}
                      className={menuItemClass('account')}
                    >
                      <MessageSquareWarning className={NAV_MENU_ICON} />
                      Report a Problem
                    </button>

                    {tourId && (
                      <button
                        onClick={() => {
                          setIsHelpMenuOpen(false)
                          replay()
                        }}
                        className={menuItemClass('account')}
                      >
                        <HelpCircle className={NAV_MENU_ICON} />
                        Tour This Page
                      </button>
                    )}

                    {/* Owner ruling 2026-10-12: the version lives here, not in the user menu. */}
                    <VersionMenuRow onNavigate={() => setIsHelpMenuOpen(false)} />
                  </MenuPanel>
                )}
              </div>

              {/* Theme toggle */}
              <NavIconButton
                onClick={toggleTheme}
                label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              >
                {theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
              </NavIconButton>
            </>
          }
        />
      </div>

      {/* Secondary Navigation Bar */}
      <SubBar
        left={
          <>
            <SubBarField label="Season">
              <YearSelector aid={activeProgram === 'aid'} />
            </SubBarField>
            {/*
                WEEKEND'S FRESHNESS STACK — kindred#2570 + kindred#2478 §4.
                The four-for-four mirror of summer's pair below: Housing first,
                request text second, each verb naming its own noun. Grey always,
                same `text-xs`/`gap-3`/`whitespace-nowrap` grammar, same
                relative-inline-with-absolute-in-tooltip rule from #1706 — these
                are conditions, not events, so no amber threshold and no dot.

                Gated on `canSeeSync` EXPLICITLY, unlike summer's block, which
                leans on `useSyncStatusAPI` returning undefined while disabled.
                Same outcome; stating the permission where the markup is read is
                the small divergence worth having.
              */}
            {activeProgram === 'weekend' && canSeeSync && syncStatus && (
              <WeekendFreshness upload={requestsUpload} session={weekendSession} />
            )}
            {activeProgram === 'aid' && <AidFreshness />}
            {/* "Enrollments synced 7h ago": the viewed season's attendees run (PR 4, pick 3A). */}
            {activeProgram === 'analytics' && <AnalyticsFreshness />}
            {/*
                SUMMER'S PAIR. `Assignments synced` reads `bunk_assignments`
                and NOT the last job of GetRefreshBunkingJobs, even though that
                group's terminator (`stranded_assignment_cleanup`) would be the
                tidier "the whole chain finished" marker. They are not on the
                same cadence: `hourlySyncJob = "bunk_assignments"`, so the
                cleanup only runs in the daily sweep and in Refresh Bunking.
                Measured on a dev snapshot, `bunk_assignments` had succeeded at
                07:00 that morning while `stranded_assignment_cleanup` was from
                10:14 the previous day — reading the terminator would have
                reported a day stale. Each line names its own noun and reads the
                job that writes that noun.

                `bunk_requests.end_time` is DELIBERATELY ABSENT from this gate —
                see the request-text span below.
              */}
            {activeProgram === 'summer' &&
              syncStatus &&
              (assignmentsRun?.end_time ?? requestsUpload) && (
                <SubBarGroup variant="freshness">
                  {assignmentsRun?.end_time && (
                    <FreshnessChip
                      noun="Assignments"
                      verb="synced"
                      at={assignmentsRun.end_time}
                      title={buildSyncTooltip('bunk assignments', assignmentsRun)}
                    />
                  )}
                  {/*
                      ⛔ NO FALLBACK TO `bunk_requests.end_time`, ON EITHER
                      SURFACE. This span used to fall back to "Requests synced
                      {N} ago" off the sync job's completion, and that reported
                      a JOB THAT RAN as TEXT THAT ARRIVED. Request text reaches
                      Kindred only by CSV upload (`csvFieldMap`,
                      pocketbase/sync/bunk_requests.go); the job re-processes
                      the same file on the daily cron and reports success every
                      time. Measured on a dev snapshot: the last three runs were
                      `created=0 updated=0 skipped=2354`, so the line read
                      "Requests synced 1 day ago" while the newest text was
                      eight days old. That is precisely the lie kindred#2481 and
                      kindred#2570 were filed about, told by the indicator meant
                      to reveal it.

                      Rejected alternative: read the last run that actually
                      changed rows (`created_count + updated_count > 0`). It is
                      a proxy that is wrong in both directions — re-uploading an
                      unchanged CSV changes no rows though text did arrive, and
                      a processor fix changes rows though none did.
                      `uploaded_at` is the direct signal, and it is a file in
                      DataDir rather than orchestrator memory, so it already
                      survives a restart and needs no fallback of its own.

                      Render the upload branch or NOTHING.
                    */}
                  {requestsUpload && (
                    <FreshnessChip
                      noun="Requests"
                      verb="uploaded"
                      at={requestsUpload.uploaded_at}
                      title={`Uploaded ${formatDateLook(
                        new Date(requestsUpload.uploaded_at),
                        'usMonthDayTime'
                      )} • ${requestsUpload.filename} • ${buildSyncTooltip(
                        'bunk requests',
                        syncStatus.bunk_requests ?? { status: 'idle' }
                      )}`}
                    />
                  )}
                </SubBarGroup>
              )}
          </>
        }
        right={
          <>
            {/* Right side: Program-specific actions. The bar's right group is min-w-0 so a crowded Camperships bar shrinks instead of widening the page. */}
            {activeProgram === 'aid' && <AidSecondaryBarRight />}
            {activeProgram === 'summer' && hasPermission(Permission.BUNKING_MANAGE) && (
              <>
                <CsvPipelineIndicator />
                <BunkRequestsUpload />
                <button
                  onClick={() => {
                    toast(`Refreshing bunks & assignments for ${currentYear}...`, {
                      icon: '🔄',
                      duration: 2000,
                    })
                    void bunkingRun.start()
                    refreshBunkingMutation.mutate()
                  }}
                  // `POST /refresh-bunking` answers in milliseconds while the
                  // chain runs for ~4.7 s, so `isPending` drops long before
                  // there is anything to come back to. Gating on it alone
                  // re-arms the button mid-run and a second press starts a
                  // second chain over the same three tables.
                  disabled={refreshBunkingMutation.isPending || bunkingRun.isRunning}
                  className={BUTTON_LOOK.lodgePrimaryNav}
                  title="Refresh bunks, plans & assignments from CampMinder"
                >
                  {refreshBunkingMutation.isPending || bunkingRun.isRunning ? (
                    <Spinner size="4" className="flex-shrink-0" />
                  ) : (
                    <RefreshCw className="h-4 w-4 flex-shrink-0" />
                  )}
                  <span className="nav-text-short">Refresh</span>
                  <span className="nav-text-full">Refresh Bunking</span>
                </button>
              </>
            )}
            {/*
                UPLOAD BUNK NOTES — kindred#2478 §4: "staff want to be able to
                upload without moving out of the family app mode." The same
                component summer renders, with the label threaded through both
                the button AND its success toast.

                `CsvPipelineIndicator` comes along because that toast points at
                it ("the icon next to the Upload Bunk Notes button will update
                when it's done") — mirroring the button without the icon it
                names would ship a sentence about something not on the screen.
                It is program-agnostic (one global CSV pipeline) and renders
                null unless an import is in flight.
              */}
            {activeProgram === 'weekend' && hasPermission(Permission.BUNKING_MANAGE) && (
              <>
                <CsvPipelineIndicator />
                <BunkRequestsUpload label="Upload Bunk Notes" />
                {/*
                    REFRESH HOUSING — kindred#2478 §4. Upload first, refresh
                    second, mirroring summer's row above; each freshness line
                    above is reset by the action beneath it.

                    HIDDEN ON ADULT WEEKENDS (§5.1): the scoped refresh's
                    guard, `GetFamilyCampSessionCMIDs`, filters
                    `session_type = 'family'` exactly, so the chain would spend
                    its whole runtime refreshing nothing. The `Housing synced`
                    line no longer shares this condition — it shows on adult
                    weekends since kindred#2760.
                  */}
                {/*
                    `useWeekendShellSession` returns `isAdultWeekend: false`
                    while `session` is undefined, so `!isAdultWeekend` alone
                    renders the button through the whole loading window — on an
                    adult weekend too, where it must never appear. Wait for the
                    session to resolve before deciding.
                  */}
                {weekendSession && !isAdultWeekend && (
                  <RefreshHousingButton session={weekendSession} />
                )}
                {/*
                    REFRESH JOTFORM — kindred#3666, the adult weekends' refresh
                    in the same slot. The same loading-window rule: only once
                    the session resolves (`isAdultWeekend` already implies it).
                  */}
                {weekendSession && isAdultWeekend && <RefreshJotformButton />}
              </>
            )}
            {/* Export button removed from metrics nav - export functionality will move inside metrics page if needed */}
          </>
        }
      />

      {/* Cache status bar. Not before the season is known: SeasonGate says so, and this would blink with every ask. */}
      <div data-app-chrome>{currentYear > 0 && <CacheStatus />}</div>

      {/* Main content */}
      <main className="mx-auto max-w-7xl px-4 pt-5 pb-6 sm:px-6 lg:px-8">
        <SeasonGate>
          <Outlet />
        </SeasonGate>
      </main>

      {/* Feedback Modal */}
      <FeedbackModal isOpen={isFeedbackOpen} onClose={() => setIsFeedbackOpen(false)} />
    </div>
  )
}
