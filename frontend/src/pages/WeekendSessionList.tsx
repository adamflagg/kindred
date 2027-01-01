/**
 * /weekend/sessions — the family & adult weekend lander.
 *
 * Deliberately the same page as the summer sessions lander, one program over:
 * forest gradient header with aggregate figures, then rows grouped by
 * lifecycle. Where it diverges is what a row counts. Summer counts campers
 * into bunks; a weekend places whole PARTIES into whole SPACES — a family
 * holds a cabin whether or not it fills it — so the figures are parties and
 * spaces, not people and beds.
 *
 * Per-weekend figures arrive in ONE request. Calling the roster endpoint per
 * weekend meant twelve composed reads whose cost is dominated by year-scoped
 * work identical across all of them — a weekend with zero parties still took
 * ~3s — so `/api/lodging/summary` does that work once for the year.
 *
 * A cancelled weekend is not in that answer, so it is not on this page (api/utils/cancelled.py).
 */
import { ShortNamesLine } from '../components/ShortNamesLine'
import { WEEKEND_NAMED } from '../components/shortNamesTypes'
import { AlertCircle, Calendar, CheckCircle2, Home, PlayCircle, Tent, Users } from 'lucide-react'
import { useLocation } from 'react-router'

import { formatDayRange } from '../kit/dateFormats'
import { QueryGuard } from '../kit/QueryGuard'
import { EmptyPanel } from '../kit/States'
import { groupWeekends, splitWeekendName, weekendRef, todayKey } from '../components/weekend'
import type { WeekendStatus } from '../components/weekend'
import { getCampNameShort } from '../config/branding'
import { useCurrentYear } from '../hooks/useCurrentYear'
import { PageBand } from '../kit/PageBand'
import { LanderFigure, LanderGroup, LanderRow, LanderStatusHead } from '../kit/Lander'
import { RetiredMark } from '../kit/RetiredMark'
import { BandFigure } from '../kit/Tiles'
import { useWeekendSummary } from '../hooks/useWeekendRoster'
import type { RosterCountSummary, WeekendSession } from '../types/lodging'
import { keepSeason } from '../utils/programUrls'
import { seasonNamer } from '../utils/sessionName'
import { Chip } from '../kit/Chip'
import { Card } from '../kit/CardSurface'

interface WeekendStats {
  parties: number
  placed: number
  unplaced: number
  spaces: number
}

function statsFrom(counts: RosterCountSummary): WeekendStats {
  return {
    parties: counts.parties_total ?? 0,
    placed: counts.parties_assigned ?? 0,
    unplaced: counts.parties_unassigned ?? 0,
    spaces: counts.units_family_available ?? 0,
  }
}

const STATUS_STYLE: Record<
  WeekendStatus,
  { label: string; subtitle: string; bg: string; border: string; text: string; iconBg: string }
> = {
  'in-progress': {
    label: 'Happening now',
    subtitle: 'Families are on site',
    bg: 'bg-green-50 dark:bg-green-900/50',
    border: 'border-green-200 dark:border-green-700',
    text: 'text-green-700 dark:text-green-200',
    iconBg: 'bg-green-100 dark:bg-green-700',
  },
  upcoming: {
    label: 'Upcoming',
    subtitle: 'Ready for cabin assignment',
    bg: 'bg-forest-50 dark:bg-forest-900/50',
    border: 'border-forest-200 dark:border-forest-700',
    text: 'text-forest-700 dark:text-forest-200',
    iconBg: 'bg-forest-100 dark:bg-forest-700',
  },
  completed: {
    label: 'Completed',
    subtitle: 'Weekend finished',
    bg: 'bg-stone-50 dark:bg-stone-800/60',
    border: 'border-stone-200 dark:border-stone-600',
    text: 'text-stone-600 dark:text-stone-300',
    iconBg: 'bg-stone-100 dark:bg-stone-700',
  },
}

const STATUS_ICON: Record<WeekendStatus, typeof Tent> = {
  'in-progress': PlayCircle,
  upcoming: Tent,
  completed: CheckCircle2,
}

function StatusSectionHeader({ status, count }: { status: WeekendStatus; count: number }) {
  const style = STATUS_STYLE[status]
  return (
    <LanderStatusHead
      variant="weekend"
      tone={style}
      icon={STATUS_ICON[status]}
      label={style.label}
      subtitle={style.subtitle}
      count={count}
    />
  )
}

/** The row link's extras: the hover pair, dimmed when there is nothing to do. */
function weekendLinkClass(isCompleted: boolean): string {
  return `hover:bg-forest-50/50 dark:hover:bg-forest-800/40 ${isCompleted ? 'opacity-70 hover:opacity-100' : ''}`
}

function weekendTileClass(isCompleted: boolean, isAdult: boolean): string {
  if (isCompleted) return 'bg-stone-100 dark:bg-stone-700/80'
  if (isAdult) return 'bg-amber-100 dark:bg-amber-800/60'
  return 'bg-forest-100 dark:bg-forest-800/60'
}

function WeekendRow({
  year,
  session,
  siblings,
  status,
  stats,
}: {
  year: number
  session: WeekendSession
  /**
   * Every weekend in the year, not just this row's group — `weekendRef` can
   * only tell a slug is unique by seeing all of them, and a collision that
   * spans two groups is exactly the one a per-group check would miss.
   */
  siblings: WeekendSession[]
  status: WeekendStatus
  /**
   * Always present in practice — the counts arrive with the sessions in one
   * response — so the columns are simply omitted rather than showing a
   * per-row spinner that would suggest a second request is still running.
   */
  stats: WeekendStats | undefined
}) {
  const { search } = useLocation()
  const isCompleted = status === 'completed'
  const isAdult = session.session_type === 'adult'
  const dates = formatDayRange(session.start_date, session.end_date)
  const short = seasonNamer(siblings, 'short', year)(session)
  // The second line under the title — not a form of the name. Two weekends that
  // would read the same print in full, which holds this line already.
  const qualifier = short === session.name ? '' : splitWeekendName(session.name).qualifier

  return (
    <LanderRow
      variant="weekend"
      to={keepSeason(`/weekend/${weekendRef(session, siblings)}`, search)}
      className={weekendLinkClass(isCompleted)}
      tileClass={weekendTileClass(isCompleted, isAdult)}
      icon={
        isCompleted ? (
          <CheckCircle2 className="h-4 w-4 text-stone-500 sm:h-5 sm:w-5 dark:text-stone-400" />
        ) : isAdult ? (
          <Users className="h-4 w-4 text-amber-600 sm:h-5 sm:w-5 dark:text-amber-400" />
        ) : (
          <Tent className="text-forest-600 dark:text-forest-400 h-4 w-4 sm:h-5 sm:w-5" />
        )
      }
      figures={
        stats && (
          <>
            {/* Parties placed */}
            <LanderFigure column="placed">
              <Users className="text-primary h-4 w-4 flex-shrink-0" />
              <span className="tabular-nums">
                <span className="font-semibold">{stats.placed}</span>
                <span className="text-muted-foreground">/{stats.parties}</span>
              </span>
              <span className="text-muted-foreground text-xs">placed</span>
            </LanderFigure>

            {/* Spaces — what a party occupies whole */}
            <LanderFigure column="spaces">
              <Home className="text-bark-500 dark:text-bark-400 h-4 w-4 flex-shrink-0" />
              <span className="tabular-nums">{stats.spaces}</span>
              <span className="text-muted-foreground text-xs">spaces</span>
            </LanderFigure>

            <LanderFigure column="needCabin">
              {stats.unplaced > 0 && !isCompleted && (
                <Chip shape="row" tone="amber">
                  <AlertCircle className="h-3 w-3" />
                  {stats.unplaced} need a cabin
                </Chip>
              )}
            </LanderFigure>
          </>
        )
      }
    >
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3
            className={`font-display group-hover:text-primary truncate text-base font-semibold transition-colors sm:text-lg ${
              isCompleted ? 'text-stone-600 dark:text-stone-400' : 'text-foreground'
            }`}
          >
            {short}
          </h3>
          <Chip shape="pill" tone={isAdult ? 'amber' : 'ok'}>
            {isAdult ? 'Adult' : 'Family'}
          </Chip>
          {status === 'in-progress' && (
            <Chip shape="pill" tone="ok">
              LIVE
            </Chip>
          )}
          {/* OD-08: CampMinder no longer returns this weekend. Listed and marked, not
                hidden: only the weekend switcher hides it. A deliberate divergence from
                summer's SessionList, which hides a retired session: a
                retired weekend still holds lodging rows and a deep link that must resolve
                (owner-approved in the first scan of #3431). */}
          <RetiredMark retiredAt={session.retired_at} />
        </div>
        <div className="text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
          {dates.length > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <Calendar className="h-3 w-3 flex-shrink-0" />
              {dates}
            </span>
          )}
          {/* The half of the CampMinder name that says what the weekend is,
                given the row's spare width rather than crammed into the title. */}
          {qualifier.length > 0 && <span className="truncate">{qualifier}</span>}
        </div>
      </div>
    </LanderRow>
  )
}

export default function WeekendSessionList() {
  const { currentYear } = useCurrentYear()
  // One request for the whole lander: identities and counts together.
  const summaryQuery = useWeekendSummary(currentYear)
  const entries = summaryQuery.data?.weekends ?? []
  const sessions = entries.map((entry) => entry.session)

  const today = todayKey(new Date())
  const groups = groupWeekends(sessions, today)
  const statsByCmId = new Map<number, WeekendStats>(
    entries.map((entry) => [entry.session.session_cm_id, statsFrom(entry.counts)])
  )

  const totalParties = entries.reduce((sum, entry) => sum + (entry.counts.parties_total ?? 0), 0)
  const totalUnplaced = [...groups.inProgress, ...groups.upcoming].reduce(
    (sum, session) => sum + (statsByCmId.get(session.session_cm_id)?.unplaced ?? 0),
    0
  )

  const ordered: Array<[WeekendStatus, WeekendSession[]]> = [
    ['in-progress', groups.inProgress],
    ['upcoming', groups.upcoming],
    ['completed', groups.completed],
  ]

  return (
    <div className="space-y-3 sm:space-y-4">
      <PageBand
        variant="lander"
        icon={Home}
        title={`${getCampNameShort()} Weekends`}
        subtitle={`${currentYear} family & adult weekends`}
        stats={
          <>
            {/* Held back until the counts arrive. The figures are derived from
                the response, so rendering them early states a confident "0
                parties" about a year nobody has counted yet. */}
            {summaryQuery.data !== undefined && (
              <BandFigure
                value={totalParties}
                label={
                  <>
                    <span className="hidden sm:inline">total </span>parties
                  </>
                }
              />
            )}
            {totalUnplaced > 0 && (
              <BandFigure
                value={totalUnplaced}
                label={
                  <>
                    <span className="hidden sm:inline">need a </span>cabin
                  </>
                }
                ink="amber"
              />
            )}
          </>
        }
      />

      <QueryGuard
        isLoading={summaryQuery.isLoading}
        error={summaryQuery.error}
        data={summaryQuery.data}
        label="weekend sessions"
        onRetry={() => void summaryQuery.refetch()}
      >
        {() =>
          sessions.length === 0 ? (
            <EmptyPanel
              icon={Home}
              title="No weekends found"
              detail="Family and adult weekends appear here once sessions sync from CampMinder."
            />
          ) : (
            <>
              <ShortNamesLine year={currentYear} types={WEEKEND_NAMED} className="px-1" />
              <Card surface="stone-xl" className="overflow-hidden">
                {ordered.map(([status, group]) =>
                  group.length === 0 ? null : (
                    <div key={status}>
                      <StatusSectionHeader status={status} count={group.length} />
                      {group.map((session) => (
                        <LanderGroup key={session.session_cm_id}>
                          <WeekendRow
                            year={currentYear}
                            session={session}
                            siblings={sessions}
                            status={status}
                            stats={statsByCmId.get(session.session_cm_id)}
                          />
                        </LanderGroup>
                      ))}
                    </div>
                  )
                )}
              </Card>
            </>
          )
        }
      </QueryGuard>
    </div>
  )
}
