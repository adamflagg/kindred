/**
 * RetentionOverview - Pure returning analysis for prior year → current year.
 *
 * Shows:
 * - Summary cards (prior year total, returned, did not return, overall rate)
 * - Retention rate bar charts for all CEO-requested breakdowns
 * - Geographic retention (city, school, synagogue)
 */

import { useMemo, useCallback } from 'react'
import { useCurrentYear } from '../../../hooks/useCurrentYear'
import { useRetentionMetrics } from '../../../hooks/useMetrics'
import { useMetricsSession } from '../../../hooks/useMetricsSession'
import { useMetricsSessions } from '../../../hooks/useMetricsSessions'
import { useDrilldown } from '../../../hooks/useDrilldown'
import { MetricCard } from '../../../components/metrics/MetricCard'
import type { RetentionRateBarItem } from '../../../types/metrics'
import { BreakdownChart } from '../../../components/metrics/BreakdownChart'
import { CssVerticalRetentionBarChart } from '../../../components/metrics/CssVerticalRetentionBarChart'
import { RetentionRateLineChart } from '../../../components/metrics/RetentionRateLineChart'
import {
  genderToPieData,
  gradeToBarData,
  sessionToBarData,
  priorSessionToBarData,
  cityToBarData,
  schoolToBarData,
  synagogueToBarData,
  summerYearsToBarData,
  firstSummerYearToBarData,
  regionToBarData,
  computeRetentionOutliers,
} from '../../../utils/retentionTransforms'
import { summerYearsLabel } from '../../../utils/metricsTransforms'
import { aggregateCityRetentionByRegion, REGION_DISPLAY_NAMES } from '../../../utils/regionUtils'
import {
  buildSessionDateLookup,
  sortSessionDataByDate,
  sortPriorSessionDataByDate,
} from '../../../utils/sessionUtils'
import { OutlierSection } from '../../../components/metrics/RetentionNotableOutliers'
import { schoolAxisNames, sessionAxisNames, synagogueAxisNames } from '../../../utils/chartLabels'
import type { DrilldownFilter } from '../../../types/metrics'
import { formatCount, formatPercent, formatRate } from '../../../utils/numberFormat'
import { failedReads } from '../../../utils/failedReads'
import { Busy, LoadError } from '../../../kit/QueryGuard'
import { RetentionGenderTable } from '../../../components/metrics/RetentionGenderTable'
import { GenderFallbackLine } from '../../../components/metrics/genderIdentityNotes'
import { genderNote } from '../../../components/metrics/genderNotes'
import { GENDER_DISPLAY_COLORS } from '../../../components/metrics/genderColors'
import { DefinitionNotes, DefRef } from '../../../kit/DefinitionNotes'
import { usePickedName } from '../../../hooks/useAddedIn'
import { useSessionLineages } from '../../../hooks/useSessionLineages'
import { FollowsNote } from '../../../components/metrics/FollowsNote'
import { AddedInSeasonsLine } from '../../../components/metrics/AddedInLine'
import { formatSignedCount } from '../../../utils/numberFormat'
import { RetentionChange } from '../../../components/metrics/RetentionChange'
import {
  describeRetentionBasis,
  firstSummerPairKeys,
  priorOverallRate,
  regionPriorBars,
  retentionCompareView,
  retentionUnavailableText,
  sessionPairKeys,
  withPriorCityRates,
  withPriorRates,
  type RetentionBasis,
} from '../../../utils/retentionCompare'
import { EmptyPanel, LoadingBlock } from '../../../kit/States'

// P-20 option B (owner, 2026-10-15): the session, school and synagogue charts write
// shorter names on the axis; a session name the angled axis would still cut off
// writes its tiny form (OD-51). City and region names are left as they are.

export default function RetentionOverview() {
  const { currentYear } = useCurrentYear()
  const {
    sessions,
    activeSessionTypes,
    durationParam,
    filterOptions,
    includeTeenPipeline,
    scopeHasTeens,
  } = useMetricsSession()
  const priorYear = currentYear - 1

  // The teen-pipeline flag is only meaningful in a teen scope; outside one the
  // backend treats it as inert, so don't let hidden state leak into the hook
  // call or the React Query cache key (mirrors MetricsTypeTabs hiding the toggle).
  const effectiveTeenPipeline = scopeHasTeens && includeTeenPipeline

  // Build date lookups for chronological session sorting (must be before early returns)
  const sessionDateLookup = useMemo(() => buildSessionDateLookup(sessions), [sessions])

  const { setFilter, drilldownModal } = useDrilldown({
    year: priorYear,
    sessionCmId: filterOptions.sessionCmId,
    sessionTypes: [...activeSessionTypes],
    statusFilter: ['enrolled'],
    duration: durationParam,
  })

  const makeRetentionFilter = useCallback(
    (
      type: DrilldownFilter['type'],
      item: RetentionRateBarItem,
      labelPrefix?: string
    ): DrilldownFilter => ({
      type,
      value: item.id !== undefined ? String(item.id) : item.name,
      label: labelPrefix ? `${labelPrefix}${item.name}` : item.name,
      retentionContext: { baseYear: priorYear, compareYear: currentYear },
    }),
    [priorYear, currentYear]
  )

  const thisRead = useRetentionMetrics(priorYear, currentYear, filterOptions, effectiveTeenPipeline)
  const { data, isLoading, error, isPlaceholderData } = thisRead

  // #3207 PR 11 (decision 7): last year's retention, read at this season's registration day while
  // it is live and final after. A picked session's id belongs to this season: the server finds the
  // sessions of the season before last it compares with, by the rule every page reads.
  const priorRead = useRetentionMetrics(
    priorYear - 1,
    priorYear,
    filterOptions,
    effectiveTeenPipeline,
    {
      samePointOf: currentYear,
      ...(filterOptions.sessionCmId === undefined ? {} : { pickedIn: currentYear }),
    }
  )
  const { data: prior, isPlaceholderData: priorPlaceholder } = priorRead

  // Build date lookup from API response (prior year sessions have start_date)
  const priorSessionDateLookup = useMemo(() => {
    const lookup: Record<string, string> = {}
    for (const s of data?.by_prior_session ?? []) {
      if (s.start_date) lookup[s.prior_session] = s.start_date
    }
    return lookup
  }, [data?.by_prior_session])

  // The session lineage map pairs each season's sessions with last year's. Retention always reads
  // against last year, so the page waits for the map rather than pair by name, unless last year was never read.
  const lineages = useSessionLineages()
  // The sessions the earlier seasons ran: the map keeps a cancelled one, which is no match for a part of this year's.
  // Without a list (not read yet, or it failed) every part the map has counts as one that ran: a part whose own was
  // cancelled then shows no change, never a made-up one.
  const lastYearList = useMetricsSessions(priorYear)
  const yearBeforeList = useMetricsSessions(priorYear - 1)
  const pickedName = usePickedName()
  const failed = failedReads({
    main: thisRead,
    compare: priorRead,
    compareName: `${String(priorYear)}'s retention`,
    pairing: [lineages],
  })

  if (isLoading || (lineages.isLoading && !failed.compareUnread)) {
    return <LoadingBlock>Loading retention data...</LoadingBlock>
  }

  if (error && !data) {
    return <LoadError label="retention" error={error} onRetry={failed.retry} />
  }

  if (!lineages.data && !failed.compareUnread) {
    return (
      <LoadError
        label="session pairing"
        error={lineages.error ?? new Error('The session lineage map is not loaded')}
        onRetry={() => void lineages.refetch()}
      />
    )
  }

  if (!data) {
    return <EmptyPanel title="No retention data available" />
  }

  // Null when the year before had nobody to follow: the cards then show no change, never a gain from nothing
  const priorRate = prior ? priorOverallRate(prior) : null
  const didNotReturn = data.base_year_total - data.returned_count

  // The basis notes come first (#86); the gender note follows them.
  const basis = describeRetentionBasis(prior, {
    year: currentYear,
    base: data.base_year_total,
    returned: data.returned_count,
  })
  const unavailableText = retentionUnavailableText(prior, currentYear)
  const compare = basis ? retentionCompareView(basis, currentYear, prior) : undefined
  // What the picked session's group takes in from each season (none with no session picked)
  const seasonsAdded = [
    { year: priorYear, added: data.added_in ?? [] },
    { year: priorYear - 1, added: compare ? (prior?.added_in ?? []) : [] },
  ].filter((season) => pickedName !== null && season.added.length > 0)
  // The compare year's dates ('registration_dates_unreadable') are only read while the season is open, so
  // this year's cards still read live with nothing to compare with; the "by this day" line needs a real
  // comparison. This season's own dates (MG-8) can't say whether it is open: those cards read as final.
  // With last year's never read, this season's own read says it.
  const live =
    basis?.live ??
    (data.season_live === true ||
      (prior?.prior_basis === 'unavailable' &&
        prior.prior_unavailable_reason === 'registration_dates_unreadable'))
  // With nothing to compare with yet, every chart reads as before (no half-switched page, #87)
  const pair = <T extends RetentionRateBarItem>(
    bars: T[],
    priorBars: RetentionRateBarItem[],
    keyCurrent?: (b: RetentionRateBarItem) => string,
    keyPrior?: (b: RetentionRateBarItem) => string
  ): RetentionRateBarItem[] =>
    compare ? withPriorRates(bars, priorBars, keyCurrent, keyPrior) : bars
  // This year's sessions against last year's (by_session), and last year's base-season sessions
  // against the season before (by_prior_session): each side's bars belong to its own season.
  const sessionsNow = sessionToBarData(sortSessionDataByDate(data.by_session, sessionDateLookup))
  const sessionsBefore = priorSessionToBarData(
    sortPriorSessionDataByDate(data.by_prior_session ?? [], priorSessionDateLookup)
  )
  const ranLastYear = lastYearList.isPlaceholderData ? undefined : lastYearList.data
  const bySession =
    lineages.data &&
    sessionPairKeys(lineages.data, currentYear, priorYear, sessionsNow, {
      current: sessions.filter((s) => !s.retired_at),
      prior: ranLastYear,
    })
  const byPriorSession =
    lineages.data &&
    sessionPairKeys(lineages.data, priorYear, priorYear - 1, sessionsBefore, {
      current: ranLastYear,
      prior: yearBeforeList.isPlaceholderData ? undefined : yearBeforeList.data,
    })

  // Pre-sort session data chronologically before converting to bar data
  const genderPieData = genderToPieData(data.by_gender)
  // #2898 ruling 58: the base season's campers with no identity answer count by the Gender field, said under the
  // gender cards and in the page's notes (none at 0, #73 a), numbered after the basis notes.
  const fallback = data.gender_fallback_count ?? 0
  const genderNoteN = fallback > 0 ? (basis?.notes.length ?? 0) + 1 : undefined
  const gradeBars = pair(gradeToBarData(data.by_grade), gradeToBarData(prior?.by_grade))
  const sessionBars = pair(
    sessionsNow,
    // These rows count last year's campers, so with nobody the season before they read 0%: a dash, not a gain from it
    compare?.emptyYear === undefined ? sessionToBarData(prior?.by_session) : [],
    bySession?.current,
    bySession?.prior
  )
  const priorSessionBars = pair(
    sessionsBefore,
    priorSessionToBarData(prior?.by_prior_session),
    byPriorSession?.current,
    byPriorSession?.prior
  )
  const summerYearsBars = pair(
    summerYearsToBarData(data.by_summer_years),
    summerYearsToBarData(prior?.by_summer_years)
  )
  const firstSummerYearBars = pair(
    firstSummerYearToBarData(data.by_first_summer_year),
    firstSummerYearToBarData(prior?.by_first_summer_year),
    firstSummerPairKeys.current,
    firstSummerPairKeys.prior
  )
  const cityBars = compare
    ? withPriorCityRates(cityToBarData(data.by_city), cityToBarData(prior?.by_city))
    : cityToBarData(data.by_city)
  const schoolBars = pair(schoolToBarData(data.by_school), schoolToBarData(prior?.by_school))
  const synagogueBars = pair(
    synagogueToBarData(data.by_synagogue),
    synagogueToBarData(prior?.by_synagogue)
  )
  const regionRetention = aggregateCityRetentionByRegion(data.by_city ?? [])
  const regionBars = pair(
    regionToBarData(regionRetention).map((b) => ({
      ...b,
      name: REGION_DISPLAY_NAMES[b.name] ?? b.name,
    })),
    regionPriorBars(prior?.by_city)
  )

  const cityOutliers = computeRetentionOutliers(cityBars, data.overall_retention_rate)
  const schoolOutliers = computeRetentionOutliers(schoolBars, data.overall_retention_rate)
  const synagogueOutliers = computeRetentionOutliers(synagogueBars, data.overall_retention_rate)
  const regionOutliers = computeRetentionOutliers(regionBars, data.overall_retention_rate)

  return (
    <Busy
      busy={isPlaceholderData || priorPlaceholder === true || failed.askingAgain}
      what={String(failed.askingAgain ? priorYear : currentYear)}
      refreshFailed={failed.error !== null}
      failedWords={failed.words}
      onRetry={failed.retry}
    >
      <div className="space-y-6">
        {(basis !== null || unavailableText !== null || seasonsAdded.length > 0) && (
          <div className="space-y-1">
            {basis && <BasisSentence basis={basis} />}
            {unavailableText && <p className="text-muted-foreground text-sm">{unavailableText}</p>}
            {/* Every figure here follows these sessions' campers too */}
            <AddedInSeasonsLine name={pickedName ?? ''} year={currentYear} seasons={seasonsAdded} />
          </div>
        )}

        <FollowsNote year={currentYear} priorYear={priorYear} view={filterOptions} />

        {/* Summary Cards */}
        <div
          className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4"
          data-tour="retention-summary-cards"
        >
          <MetricCard
            title={`${priorYear} Total Campers`}
            value={data.base_year_total}
            subtitle="Enrolled in prior year"
            onClick={() =>
              setFilter({
                type: 'retention_all',
                value: 'all',
                label: `${priorYear} Enrolled Campers`,
                retentionContext: { baseYear: priorYear, compareYear: currentYear },
              })
            }
          />
          <MetricCard
            title={`Returned to ${currentYear}`}
            value={data.returned_count}
            subtitle={`${formatRate(data.overall_retention_rate)} ${live ? 'retention so far' : 'retention rate'}`}
            detail={
              basis?.live && prior && priorRate !== null && data.base_year_total > 0
                ? `${priorYear} had ${formatCount(prior.returned_count)} by this day of ${priorYear} (${formatSignedCount(data.returned_count - prior.returned_count)})`
                : undefined
            }
            onClick={() =>
              setFilter({
                type: 'retention_returned',
                value: 'all',
                label: `Returned to ${currentYear}`,
                retentionContext: { baseYear: priorYear, compareYear: currentYear },
              })
            }
          />
          <MetricCard
            // #88: while registration is open these campers still can return
            title={live ? 'Not yet returned' : 'Did Not Return'}
            value={didNotReturn}
            subtitle={
              live
                ? 'Still can; registration is open'
                : `${formatPercent(data.base_year_total > 0 ? (didNotReturn / data.base_year_total) * 100 : 0)} attrition`
            }
            onClick={() =>
              setFilter({
                type: 'retention_not_returned',
                value: 'all',
                label: live
                  ? `Not yet returned to ${currentYear}`
                  : `Did Not Return to ${currentYear}`,
                retentionContext: { baseYear: priorYear, compareYear: currentYear },
              })
            }
          />
          <MetricCard
            title="Overall Retention Rate"
            value={formatRate(data.overall_retention_rate)}
            subtitle={`${priorYear} → ${currentYear}`}
            // #84 / #85: the change replaces Good / Low, in both states; nothing while it loads, or with nobody to follow in either year
            badge={
              compare && priorRate !== null && data.base_year_total > 0 ? (
                <>
                  <RetentionChange
                    rate={data.overall_retention_rate}
                    priorRate={priorRate}
                    baseCount={data.base_year_total}
                    suffix={live ? '' : ' vs final'}
                  />
                  <DefRef n={compare.noteN} />
                </>
              ) : undefined
            }
          />
        </div>

        {(() => {
          const effectiveOn = effectiveTeenPipeline
          const gradeTenInBase = data.by_grade.find((g) => g.grade === 10)?.base_count ?? 0
          const agedOut = data.aged_out_count ?? 0
          // Split the aged-out total into its two reasons
          const tenthExcluded = effectiveOn ? 0 : scopeHasTeens ? gradeTenInBase : agedOut
          const gradExcluded = effectiveOn ? agedOut : Math.max(0, agedOut - tenthExcluded)

          if (tenthExcluded === 0 && gradExcluded === 0) return null

          const graderS = (n: number) => `grader${n === 1 ? '' : 's'}`

          let noteContent: React.ReactNode
          if (tenthExcluded > 0 && gradExcluded > 0) {
            noteContent = (
              <>
                Excluding {formatCount(tenthExcluded)} rising 10th {graderS(tenthExcluded)} and{' '}
                {formatCount(gradExcluded)} rising 12th {graderS(gradExcluded)}. Only showing
                retention within summer programs — check the box above to include 10th grader
                retention stats.
              </>
            )
          } else if (tenthExcluded > 0) {
            if (scopeHasTeens) {
              noteContent = (
                <>
                  Excluding {formatCount(tenthExcluded)} rising 10th {graderS(tenthExcluded)}. Only
                  showing retention within summer programs — check the box above to include 10th
                  grader retention stats.
                </>
              )
            } else {
              noteContent = (
                <>
                  Excluding {formatCount(tenthExcluded)} rising 10th {graderS(tenthExcluded)}.
                </>
              )
            }
          } else {
            noteContent = (
              <>
                Excluding {formatCount(gradExcluded)} rising 12th {graderS(gradExcluded)}.
              </>
            )
          }

          return <p className="text-muted-foreground text-xs">{noteContent}</p>
        })()}

        {/* Row 1: Gender + Grade side by side */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2" data-tour="retention-demographics">
          {genderPieData.length > 0 && (
            <BreakdownChart
              data={genderPieData}
              title="Returning Campers by Gender"
              breakdownType="gender"
              colorMap={GENDER_DISPLAY_COLORS}
              sideTable="Gender"
              footer={
                genderNoteN !== undefined && (
                  // The pie holds the campers who returned, so its line counts them (#72 a); short, the page
                  // foot holds the rest (PM-6 = A)
                  <GenderFallbackLine
                    n={genderNoteN}
                    count={data.gender_fallback_returned_count ?? 0}
                    short
                    returning
                  />
                )
              }
              onSegmentClick={(filter) =>
                setFilter({
                  ...filter,
                  // The slices count the campers who returned, so the list holds only them and says so
                  label: `Returning ${filter.label}`,
                  retentionContext: {
                    baseYear: priorYear,
                    compareYear: currentYear,
                    returnedOnly: true,
                  },
                })
              }
            />
          )}
          {gradeBars.length > 0 && (
            <RetentionRateLineChart
              data={gradeBars}
              title="Retention by Grade"
              tooltipLabelPrefix="Grade "
              compare={compare}
              onDotClick={(item) =>
                setFilter(makeRetentionFilter('grade', item, item.id === 'null' ? '' : 'Grade '))
              }
            />
          )}
        </div>

        {data.by_gender.length > 0 && (
          <RetentionGenderTable
            data={data}
            baseYear={priorYear}
            compareYear={currentYear}
            noteN={genderNoteN}
            prior={compare ? prior : undefined}
            compare={compare}
          />
        )}

        {/* Row 2: Session charts side by side */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {sessionBars.length > 0 && (
            <CssVerticalRetentionBarChart
              data={sessionBars}
              title={`Retention by ${currentYear} Session`}
              sortBy="none"
              barWidthPercent={88}
              axisNames={sessionAxisNames(currentYear)}
              compare={compare}
              onBarClick={(item) => setFilter(makeRetentionFilter('retention_session', item))}
            />
          )}
          {priorSessionBars.length > 0 && (
            <CssVerticalRetentionBarChart
              data={priorSessionBars}
              title={`Retention by ${priorYear} Session`}
              sortBy="none"
              barWidthPercent={88}
              axisNames={sessionAxisNames(priorYear)}
              compare={compare}
            />
          )}
        </div>

        {/* Row 3: Summers at Camp + First Summer Year side by side */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {summerYearsBars.length > 0 && (
            <RetentionRateLineChart
              data={summerYearsBars}
              title="Retention by Summers at Camp"
              compare={compare}
              onDotClick={(item) =>
                setFilter({
                  ...makeRetentionFilter('summer_years', item),
                  label: summerYearsLabel(Number(item.id)),
                })
              }
            />
          )}
          {firstSummerYearBars.length > 0 && (
            <RetentionRateLineChart
              data={firstSummerYearBars}
              title="Retention by First Summer Year"
              compare={compare}
              onDotClick={(item) =>
                setFilter(makeRetentionFilter('first_summer_year', item, 'First Summer '))
              }
            />
          )}
        </div>

        {/* Row 5: City chart + outliers */}
        {cityBars.length > 0 && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3" data-tour="retention-geographic">
            <div className={cityOutliers.length > 0 ? 'lg:col-span-2' : 'lg:col-span-3'}>
              <CssVerticalRetentionBarChart
                data={cityBars}
                title="Retention by City (Top 15)"
                topN={15}
                sortBy="count"
                barWidthPercent={78}
                compare={compare}
                onBarClick={(item) => setFilter(makeRetentionFilter('city', item))}
              />
            </div>
            <OutlierSection outliers={cityOutliers} max={5} />
          </div>
        )}

        {/* Row 6: School chart + outliers */}
        {schoolBars.length > 0 && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className={schoolOutliers.length > 0 ? 'lg:col-span-2' : 'lg:col-span-3'}>
              <CssVerticalRetentionBarChart
                data={schoolBars}
                title="Retention by School (Top 15)"
                topN={15}
                sortBy="count"
                barWidthPercent={78}
                compare={compare}
                axisNames={schoolAxisNames}
                onBarClick={(item) => setFilter(makeRetentionFilter('school', item))}
              />
            </div>
            <OutlierSection outliers={schoolOutliers} max={5} />
          </div>
        )}

        {/* Row 7: Synagogue chart + outliers */}
        {synagogueBars.length > 0 && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className={synagogueOutliers.length > 0 ? 'lg:col-span-2' : 'lg:col-span-3'}>
              <CssVerticalRetentionBarChart
                data={synagogueBars}
                title="Retention by Synagogue (Top 15)"
                topN={15}
                sortBy="count"
                barWidthPercent={78}
                compare={compare}
                axisNames={synagogueAxisNames}
                onBarClick={(item) => setFilter(makeRetentionFilter('synagogue', item))}
              />
            </div>
            <OutlierSection outliers={synagogueOutliers} max={5} />
          </div>
        )}

        {/* Row 8: Region chart + outliers */}
        {regionBars.length > 0 && (
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className={regionOutliers.length > 0 ? 'lg:col-span-2' : 'lg:col-span-3'}>
              <CssVerticalRetentionBarChart
                data={regionBars}
                title="Retention by Region"
                sortBy="count"
                barWidthPercent={80}
                compare={compare}
              />
            </div>
            <OutlierSection outliers={regionOutliers} max={5} />
          </div>
        )}

        <DefinitionNotes
          notes={[
            ...(basis?.notes ?? []),
            ...(genderNoteN !== undefined
              ? [
                  genderNote(
                    genderNoteN,
                    [{ season: priorYear, count: fallback }],
                    ' Read for the base season.'
                  ),
                ]
              : []),
          ]}
        />

        {/* Drilldown Modal */}
        {drilldownModal}
      </div>
    </Busy>
  )
}

/**
 * The basis under the title (#86): "vs same point last year. Compared with 2025 as it stood on
 * Oct 16, 2025¹, the same registration day² as today." Mark 2 only when the priority-day note is listed.
 */
function BasisSentence({ basis }: { basis: RetentionBasis }) {
  const [first, second] = basis.notes
  let body: React.ReactNode = basis.text
  if (basis.live && basis.day && first) {
    const at = basis.text.indexOf(basis.day) + basis.day.length
    const rest = basis.text.slice(at)
    const dayWord = 'registration day'
    const cut = second ? rest.indexOf(dayWord) : -1
    const secondN = second?.n
    body = (
      <>
        {basis.text.slice(0, at)}
        <DefRef n={first.n} />
        {cut >= 0 && secondN !== undefined ? (
          <>
            {rest.slice(0, cut + dayWord.length)}
            <DefRef n={secondN} />
            {rest.slice(cut + dayWord.length)}
          </>
        ) : (
          rest
        )}
      </>
    )
  }
  return (
    <p className="text-muted-foreground text-sm">
      <b className="text-foreground font-semibold">{basis.label}.</b> {body}
    </p>
  )
}
