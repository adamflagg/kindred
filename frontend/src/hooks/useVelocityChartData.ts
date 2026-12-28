import { useMemo } from 'react'
import type { VelocityResponse } from '../types/velocity'
import { buildPriorSessionMap } from './mergePriorSummaries'
import {
  sortSessionDataByCampThenQuest,
  buildSessionDateLookup,
  buildSessionTypeLookup,
} from '../utils/sessionUtils'
import { pickComparisonYear } from '../components/velocity/velocityCompare'
import { velocityGenderSeries } from '../components/velocity/velocityGenderSeries'

export interface VelocityChartConfig {
  metric: 'enrollment' | 'cancellation'
  splitByGender: boolean
  selectedPriorYears: number[]
}

type ChartRow = Record<string, string | number | boolean | null>

/**
 * By identity, a cancellation answer has no line for a group nobody of which cancelled that season: 0 on each day (or
 * week) the season itself has a figure for, and unknown on the others.
 */
const noneCancelled = (
  data: VelocityResponse,
  group: ReadonlyMap<number, unknown> | undefined,
  season: unknown
): 0 | null => (data.gender_basis === 'identity' && !group?.size && season !== undefined ? 0 : null)

export function useVelocityChartData(
  data: VelocityResponse | undefined,
  sessions: Array<{ cm_id: number; name: string; start_date: string; session_type: string }>,
  config: VelocityChartConfig
) {
  const { metric, splitByGender, selectedPriorYears } = config

  // #2898 answer #78: Boys / Girls on the Gender field, one line per identity group on gender identity.
  const genderSeries = useMemo(() => velocityGenderSeries(data), [data])

  // The one prior year the cards, By Session and the delta table all compare with (#3209 row 20)
  const comparisonYear = useMemo(
    () =>
      data
        ? pickComparisonYear(
            data.prior_years.map((py) => py.year),
            selectedPriorYears
          )
        : null,
    [data, selectedPriorYears]
  )

  // Build unified chart data aligned by week_number
  const weeklyChartData = useMemo(() => {
    if (!data?.combined.weekly.length) return []

    // Build week_number -> data maps for current year
    const currentMap = new Map(data.combined.weekly.map((d) => [d.week_number, d]))

    // Build week_number -> data maps for each prior year
    const priorMaps = data.prior_years.map(
      (py) => new Map(py.weekly.map((d) => [d.week_number, d]))
    )

    // One weekly map per gender line, this year and each prior year
    const genderMaps = genderSeries.map((series) => {
      const curve = data.by_gender.find((c) => c.gender === series.gender)
      return {
        key: series.key,
        map: new Map(curve?.weekly.map((d) => [d.week_number, d])),
        priors: data.prior_year_by_gender
          .filter((c) => c.gender === series.gender)
          .map((c) => ({ year: c.year, map: new Map(c.weekly.map((d) => [d.week_number, d])) })),
      }
    })

    // Collect all week_numbers across all years and gender curves
    const allWeekNumbers = new Set<number>()
    for (const wn of currentMap.keys()) allWeekNumbers.add(wn)
    for (const pm of priorMaps) {
      for (const wn of pm.keys()) allWeekNumbers.add(wn)
    }
    for (const { map, priors } of genderMaps) {
      for (const wn of map.keys()) allWeekNumbers.add(wn)
      for (const prior of priors) for (const wn of prior.map.keys()) allWeekNumbers.add(wn)
    }

    const sorted = [...allWeekNumbers].sort((a, b) => a - b)

    return sorted.map((wn) => {
      const current = currentMap.get(wn)
      const row: ChartRow = {
        week_number: wn,
        week_start: current?.week_start ?? '',
        delta: current?.delta ?? null,
        is_partial: current?.is_partial ?? false,
        days_in_week: current?.days_in_week ?? 7,
      }

      if (metric === 'enrollment') {
        row['enrolled'] = current?.enrolled ?? null
        row['gross_enrolled'] = current?.gross_enrolled ?? null
        row['weekly_new'] = current?.weekly_new ?? null
        row['weekly_enrolled'] = current?.weekly_enrolled ?? null
        row['weekly_cancelled'] = current?.weekly_cancelled ?? null
      } else {
        // cancellation: enrolled field repurposed for cancelled count, a week's own in delta
        row['cancelled'] = current?.enrolled ?? null
        row['newly_cancelled'] = current?.delta ?? null
      }

      // Prior year combined lines
      data.prior_years.forEach((py, i) => {
        const pyPoint = priorMaps[i]?.get(wn)
        if (metric === 'enrollment') {
          row[`enrolled_${py.year}`] = pyPoint?.enrolled ?? null
          row[`gross_enrolled_${py.year}`] = pyPoint?.gross_enrolled ?? null
          row[`weekly_new_${py.year}`] = pyPoint?.weekly_new ?? null
          row[`weekly_enrolled_${py.year}`] = pyPoint?.weekly_enrolled ?? null
          row[`weekly_cancelled_${py.year}`] = pyPoint?.weekly_cancelled ?? null
        } else {
          row[`cancelled_${py.year}`] = pyPoint?.enrolled ?? null
          row[`newly_cancelled_${py.year}`] = pyPoint?.delta ?? null
        }
      })

      // Gender lines
      if (splitByGender) {
        for (const { key, map, priors } of genderMaps) {
          const point = map.get(wn)
          if (metric === 'enrollment') {
            row[`enrolled_${key}`] = point?.enrolled ?? null
            row[`gross_enrolled_${key}`] = point?.gross_enrolled ?? null
            // Gender delta keys for Weekly Delta view
            row[`weekly_new_${key}`] = point?.weekly_new ?? null
            row[`weekly_enrolled_${key}`] = point?.weekly_enrolled ?? null
            row[`weekly_cancelled_${key}`] = point?.weekly_cancelled ?? null
            for (const { year, map: prior } of priors) {
              const p = prior.get(wn)
              row[`enrolled_${key}_${year}`] = p?.enrolled ?? null
              row[`gross_enrolled_${key}_${year}`] = p?.gross_enrolled ?? null
              row[`weekly_new_${key}_${year}`] = p?.weekly_new ?? null
              row[`weekly_enrolled_${key}_${year}`] = p?.weekly_enrolled ?? null
              row[`weekly_cancelled_${key}_${year}`] = p?.weekly_cancelled ?? null
            }
          } else {
            // cancellation: gender maps from enrolled value
            const none = noneCancelled(data, map, current)
            row[`cancelled_${key}`] = point?.enrolled ?? none
            row[`newly_cancelled_${key}`] = point?.delta ?? none
            data.prior_years.forEach(({ year }, i) => {
              const prior = priors.find((p) => p.year === year)?.map
              const noneThen = noneCancelled(data, prior, priorMaps[i]?.get(wn))
              row[`cancelled_${key}_${year}`] = prior?.get(wn)?.enrolled ?? noneThen
              row[`newly_cancelled_${key}_${year}`] = prior?.get(wn)?.delta ?? noneThen
            })
          }
        }
      }

      return row
    })
  }, [data, splitByGender, metric, genderSeries])

  // Build daily chart data aligned by day_offset
  const dailyChartData = useMemo(() => {
    if (!data?.daily.length) return []

    // Build day_offset -> data map for current year
    const currentMap = new Map(data.daily.map((d) => [d.day_offset, d]))

    // Build day_offset -> data maps for each prior year
    const priorMaps = data.prior_years.map((py) => new Map(py.daily.map((d) => [d.day_offset, d])))

    // One daily map per gender line, this year and each prior year
    const genderMaps = genderSeries.map((series) => {
      const curve = data.by_gender.find((c) => c.gender === series.gender)
      return {
        key: series.key,
        // A cancellation gender curve's daily point carries its running count in enrolled, as the combined one does
        map: new Map(curve?.daily.map((d) => [d.day_offset, d])),
        priors: data.prior_year_by_gender
          .filter((c) => c.gender === series.gender)
          .map((c) => ({ year: c.year, map: new Map(c.daily.map((d) => [d.day_offset, d])) })),
      }
    })

    // Collect all day_offsets across all years
    const allDayOffsets = new Set<number>()
    for (const offset of currentMap.keys()) allDayOffsets.add(offset)
    for (const pm of priorMaps) {
      for (const offset of pm.keys()) allDayOffsets.add(offset)
    }
    for (const { map, priors } of genderMaps) {
      for (const offset of map.keys()) allDayOffsets.add(offset)
      for (const prior of priors) for (const offset of prior.map.keys()) allDayOffsets.add(offset)
    }

    const sorted = [...allDayOffsets].sort((a, b) => a - b)

    return sorted.map((dayOffset) => {
      const current = currentMap.get(dayOffset)

      const row: ChartRow = {
        day_offset: dayOffset,
        date: current?.date ?? '',
      }

      if (metric === 'enrollment') {
        row['enrolled'] = current?.enrolled ?? null
        row['gross_enrolled'] = current?.gross_enrolled ?? null
      } else {
        // cancellation: enrolled field repurposed for cancelled count
        row['cancelled'] = current?.enrolled ?? null
      }

      // Prior year combined lines
      data.prior_years.forEach((py, i) => {
        const pyPoint = priorMaps[i]?.get(dayOffset)
        if (metric === 'enrollment') {
          row[`enrolled_${py.year}`] = pyPoint?.enrolled ?? null
          row[`gross_enrolled_${py.year}`] = pyPoint?.gross_enrolled ?? null
        } else {
          row[`cancelled_${py.year}`] = pyPoint?.enrolled ?? null
        }
      })

      // Gender lines
      if (splitByGender) {
        for (const { key, map, priors } of genderMaps) {
          const point = map.get(dayOffset)
          if (metric === 'enrollment') {
            row[`enrolled_${key}`] = point?.enrolled ?? null
            row[`gross_enrolled_${key}`] = point?.gross_enrolled ?? null
            for (const { year, map: prior } of priors) {
              row[`enrolled_${key}_${year}`] = prior.get(dayOffset)?.enrolled ?? null
              row[`gross_enrolled_${key}_${year}`] = prior.get(dayOffset)?.gross_enrolled ?? null
            }
          } else {
            row[`cancelled_${key}`] = point?.enrolled ?? noneCancelled(data, map, current)
            data.prior_years.forEach(({ year }, i) => {
              const prior = priors.find((p) => p.year === year)?.map
              row[`cancelled_${key}_${year}`] =
                prior?.get(dayOffset)?.enrolled ??
                noneCancelled(data, prior, priorMaps[i]?.get(dayOffset))
            })
          }
        }
      }

      return row
    })
  }, [data, splitByGender, metric, genderSeries])

  // Sort by-session table using camp-then-quest ordering
  const sortedBySession = useMemo(() => {
    if (!data?.by_session.length || !sessions.length) return data?.by_session ?? []

    const dateLookup = buildSessionDateLookup(sessions)
    const typeLookup = buildSessionTypeLookup(sessions)

    const withNames = data.by_session
      .filter((s) => s.session_name != null)
      .map((s) => ({
        ...s,
        session_name: s.session_name as string,
      }))

    return sortSessionDataByCampThenQuest(withNames, dateLookup, typeLookup)
  }, [data?.by_session, sessions])

  // Phase lines with week_number for X-axis positioning
  const phaseLines = useMemo(() => {
    if (!data?.phase_markers) return []
    return (
      data.phase_markers
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- week_number is int (non-nullable) per API schema, but defensive guard kept as belt-and-suspenders
        .filter((marker) => marker.week_number != null)
        .map((marker) => ({
          ...marker,
          weekNumber: marker.week_number,
        }))
    )
  }, [data?.phase_markers])

  // Comparison year's session summaries, keyed by the current session they match
  // (`current_session_cm_id`, the server's lineage answer; never a name). Summaries are never added together.
  const priorSessionMap = useMemo(
    () => buildPriorSessionMap(data?.prior_year_session_summaries ?? [], comparisonYear),
    [data?.prior_year_session_summaries, comparisonYear]
  )

  // Build prior year week map for delta table, from the comparison year
  const priorWeekMap = useMemo(() => {
    const py = data?.prior_years.find((p) => p.year === comparisonYear)
    if (!py) return null
    return new Map(py.weekly.map((d) => [d.week_number, d]))
  }, [data?.prior_years, comparisonYear])

  return {
    weeklyChartData,
    dailyChartData,
    sortedBySession,
    phaseLines,
    priorSessionMap,
    priorWeekMap,
    comparisonYear,
    genderSeries,
  }
}
