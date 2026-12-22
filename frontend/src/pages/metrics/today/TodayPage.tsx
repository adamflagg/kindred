/**
 * Analytics › Today (#3207 PR 8): summer at a glance. The approved mock (round 4) with the owner's rulings:
 *
 * - Hero: enrolled campers split Returning / New to camp, against the same day last year (decision 7),
 *   with Waitlisted and Cancelled under it, and Applied and Incomplete only when non-zero (decision 14).
 *   Registration never closes, so every change compares on the same day, all season; no "started" pill.
 * - Session fill (SessionFillCard), Pace (PaceCard) and Recent sign-ups (RecentSignupsCard).
 * - Every change in the app-wide delta tokens; Cancelled is red when it rises.
 * - Each card loads and fails on its own, with "Try again" (D-UNCOVERED).
 * - With a session LENGTH picked, every card compares by length, over camp sessions only (owner, 2026-12-22).
 *
 * The mock's "Today" column (the change since this morning's stored point) waits on PR 5's hourly sync:
 * with one sync a day it would always read 0, so it is not drawn yet.
 */
import { useCallback } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { HeroBar, HeroCard, type HeroSegment } from '../../../kit/HeroBar'
import { DefRef, DefinitionNotes } from '../../../kit/DefinitionNotes'
import { KIT_SMALL } from '../../../kit/tokens'
import { RatioBar } from '../../../kit/charts/Bars'
import { HeroKeyButton, HeroKeyRow } from '../../../kit/Legend'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useDrilldown } from '../../../hooks/useDrilldown'
import { useRegistrationMetrics } from '../../../hooks/useMetrics'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { usePriorityRegDate } from '../../../hooks/useRegistrationDates'
import { useTodayRecent, useTodaySessions } from '../../../hooks/useToday'
import { useVelocity } from '../../../hooks/useVelocity'
import { formatCount } from '../../../utils/numberFormat'
import { DELTA_INK, type DeltaKind } from '../../../utils/deltaTokens'
import { readsThroughNextDay } from '../../../utils/priorityDay'
import { formatShortDate } from '../../../kit/dates'
import type { RegistrationMetrics } from '../../../types/metrics'
import { useLiveSync } from '../../../hooks/useLiveSync'
import { livePoint, staleStoredDate } from '../../../components/velocity/velocityLive'
import { PaceCard, PaceHead } from './PaceCard'
import { RecentSignupsCard } from './RecentSignupsCard'
import { SessionFillHead, SessionFillTable } from './SessionFillCard'
import { CardState, Change } from './todayParts'
import {
  basisWords,
  noProgramWords,
  noteNumber,
  pacePrior,
  priorBasisOf,
  registrationDayWords,
  todayNotes,
  type FillBasis,
  type PriorBasis,
} from './todayModel'
import { AT_CAMP_TYPES } from '../../../utils/sessionTypePredicates'
import { DURATION_LABELS } from '../scopeLine'
import { keepSeason } from '../../../utils/programUrls'
import { Card } from '../../../kit/CardSurface'

interface StatusRow {
  label: 'Waitlisted' | 'Cancelled' | 'Applied' | 'Incomplete'
  now: number
  prior: number | null
  kind: DeltaKind
  href: string | null
}

function StatusRows({
  rows,
  basis,
  pending,
  sameNote,
  dashNote,
}: {
  rows: StatusRow[]
  /** The "vs" header, or null with no comparison (hidden). */
  basis: string | null
  pending: boolean
  sameNote: number | undefined
  dashNote: number | undefined
}) {
  const location = useLocation()
  // PM-9 = A (owner, 2026-12-08, #3455 call 2): no last-year tick; last year is the number beside the bar.
  // Owner, 2026-12-08: the bars scale to this year's larger row (the longer fills the track), as no tick explains
  // an empty stretch sized to last year's count.
  const scale = Math.max(1, ...rows.map((r) => r.now))
  const grid = { gridTemplateColumns: '150px minmax(0,1fr) 90px 190px' }
  return (
    <div className="border-border mt-3 border-t pt-2.5">
      <div className={`grid items-center gap-x-3.5 pb-1 ${KIT_SMALL}`} style={grid}>
        <span>Other statuses · campers</span>
        <span />
        <span className="text-right">Now</span>
        {/* With no same day there is nothing to head: the column says "—" per row (owner call 2026-10-26) */}
        <span className="text-right">
          {basis !== null && basis}
          {basis !== null && sameNote !== undefined && <DefRef n={sameNote} />}
        </span>
      </div>
      {rows.map((r) => {
        const pct = (r.now / scale) * 100
        return (
          <div
            key={r.label}
            data-testid={`status-${r.label}`}
            className="grid items-center gap-x-3.5 py-[3px] text-[13px]"
            style={grid}
          >
            {r.href ? (
              <Link
                to={keepSeason(r.href, location.search)}
                className="text-foreground truncate font-semibold hover:underline"
              >
                {r.label} ›
              </Link>
            ) : (
              <span className="text-foreground truncate font-semibold">{r.label}</span>
            )}
            <div className="relative">
              <RatioBar pct={pct} />
            </div>
            <span className="text-right font-semibold tabular-nums">{formatCount(r.now)}</span>
            <span className="text-right">
              <Change
                now={r.now}
                prior={r.prior}
                kind={r.kind}
                pending={pending && r.prior != null}
                testId="status-change"
              />
              {r.prior == null && dashNote !== undefined && <DefRef n={dashNote} />}
              {r.prior != null && !pending && (
                <span className="text-muted-foreground tabular-nums">
                  {' '}
                  · {formatCount(r.prior)}
                </span>
              )}
            </span>
          </div>
        )
      })}
    </div>
  )
}

function Hero({
  title,
  dayWords,
  current,
  prior,
  headlinePrior,
  applied,
  incomplete,
  basis,
  noProgram,
  priorYear,
  pending,
  notes,
  onSplit,
}: {
  title: string
  dayWords: string | null
  current: RegistrationMetrics
  prior: RegistrationMetrics | undefined
  /** #51: one session picked with embedded sessions folded in, its and their campers once each. */
  headlinePrior: number | null
  applied: number
  incomplete: number
  basis: PriorBasis
  /** With a length picked that a season did not run: said in place of every change. */
  noProgram: string | null
  priorYear: number
  pending: boolean
  notes: { enrolled?: number | undefined; same?: number | undefined; dash?: number | undefined }
  onSplit: (value: 'new' | 'returning') => void
}) {
  const vs = basisWords(basis, priorYear)
  const point = vs.replace(/^vs /, '')
  const enrolled = current.total_enrolled
  const priorEnrolled = basis === 'none' ? null : (headlinePrior ?? prior?.total_enrolled ?? null)
  const behind = priorEnrolled != null && priorEnrolled > enrolled ? priorEnrolled - enrolled : 0
  const segments: HeroSegment[] = [
    {
      key: 'ret',
      value: current.new_vs_returning.returning_count,
      label: 'Returning',
      figure: formatCount(current.new_vs_returning.returning_count),
      tone: 'done',
    },
    {
      key: 'new',
      value: current.new_vs_returning.new_count,
      label: 'New to camp',
      figure: formatCount(current.new_vs_returning.new_count),
      tone: 'progress',
    },
  ]
  // PM-9 = A (owner, 2026-12-08, #3455 call 1): the bar draws this year only. Last year and the shortfall
  // are said in words under it ("Short of same day 2026 ▼ 22", "2026 same day: 902"), not drawn as marks.
  const statusRows: StatusRow[] = [
    {
      label: 'Waitlisted',
      now: current.total_waitlisted ?? 0,
      prior: prior?.total_waitlisted ?? null,
      kind: 'neutral',
      href: '/analytics/registration/waitlist',
    },
    {
      label: 'Cancelled',
      now: current.total_cancelled,
      prior: prior?.total_cancelled ?? null,
      kind: 'up-bad',
      href: '/analytics/registration/cancellations',
    },
  ]
  // Decision 14: two rows, each only when non-zero, never added into Enrolled. Last year's can't be rebuilt.
  if (applied > 0)
    statusRows.push({
      label: 'Applied',
      now: applied,
      prior: null,
      kind: 'neutral',
      href: '/analytics/registration/overview',
    })
  if (incomplete > 0)
    statusRows.push({
      label: 'Incomplete',
      now: incomplete,
      prior: null,
      kind: 'neutral',
      href: '/analytics/registration/overview',
    })

  const changes = noProgram !== null ? null : basis === 'none' ? vs : `changes ${vs}`
  const description = [dayWords, 'counted in campers', changes].filter(Boolean).join(' · ')
  return (
    <HeroCard
      title={title}
      description={description}
      figure={formatCount(enrolled)}
      figureLabel={
        <>
          campers enrolled{notes.enrolled !== undefined && <DefRef n={notes.enrolled} />} ·{' '}
          {noProgram ?? (
            <>
              <Change now={enrolled} prior={priorEnrolled} pending={pending} testId="hero-change" />{' '}
              {vs}
            </>
          )}
          {notes.same !== undefined && <DefRef n={notes.same} />}
        </>
      }
    >
      <HeroBar segments={segments} reveal />
      <HeroKeyRow>
        {(['ret', 'new'] as const).map((key) => {
          const seg = segments.find((s) => s.key === key)
          if (!seg || seg.value <= 0) return null
          return (
            <HeroKeyButton
              key={key}
              tone={key === 'ret' ? 'done' : 'progress'}
              label={seg.label}
              figure={seg.figure}
              onClick={() => onSplit(key === 'new' ? 'new' : 'returning')}
            />
          )
        })}
        {/* Ruling 9: on the priority date the change waits, so its words do too (as Other statuses' do) */}
        {behind > 0 && !pending && (
          <span className="text-foreground whitespace-nowrap">
            Short of {point}{' '}
            <b className={`tabular-nums ${DELTA_INK.bad}`}>▼ {formatCount(behind)}</b>
          </span>
        )}
        {priorEnrolled != null && !pending && (
          <span className="text-muted-foreground whitespace-nowrap">
            {String(priorYear)} same day:{' '}
            <b className="text-foreground tabular-nums">{formatCount(priorEnrolled)}</b>
          </span>
        )}
      </HeroKeyRow>
      <StatusRows
        rows={statusRows}
        basis={basis === 'none' ? null : vs}
        pending={pending}
        sameNote={notes.same}
        dashNote={notes.dash}
      />
    </HeroCard>
  )
}

export default function TodayPage() {
  const { currentYear: year } = useCurrentYear()
  const priorYear = year - 1
  const {
    selectedSessionCmId,
    selectedSession,
    activeSessionTypes,
    sessionTypesParam,
    selectedTeenType,
    selectedDuration,
    filterOptions: pickedOptions,
  } = useMetricsSession()
  // A length is camp sessions only on every page (the filter's own scope, MetricsSessionContext): a teen program's
  // length changes apart from camp's (27 days one season, 20 the next). Kept explicit here beside a session or teen link.
  // A link can name a session or a teen program beside a length; the filter's label reads that one, so the page does too
  const length = selectedSessionCmId !== null || selectedTeenType ? null : selectedDuration
  const byLength = Boolean(length)
  const durationParam = length ?? undefined
  const scopeTypes: readonly string[] = byLength ? AT_CAMP_TYPES : activeSessionTypes
  const scopeTypesParam = byLength ? AT_CAMP_TYPES.join(',') : sessionTypesParam
  const filterOptions = length
    ? { sessionTypes: scopeTypesParam, duration: length }
    : selectedDuration && selectedTeenType
      ? { sessionTypes: scopeTypesParam }
      : pickedOptions
  const [params, setParams] = useSearchParams()
  const fill: FillBasis = params.get('fill') === 'goal' ? 'goal' : 'plan'
  const setFill = useCallback(
    (next: FillBasis) =>
      setParams(
        (prev) => {
          const out = new URLSearchParams(prev)
          if (next === 'plan') out.delete('fill')
          else out.set('fill', next)
          return out
        },
        { replace: true }
      ),
    [setParams]
  )

  // A picked session that runs in parts (a split) counts every part here, as Session fill, Pace and Recent
  // sign-ups do for the same pick: one part is never set against the whole of last year's session
  const allParts = selectedSessionCmId === null ? {} : { allParts: true }
  const cardOptions = { ...filterOptions, ...allParts }
  const { primary, comparison } = useComparisonRegistrationData(
    year,
    priorYear,
    { ...cardOptions, statuses: 'enrolled' },
    // PM-8 A: the same registration day all year, never last year's final
    { samePoint: 'allYear' }
  )
  const applied = useRegistrationMetrics(year, { ...cardOptions, statuses: 'applied' })
  const incomplete = useRegistrationMetrics(year, { ...cardOptions, statuses: 'incomplete' })
  const sessions = useTodaySessions(year, filterOptions)
  const recent = useTodayRecent(year, filterOptions)
  const velocity = useVelocity(year, {
    sessionCmId: selectedSessionCmId,
    compareYears: [priorYear],
    sessionTypes: scopeTypesParam,
    duration: durationParam,
  })
  // PR 5b: Pace's live point after the 3 a.m. count, drawn only after a fresh hourly sync
  const { sync: liveSync, now } = useLiveSync(year)
  const priorityDate = usePriorityRegDate(year)

  const pickedParts = selectedSession ? sessions.data?.picked_parts?.join(' and ') : undefined
  const { setFilter, DrilldownModal } = useDrilldown({
    year,
    sessionCmId: selectedSessionCmId ?? undefined,
    sessionTypes: [...scopeTypes],
    statusFilter: ['enrolled'],
    duration: durationParam,
    ...allParts,
    countedTogether: pickedParts,
  })

  // With no anchor there is no same day: no comparison, and never another figure in its place (PM-4 A). A length a
  // season did not run has none either, and says so (`noProgram`)
  const sameDay = priorBasisOf(comparison?.data)
  // Session fill and Pace read it off the answer they draw; the summer card only while a length is picked
  const fillNoProgram = noProgramWords(sessions.data?.length)
  const noProgram = byLength ? fillNoProgram : null
  const basis: PriorBasis = noProgram !== null ? 'none' : sameDay
  const prior = basis === 'same_point' ? comparison?.data : undefined
  const pending = basis === 'same_point' && prior?.day_offset === 0
  const throughNextDay = readsThroughNextDay(prior?.day_offset, prior?.prior_day_offset)
  const appliedCount = applied.data?.total_enrolled ?? 0
  const incompleteCount = incomplete.data?.total_enrolled ?? 0
  const recentData = recent.data
  const recentError = recent.error
  const recentShown = (recentData?.lines.length ?? 0) > 0 || (recentData?.waitlist_joins ?? 0) > 0
  const dayOffset = sameDay === 'same_point' ? comparison?.data?.day_offset : undefined
  const notes = todayNotes({
    basis: sameDay,
    dayOffset,
    priorYear,
    throughNextDay,
    dash:
      basis === 'same_point' &&
      (prior?.total_waitlisted == null || appliedCount > 0 || incompleteCount > 0),
    fill,
    recent: recentShown,
    recentWaitlist: (recentData?.waitlist_joins ?? 0) > 0,
    split: sessions.data?.rows.some((r) => r.split_with != null) ?? false,
    merge: sessions.data?.rows.some((r) => r.merged) ?? false,
    byLength,
    noProgram,
  })
  const n = {
    enrolled: noteNumber(notes, 'enrolled'),
    same: noteNumber(notes, 'same'),
    dash: noteNumber(notes, 'dash'),
    sessions: noteNumber(notes, 'sessions'),
    fill: noteNumber(notes, 'fill'),
    recent: noteNumber(notes, 'recent'),
  }

  const oneSession = selectedSession?.name ?? null
  // #51: only a one-session scope folds the headline; whole-scope views keep Overview's own figure
  const headlinePrior = oneSession !== null ? (sessions.data?.headline_prior ?? null) : null
  // The hero reads Session fill for #51's headline, and for a length that a season did not run
  const heroReadsFill = oneSession !== null || byLength
  // Pace compares what the fill total compares (PR 8b); if Session fill failed, Pace shows an error (ti:P-36)
  const paceFold = sessions.data ? pacePrior(sessions.data, oneSession !== null) : null
  const title = selectedSession
    ? `${pickedParts ?? selectedSession.name}, ${String(year)}`
    : length
      ? `${DURATION_LABELS[length]}, ${String(year)}`
      : `Summer ${String(year)}`
  const priorityLabel = priorityDate ? formatShortDate(priorityDate) : null
  const busyWhat = String(year)
  const retryHero = () => {
    void primary.refetch()
    void comparison?.refetch()
    void applied.refetch()
    void incomplete.refetch()
    if (heroReadsFill) void sessions.refetch()
  }

  return (
    <div className="space-y-2.5">
      <section data-testid="today-hero">
        <CardState
          label="enrollment"
          query={{
            data: primary.data,
            isLoading: primary.isLoading || (heroReadsFill && sessions.isLoading),
            // ti:P-36: the one-session or one-length headline reads Session fill, so its failure is the hero's
            // (never last year's unfolded count in its place); with neither picked the hero does not read it
            error:
              primary.error ?? comparison?.error ?? (heroReadsFill ? sessions.error : null) ?? null,
            // #51's headline reads Session fill, which may still hold the previous session's figure
            isPlaceholderData:
              primary.isPlaceholderData ||
              comparison?.isPlaceholderData === true ||
              (heroReadsFill && sessions.isPlaceholderData),
          }}
          onRetry={retryHero}
          busyWhat={busyWhat}
        >
          {(current) => (
            <Hero
              title={title}
              dayWords={registrationDayWords(dayOffset, priorityLabel)}
              current={current}
              prior={prior}
              headlinePrior={headlinePrior}
              applied={appliedCount}
              incomplete={incompleteCount}
              basis={basis}
              noProgram={noProgram}
              priorYear={priorYear}
              pending={pending}
              notes={n}
              onSplit={(value) =>
                setFilter({
                  type: 'returning_status',
                  value,
                  label: value === 'new' ? 'New Campers' : 'Returning Campers',
                })
              }
            />
          )}
        </CardState>
      </section>

      <div className="grid grid-cols-1 items-start gap-x-3 gap-y-2.5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section data-testid="today-fill" className="flex min-w-0 flex-col gap-1.5">
          <CardState
            label="session fill"
            query={sessions}
            onRetry={() => void sessions.refetch()}
            busyWhat={busyWhat}
          >
            {(data) => (
              <>
                <SessionFillHead
                  data={data}
                  oneSession={oneSession}
                  basis={fill}
                  onBasis={setFill}
                  notes={n}
                />
                <SessionFillTable
                  data={data}
                  oneSession={oneSession}
                  basis={fill}
                  pending={pending}
                  notes={n}
                  noProgram={fillNoProgram}
                />
              </>
            )}
          </CardState>
        </section>

        <div className="flex min-w-0 flex-col gap-2.5">
          <Card as="section" surface="flat" className="overflow-hidden" testId="today-pace">
            <PaceHead sessionsNote={n.sessions} />
            <div className="pt-1.5 pr-2.5 pb-2 pl-3.5">
              <CardState
                label="pace"
                query={{
                  data: velocity.data,
                  isLoading: velocity.isLoading || sessions.isLoading,
                  // ti:P-36: Pace's prior is Session fill's comparison, so its failure is Pace's
                  error: velocity.error ?? sessions.error ?? null,
                  isPlaceholderData: velocity.isPlaceholderData || sessions.isPlaceholderData,
                }}
                onRetry={() => {
                  if (velocity.error) void velocity.refetch()
                  if (sessions.error) void sessions.refetch()
                }}
                busyWhat={busyWhat}
              >
                {(data) => (
                  <PaceCard
                    data={data}
                    year={year}
                    fold={paceFold}
                    live={livePoint(data, liveSync, now)}
                    storedDate={staleStoredDate(data, now)}
                    noProgram={fillNoProgram}
                  />
                )}
              </CardState>
            </div>
          </Card>

          {recentError ? (
            <Card as="section" surface="flat">
              <CardState
                label="recent sign-ups"
                query={recent}
                onRetry={() => void recent.refetch()}
                busyWhat={busyWhat}
              >
                {() => null}
              </CardState>
            </Card>
          ) : (
            recentData &&
            recentShown && (
              <RecentSignupsCard
                data={recentData}
                note={n.recent}
                onViewAll={() =>
                  setFilter({
                    type: 'status',
                    value: 'enrolled',
                    label: 'Enrolled in the last 7 days',
                    initialRows: 'enrollments',
                    enrolledSince: recentData.since,
                  })
                }
              />
            )
          )}
        </div>
      </div>

      <DefinitionNotes notes={notes} boldTerm />
      <DrilldownModal />
    </div>
  )
}
