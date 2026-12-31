/**
 * Transform functions for retention data.
 * Converts RetentionBy* types to bar chart items or pie chart slices.
 */

import { genderDisplayName, sortByIdentityOrder } from '../kit/genderIdentity'
import type {
  RetentionByGender,
  RetentionByGrade,
  RetentionBySession,
  RetentionByCity,
  RetentionBySchool,
  RetentionBySynagogue,
  RetentionByYearsAtCamp,
  RetentionBySummerYears,
  RetentionByFirstSummerYear,
  RetentionBySessionBunk,
  RetentionByPriorSession,
  SessionFlowItem,
  RetentionRateBarItem,
} from '../types/metrics'
import { OTHER_ANSWERS, otherAnswersLast } from './otherAnswers'
import { firstSummerYearLabel } from './metricsTransforms'
import { parseSessionName } from './sessionUtils'

export type RetentionSortBy = 'rate' | 'count' | 'name' | 'none'

/**
 * Sort and optionally limit retention bar data.
 * - 'rate': descending by retention rate (default)
 * - 'count': descending by base count
 * - 'name': ascending natural/numeric order (1 year < 2 years < 10 years)
 */
export function sortRetentionBarData(
  data: RetentionRateBarItem[],
  sortBy: RetentionSortBy = 'rate',
  topN?: number
): RetentionRateBarItem[] {
  const sorted = [...data]
  switch (sortBy) {
    case 'rate':
      sorted.sort((a, b) => b.retentionRate - a.retentionRate)
      break
    case 'count':
      sorted.sort((a, b) => b.baseCount - a.baseCount)
      break
    case 'name':
      sorted.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      break
    case 'none':
      break // preserve input order
  }
  return otherAnswersLast(sorted, (d) => d.name, topN)
}

/** A gender identity label as staff read it (#2898). */
export const getGenderDisplayName = genderDisplayName

/** Convert retention gender data to pie chart format (returned counts with percentages). */
export function genderToPieData(
  data: RetentionByGender[] | undefined
): Array<{ name: string; value: number; percentage: number; id: string }> {
  if (!data?.length) return []
  const total = data.reduce((sum, d) => sum + d.returned_count, 0)
  return sortByIdentityOrder(data, (d) => d.gender).map((d) => ({
    name: getGenderDisplayName(d.gender),
    value: d.returned_count,
    percentage: total > 0 ? Math.round((d.returned_count / total) * 1000) / 10 : 0,
    id: d.gender,
  }))
}

export function gradeToBarData(data: RetentionByGrade[] | undefined): RetentionRateBarItem[] {
  if (!data?.length) return []
  return data.map((d) => ({
    name: d.grade !== null ? `${d.grade}` : 'Unknown',
    retentionRate: d.retention_rate,
    baseCount: d.base_count,
    returnedCount: d.returned_count,
    id: d.grade ?? 'null',
  }))
}

export function sessionToBarData(data: RetentionBySession[] | undefined): RetentionRateBarItem[] {
  if (!data?.length) return []
  return data.map((d) => ({
    name: d.session_name,
    sessionType: d.session_type,
    retentionRate: d.retention_rate,
    baseCount: d.base_count,
    returnedCount: d.returned_count,
    id: d.session_cm_id,
  }))
}

export function cityToBarData(data: RetentionByCity[] | undefined): RetentionRateBarItem[] {
  if (!data?.length) return []
  return data.map((d) => ({
    name: d.city,
    retentionRate: d.retention_rate,
    baseCount: d.base_count,
    returnedCount: d.returned_count,
  }))
}

export function schoolToBarData(data: RetentionBySchool[] | undefined): RetentionRateBarItem[] {
  if (!data?.length) return []
  return data.map((d) => ({
    name: d.school,
    retentionRate: d.retention_rate,
    baseCount: d.base_count,
    returnedCount: d.returned_count,
  }))
}

export function synagogueToBarData(
  data: RetentionBySynagogue[] | undefined
): RetentionRateBarItem[] {
  if (!data?.length) return []
  return data.map((d) => ({
    name: d.synagogue,
    retentionRate: d.retention_rate,
    baseCount: d.base_count,
    returnedCount: d.returned_count,
  }))
}

export function yearsAtCampToBarData(
  data: RetentionByYearsAtCamp[] | undefined
): RetentionRateBarItem[] {
  if (!data?.length) return []
  return data.map((d) => ({
    name: d.years === 1 ? '1 year' : `${d.years} years`,
    retentionRate: d.retention_rate,
    baseCount: d.base_count,
    returnedCount: d.returned_count,
  }))
}

export function summerYearsToBarData(
  data: RetentionBySummerYears[] | undefined
): RetentionRateBarItem[] {
  if (!data?.length) return []
  return data.map((d) => ({
    name: String(d.summer_years),
    retentionRate: d.retention_rate,
    baseCount: d.base_count,
    returnedCount: d.returned_count,
    id: d.summer_years,
  }))
}

export function firstSummerYearToBarData(
  data: RetentionByFirstSummerYear[] | undefined
): RetentionRateBarItem[] {
  if (!data?.length) return []
  return data.map((d) => ({
    name: firstSummerYearLabel(d.first_summer_year),
    retentionRate: d.retention_rate,
    baseCount: d.base_count,
    returnedCount: d.returned_count,
    id: d.first_summer_year,
  }))
}

export function sessionBunkToBarData(
  data: RetentionBySessionBunk[] | undefined
): RetentionRateBarItem[] {
  if (!data?.length) return []
  return data.map((d) => ({
    name: `${d.session} / ${d.bunk}`,
    retentionRate: d.retention_rate,
    baseCount: d.base_count,
    returnedCount: d.returned_count,
  }))
}

export function priorSessionToBarData(
  data: RetentionByPriorSession[] | undefined
): RetentionRateBarItem[] {
  if (!data?.length) return []
  return data.map((d) => ({
    name: d.prior_session,
    sessionType: d.session_type,
    retentionRate: d.retention_rate,
    baseCount: d.base_count,
    returnedCount: d.returned_count,
    ...(d.session_cm_id != null ? { id: d.session_cm_id } : {}),
  }))
}

export function regionToBarData(
  data:
    | Array<{ region: string; base_count: number; returned_count: number; retention_rate: number }>
    | undefined
): RetentionRateBarItem[] {
  if (!data?.length) return []
  return data.map((d) => ({
    name: d.region,
    retentionRate: d.retention_rate,
    baseCount: d.base_count,
    returnedCount: d.returned_count,
  }))
}

export interface RetentionOutlier {
  name: string
  retentionRate: number
  baseCount: number
  returnedCount: number
  deviation: number // whole percentage points above/below overall rate, to show
  impact: number // campers away from the overall rate: exact distance * baseCount
  expectedCount: number // Math.round(overallRate * baseCount)
}

export interface SankeyNode {
  name: string
  cmId: number | null
}

export interface SankeyLink {
  source: number
  target: number
  value: number
}

export interface SankeyData {
  nodes: SankeyNode[]
  links: SankeyLink[]
}

function getNodeIndex(map: Map<string, number>, key: string): number {
  const idx = map.get(key)
  if (idx === undefined) throw new Error(`Missing node index for ${key}`)
  return idx
}

/**
 * Default comparator for session names: sorts by parsed session number then suffix.
 * E.g. "Starter Camp" (0) < "Session 1" < "Session 2a" < "Session 3".
 */
function defaultSessionComparator(nameA: string, nameB: string): number {
  const [numA, suffixA] = parseSessionName(nameA)
  const [numB, suffixB] = parseSessionName(nameB)
  if (numA !== numB) return numA - numB
  return suffixA.localeCompare(suffixB)
}

/** Session name comparator function */
type SessionComparator = (nameA: string, nameB: string) => number

const asGiven = (name: string) => name

/**
 * Convert SessionFlowItem[] from API to Recharts Sankey data format.
 *
 * Source nodes get "(from)" suffix, target nodes get "(to)" suffix
 * to disambiguate when the same session name appears on both sides.
 * "Did Not Return" is a special target that gets no suffix and is always last.
 *
 * @param comparators - Optional comparators for sorting nodes. Pass separate
 *   `{ source, target }` comparators when each side has its own year's date/type
 *   data (e.g. via compareByDateCampThenQuest with per-year lookups).
 *   Falls back to name-based sorting (parseSessionName).
 * @param shown - What each side calls a session, by its own season. Sorting and matching keep the name in `data`.
 */
export function sessionFlowToSankeyData(
  data: SessionFlowItem[] | undefined,
  comparators?: { source?: SessionComparator | undefined; target?: SessionComparator | undefined },
  shown: { source: (name: string) => string; target: (name: string) => string } = {
    source: asGiven,
    target: asGiven,
  }
): SankeyData | null {
  if (!data?.length) return null

  const sourceCompare = comparators?.source ?? defaultSessionComparator
  const targetCompare = comparators?.target ?? defaultSessionComparator

  // Collect unique sources and targets with their cm_ids
  const sourceCmIds = new Map<string, number>()
  const targetCmIds = new Map<string, number | null>()
  for (const item of data) {
    sourceCmIds.set(item.source, item.source_cm_id)
    if (!targetCmIds.has(item.target)) {
      targetCmIds.set(item.target, item.target_cm_id)
    }
  }

  // Sort each side independently. "Did Not Return" is pinned last among targets.
  const sortedSources = [...sourceCmIds.entries()].sort((a, b) => sourceCompare(a[0], b[0]))
  const sortedTargets = [...targetCmIds.entries()].sort((a, b) => {
    if (a[0] === 'Did Not Return') return 1
    if (b[0] === 'Did Not Return') return -1
    return targetCompare(a[0], b[0])
  })

  // Build node list: sources first, then targets
  const nodes: SankeyNode[] = []
  const nodeIndexMap = new Map<string, number>()

  for (const [name, cmId] of sortedSources) {
    const displayName = `${shown.source(name)} (from)`
    nodeIndexMap.set(`source:${name}`, nodes.length)
    nodes.push({ name: displayName, cmId })
  }

  for (const [name, cmId] of sortedTargets) {
    const displayName = name === 'Did Not Return' ? name : `${shown.target(name)} (to)`
    nodeIndexMap.set(`target:${name}`, nodes.length)
    nodes.push({ name: displayName, cmId: cmId ?? null })
  }

  // Build links
  const links: SankeyLink[] = data.map((item) => ({
    source: getNodeIndex(nodeIndexMap, `source:${item.source}`),
    target: getNodeIndex(nodeIndexMap, `target:${item.target}`),
    value: item.value,
  }))

  return { nodes, links }
}

/** Six decimals, so 75% against 65% is 10 points and not 9.999999999999998, and stays in at a limit of 10. */
const dropFloatError = (n: number) => Number(n.toFixed(6))

export function computeRetentionOutliers(
  data: RetentionRateBarItem[],
  overallRate: number,
  options?: { minBaseCount?: number; minDeviation?: number }
): RetentionOutlier[] {
  const minBaseCount = options?.minBaseCount ?? 8
  const minDeviation = options?.minDeviation ?? 10
  const minImpact = 3.0

  return data
    .filter((d) => d.baseCount >= minBaseCount && d.name !== OTHER_ANSWERS)
    .map((d) => {
      // Between the exact rates, rounded only to be shown: from two whole percents it is off by up to a point.
      const gap = d.retentionRate - overallRate
      const distance = dropFloatError(Math.abs(gap) * 100)
      return {
        distance,
        outlier: {
          name: d.name,
          retentionRate: d.retentionRate,
          baseCount: d.baseCount,
          returnedCount: d.returnedCount,
          deviation: Math.sign(gap) * Math.round(distance),
          impact: dropFloatError(Math.abs(gap) * d.baseCount),
          expectedCount: Math.round(overallRate * d.baseCount),
        },
      }
    })
    .filter(({ distance, outlier }) => {
      // Must have meaningful deviation
      if (distance < minDeviation) return false
      // Zero retention always notable if base count qualifies
      if (outlier.retentionRate === 0) return true
      // Must have meaningful impact
      return outlier.impact >= minImpact
    })
    .map(({ outlier }) => outlier)
    .sort((a, b) => b.impact - a.impact)
}
