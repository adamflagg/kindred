import { useMemo } from 'react'
import { useQuery, useQueries } from '@tanstack/react-query'
import { isBefore, isAfter, isWithinInterval, startOfDay } from 'date-fns'
import {
  Calendar,
  Users,
  Home,
  Tent,
  Clock,
  AlertCircle,
  CheckCircle2,
  PlayCircle,
  BedDouble,
} from 'lucide-react'
import { pb } from '../lib/pocketbase'
import { useAuth } from '../contexts/AuthContext'
import { sessionNameToUrl } from '../utils/sessionUtils'
import { useYear } from '../hooks/useCurrentYear'
import { DEFAULT_BUNK_CAPACITY } from '../utils/capacityConstants'
import { filterToEnrolled } from '../utils/enrollment'
import { getFormattedSessionName } from '../utils/sessionDisplay'
import { formatShortDate } from '../kit/dates'
import {
  LanderFigure,
  LanderFigureStrip,
  LanderGroup,
  LanderRow,
  LanderStatusHead,
  type LanderTone,
} from '../kit/Lander'
import { getCampNameShort } from '../config/branding'
import { isMainSession, isEmbeddedSession } from '../utils/sessionTypePredicates'
import { liveOnly } from '../utils/retired'
import type {
  AttendeesResponse,
  PersonsResponse,
  BunkPlansResponse,
  BunksResponse,
  BunkAssignmentsResponse,
  CampSessionsResponse,
} from '../types/pocketbase-types'

interface SessionStatistics {
  totalCampers: number
  assignedCampers: number
  unassignedCampers: number
  totalBunks: number
  totalCapacity: number
  sexDistribution: { M: number; F: number }
  ageGroups: { '7-9': number; '10-12': number; '13-15': number; '16+': number }
  newCampers: number
  returningCampers: number
  hasAgSessions: boolean
  agSessionCount: number
  pendingReviewCount: number
}

type SessionWithStats = CampSessionsResponse & {
  statistics: SessionStatistics | undefined
  isLoadingStats: boolean | undefined
}

interface SessionGroup {
  main: SessionWithStats
  embedded: SessionWithStats[]
}

type SessionStatus = 'upcoming' | 'in-progress' | 'completed'

/**
 * Determine session status based on dates
 */
function getSessionStatus(session: CampSessionsResponse): SessionStatus {
  const today = startOfDay(new Date())
  const start = startOfDay(new Date(session.start_date))
  const end = startOfDay(new Date(session.end_date))

  if (isBefore(today, start)) return 'upcoming'
  if (isAfter(today, end)) return 'completed'
  if (isWithinInterval(today, { start, end })) return 'in-progress'
  return 'upcoming'
}

/**
 * Parse session name for sorting
 */
function parseSessionForSort(name: string): [number, string] {
  const match = name.match(/session\s+(\d+)([a-z])?/i)
  if (match?.[1]) {
    return [parseInt(match[1], 10), match[2]?.toLowerCase() ?? '']
  }
  // Taste of Camp sorts first (0)
  if (name.toLowerCase().includes('taste')) return [0, '']
  return [99, name.toLowerCase()]
}

/**
 * Sort sessions chronologically: by start_date ASC, then by session number
 */
function sortSessionsChronologically<T extends CampSessionsResponse>(sessions: T[]): T[] {
  return sessions.toSorted((a, b) => {
    // All sessions sorted chronologically: earliest first
    const dateCompare = new Date(a.start_date).getTime() - new Date(b.start_date).getTime()
    if (dateCompare !== 0) return dateCompare
    const [numA, suffixA] = parseSessionForSort(a.name)
    const [numB, suffixB] = parseSessionForSort(b.name)
    if (numA !== numB) return numA - numB
    return suffixA.localeCompare(suffixB)
  })
}

/**
 * Check if embedded session overlaps with main session dates
 */
function sessionsOverlap(main: CampSessionsResponse, embedded: CampSessionsResponse): boolean {
  const mainStart = new Date(main.start_date).getTime()
  const mainEnd = new Date(main.end_date).getTime()
  const embStart = new Date(embedded.start_date).getTime()
  const embEnd = new Date(embedded.end_date).getTime()
  return embStart >= mainStart && embEnd <= mainEnd
}

/**
 * Group sessions by status, then by main/embedded relationship
 */
function groupSessionsByStatus(sessions: SessionWithStats[]): {
  upcoming: SessionGroup[]
  inProgress: SessionGroup[]
  completed: SessionGroup[]
} {
  const mainSessions = sessions.filter(isMainSession)
  const embeddedSessions = sessions.filter(isEmbeddedSession)

  const createGroups = (mains: SessionWithStats[], status: SessionStatus): SessionGroup[] => {
    const assignedEmbedded = new Set<string>()
    const groups: SessionGroup[] = []

    for (const main of mains) {
      const overlapping = embeddedSessions.filter((emb) => {
        if (assignedEmbedded.has(emb.id)) return false
        if (getSessionStatus(emb) !== status) return false
        return sessionsOverlap(main, emb)
      })
      overlapping.forEach((e) => assignedEmbedded.add(e.id))

      groups.push({
        main,
        embedded: sortSessionsChronologically(overlapping),
      })
    }

    // Orphaned embedded sessions
    const orphaned = embeddedSessions.filter(
      (e) => !assignedEmbedded.has(e.id) && getSessionStatus(e) === status
    )
    for (const orphan of sortSessionsChronologically(orphaned)) {
      groups.push({ main: orphan, embedded: [] })
    }

    return groups
  }

  const upcomingMains = sortSessionsChronologically(
    mainSessions.filter((s) => getSessionStatus(s) === 'upcoming')
  )
  const inProgressMains = sortSessionsChronologically(
    mainSessions.filter((s) => getSessionStatus(s) === 'in-progress')
  )
  const completedMains = sortSessionsChronologically(
    mainSessions.filter((s) => getSessionStatus(s) === 'completed')
  )

  return {
    upcoming: createGroups(upcomingMains, 'upcoming'),
    inProgress: createGroups(inProgressMains, 'in-progress'),
    completed: createGroups(completedMains, 'completed'),
  }
}

const STATUS_HEAD: Record<SessionStatus, LanderTone & { label: string; subtitle: string }> = {
  upcoming: {
    label: 'Upcoming',
    subtitle: 'Ready for bunking',
    bg: 'bg-forest-50 dark:bg-forest-900/50',
    border: 'border-forest-200 dark:border-forest-700',
    text: 'text-forest-700 dark:text-forest-200',
    iconBg: 'bg-forest-100 dark:bg-forest-700',
  },
  'in-progress': {
    label: 'In Progress',
    subtitle: 'Currently at camp',
    bg: 'bg-green-50 dark:bg-green-900/50',
    border: 'border-green-200 dark:border-green-700',
    text: 'text-green-700 dark:text-green-200',
    iconBg: 'bg-green-100 dark:bg-green-700',
  },
  completed: {
    label: 'Completed',
    subtitle: 'Session finished',
    bg: 'bg-stone-50 dark:bg-stone-800/60',
    border: 'border-stone-200 dark:border-stone-600',
    text: 'text-stone-600 dark:text-stone-300',
    iconBg: 'bg-stone-100 dark:bg-stone-700',
  },
}

function rowLinkClass(isEmbedded: boolean, isCompleted: boolean): string {
  return `${
    isEmbedded
      ? 'ml-6 border-l-2 border-amber-400/60 bg-amber-50/30 hover:border-amber-500 dark:border-amber-500/60 dark:bg-amber-900/30 dark:hover:border-amber-400'
      : 'hover:bg-forest-50/50 dark:hover:bg-forest-800/40'
  } ${isCompleted ? 'opacity-70 hover:opacity-100' : ''}`
}

function rowTileClass(status: SessionStatus, isEmbedded: boolean): string {
  if (status === 'completed') return 'bg-stone-100 dark:bg-stone-700/80'
  if (isEmbedded) return 'bg-amber-100 dark:bg-amber-800/60'
  if (status === 'in-progress') return 'bg-green-100 dark:bg-green-800/60'
  return 'bg-forest-100 dark:bg-forest-800/60'
}

/**
 * Compact Session Row Component with hover expansion
 */
function SessionRow({
  session,
  allSessions,
  isEmbedded = false,
  status,
}: {
  session: SessionWithStats
  allSessions: CampSessionsResponse[]
  isEmbedded?: boolean
  status: SessionStatus
}) {
  const stats = session.statistics
  const isLoading = session.isLoadingStats
  const isCompleted = status === 'completed'

  return (
    <LanderRow
      variant="summer"
      to={`/summer/session/${sessionNameToUrl(session.name)}`}
      className={rowLinkClass(isEmbedded, isCompleted)}
      tileClass={rowTileClass(status, isEmbedded)}
      icon={
        status === 'completed' ? (
          <CheckCircle2 className="h-4 w-4 text-stone-500 sm:h-5 sm:w-5 dark:text-stone-400" />
        ) : isEmbedded ? (
          <Clock className="h-4 w-4 text-amber-600 sm:h-5 sm:w-5 dark:text-amber-400" />
        ) : status === 'in-progress' ? (
          <PlayCircle className="h-4 w-4 text-green-600 sm:h-5 sm:w-5 dark:text-green-400" />
        ) : (
          <Tent className="text-forest-600 dark:text-forest-400 h-4 w-4 sm:h-5 sm:w-5" />
        )
      }
      figures={
        <>
          {/* Stats - Desktop: three separate columns */}
          {stats && !isLoading ? (
            <>
              {/* Campers column */}
              <LanderFigure column="campers">
                <div className="flex items-center gap-1.5">
                  <Users className="text-primary h-4 w-4 flex-shrink-0" />
                  <span className="tabular-nums">
                    <span className="font-semibold">{stats.assignedCampers}</span>
                    <span className="text-muted-foreground">/{stats.totalCampers}</span>
                  </span>
                </div>
                <div className="flex items-center gap-1 text-xs">
                  <svg
                    className="h-3.5 w-3.5 flex-shrink-0 text-blue-600 dark:text-blue-400"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                  >
                    <circle cx="12" cy="4" r="3" />
                    <path d="M12 8c-2.5 0-4 1.5-4 3v5h2v6h4v-6h2v-5c0-1.5-1.5-3-4-3z" />
                  </svg>
                  <span className="text-muted-foreground tabular-nums">
                    {stats.sexDistribution.M}
                  </span>
                  <svg
                    className="ml-0.5 h-3.5 w-3.5 flex-shrink-0 text-pink-600 dark:text-pink-400"
                    viewBox="0 0 24 24"
                    fill="currentColor"
                  >
                    <circle cx="12" cy="4" r="3" />
                    <path d="M12 8c-3 0-5 1.5-5 3l2 7h2v4h2v-4h2l2-7c0-1.5-2-3-5-3z" />
                  </svg>
                  <span className="text-muted-foreground tabular-nums">
                    {stats.sexDistribution.F}
                  </span>
                </div>
              </LanderFigure>

              {/* Cabins column - centered */}
              <LanderFigure column="cabins">
                <Home className="text-bark-500 dark:text-bark-400 h-4 w-4 flex-shrink-0" />
                <span className="tabular-nums">{stats.totalBunks}</span>
                <BedDouble className="text-muted-foreground h-3.5 w-3.5 flex-shrink-0" />
                <span className="text-muted-foreground tabular-nums">{stats.totalCapacity}</span>
              </LanderFigure>

              {/* New/Returning column */}
              <LanderFigure column="newRet">
                <span className="font-medium tabular-nums">{stats.newCampers}</span>
                <span>new</span>
                <span className="mx-0.5">/</span>
                <span className="font-medium tabular-nums">{stats.returningCampers}</span>
                <span>ret</span>
              </LanderFigure>
            </>
          ) : isLoading ? (
            <LanderFigure column="pending">
              <div className="spinner-lodge h-4 w-4" />
            </LanderFigure>
          ) : (
            <LanderFigure column="blank" />
          )}

          {/* Badges - Fixed width container for alignment */}
          <LanderFigure column="badges">
            {stats && stats.unassignedCampers > 0 && status === 'upcoming' && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-700 dark:bg-amber-900/50 dark:text-amber-300">
                <AlertCircle className="h-3 w-3" />
                {stats.unassignedCampers}
              </span>
            )}
            {stats && stats.pendingReviewCount > 0 && status === 'upcoming' && (
              <span className="inline-flex rounded-lg bg-purple-100 px-2 py-1 text-xs font-semibold text-purple-700 dark:bg-purple-900/50 dark:text-purple-300">
                {stats.pendingReviewCount} review
              </span>
            )}
          </LanderFigure>
        </>
      }
    >
      {/* Session Name & Dates */}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3
            className={`font-display group-hover:text-primary truncate font-semibold transition-colors ${
              isEmbedded ? 'text-sm sm:text-base' : 'text-base sm:text-lg'
            } ${isCompleted ? 'text-stone-600 dark:text-stone-400' : 'text-foreground'}`}
          >
            {getFormattedSessionName(session, allSessions)}
          </h3>
          {status === 'in-progress' && !isEmbedded && (
            <span className="rounded-full bg-green-100 px-1.5 py-0.5 text-[10px] font-semibold text-green-700 sm:px-2 sm:text-xs dark:bg-green-900/50 dark:text-green-300">
              LIVE
            </span>
          )}
        </div>
        <div className="text-muted-foreground mt-0.5 flex items-center gap-1.5 text-[11px] sm:text-xs">
          <Calendar className="h-3 w-3 flex-shrink-0" />
          <span>
            {formatShortDate(session.start_date)} - {formatShortDate(session.end_date)}
          </span>
        </div>

        {/* Mobile Stats Row */}
        {stats && !isLoading && (
          <LanderFigureStrip>
            <span className="flex items-center gap-1">
              <Users className="text-primary h-3 w-3" />
              <span className="text-foreground font-medium tabular-nums">
                {stats.assignedCampers}
              </span>
              <span className="text-muted-foreground">/{stats.totalCampers}</span>
            </span>
            <span className="flex items-center gap-1">
              <Home className="text-bark-500 dark:text-bark-400 h-3 w-3" />
              <span className="tabular-nums">{stats.totalBunks}</span>
            </span>
            {stats.unassignedCampers > 0 && status === 'upcoming' && (
              <span className="flex items-center gap-0.5 font-medium text-amber-600 dark:text-amber-400">
                <AlertCircle className="h-3 w-3" />
                {stats.unassignedCampers}
              </span>
            )}
          </LanderFigureStrip>
        )}
      </div>
    </LanderRow>
  )
}

/**
 * Session Group Component
 */
function SessionGroupRows({
  group,
  allSessions,
  status,
}: {
  group: SessionGroup
  allSessions: CampSessionsResponse[]
  status: SessionStatus
}) {
  return (
    <LanderGroup>
      <SessionRow session={group.main} allSessions={allSessions} status={status} />
      {group.embedded.map((embedded) => (
        <SessionRow
          key={embedded.id}
          session={embedded}
          allSessions={allSessions}
          isEmbedded
          status={status}
        />
      ))}
    </LanderGroup>
  )
}

/**
 * Status Section Header
 */
function StatusSectionHeader({
  status,
  count,
  icon: Icon,
}: {
  status: SessionStatus
  count: number
  icon: React.ComponentType<{ className?: string }>
}) {
  const config = STATUS_HEAD[status]

  return (
    <LanderStatusHead
      variant="summer"
      tone={config}
      icon={Icon}
      label={config.label}
      subtitle={config.subtitle}
      count={count}
    />
  )
}

export default function SessionList() {
  const { user } = useAuth()
  const currentYear = useYear()

  // Query sessions
  const {
    data: allSessions = [],
    isLoading,
    error,
  } = useQuery({
    queryKey: ['sessions', currentYear],
    queryFn: async () => {
      const results = await pb.collection('camp_sessions').getFullList<CampSessionsResponse>({
        filter: `(session_type = "main" || session_type = "embedded") && year = ${currentYear}`,
        sort: 'start_date,cm_id',
      })
      return results
    },
    enabled: !!user,
  })
  // A session CampMinder no longer returns is not drawn (PERSON-RETIRE, OD-08 "the mix": this page is where staff
  // choose a session). Filtered here, not in the read: ['sessions', year] is shared with Post-check, Scenario
  // Comparison and Process Requests, which resolve sessions from it. Each card's AG children stay unfiltered: they
  // are counts, not choices.
  const sessions = useMemo(() => liveOnly(allSessions), [allSessions])

  // Fetch statistics for each session
  const statisticsQueries = useQueries({
    queries: sessions.map((session) => ({
      queryKey: ['sessionStatistics', session.id, session.session_type],
      queryFn: async () => {
        const isMain = isMainSession(session)

        let agSessions: CampSessionsResponse[] = []
        if (isMain) {
          const childSessions = await pb
            .collection('camp_sessions')
            .getFullList<CampSessionsResponse>({
              filter: `parent_id = ${session.cm_id} && session_type = "ag" && year = ${currentYear}`,
            })
          agSessions = childSessions
        }

        const allSessionIds = [session.id, ...agSessions.map((s) => s.id)]
        const sessionFilter = allSessionIds.map((id) => `session = "${id}"`).join(' || ')

        const attendees = await pb
          .collection<AttendeesResponse<{ person?: PersonsResponse }>>('attendees')
          .getFullList({
            filter: `(${sessionFilter}) && year = ${currentYear} && status = "enrolled" && retired_at = ""`,
            expand: 'person',
          })

        const bunkPlans = await pb
          .collection<BunkPlansResponse<{ bunk?: BunksResponse }>>('bunk_plans')
          .getFullList({
            filter: `(${sessionFilter}) && year = ${currentYear}`,
            expand: 'bunk',
          })

        const assignments = await pb
          .collection<BunkAssignmentsResponse>('bunk_assignments')
          .getFullList({
            filter: `(${sessionFilter}) && year = ${currentYear}`,
          })

        // Phase 2 cabin-capacity cleanup: previously queried
        // `category="constraint" && subcategory="cabin_capacity" && config_key="default"`
        // which never existed in the config table (the seeded row used
        // `config_key="standard"`), so this always silently fell back to 12.
        // Now uses the constant directly.
        const bunkCapacity = DEFAULT_BUNK_CAPACITY

        const totalCampers = attendees.length
        // Staff hold bunk_assignments but aren't enrolled attendees, so counting
        // raw assignments let the numerator exceed the roster (e.g. 134/108).
        // Count only assignments whose person is in the enrolled set already
        // loaded above (#1787).
        const enrolledPersonIds = new Set(
          attendees.map((a) => a.person).filter((id): id is string => !!id)
        )
        const assignedCampers = filterToEnrolled(
          assignments,
          (a) => a.person,
          enrolledPersonIds
        ).length
        const unassignedCampers = totalCampers - assignedCampers

        const filteredBunkPlans = bunkPlans.filter((bp) => {
          if (!isMain) return true
          const bunkGender = bp.expand.bunk?.gender.toLowerCase() ?? ''
          const isAgBunk = ['ag', 'mixed', 'all-gender', 'nb'].includes(bunkGender)
          if (bp.session === session.id) return !isAgBunk
          return true
        })

        const totalBunks = filteredBunkPlans.length
        const totalCapacity = totalBunks * bunkCapacity

        const sexDistribution = { M: 0, F: 0 }
        attendees.forEach((attendee) => {
          const sex = attendee.expand.person?.gender
          if (sex === 'M') sexDistribution.M++
          else if (sex === 'F') sexDistribution.F++
        })

        const ageGroups = { '7-9': 0, '10-12': 0, '13-15': 0, '16+': 0 }
        attendees.forEach((attendee) => {
          const age = attendee.expand.person?.age
          if (age !== undefined) {
            if (age >= 7 && age <= 9) ageGroups['7-9']++
            else if (age >= 10 && age <= 12) ageGroups['10-12']++
            else if (age >= 13 && age <= 15) ageGroups['13-15']++
            else if (age >= 16) ageGroups['16+']++
          }
        })

        let newCampers = 0,
          returningCampers = 0
        attendees.forEach((attendee) => {
          const years = attendee.expand.person?.years_at_camp ?? 0
          if (years <= 1) newCampers++
          else returningCampers++
        })

        const pendingReviewRequests = await pb.collection('bunk_requests').getList(1, 1, {
          filter: `session_id = ${session.cm_id} && year = ${currentYear} && status = "manual_review"`,
        })

        return {
          totalCampers,
          assignedCampers,
          unassignedCampers,
          totalBunks,
          totalCapacity,
          sexDistribution,
          ageGroups,
          newCampers,
          returningCampers,
          hasAgSessions: agSessions.length > 0,
          agSessionCount: agSessions.length,
          pendingReviewCount: pendingReviewRequests.totalItems,
        } satisfies SessionStatistics
      },
      enabled: !!user && sessions.length > 0,
    })),
  })

  // Map statistics to sessions
  const sessionsWithStats: SessionWithStats[] = sessions.map((session, index) => ({
    ...session,
    statistics: statisticsQueries[index]?.data,
    isLoadingStats: statisticsQueries[index]?.isLoading,
  }))

  // Group by status
  const groupedSessions = groupSessionsByStatus(sessionsWithStats)

  // Aggregate stats
  const totalCampers = sessionsWithStats.reduce(
    (sum, s) => sum + (s.statistics?.totalCampers ?? 0),
    0
  )
  const totalUnassigned = sessionsWithStats
    .filter((s) => getSessionStatus(s) === 'upcoming')
    .reduce((sum, s) => sum + (s.statistics?.unassignedCampers ?? 0), 0)

  if (isLoading) {
    return (
      <div className="flex h-64 items-center justify-center">
        <div className="flex flex-col items-center gap-4">
          <div className="spinner-lodge h-10 w-10" />
          <p className="text-muted-foreground text-sm font-medium">Loading sessions...</p>
        </div>
      </div>
    )
  }

  if (error) {
    return (
      <div className="card-lodge border-destructive/50 bg-destructive/5 p-6">
        <p className="text-destructive text-sm font-medium">
          Failed to load sessions. Please try again.
        </p>
      </div>
    )
  }

  if (sessions.length === 0) {
    return (
      <div className="card-lodge flex flex-col items-center justify-center border-dashed px-8 py-16 text-center">
        <div className="bg-muted/50 mb-4 flex h-16 w-16 items-center justify-center rounded-2xl">
          <Tent className="text-muted-foreground h-8 w-8" />
        </div>
        <h2 className="font-display mb-2 text-xl font-semibold">No sessions found</h2>
        <p className="text-muted-foreground max-w-sm">
          Import sessions from CampMinder to get started with bunking assignments.
        </p>
      </div>
    )
  }

  const hasUpcoming = groupedSessions.upcoming.length > 0
  const hasInProgress = groupedSessions.inProgress.length > 0
  const hasCompleted = groupedSessions.completed.length > 0

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Forest Header */}
      <div className="from-forest-700 to-forest-800 rounded-xl bg-gradient-to-r px-4 py-4 sm:px-6 sm:py-5">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 sm:gap-3">
            <div className="rounded-lg bg-white/10 p-1.5 sm:p-2">
              <Tent className="h-5 w-5 text-amber-400 sm:h-6 sm:w-6" />
            </div>
            <div>
              <h1 className="font-display text-lg font-bold text-white sm:text-xl">
                {getCampNameShort()} Sessions
              </h1>
              <p className="text-forest-200 text-xs sm:text-sm">{currentYear} Summer Season</p>
            </div>
          </div>

          {/* Aggregate Stats - Responsive */}
          <div className="flex items-center gap-4 sm:gap-6">
            <div className="text-right">
              <div className="font-display text-xl font-bold text-white tabular-nums sm:text-2xl">
                {totalCampers}
              </div>
              <div className="text-forest-300 text-[10px] sm:text-xs">
                <span className="hidden sm:inline">total </span>campers
              </div>
            </div>
            {totalUnassigned > 0 && (
              <div className="text-right">
                <div className="font-display text-xl font-bold text-amber-400 tabular-nums sm:text-2xl">
                  {totalUnassigned}
                </div>
                <div className="text-forest-300 text-[10px] sm:text-xs">
                  <span className="hidden sm:inline">need </span>bunking
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Session List */}
      <div className="dark:bg-card overflow-hidden rounded-xl border border-stone-200 bg-white shadow-sm dark:border-stone-700">
        {/* Upcoming Sessions - Primary Work Zone */}
        {hasUpcoming && (
          <div>
            <StatusSectionHeader
              status="upcoming"
              count={groupedSessions.upcoming.reduce((sum, g) => sum + 1 + g.embedded.length, 0)}
              icon={Tent}
            />
            {groupedSessions.upcoming.map((group) => (
              <SessionGroupRows
                key={group.main.id}
                group={group}
                allSessions={allSessions}
                status="upcoming"
              />
            ))}
          </div>
        )}

        {/* In Progress Sessions */}
        {hasInProgress && (
          <div>
            <StatusSectionHeader
              status="in-progress"
              count={groupedSessions.inProgress.reduce((sum, g) => sum + 1 + g.embedded.length, 0)}
              icon={PlayCircle}
            />
            {groupedSessions.inProgress.map((group) => (
              <SessionGroupRows
                key={group.main.id}
                group={group}
                allSessions={allSessions}
                status="in-progress"
              />
            ))}
          </div>
        )}

        {/* Completed Sessions */}
        {hasCompleted && (
          <div>
            <StatusSectionHeader
              status="completed"
              count={groupedSessions.completed.reduce((sum, g) => sum + 1 + g.embedded.length, 0)}
              icon={CheckCircle2}
            />
            {groupedSessions.completed.map((group) => (
              <SessionGroupRows
                key={group.main.id}
                group={group}
                allSessions={allSessions}
                status="completed"
              />
            ))}
          </div>
        )}
      </div>

      {/* Legend */}
      <div className="flex justify-center px-4">
        <div className="text-muted-foreground inline-flex items-center gap-4 text-[10px] sm:gap-6 sm:text-xs">
          <div className="flex items-center gap-1.5 sm:gap-2">
            <Tent className="text-forest-600 dark:text-forest-400 h-3 w-3 sm:h-3.5 sm:w-3.5" />
            <span>Full Session</span>
          </div>
          <div className="flex items-center gap-1.5 sm:gap-2">
            <Clock className="h-3 w-3 text-amber-500 sm:h-3.5 sm:w-3.5 dark:text-amber-400" />
            <span>Embedded</span>
          </div>
        </div>
      </div>
    </div>
  )
}
