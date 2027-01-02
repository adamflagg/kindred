/**
 * Retention against last year (#3207 PR 11; decision 7, rulings #84–#91).
 *
 * While registration is live, Retention compares with last year as it stood on the same
 * registration day (enrolled by then and not cancelled by then); after, final with final. The
 * server picks the basis (`same_point_of`, `live_same_point`); this file says which in words,
 * pairs each breakdown row with last year's, and holds the one small-row rule.
 */
import type { DefinitionNote } from '../kit/DefinitionNotes'
import type { RetentionByCity, RetentionMetrics, RetentionRateBarItem } from '../types/metrics'
import { formatDay } from '../pages/metrics/registration/overviewCompareBasis'
import { deltaInk } from './deltaTokens'
import { formatCount } from './numberFormat'
import { samePointUnavailableLine } from './samePointUnavailable'
import { sameSessionIn, slotAsked, slotOf, type SessionLineageMap } from './sessionLineage'
import { partThatTakes } from './sessionPairing'
import { FIRST_HISTORY_SUMMER } from './metricsTransforms'
import { aggregateCityRetentionByRegion, REGION_DISPLAY_NAMES } from './regionUtils'
import { regionToBarData } from './retentionTransforms'

/**
 * Ruling #91 (owner, 2026-10-16): every row shows its change, whatever its size; a row whose base
 * season holds fewer campers than this shows it muted. The one threshold, used everywhere.
 */
export const SMALL_BASE_CAMPERS = 30

export function isSmallBase(baseCount: number): boolean {
  return baseCount < SMALL_BASE_CAMPERS
}

/** A change of rates (0–1) in percentage points, or null with nothing to compare with. */
export function pointsBetween(rate: number, prior: number | null | undefined): number | null {
  return prior == null ? null : (rate - prior) * 100
}

/** Points to one decimal: zero (after rounding) has no sign, and a fall takes the true minus. */
function roundPoints(points: number): number {
  const r = Math.round(points * 10) / 10
  return r === 0 ? 0 : r
}

/** "+1.9 pts", "−6.1 pts", "0.0 pts". */
export function formatSignedPoints(points: number): string {
  return `${formatSignedPointsBare(points)} pts`
}

/** "+1.9", "−6.1", "0.0": the change without its unit, for narrow chart faces. */
export function formatSignedPointsBare(points: number): string {
  const r = roundPoints(points)
  const sign = r > 0 ? '+' : r < 0 ? '−' : ''
  return `${sign}${Math.abs(r).toFixed(1)}`
}

/** The arrow before a change, judged on its one-decimal value. */
export function changeArrow(points: number): '▲ ' | '▼ ' | '' {
  const r = roundPoints(points)
  return r > 0 ? '▲ ' : r < 0 ? '▼ ' : ''
}

/** The ink for a change, judged on its one-decimal value as the arrow is: "0.0" is never green or red. */
export function changeInk(points: number): string {
  return deltaInk(roundPoints(points), 'up-good')
}

/** What the page says about the year it compares with (#86). */
export interface RetentionBasis {
  live: boolean
  label: 'vs same point last year' | "vs last year's final"
  /** The sentence under the title; its numbered marks sit on the date and the registration day. */
  text: string
  /** The basis's own numbered notes, from `firstNote`. */
  notes: DefinitionNote[]
  /** While live, the date in `text` ("Oct 16, 2025"), where the sentence takes note 1's mark. */
  day?: string
}

type PriorFields = Pick<RetentionMetrics, 'prior_basis' | 'day_offset' | 'as_of_date'>

/**
 * `priorResponse` is last year's retention asked with `same_point_of` this year; `current` is
 * this year's headline (`year` is the season campers return into).
 */
export function describeRetentionBasis(
  priorResponse: PriorFields | undefined,
  current: { year: number; base: number; returned: number },
  firstNote = 1
): RetentionBasis | null {
  // 'unavailable' is not a comparison at all: the page says why instead (retentionUnavailableText).
  if (!priorResponse?.prior_basis || priorResponse.prior_basis === 'unavailable') return null
  const C = current.year
  const B = C - 1

  if (priorResponse.prior_basis === 'final' || !priorResponse.as_of_date) {
    return {
      live: false,
      label: "vs last year's final",
      text: `Compared with ${B}'s final numbers.`,
      notes: [
        {
          n: firstNote,
          text: `Each change is ${C}'s retention against ${B - 1} → ${B}'s: of the campers enrolled one year, the share enrolled the next. Both years are read as they stand.`,
        },
      ],
    }
  }

  const day = formatDay(priorResponse.as_of_date)
  const notes: DefinitionNote[] = [
    {
      n: firstNote,
      text: `${C} is today's count: of the ${formatCount(current.base)} campers enrolled in ${B}, ${formatCount(current.returned)} are already enrolled for ${C}, and registration is open, so the rate is still rising. ${B} counts campers from ${B - 1} who were enrolled by ${day} and not cancelled by then.`,
    },
  ]
  return {
    live: true,
    label: 'vs same point last year',
    text: `Compared with ${B} as it stood on ${day}, the same registration day as today.`,
    notes,
    day,
  }
}

/** The one line shown instead of a comparison when last year's registration dates could not be read. */
export function retentionUnavailableText(
  priorResponse: Pick<RetentionMetrics, 'prior_basis' | 'prior_unavailable_reason'> | undefined,
  currentYear: number
): string | null {
  if (priorResponse?.prior_basis !== 'unavailable') return null
  // MG-8: the viewed season's own dates, where the original reason is the compare year's
  const season = samePointUnavailableLine(currentYear, priorResponse)
  if (season !== null) return season
  return `No comparison: ${currentYear - 1}'s registration dates couldn't be read.`
}

/** What every chart and table that compares with last year needs to say so. */
export interface RetentionCompareView {
  live: boolean
  /** The basis note's number: the change headers and the headline chip carry its mark. */
  noteN: number
  label: RetentionBasis['label']
  /** Last year's basis in words ("2025 at this registration day", "2025 final"): the tooltip's change. */
  priorLegend: string
  priorYear: number
  /** The season before last, when Kindred holds no campers of it: last year's rates then measure nothing. */
  emptyYear?: number
}

/** `prior` is last year's retention, whose base is the season before last. */
export function retentionCompareView(
  basis: RetentionBasis,
  year: number,
  prior?: Pick<RetentionMetrics, 'base_season_total'>
): RetentionCompareView {
  const priorYear = year - 1
  return {
    live: basis.live,
    noteN: basis.notes[0]?.n ?? 1,
    label: basis.label,
    priorLegend: basis.live ? `${priorYear} at this registration day` : `${priorYear} final`,
    priorYear,
    ...(prior?.base_season_total === 0 ? { emptyYear: priorYear - 1 } : {}),
  }
}

/**
 * Last year's overall rate, or null when nobody was there to follow (a session that first ran last year): the server
 * sends 0 for that, and a change from it would read as a gain of the whole rate.
 */
export function priorOverallRate(
  prior: Pick<RetentionMetrics, 'base_year_total' | 'overall_retention_rate'>
): number | null {
  return prior.base_year_total > 0 ? prior.overall_retention_rate : null
}

type PairKey = (bar: RetentionRateBarItem) => string

/**
 * Each bar with last year's rate for the same row; a row last year did not have gets null. Last
 * year's rows that share a key (one season can hold "Springfield" and "Springfield, CA") pool their
 * campers, so a 1-camper row never stands in for the 60-camper one.
 */
export function withPriorRates(
  bars: RetentionRateBarItem[],
  priorBars: RetentionRateBarItem[] | undefined,
  keyCurrent: PairKey = (b) => b.name,
  keyPrior: PairKey = keyCurrent
): Array<RetentionRateBarItem & { priorRate: number | null }> {
  const pooled = new Map<string, { rate: number; base: number; returned: number }>()
  for (const b of priorBars ?? []) {
    const key = keyPrior(b)
    const seen = pooled.get(key)
    if (!seen) {
      pooled.set(key, { rate: b.retentionRate, base: b.baseCount, returned: b.returnedCount })
      continue
    }
    const base = seen.base + b.baseCount
    const returned = seen.returned + b.returnedCount
    pooled.set(key, { rate: base > 0 ? returned / base : seen.rate, base, returned })
  }
  return bars.map((b) => ({ ...b, priorRate: pooled.get(keyCurrent(b))?.rate ?? null }))
}

/** A city label split into its folded name and its two-letter state ('' when it has none). */
function splitCity(name: string): { city: string; state: string } {
  const folded = name.trim().replace(/\s+/g, ' ')
  const m = /^(.*?)\s*,\s*([A-Za-z]{2})$/.exec(folded)
  return m
    ? { city: (m[1] ?? '').toLowerCase(), state: (m[2] ?? '').toUpperCase() }
    : { city: folded.toLowerCase(), state: '' }
}

/**
 * Each city bar with last year's rate for the same city. Cities pair on city plus state wherever
 * both years carry a state, so "Lafayette, CA" and "Lafayette, CO" never share a rate (#3286).
 * The state is dropped only when one side lacks it: CampMinder holds "Springfield" one year and
 * "Springfield, CA" the next. A stateless city borrows a stated one only when last year held a
 * single state of that name; with two it pairs with nothing rather than guess. Last year's rows that
 * qualify pool their campers, so a 1-camper row never stands in for the 60-camper one; a stateless
 * row pools into a stated city only when last year held at most one state of that name.
 */
export function withPriorCityRates<T extends RetentionRateBarItem>(
  bars: T[],
  priorBars: RetentionRateBarItem[] | undefined
): Array<T & { priorRate: number | null }> {
  const byCity = new Map<string, Map<string, RetentionRateBarItem[]>>()
  for (const b of priorBars ?? []) {
    const { city, state } = splitCity(b.name)
    const states = byCity.get(city) ?? new Map<string, RetentionRateBarItem[]>()
    states.set(state, [...(states.get(state) ?? []), b])
    byCity.set(city, states)
  }
  return bars.map((b) => {
    const { city, state } = splitCity(b.name)
    const states = byCity.get(city)
    if (!states) return { ...b, priorRate: null }
    const stated = [...states.keys()].filter((k) => k !== '')
    const onlyState = stated.length === 1 ? stated[0] : undefined
    const borrowed = state !== '' ? state : onlyState
    // A stateless row joins a stated city only when last year held at most one state of that name.
    const stateless = state === '' || stated.length <= 1 ? (states.get('') ?? []) : []
    const rows = [...stateless, ...(borrowed ? (states.get(borrowed) ?? []) : [])]
    const [first] = rows
    if (!first) return { ...b, priorRate: null }
    const base = rows.reduce((n, r) => n + r.baseCount, 0)
    const returned = rows.reduce((n, r) => n + r.returnedCount, 0)
    return {
      ...b,
      priorRate: rows.length === 1 || base === 0 ? first.retentionRate : returned / base,
    }
  })
}

/**
 * Session rows pair through the session lineage map (`sameSessionIn`, by the bar's `id`, its
 * cm_id): a kept id, or a lineage row linking a rename; never by name. `year` is the season this
 * year's bars belong to, `priorYear` last year's bars'. Last year's parts of one program share a
 * key, so `withPriorRates` pools them, unless several parts run this year and each has one
 * of its own last year: then they compare one by one, as Overview and Today have it
 * (`partThatTakes`). `ran` is each season's running sessions: this year's add the parts nobody is in yet, which have
 * no bar, and last year's leave out a cancelled part, which the map keeps. A list not given takes this year's parts
 * from the bars alone, and every part of last year as one that ran. A session the map does not hold, or a bar with no
 * id, gets a key of its own and pairs with nothing.
 */
export function sessionPairKeys(
  lineages: SessionLineageMap,
  year: number,
  priorYear: number,
  bars: readonly RetentionRateBarItem[],
  ran: {
    current?: ReadonlyArray<{ cm_id: number }> | undefined
    prior?: ReadonlyArray<{ cm_id: number }> | undefined
  } = {}
): { current: PairKey; prior: PairKey } {
  const partsOf = new Map<string, number[]>()
  const running = new Set([
    ...bars.flatMap(({ id }) => (id != null ? [Number(id)] : [])),
    ...(ran.current ?? []).map((s) => s.cm_id),
  ])
  for (const id of running) {
    const slot = slotAsked(lineages, year, id, priorYear)
    if (slot !== null) partsOf.set(slot, [...(partsOf.get(slot) ?? []), id])
  }
  const ranPrior = ran.prior && new Set(ran.prior.map((s) => s.cm_id))
  const oneByOne = new Set<number>()
  const partOfPrior = new Map<number, number | undefined>()
  for (const ids of partsOf.values()) {
    if (ids.length < 2) continue
    const taker = sameSessionIn(lineages, year, ids[0] ?? 0, priorYear)
      .filter((priorId) => !ranPrior || ranPrior.has(priorId))
      .map((priorId) => [priorId, ids[partThatTakes(ids, priorId)]] as const)
    if (!ids.every((id) => taker.some(([, part]) => part === id))) continue
    for (const id of ids) oneByOne.add(id)
    for (const [priorId, part] of taker) partOfPrior.set(priorId, part)
  }
  return {
    current: (b) =>
      (oneByOne.has(Number(b.id)) ? `part:${Number(b.id)}` : null) ??
      (b.id != null ? slotAsked(lineages, year, Number(b.id), priorYear) : null) ??
      `unpaired:current:${b.id ?? b.name}`,
    prior: (b) =>
      (partOfPrior.has(Number(b.id)) ? `part:${partOfPrior.get(Number(b.id))}` : null) ??
      (b.id != null ? slotOf(lineages, priorYear, Number(b.id)) : null) ??
      `unpaired:prior:${b.id ?? b.name}`,
  }
}

const firstSummerYear = (b: RetentionRateBarItem) => Number(b.id ?? b.name)
const FOLD = 'fold'

/**
 * First Summer Year pairs by summers in, not by the literal year (a judgement call the owner ruled,
 * "pr11 a"): this year's first-timers (id F) against last year's (F − 1). The "2017 or earlier"
 * bucket pairs with itself, so 2018 has no exact match. To pair by the literal year instead, make
 * `prior` the same as `current`.
 */
export const firstSummerPairKeys: { current: PairKey; prior: PairKey } = {
  current: (b) => {
    const y = firstSummerYear(b)
    return y <= FIRST_HISTORY_SUMMER ? FOLD : String(y)
  },
  prior: (b) => {
    const y = firstSummerYear(b)
    return y <= FIRST_HISTORY_SUMMER ? FOLD : String(y + 1)
  },
}

/** Last year's regions, from its whole city list (as the page builds this year's). */
export function regionPriorBars(
  priorByCity: RetentionByCity[] | undefined
): RetentionRateBarItem[] {
  return regionToBarData(aggregateCityRetentionByRegion(priorByCity ?? [])).map((b) => ({
    ...b,
    name: REGION_DISPLAY_NAMES[b.name] ?? b.name,
  }))
}

/** The tooltip's words for a row's change: "+6.1 pts vs 2025 at this registration day". */
export function describeRowChange(
  rate: number,
  priorRate: number | null | undefined,
  compare: RetentionCompareView
): string {
  const points = pointsBetween(rate, priorRate)
  if (points === null)
    return compare.emptyYear === undefined
      ? `${compare.priorYear} had no such row`
      : `Kindred has no ${compare.emptyYear} campers to compare with`
  return `${formatSignedPoints(points)} vs ${compare.priorLegend}`
}
