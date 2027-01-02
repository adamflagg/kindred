/**
 * Analytics › Today (#3207 PR 8): summer at a glance. The approved mock (round 4) with the owner's rulings:
 *
 * - Hero: enrolled campers split Returning / New to camp, against the same day last year (decision 7),
 *   with Waitlisted and Cancelled under it, and Waiting for approval and Incomplete only when non-zero (decision 14).
 *   One whose count could not be loaded keeps its row with a dash, and a line says so.
 *   Around an opening, when many wait for approval, a line says so and the changes turn grey (owner, 2026-12-22).
 *   Registration never closes, so every change compares on the same day, all season; no "started" pill.
 * - Session fill (SessionFillCard), Pace (PaceCard) and Newly enrolled (RecentSignupsCard).
 * - Every change in the app-wide delta tokens; Cancelled is red when it rises.
 * - Each card loads and fails on its own, with "Try again" (D-UNCOVERED).
 * - With no session picked, By program length (LengthFillTable) groups the same sessions under Session fill.
 * - A session LENGTH picked filters those two tables and moves no row's figure (owner, 2026-12-23); the summer card and
 *   Pace compare the whole length. Camp sessions only.
 *
 * The mock's "Today" column (the change since this morning's stored point) waits on PR 5's hourly sync:
 * with one sync a day it would always read 0, so it is not drawn yet.
 */
import { ShortNamesLine } from '../../../components/ShortNamesLine'
import { summerNamed } from '../../../components/shortNamesTypes'
import { useCallback } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router'
import { HeroBar, HeroCard, type HeroSegment } from '../../../kit/HeroBar'
import { DefRef, DefinitionNotes } from '../../../kit/DefinitionNotes'
import { FailedLine } from '../../../kit/QueryGuard'
import { KIT_SMALL } from '../../../kit/tokens'
import { RatioBar } from '../../../kit/charts/Bars'
import { HeroKeyButton, HeroKeyRow } from '../../../kit/Legend'
import { useComparisonRegistrationData } from '../../../hooks/useComparisonRegistrationData'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useDrilldown } from '../../../hooks/useDrilldown'
import { useRegistrationMetrics } from '../../../hooks/useMetrics'
import { useWaitingForApproval } from '../../../hooks/useWaitingForApproval'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { usePickedParts } from '../../../hooks/usePickedParts'
import { usePriorityRegDate } from '../../../hooks/useRegistrationDates'
import { useTodayRecent, useTodaySessions } from '../../../hooks/useToday'
import { useVelocity } from '../../../hooks/useVelocity'
import { readFailure } from '../../../utils/failedReads'
import { formatCount } from '../../../utils/numberFormat'
import { datesUnreadableLine } from '../../../utils/samePointUnavailable'
import { DELTA_INK, type DeltaKind } from '../../../utils/deltaTokens'
import { formatShortDate } from '../../../kit/dates'
import type { RegistrationMetrics } from '../../../types/metrics'
import { PaceCard, PaceHead } from './PaceCard'
import { RecentSignupsCard } from './RecentSignupsCard'
import { LengthFillTable } from './LengthFillTable'
import { SessionFillHead, SessionFillTable } from './SessionFillCard'
import { CardState, Change } from './todayParts'
import {
  basisWords,
  fillBasisOf,
  neverLoaded,
  noProgramWords,
  noteNumber,
  priorBasisOf,
  registrationDayWords,
  todayNotes,
  fillAsked,
  type FillBasis,
  type PriorBasis,
} from './todayModel'
import { LENGTH_SESSION_TYPES } from '../../../utils/sessionTypePredicates'
import { DURATION_LABELS } from '../scopeLine'
import { keepPick } from '../../../utils/analyticsPick'
import { NotComparedLine } from '../../../components/metrics/NotComparedLine'
import { notComparedNote, nothingToCompare, type NotComparedNote } from '../../../utils/notCompared'
import { pickedSessionName } from '../../../utils/sessionName'
import { Card } from '../../../kit/CardSurface'
import { WaitingLine, WaitingScope } from '../../../kit/WaitingLine'

interface StatusRow {
  label: 'Waitlisted' | 'Cancelled' | 'Waiting for approval' | 'Incomplete'
  /** Null when the count could not be loaded: a dash. */
  now: number | null
  prior: number | null
  /** This year's side of the change, when last year cancelled a session `now` counts; null while it is on its way. */
  compared?: number | null
  kind: DeltaKind
  href: string | null
}

function StatusRows({
  rows,
  basis,
  sameNote,
  dashNote,
  onRetry,
}: {
  rows: StatusRow[]
  /** The "vs" header, or null with no comparison (hidden). */
  basis: string | null
  sameNote: number | undefined
  dashNote: number | undefined
  /** Reads again the counts that could not be loaded. */
  onRetry: () => void
}) {
  const location = useLocation()
  // PM-9 = A (owner, 2026-12-08, #3455 call 2): no last-year tick; last year is the number beside the bar.
  // Owner, 2026-12-08: the bars scale to this year's larger row (the longer fills the track), as no tick explains
  // an empty stretch sized to last year's count.
  const scale = Math.max(1, ...rows.map((r) => r.now ?? 0))
  const failed = rows.filter((r) => r.now === null).map((r) => r.label)
  const grid = { gridTemplateColumns: '165px minmax(0,1fr) 90px 190px' }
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
        const now = r.now ?? 0
        const pct = (now / scale) * 100
        return (
          <div
            key={r.label}
            data-testid={`status-${r.label}`}
            className="grid items-center gap-x-3.5 py-[3px] text-[13px]"
            style={grid}
          >
            {r.href ? (
              <Link
                to={keepPick(r.href, location.search)}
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
            <span className="text-right font-semibold tabular-nums">
              {r.now === null ? '—' : formatCount(r.now)}
            </span>
            <span className="text-right">
              <Change
                now={r.compared ?? now}
                prior={r.compared === null ? null : r.prior}
                kind={r.kind}
                testId="status-change"
              />
              {r.prior == null && dashNote !== undefined && <DefRef n={dashNote} />}
              {r.prior != null && (
                <span className="text-muted-foreground tabular-nums">
                  {' '}
                  · {formatCount(r.prior)}
                </span>
              )}
            </span>
          </div>
        )
      })}
      {failed.length > 0 && (
        <FailedLine className="mt-1" onRetry={onRetry}>
          {failed.join(' and ')} could not be loaded.
        </FailedLine>
      )}
    </div>
  )
}

/**
 * A status's campers: 0 while its first read is on its way. Null when that failed, also while Try again waits, when the
 * read has no error and may be handed the last scope's figure.
 */
const statusCount = (read: ReturnType<typeof useRegistrationMetrics>): number | null =>
  readFailure(read) === 'unread' || (read.isFetched && read.isPlaceholderData)
    ? null
    : (read.data?.total_enrolled ?? 0)

function Hero({
  title,
  dayWords,
  current,
  prior,
  headlinePrior,
  comparedNow,
  comparedCancelled,
  notCompared,
  applied,
  incomplete,
  waiting,
  basis,
  noProgram,
  priorYear,
  notes,
  onSplit,
  onRetryStatuses,
}: {
  title: string
  dayWords: string | null
  current: RegistrationMetrics
  prior: RegistrationMetrics | undefined
  /** #51: one session picked with embedded sessions folded in, its and their campers once each. */
  headlinePrior: number | null
  /** This year's side of the headline's change, without what last year cancelled; null when it could not be read. */
  comparedNow: number | null
  /** The same for Cancelled. Undefined: everybody. */
  comparedCancelled: number | null | undefined
  notCompared: NotComparedNote | null
  /** Null when the count could not be loaded, and `incomplete` too. */
  applied: number | null
  incomplete: number | null
  /** Enough wait for approval to say so beside the comparison (`useWaitingForApproval`), else null. */
  waiting: number | null
  basis: PriorBasis
  /** With a length picked that a season did not run: said in place of every change. */
  noProgram: string | null
  priorYear: number
  notes: { enrolled?: number | undefined; same?: number | undefined; dash?: number | undefined }
  onSplit: (value: 'new' | 'returning') => void
  onRetryStatuses: () => void
}) {
  const vs = basisWords(basis, priorYear)
  const point = vs.replace(/^vs /, '')
  const enrolled = current.total_enrolled
  const priorEnrolled = basis === 'none' ? null : (headlinePrior ?? prior?.total_enrolled ?? null)
  const behind =
    priorEnrolled != null && comparedNow !== null && priorEnrolled > comparedNow
      ? priorEnrolled - comparedNow
      : 0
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
      ...(comparedCancelled === undefined ? {} : { compared: comparedCancelled }),
      kind: 'up-bad',
      href: '/analytics/registration/cancellations',
    },
  ]
  // Decision 14: two rows, each only when it is not known to be zero, never added into Enrolled. Last year's can't be rebuilt.
  if (applied !== 0)
    statusRows.push({
      label: 'Waiting for approval',
      now: applied,
      prior: null,
      kind: 'neutral',
      href: '/analytics/registration/overview',
    })
  if (incomplete !== 0)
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
              <Change
                now={comparedNow ?? enrolled}
                prior={comparedNow === null ? null : priorEnrolled}
                testId="hero-change"
              />{' '}
              {vs}
            </>
          )}
          {notes.same !== undefined && <DefRef n={notes.same} />}
        </>
      }
    >
      <NotComparedLine note={notCompared} className="mb-1.5" />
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
        {behind > 0 && waiting === null && (
          <span className="text-foreground whitespace-nowrap">
            Short of {point}{' '}
            <b className={`tabular-nums ${DELTA_INK.bad}`}>▼ {formatCount(behind)}</b>
          </span>
        )}
        {priorEnrolled != null && (
          <span className="text-muted-foreground self-center whitespace-nowrap">
            {String(priorYear)} same day:{' '}
            <b className="text-foreground tabular-nums">{formatCount(priorEnrolled)}</b>
          </span>
        )}
        <WaitingLine count={waiting} />
      </HeroKeyRow>
      <StatusRows
        rows={statusRows}
        basis={basis === 'none' ? null : vs}
        sameNote={notes.same}
        dashNote={notes.dash}
        onRetry={onRetryStatuses}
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
    durationParam: pickedLengths,
    several,
    filterOptions: pickedOptions,
  } = useMetricsSession()
  // A length is camp sessions only on every page (the filter's own scope, MetricsSessionContext): a teen program's
  // length changes apart from camp's (27 days one season, 20 the next). Kept explicit here beside a session or teen link.
  // A link can name a session or a teen program beside a length; the filter's label reads that one, so the page does too
  const length = selectedSessionCmId !== null || selectedTeenType ? undefined : pickedLengths
  const byLength = Boolean(length)
  const scopeTypes: readonly string[] = byLength ? LENGTH_SESSION_TYPES : activeSessionTypes
  const scopeTypesParam = byLength ? LENGTH_SESSION_TYPES.join(',') : sessionTypesParam
  const filterOptions = length
    ? { sessionTypes: scopeTypesParam, duration: length }
    : pickedLengths && selectedTeenType
      ? { sessionTypes: scopeTypesParam }
      : pickedOptions
  const [params, setParams] = useSearchParams()
  // What the address asks for; with nothing asked, the season's answer decides (`fillBasisOf`)
  const askedFill: FillBasis | null = fillAsked(params.get('fill'))
  const setFill = useCallback(
    (next: FillBasis) =>
      setParams(
        (prev) => {
          const out = new URLSearchParams(prev)
          // Always written: the bare address means the season's own default, which another season may not share
          out.set('fill', next)
          return out
        },
        { replace: true }
      ),
    [setParams]
  )

  // A picked session that runs in parts (a split) counts every part here, as Session fill, Pace and Recent
  // sign-ups do for the same pick: one part is never set against the whole of last year's session
  const allParts = pickedOptions.sessionCmId === undefined ? {} : { allParts: true }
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
    sessionCmId: pickedOptions.sessionCmId ?? null,
    compareYears: [priorYear],
    sessionTypes: scopeTypesParam,
    duration: length,
  })
  const priorityDate = usePriorityRegDate(year)

  // Null until Session fill answers: neither basis is drawn or described, so the page never jumps between them
  const fill = sessions.data ? fillBasisOf(askedFill, sessions.data) : askedFill

  const severalParts = usePickedParts()
  // Named by the answer's own season: a kept answer is the last season's while another loads
  const answer = sessions.data
  const pickedParts = selectedSession
    ? answer?.picked_parts
        ?.map((name) => pickedSessionName({ name, year: answer.year }))
        .join(' and ')
    : (severalParts ?? undefined)
  const { setFilter, drilldownModal } = useDrilldown({
    year,
    sessionCmId: pickedOptions.sessionCmId,
    sessionTypes: [...scopeTypes],
    statusFilter: ['enrolled'],
    duration: length,
    ...allParts,
    countedTogether: pickedParts,
  })

  // With no anchor there is no same day: no comparison, and never another figure in its place (PM-4 A). A length a
  // season did not run has none either, and says so (`noProgram`)
  const sameDay = priorBasisOf(comparison?.data)
  // Session fill and Pace read it off the answer they draw; the summer card only while a length is picked
  const told = sessions.data?.not_compared
  const seasons = {
    year: sessions.data?.year ?? year,
    otherYear: sessions.data?.prior_year ?? priorYear,
  }
  // Camp cancelled all there is to compare with: said where a length no season ran is said, and it says more
  const nothingLeft = nothingToCompare(told, seasons)
  const lengthNotRun = noProgramWords(sessions.data?.length)
  const fillNoProgram = nothingLeft ?? lengthNotRun
  const noProgram = nothingLeft ?? (byLength ? lengthNotRun : null)
  // Last year cancelled a session this year's figures keep: Cancelled compares without it, as the headline does
  const apartHere = nothingLeft === null && (told?.this_year ?? []).length > 0
  const withoutApart = useRegistrationMetrics(apartHere ? year : 0, {
    ...cardOptions,
    statuses: 'enrolled',
    beside: priorYear,
  })
  const basis: PriorBasis = noProgram !== null ? 'none' : sameDay
  const prior = basis === 'same_point' ? comparison?.data : undefined
  const appliedCount = statusCount(applied)
  const incompleteCount = statusCount(incomplete)
  // Velocity's answer knows whether the season is live; this page compares the same day even after it is over
  const waiting = useWaitingForApproval(
    year,
    cardOptions,
    basis === 'same_point' && velocity.data?.prior_basis === 'same_point'
  )
  const recentData = recent.data
  const recentError = recent.error
  const recentShown = (recentData?.lines.length ?? 0) > 0 || (recentData?.waitlist_joins ?? 0) > 0
  const dayOffset = sameDay === 'same_point' ? comparison?.data?.day_offset : undefined
  const datesUnread = (answer: { prior_unavailable_reason?: string | null } | undefined) =>
    datesUnreadableLine(year, answer?.prior_unavailable_reason, String(priorYear))
  const notes = todayNotes({
    basis: sameDay,
    dayOffset,
    priorYear,
    dash:
      basis === 'same_point' &&
      (prior?.total_waitlisted == null || appliedCount !== 0 || incompleteCount !== 0),
    fill,
    fillFailed: sessions.error !== null && sessions.data === undefined,
    recent: recentShown,
    recentWaitlist: (recentData?.waitlist_joins ?? 0) > 0,
    split: sessions.data?.rows.some((r) => r.split_with != null) ?? false,
    merge: sessions.data?.rows.some((r) => r.merged) ?? false,
    byLength,
    severalPicked: Boolean(several) && !byLength,
    total: sessions.data?.total != null,
    lengths: sessions.data?.lengths != null,
    noProgram: nothingLeft === null ? noProgram : null,
    datesUnread: datesUnread(comparison?.data),
  })
  const n = {
    enrolled: noteNumber(notes, 'enrolled'),
    same: noteNumber(notes, 'same'),
    dash: noteNumber(notes, 'dash'),
    sessions: noteNumber(notes, 'sessions'),
    fill: noteNumber(notes, 'fill'),
    recent: noteNumber(notes, 'recent'),
    pace: noteNumber(notes, 'pace'),
  }

  const oneSession = selectedSession ? pickedSessionName(selectedSession) : null
  // #51: only a one-session scope folds the headline; whole-scope views keep Overview's own figure
  const headlinePrior = oneSession !== null ? (sessions.data?.headline_prior ?? null) : null
  // The hero reads Session fill for #51's headline, and for a length that a season did not run
  const heroReadsFill = oneSession !== null || byLength
  const title = selectedSession
    ? `${pickedParts ?? pickedSessionName(selectedSession)}, ${String(year)}`
    : length || several
      ? `${selectedDuration ? DURATION_LABELS[selectedDuration] : (severalParts ?? several?.names.join(' + ') ?? '')}, ${String(year)}`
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
    <WaitingScope on={waiting !== null} className="space-y-2.5">
      <section data-testid="today-hero">
        <CardState
          label="enrollment"
          query={{
            // A part whose first read failed leaves the hero unread; one whose later refresh failed keeps it
            data:
              neverLoaded(comparison) || (heroReadsFill && neverLoaded(sessions))
                ? undefined
                : primary.data,
            // Every change waits for Session fill, which knows what last year cancelled
            isLoading: primary.isLoading || sessions.isLoading,
            // ti:P-36: the one-session or one-length headline reads Session fill, so its failure is the hero's
            // (never last year's unfolded count in its place); with neither picked the hero does not read it
            error:
              primary.error ?? comparison?.error ?? (heroReadsFill ? sessions.error : null) ?? null,
            // Session fill may still hold the last view: #51's headline, and what last year cancelled of it
            isPlaceholderData:
              primary.isPlaceholderData ||
              comparison?.isPlaceholderData === true ||
              sessions.isPlaceholderData,
          }}
          onRetry={retryHero}
          busyWhat={busyWhat}
          notRead={datesUnread(comparison?.data)}
        >
          {(current) => (
            <Hero
              title={title}
              dayWords={registrationDayWords(dayOffset, priorityLabel)}
              current={current}
              prior={prior}
              headlinePrior={headlinePrior}
              comparedNow={
                sessions.data ? (sessions.data.headline_compared ?? current.total_enrolled) : null
              }
              comparedCancelled={
                sessions.data && !apartHere
                  ? undefined
                  : withoutApart.data && !withoutApart.isPlaceholderData
                    ? withoutApart.data.total_cancelled
                    : null
              }
              notCompared={
                nothingLeft === null
                  ? notComparedNote('today', told, {
                      ...seasons,
                      total: formatCount(current.total_enrolled),
                    })
                  : null
              }
              applied={appliedCount}
              incomplete={incompleteCount}
              waiting={waiting}
              basis={basis}
              noProgram={noProgram}
              priorYear={priorYear}
              notes={n}
              onSplit={(value) =>
                setFilter({
                  type: 'returning_status',
                  value,
                  label: value === 'new' ? 'New Campers' : 'Returning Campers',
                })
              }
              onRetryStatuses={() => {
                if (appliedCount === null) void applied.refetch()
                if (incompleteCount === null) void incomplete.refetch()
              }}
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
            notRead={datesUnread(sessions.data)}
          >
            {(data) => {
              const basisOfFill = fillBasisOf(askedFill, data)
              return (
                <>
                  <SessionFillHead
                    data={data}
                    oneSession={oneSession}
                    basis={basisOfFill}
                    onBasis={setFill}
                    notes={n}
                  />
                  <ShortNamesLine year={year} types={summerNamed(scopeTypes)} className="px-1" />
                  <SessionFillTable
                    data={data}
                    oneSession={oneSession}
                    basis={basisOfFill}
                    notes={n}
                  />
                  <LengthFillTable data={data} basis={basisOfFill} notes={n} />
                </>
              )
            }}
          </CardState>
        </section>

        <div className="flex min-w-0 flex-col gap-2.5">
          <Card as="section" surface="flat" className="overflow-hidden" testId="today-pace">
            <PaceHead note={n.pace} />
            <div className="pt-1.5 pr-2.5 pb-2 pl-3.5">
              <CardState
                label="pace"
                failedLine="Pace could not be loaded."
                frame={false}
                query={{
                  data: byLength && neverLoaded(sessions) ? undefined : velocity.data,
                  // With a length picked, only Session fill knows whether each season ran it
                  isLoading: velocity.isLoading || (byLength && sessions.isLoading),
                  error: velocity.error ?? (byLength ? sessions.error : null),
                  isPlaceholderData:
                    velocity.isPlaceholderData || (byLength && sessions.isPlaceholderData),
                }}
                onRetry={() => {
                  if (velocity.error) void velocity.refetch()
                  if (byLength && sessions.error) void sessions.refetch()
                }}
                busyWhat={busyWhat}
              >
                {(data) => <PaceCard data={data} year={year} noProgram={fillNoProgram} />}
              </CardState>
            </div>
          </Card>

          {recentError && recentData && recentShown && (
            <FailedLine className="-mb-1" onRetry={() => void recent.refetch()} />
          )}
          {recentError && !recentData ? (
            <Card as="section" surface="flat">
              <CardState
                label="newly enrolled"
                frame={false}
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
      {drilldownModal}
    </WaitingScope>
  )
}
