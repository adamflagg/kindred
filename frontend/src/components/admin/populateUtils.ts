/**
 * Pure utility functions for populate-from-previous-year feature.
 *
 * Handles session matching across years, date shifting, and
 * building a preview of what config records will be created.
 */

import { holdsSession, slotAsked, slotOf, type SessionLineageMap } from '../../utils/sessionLineage'

// ── Types ────────────────────────────────────────────────────────────

export interface SessionData {
  cm_id: number
  name: string
  session_type: string
  year: number
  /** An AG session's parent (a cm_id of the same year); absent on every other session. */
  parent_id?: number | null
}

export interface ConfigRecordLike {
  id: string
  category: string
  subcategory: string
  config_key: string
  value: unknown
}

export interface SessionMatch {
  currentSession: SessionData
  previousSession: SessionData | null
  /** 'alias': another session of its lineage, under a new id (the preview labels it "alias"). */
  matchType: 'cm_id' | 'alias' | 'unmatched'
}

export interface PreviewRegDateItem {
  key: string
  label: string
  previousValue: string
  newValue: string
  existingValue: string | null
}

export interface PreviewSessionItem {
  sessionName: string
  matchType: 'cm_id' | 'alias' | 'unmatched'
  previousSessionName: string | null
  /** What last year holds of this value, and so what is carried: the grades alone, the Max alone, or the goal alone. */
  previousValue: Record<string, unknown>
  newConfigKey: string
  existingValue: unknown | null
  existingRecordId: string | null
  /**
   * The whole value Apply writes, created or updated in place: last year's carried value, merged over the keys the
   * existing row already holds (a budget row keeps its old `session_fee` until the season carry drops it). Grades and
   * a Max share a row, so those are written through `figureWrites`.
   */
  writeValue: Record<string, unknown>
  /** This year's stored figure a Max or a goal is checked against: the goal for a Max, the Max for a goal. */
  against?: number | undefined
}

/** One session's prices as the season-facts read sends them (dollars; null is blank). */
export interface SessionPriceRow {
  cm_id: number
  price: number | null
  family_rate_standard: number | null
  family_rate_infant: number | null
}

export interface PreviewPriceItem {
  sessionName: string
  matchType: 'cm_id' | 'alias'
  previousSessionName: string | null
  /** Last year's prices for the matched session. */
  previous: Omit<SessionPriceRow, 'cm_id'>
  /** This year's session the prices go to (written through the prices endpoint, never a config row). */
  targetCmId: number
  /** True when this year's session, or the box it shares, already has a price: import never overwrites one. */
  existing: boolean
}

/** A session whose fee import leaves out, and why in staff's words. */
export interface PreviewSkippedPrice {
  sessionName: string
  reason: string
}

/** What the price half of the preview reads: both years' season facts, and whether this year's lock holds. */
export interface PricesInput {
  /** Matches over sessions of every type (prices live on every session). Default: the grade/budget matches. */
  matches?: SessionMatch[]
  previous: SessionPriceRow[]
  current: SessionPriceRow[]
  /** This year's sessions behind a fee box that shows a fee, their own or one they share: each is already set. */
  boxIsSet?: ReadonlySet<number>
  locked: boolean
}

export interface PreviewThreshold {
  previousValue: number
  newValue: number
  existingValue: number | null
}

export interface PreviewSummary {
  toCreate: number
  unmatchedSessionNames: string[]
}

export interface PopulatePreview {
  registrationDates: PreviewRegDateItem[]
  gradeItems: PreviewSessionItem[]
  /** Last year's typed Maxes. They sit in the grades' rows and are copied apart from them. */
  capItems: PreviewSessionItem[]
  budgetItems: PreviewSessionItem[]
  /** Last year's session prices to carry; empty when this year's prices are locked. */
  priceItems: PreviewPriceItem[]
  /**
   * Last year's fees import cannot carry, listed for staff: a Family Camp row holding only one of the fee and the
   * infant fee, and a fee with cents (the server refuses both, and a refused row would fail the whole import).
   */
  priceSkipped: PreviewSkippedPrice[]
  /** This year's Round 1 has posted, so its prices are refused: import carries none. */
  pricesLocked: boolean
  threshold?: PreviewThreshold | undefined
  summary: PreviewSummary
}

// ── Value emptiness check ────────────────────────────────────────────

/**
 * Returns true if a config value is effectively empty:
 * null, undefined, empty string, or an object where all properties are null/undefined.
 */
export function isEmptyValue(value: unknown): boolean {
  if (value === null || value === undefined || value === '') return true
  if (typeof value === 'object' && !Array.isArray(value)) {
    return Object.values(value as Record<string, unknown>).every(
      (v) => v === null || v === undefined
    )
  }
  return false
}

/** A budget value's goal, when it holds one. */
function goalOf(value: unknown): number | null {
  if (value === null || typeof value !== 'object') return null
  const goal = (value as Record<string, unknown>)['participant_goal']
  return typeof goal === 'number' ? goal : null
}

/** A stored value's keys, to merge a carried value over (none for a value that is not an object). */
function keysOf(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

/**
 * How a carried budget goal meets this year's row: a row counts as set only when it holds a goal. A row holding only
 * other keys (the old `session_fee`) takes the goal in place, keeping those keys, so Apply never adds a second row.
 */
function budgetTarget(
  existing: ConfigRecordLike | undefined,
  carried: { participant_goal: number }
): Pick<PreviewSessionItem, 'existingValue' | 'existingRecordId' | 'writeValue'> {
  if (existing !== undefined && goalOf(existing.value) !== null)
    return { existingValue: existing.value, existingRecordId: null, writeValue: carried }
  return {
    existingValue: null,
    existingRecordId: existing?.id ?? null,
    writeValue: { ...keysOf(existing?.value), ...carried },
  }
}

/** What one `session_availability` row holds: a new row leaves blank what is not copied into it. */
const NO_FIGURES = { min_grade: null, max_grade: null, capacity_override: null }
/** The two values in that row. A grade range is one value: half of one is never filled in from last year's. */
const GRADE_KEYS = ['min_grade', 'max_grade'] as const
const CAP_KEYS = ['capacity_override'] as const

/** Those keys of a stored row, or null when it holds none of them. */
function heldOf(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  const row = keysOf(value)
  const held = Object.fromEntries(keys.map((k) => [k, row[k] ?? null]))
  return isEmptyValue(held) ? null : held
}

/** A row's value as every page reads it: a Max of 0 is a blank, except an all-gender cabin's, which is no places. */
function withoutBlankMax(value: unknown, cabin: boolean): unknown {
  const row = keysOf(value)
  return row['capacity_override'] === 0 && !cabin ? { ...row, capacity_override: null } : value
}

/** How carried grades, or a carried Max, meet this year's row: set when it holds that value, whatever else it holds. */
function figureTarget(
  existing: ConfigRecordLike | undefined,
  carried: Record<string, unknown>
): Pick<PreviewSessionItem, 'existingValue' | 'existingRecordId' | 'writeValue'> {
  const held = heldOf(existing?.value, Object.keys(carried))
  return {
    existingValue: held,
    existingRecordId: held === null ? (existing?.id ?? null) : null,
    writeValue: { ...NO_FIGURES, ...keysOf(existing?.value), ...carried },
  }
}

export interface FigureWrite {
  configKey: string
  /** This year's row to update in place, or null to create one. */
  recordId: string | null
  value: Record<string, unknown>
  /** How many values the write carries: grades and a Max are one each. */
  values: number
}

/** The `session_availability` rows a copy of these groups writes: one write per row, whichever of its values it takes. */
export function figureWrites(
  preview: Pick<PopulatePreview, 'gradeItems' | 'capItems' | 'budgetItems'>,
  groups: ReadonlySet<string>
): FigureWrite[] {
  const { caps } = leftOutPairs(preview, groups)
  const writes = new Map<string, FigureWrite>()
  for (const item of [
    ...(groups.has('grades') ? preview.gradeItems : []),
    ...(groups.has('caps') ? preview.capItems.filter((i) => !caps.has(i)) : []),
  ]) {
    if (item.existingValue !== null) continue
    const row = writes.get(item.newConfigKey)
    writes.set(item.newConfigKey, {
      configKey: item.newConfigKey,
      recordId: item.existingRecordId,
      value: row === undefined ? item.writeValue : { ...row.value, ...item.previousValue },
      values: (row?.values ?? 0) + 1,
    })
  }
  return [...writes.values()]
}

const itemGoal = (item: PreviewSessionItem) => item.previousValue['participant_goal'] as number
const itemMax = (item: PreviewSessionItem) => item.previousValue['capacity_override'] as number

/**
 * The Maxes and goals a copy of these groups leaves out, each with this year's figure it breaks: a save refuses a Max
 * below its goal (#2942). A pair last year held that way copies its goal and leaves the Max.
 */
export function leftOutPairs(
  { capItems, budgetItems }: Pick<PopulatePreview, 'capItems' | 'budgetItems'>,
  groups: ReadonlySet<string>
): Record<'caps' | 'goals', Map<PreviewSessionItem, number>> {
  const goals = new Map(
    budgetItems.flatMap((i) =>
      i.existingValue === null && i.against !== undefined && itemGoal(i) > i.against
        ? [[i, i.against]]
        : []
    )
  )
  const copied = new Map(
    groups.has('goals')
      ? budgetItems
          .filter((i) => i.existingValue === null)
          .map((i) => [i.newConfigKey.replace(/^session_/, ''), itemGoal(i)])
      : []
  )
  const caps = new Map(
    capItems.flatMap((i) => {
      const goal = i.against ?? copied.get(i.newConfigKey)
      return i.existingValue === null && goal !== undefined && itemMax(i) < goal ? [[i, goal]] : []
    })
  )
  return { caps, goals }
}

const TEEN_KEY_PREFIX = 'type_'
/** "SCIT" from `type_scit`; the one goal of every Hebrew class is `type_hebrew`. */
const typeName = (configKey: string) => {
  const type = configKey.slice(TEEN_KEY_PREFIX.length)
  return type === 'hebrew' ? 'Hebrew' : type.toUpperCase()
}

/**
 * The goal alone: a budget row's old `session_fee` is a retired copy of the price (prices live on the sessions, and
 * import carries those instead), so it is never carried forward. A row with no goal carries nothing.
 */
function carriedBudgetValue(value: unknown): { participant_goal: number } | null {
  const goal = goalOf(value)
  return goal === null ? null : { participant_goal: goal }
}

const hasPrice = (r: Omit<SessionPriceRow, 'cm_id'> | undefined): boolean =>
  r !== undefined &&
  (r.price !== null || r.family_rate_standard !== null || r.family_rate_infant !== null)

/**
 * A price row as the target session's type takes it: Family Camp holds the two per-person rates and no price, every
 * other type holds a price and no rates. The server refuses the other shapes (a price on a family session, rates
 * anywhere else), so import never sends one.
 */
function shapedFor(
  sessionType: string,
  r: Omit<SessionPriceRow, 'cm_id'> | undefined
): Omit<SessionPriceRow, 'cm_id'> {
  if (sessionType === 'family')
    return {
      price: null,
      family_rate_standard: r?.family_rate_standard ?? null,
      family_rate_infant: r?.family_rate_infant ?? null,
    }
  return { price: r?.price ?? null, family_rate_standard: null, family_rate_infant: null }
}

/** Why a Family Camp row holding one rate alone cannot be carried; null for a whole (or rate-free) row. */
function halfFilledReason(r: Omit<SessionPriceRow, 'cm_id'>): string | null {
  if (r.family_rate_standard !== null && r.family_rate_infant === null)
    return 'last year had a fee but no infant fee; Family Camp needs both'
  if (r.family_rate_standard === null && r.family_rate_infant !== null)
    return 'last year had an infant fee but no fee; Family Camp needs both'
  return null
}

/** Why a fee with cents cannot be carried (the server takes whole dollars); null when every one is whole. */
function centsReason(r: Omit<SessionPriceRow, 'cm_id'>): string | null {
  const hasCents = (n: number | null) => n !== null && !Number.isInteger(n)
  const named = [
    ...(hasCents(r.price) || hasCents(r.family_rate_standard) ? ['fee'] : []),
    ...(hasCents(r.family_rate_infant) ? ['infant fee'] : []),
  ]
  return named.length === 0
    ? null
    : `last year's ${named.join(' and ')} had cents; fees are whole dollars`
}

// ── Registration date field labels ───────────────────────────────────

const REG_DATE_LABELS: Record<string, string> = {
  priority_reg_date: 'Priority Registration',
  early_reg_date: 'Early Registration',
  open_reg_date: 'Open Registration',
}

// ── matchSessions ────────────────────────────────────────────────────

/**
 * Match each current session with last year's through the session lineage map
 * (`sameSessionIn`; `docs/reference/session-lineages.md`). There is no name matching: a new id
 * with no lineage row is a new session, whatever it is called.
 *
 * When the map does not hold either session, the pair keeps the id rule: the same id and the same
 * type. That is AG and the other fold types, which are not lineages of their own (the read rule
 * folds them into their parent session) while Populate copies their own config by their own id;
 * and a retired session of last year's, which the map drops while Populate still copies from it.
 *
 * 1. A kept id the lineage allows ('cm_id'). 2. Any other session of its lineage (a renamed
 * session under a new id; 'alias'). 3. The rest are 'unmatched'. A previous session is used once;
 * results list the exact matches first, then the rest in order.
 *
 * Session fees ride on the same pairing, over sessions of every type. Either way an id CampMinder
 * reused for another kind of session pairs with nothing: a lineage inherits a kept id only at the
 * same type, and the id rule above asks for the same type (fees: scan decision 4 on #3549).
 */
export function matchSessions(
  currentSessions: SessionData[],
  previousSessions: SessionData[],
  lineages: SessionLineageMap
): SessionMatch[] {
  const used = new Set<SessionData>()
  // Last year's session is the lineage's prior position, matched by (year, cm_id): a session filed a season
  // late (`lineage_season`) is itself at the season asked, so its bare id must not pick last year's session.
  const priorSlot = (cur: SessionData): string | null => {
    const position = lineages.byRef.get(`${cur.year}:${cur.cm_id}`)?.position
    return position === undefined ? null : slotAsked(lineages, cur.year, cur.cm_id, position - 1)
  }
  const sameSession = (cur: SessionData, prev: SessionData): boolean => {
    if (
      holdsSession(lineages, cur.year, cur.cm_id) &&
      holdsSession(lineages, prev.year, prev.cm_id)
    ) {
      const asked = priorSlot(cur)
      return asked !== null && asked === slotOf(lineages, prev.year, prev.cm_id)
    }
    return prev.cm_id === cur.cm_id && prev.session_type === cur.session_type
  }
  const take = (cur: SessionData, also: (prev: SessionData) => boolean) => {
    const prev = previousSessions.find((p) => !used.has(p) && also(p) && sameSession(cur, p))
    if (prev) used.add(prev)
    return prev
  }

  const exact: SessionMatch[] = []
  const rest: SessionData[] = []
  for (const cur of currentSessions) {
    const prev = take(cur, (p) => p.cm_id === cur.cm_id)
    if (prev) exact.push({ currentSession: cur, previousSession: prev, matchType: 'cm_id' })
    else rest.push(cur)
  }

  const others: SessionMatch[] = rest.map((cur) => {
    const prev = take(cur, () => true)
    return prev
      ? { currentSession: cur, previousSession: prev, matchType: 'alias' }
      : { currentSession: cur, previousSession: null, matchType: 'unmatched' }
  })

  // An AG session no id twin paired takes last year's AG under its PARENT's match, the forecast's rule for a lone AG
  // row (`_resolve_ag_priors`, api/services/forecast_service.py): the parent pairs through the lineage map or its
  // kept id, and the AG is then last year's AG under that parent. The forecast sums several last-year AG cabins for a
  // lone row and hands the remainder to the first of several siblings; a pairing carries ONE row's grades and goals,
  // so where it would have to guess (more than one candidate, or more than one unpaired sibling) the AG stays
  // unmatched.
  const paired = [...exact, ...others]
  const parentPrev = new Map<number, SessionData>()
  for (const m of paired) {
    if (m.previousSession && m.currentSession.session_type !== 'ag') {
      parentPrev.set(m.currentSession.cm_id, m.previousSession)
    }
  }
  const lone = (m: SessionMatch) =>
    m.matchType === 'unmatched' &&
    m.currentSession.session_type === 'ag' &&
    typeof m.currentSession.parent_id === 'number'
  const unpairedPerParent = new Map<number, number>()
  for (const m of paired) {
    if (lone(m)) {
      const parent = m.currentSession.parent_id as number
      unpairedPerParent.set(parent, (unpairedPerParent.get(parent) ?? 0) + 1)
    }
  }
  return paired.map((m) => {
    if (!lone(m)) return m
    const parentId = m.currentSession.parent_id as number
    const prevParent = parentPrev.get(parentId)
    if (!prevParent || unpairedPerParent.get(parentId) !== 1) return m
    const candidates = previousSessions.filter(
      (p) => !used.has(p) && p.session_type === 'ag' && p.parent_id === prevParent.cm_id
    )
    const [only] = candidates
    if (candidates.length !== 1 || !only) return m
    used.add(only)
    return { currentSession: m.currentSession, previousSession: only, matchType: 'alias' }
  })
}

// ── shiftDateByOneYear ───────────────────────────────────────────────

/**
 * Shift an ISO date string forward by one year.
 * Handles leap year edge case (Feb 29 → Feb 28).
 */
export function shiftDateByOneYear(dateStr: string): string {
  if (!dateStr) return ''

  const date = new Date(dateStr + 'T00:00:00')
  const newYear = date.getFullYear() + 1
  const month = date.getMonth()
  const day = date.getDate()

  // Create new date — JS handles overflow (e.g., Feb 29 in non-leap year → Mar 1)
  const shifted = new Date(newYear, month, day)

  // If the month changed, we overflowed (leap year edge case) — use last day of original month
  if (shifted.getMonth() !== month) {
    const lastDay = new Date(newYear, month + 1, 0)
    return formatDate(lastDay)
  }

  return formatDate(shifted)
}

function formatDate(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

// ── buildPreview ─────────────────────────────────────────────────────

/**
 * Build a full preview of what will be populated.
 * Compares previous-year config against current-year config,
 * using session matches to map session-specific keys.
 */
export function buildPreview(
  matches: SessionMatch[],
  prevRegDates: ConfigRecordLike[],
  prevGradeConfig: ConfigRecordLike[],
  prevBudgetConfig: ConfigRecordLike[],
  curRegDates: ConfigRecordLike[],
  curGradeConfig: ConfigRecordLike[],
  curBudgetConfig: ConfigRecordLike[],
  _currentYear: number,
  prices?: PricesInput
): PopulatePreview {
  // Registration dates
  const registrationDates: PreviewRegDateItem[] = []
  for (const prev of prevRegDates) {
    // Only the registration-date keys carry over: the aid deadline is written through the API alone
    // (PocketBase refuses a staff create), and a refused create would abort the whole populate.
    if (!(prev.config_key in REG_DATE_LABELS)) continue
    const prevValue = prev.value as string
    if (!prevValue) continue // skip empty dates

    const newValue = shiftDateByOneYear(prevValue)
    const existing = curRegDates.find((c) => c.config_key === prev.config_key)

    registrationDates.push({
      key: prev.config_key,
      label: REG_DATE_LABELS[prev.config_key] ?? prev.config_key,
      previousValue: prevValue,
      newValue,
      existingValue: existing ? (existing.value as string) : null,
    })
  }

  // Grade config (per-session, matched)
  const gradeItems: PreviewSessionItem[] = []
  const capItems: PreviewSessionItem[] = []
  /** List what last year's row holds: its grades, its Max, both or neither. */
  const addFigures = (
    prevValue: unknown,
    cabin: boolean,
    target: Pick<
      PreviewSessionItem,
      'sessionName' | 'matchType' | 'previousSessionName' | 'newConfigKey'
    >
  ) => {
    const found = curGradeConfig.find((c) => c.config_key === target.newConfigKey)
    const existing = found && { ...found, value: withoutBlankMax(found.value, cabin) }
    for (const [items, keys] of [
      [gradeItems, GRADE_KEYS],
      [capItems, CAP_KEYS],
    ] as const) {
      const carried = heldOf(withoutBlankMax(prevValue, cabin), keys)
      if (carried !== null)
        items.push({
          ...target,
          previousValue: carried,
          ...figureTarget(existing, carried),
          against: figureNow(curBudgetConfig, goalKey(target.newConfigKey), 'participant_goal'),
        })
    }
  }
  let threshold: PreviewThreshold | undefined
  const goalKey = (key: string) => (key.startsWith(TEEN_KEY_PREFIX) ? key : `session_${key}`)
  /** One figure this year's row holds, or undefined. */
  const figureNow = (records: ConfigRecordLike[], key: string, figure: string, cabin = false) => {
    const stored = records.find((c) => c.config_key === key)?.value
    const value = keysOf(withoutBlankMax(stored, cabin))[figure]
    return typeof value === 'number' ? value : undefined
  }
  /** This year's Max, or undefined when it is blank. */
  const maxNow = (key: string, cabin: boolean) =>
    figureNow(curGradeConfig, key, 'capacity_override', cabin)

  for (const prev of prevGradeConfig) {
    // Handle threshold separately
    if (prev.config_key === 'limited_threshold') {
      const existingThreshold = curGradeConfig.find((c) => c.config_key === 'limited_threshold')
      threshold = {
        previousValue: prev.value as number,
        newValue: prev.value as number,
        existingValue: existingThreshold ? (existingThreshold.value as number) : null,
      }
      continue
    }

    // Find the match where the previous session's cm_id matches this config key
    const prevCmId = prev.config_key // grade config key = String(cm_id)
    const match = matches.find(
      (m) => m.previousSession && String(m.previousSession.cm_id) === prevCmId
    )

    if (!match?.previousSession) continue

    addFigures(prev.value, match.currentSession.session_type === 'ag', {
      sessionName: match.currentSession.name,
      matchType: match.matchType,
      previousSessionName: match.matchType === 'alias' ? match.previousSession.name : null,
      newConfigKey: String(match.currentSession.cm_id),
    })
  }

  // Teen grade ranges and caps (per session_type, keyed `type_<name>` like the teen goals below: no cm_id remap).
  for (const prev of prevGradeConfig) {
    if (!prev.config_key.startsWith(TEEN_KEY_PREFIX)) continue
    addFigures(prev.value, false, {
      sessionName: typeName(prev.config_key),
      matchType: 'cm_id',
      previousSessionName: null,
      newConfigKey: prev.config_key, // same key; the target year lives in subcategory
    })
  }

  // Budget config (per-session, matched)
  const budgetItems: PreviewSessionItem[] = []
  for (const prev of prevBudgetConfig) {
    // budget config key = `session_${cm_id}`
    const prevCmIdStr = prev.config_key.replace('session_', '')
    const match = matches.find(
      (m) => m.previousSession && String(m.previousSession.cm_id) === prevCmIdStr
    )

    if (!match?.previousSession) continue

    // Skip previous config with no goal to carry
    const carried = carriedBudgetValue(prev.value)
    if (carried === null) continue

    const newKey = `session_${match.currentSession.cm_id}`
    budgetItems.push({
      sessionName: match.currentSession.name,
      matchType: match.matchType,
      previousSessionName: match.matchType === 'alias' ? match.previousSession.name : null,
      previousValue: carried,
      newConfigKey: newKey,
      ...budgetTarget(
        curBudgetConfig.find((c) => c.config_key === newKey),
        carried
      ),
      against: maxNow(newKey.replace(/^session_/, ''), match.currentSession.session_type === 'ag'),
    })
  }

  // Teen and Hebrew budget config (per session_type, keyed `type_<name>` — no cm_id remap).
  for (const prev of prevBudgetConfig) {
    if (!prev.config_key.startsWith(TEEN_KEY_PREFIX)) continue
    const carried = carriedBudgetValue(prev.value)
    if (carried === null) continue

    const newKey = prev.config_key // same key; target year lives in subcategory
    budgetItems.push({
      sessionName: typeName(prev.config_key),
      matchType: 'cm_id',
      previousSessionName: null,
      previousValue: carried,
      newConfigKey: newKey,
      ...budgetTarget(
        curBudgetConfig.find((c) => c.config_key === newKey),
        carried
      ),
      against: maxNow(newKey, false),
    })
  }

  // Prices (per-session, matched like the rest; read from the season facts, not the budget config)
  const priceItems: PreviewPriceItem[] = []
  const priceSkipped: PreviewSkippedPrice[] = []
  const pricesLocked = prices?.locked ?? false
  if (prices !== undefined && !pricesLocked) {
    const prevByCmId = new Map(prices.previous.map((r) => [r.cm_id, r]))
    const curByCmId = new Map(prices.current.map((r) => [r.cm_id, r]))
    for (const m of prices.matches ?? matches) {
      if (!m.previousSession || m.matchType === 'unmatched') continue
      const targetType = m.currentSession.session_type
      const previous = shapedFor(targetType, prevByCmId.get(m.previousSession.cm_id))
      if (!hasPrice(previous)) continue
      const target = m.currentSession.cm_id
      const existing =
        hasPrice(shapedFor(targetType, curByCmId.get(target))) ||
        (prices.boxIsSet?.has(target) ?? false)
      // The server refuses a half-filled Family Camp row and a fee with cents, and one refused row fails the whole
      // import: leave it out and say so, and carry the rest. A fee already set this year is never sent, so cents in
      // last year's are nothing to act on.
      const refused = halfFilledReason(previous) ?? (existing ? null : centsReason(previous))
      if (refused !== null) {
        priceSkipped.push({ sessionName: m.currentSession.name, reason: refused })
        continue
      }
      priceItems.push({
        sessionName: m.currentSession.name,
        matchType: m.matchType,
        previousSessionName: m.matchType === 'alias' ? m.previousSession.name : null,
        previous,
        targetCmId: target,
        existing,
      })
    }
  }

  // Summary
  const allItems = [
    ...registrationDates.map((d) => ({ existing: d.existingValue })),
    ...gradeItems.map((g) => ({ existing: g.existingValue })),
    ...capItems.map((c) => ({ existing: c.existingValue })),
    ...budgetItems.map((b) => ({ existing: b.existingValue })),
    ...priceItems.map((p) => ({ existing: p.existing ? true : null })),
    ...(threshold ? [{ existing: threshold.existingValue }] : []),
  ]

  const toCreate = allItems.filter((i) => i.existing === null).length
  // The fees match over every type, so a Family Camp weekend with no last year is named beside a summer session.
  const unmatched = new Map(
    [...matches, ...(prices?.matches ?? [])]
      .filter((m) => m.matchType === 'unmatched')
      .map((m) => [m.currentSession.cm_id, m.currentSession.name])
  )
  const unmatchedSessionNames = [...unmatched.values()]

  return {
    registrationDates,
    gradeItems,
    capItems,
    budgetItems,
    priceItems,
    priceSkipped,
    pricesLocked,
    threshold,
    summary: { toCreate, unmatchedSessionNames },
  }
}
