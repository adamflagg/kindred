/**
 * Manage › Registration as data: which rows the card shows, what each box holds, and what a Save writes.
 *
 * Staff edits are an overlay (`SeasonEdits`) on the stored values, never a copy of them, so a background refetch or a
 * Copy from last year cannot wipe typing. A cell stays in the overlay once touched, even when it equals the stored
 * value again: that is what lets the fee fill leave a cleared box alone. Whether something changed is always asked of
 * the shown value against the stored one.
 */

import type { SeasonFacts, SessionPriceChange } from '../../../hooks/useSeasonFacts'
import { seasonNamer, type TypedSessionName } from '../../../utils/sessionName'
import { isTeenProgramType, type RegistrationSection } from '../../../utils/sessionTypePredicates'
import { getSessionLengthCategory } from '../../../utils/sessionUtils'
import { splitWeekendName } from '../../weekend/weekendNames'

export type FeeField = 'price' | 'family_rate_standard' | 'family_rate_infant'
export type FigureField = 'min_grade' | 'max_grade' | 'capacity_override' | 'participant_goal'
export type RowField = FeeField | FigureField
export type PhaseField = 'priority_reg_date' | 'early_reg_date' | 'open_reg_date'
export type SeasonField = PhaseField | 'aid_deadline' | 'limited_threshold'

export const FEE_FIELDS: readonly FeeField[] = [
  'price',
  'family_rate_standard',
  'family_rate_infant',
]
const GRADE_FIELDS = ['min_grade', 'max_grade', 'capacity_override'] as const
const ROW_FIELDS: readonly RowField[] = [...GRADE_FIELDS, 'participant_goal', ...FEE_FIELDS]

/** The three phase dates in screen order, with the words their config rows have always carried. */
export const PHASE_DATES: ReadonlyArray<{
  field: PhaseField
  label: string
  friendlyName: string
  description: string
}> = [
  {
    field: 'priority_reg_date',
    label: 'Priority',
    friendlyName: 'Priority Registration',
    description: 'When priority/alumni registration opens',
  },
  {
    field: 'early_reg_date',
    label: 'Early',
    friendlyName: 'Early Registration',
    description: 'When early registration opens',
  },
  {
    field: 'open_reg_date',
    label: 'Open',
    friendlyName: 'Open Registration',
    description: 'When open/general registration opens',
  },
]
const SEASON_FIELDS: readonly SeasonField[] = [
  ...PHASE_DATES.map((d) => d.field),
  'aid_deadline',
  'limited_threshold',
]

const DEFAULT_THRESHOLD = 80

/** A listed session: live, and not a holder (`useAdminSessions`). */
export interface SetupSession {
  cm_id: number
  name: string
  session_type: string
  section: RegistrationSection
  start_date: string
  end_date: string
  parent_id: number | null
}

export interface ConfigRow {
  id: string
  config_key: string
  value: unknown
}

export type SetupFacts = Pick<SeasonFacts, 'application_deadline' | 'locked' | 'prices'>
type FactsPrice = SetupFacts['prices'][number]

/** Why a row is read-only and never saved: the approved aid rules list it as not running. */
export type ReadOnlyReason = 'notRunning'

export interface SetupRow {
  /** `session_<cm_id>`, or `type_<session type>` for a row standing for every session of its type. */
  key: string
  /** It has a goal: Forecast lists it, under summer or among the weekend and Bay Area programs (kindred#3696). */
  takesGoal: boolean
  /** A row for a goal alone: a B*Mitzvah session, whose fee is on the row above, or every Hebrew class together. */
  goalOnly: 'bmitzvah' | 'hebrew' | null
  name: string
  /** This year's half of a weekend's name ("Memorial Day Weekend"), or ''. */
  yearName: string
  /** The name CampMinder holds, for a title. */
  fullName: string
  section: RegistrationSection
  stored: Record<RowField, number | null>
  /** The sessions this row's fee is written to. */
  priceCmIds: number[]
  /** What each of `priceCmIds` holds today, in the same order. */
  memberPrices: Array<number | null>
  /**
   * Sessions marked cancelled that share this row's fee. Save writes it to them too, so that one whose mark comes off
   * does not bring an old fee back. The card says nothing of them.
   */
  cancelledCmIds: number[]
  /** How many sessions the row stands for. */
  sessions: number
  /** The sessions behind one box hold different fees: it shows the first, and a save writes it to all. */
  feesDiffer: boolean
  readOnly: ReadOnlyReason | null
  /** Round 1 has posted and the row already holds a fee. */
  feesLocked: boolean
  /**
   * An AG session's fee is its parent's (owner, 2026-12-18): shown, never written. `rowKey` is the parent's row, null
   * when the AG session has none.
   */
  feeFrom: { rowKey: string | null; name: string | null } | null
  /** Rows of one section and one length share this and fill each other's blank fees; null never fills. */
  length: string | null
  /** An Adult Reg pays this weekend's fee, by the server's rule, and so has no row of its own. */
  hasAdultReg: boolean
  /** An Adult Reg that matches no weekend keeps its own fee and its own box. */
  noWeekend: boolean
}

export interface ShownRow extends SetupRow {
  values: Record<RowField, number | null>
  /** Fee boxes the length fill put a value in, and the name of the row it came from. */
  filledFrom: Partial<Record<FeeField, string>>
  /** What stops a Save, in staff's words (the server refuses the same cases). */
  problem: string | null
}

export interface EditCell {
  value: number | string | null
  /** The row whose typed fee filled this box. */
  filledFrom?: string
  /** A blank fee staff blanked again: no fill touches it, and a fee stored later (a Copy, another person) shows. */
  keptBlank?: boolean
}
/** Keyed `<row key>.<field>`, or by the season field. */
export type SeasonEdits = Readonly<Record<string, EditCell>>

/** The season line as stored. `locked`: Round 1 has posted, so the aid deadline no longer changes. */
export interface StoredSeason {
  records: readonly ConfigRow[]
  deadline: string | null
  locked?: boolean
}

export const cellKey = (rowKey: string, field: RowField) => `${rowKey}.${field}`

const isFeeField = (field: RowField): field is FeeField =>
  (FEE_FIELDS as readonly string[]).includes(field)

/** Summer (main, embedded, AG), quest and teen rows carry grades and a Max as well as a goal and a fee. */
const hasGrades = (section: RegistrationSection) =>
  section === 'summer' || section === 'quest' || section === 'teen'

const holdsAFee = (p: FactsPrice | undefined) =>
  p !== undefined && FEE_FIELDS.some((f) => p[f] !== null)

export const isWholeFee = (value: number | string | null): value is number =>
  typeof value === 'number' && value > 0 && Number.isInteger(value)

// ---------------------------------------------------------------------------
// Rows
// ---------------------------------------------------------------------------

/**
 * Each Adult Reg whose fee is its Family Camp weekend's, and that weekend. The server pairs them (`inherits_from`); its
 * own link to a listed weekend stands in only until the fees read lists the session. Any other keeps its own fee.
 */
export function adultRegWeekends(
  sessions: ReadonlyArray<{ cm_id: number; session_type: string; parent_id?: number | null }>,
  prices: ReadonlyMap<number, Pick<FactsPrice, 'inherits_from'>>
): Map<number, number> {
  const listed = new Set(sessions.filter((s) => s.session_type === 'family').map((s) => s.cm_id))
  const pairs = new Map<number, number>()
  for (const s of sessions) {
    if (s.session_type !== 'family_adult') continue
    const p = prices.get(s.cm_id)
    const own = s.parent_id != null && listed.has(s.parent_id) ? s.parent_id : null
    const weekend = p === undefined ? own : p.inherits_from
    if (weekend != null) pairs.set(s.cm_id, weekend)
  }
  return pairs
}

/** Weekend programs, each with a goal beside its fee. The Bay Area ones have theirs on rows of their own (`goalRow`). */
const WEEKEND_SECTIONS: readonly RegistrationSection[] = ['family', 'adult']

/** One row stands for all of these: in-window SCIT, in-window TLI, and every B*Mitzvah session. */
const TYPE_ROW_NAMES: Record<string, string> = { scit: 'SCIT', tli: 'TLI', bmitzvah: 'B*Mitzvah' }
const isCollapsed = (s: SetupSession) =>
  s.session_type === 'bmitzvah' || (s.section === 'teen' && isTeenProgramType(s.session_type))

/**
 * The name staff know each of a season's sessions by here, and this year's half of a weekend's name (""). Two weekends
 * that would print the same print in full, which holds that half already.
 */
export function setupNames(
  season: readonly TypedSessionName[],
  year: number
): (s: TypedSessionName) => { name: string; yearName: string } {
  const nameOf = seasonNamer(season, 'short', year)
  return (s) => {
    switch (s.session_type) {
      case 'main':
      case 'embedded':
      case 'ag':
      case 'quest':
      case 'bmitzvah':
        return { name: nameOf(s), yearName: '' }
      case 'family':
      case 'adult': {
        const name = nameOf(s)
        return { name, yearName: name === s.name ? '' : splitWeekendName(s.name).qualifier }
      }
      default:
        return { name: s.name, yearName: '' }
    }
  }
}

/**
 * The rows that share a fee by length of stay. Owner, 2026-12-21: "fees by length yes but only within the same type"
 * — so camp by its week categories, quests by theirs, and Family Camp by nights. Nothing else fills.
 */
function lengthOf(s: SetupSession): string | null {
  const start = s.start_date.slice(0, 10)
  const end = s.end_date.slice(0, 10)
  if (s.session_type === 'main' || s.session_type === 'embedded' || s.session_type === 'quest') {
    const category = getSessionLengthCategory(start, end)
    return category === 'unknown' ? null : `${s.section} ${category}`
  }
  if (s.session_type === 'family') {
    const nights = Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000)
    return Number.isNaN(nights) ? null : `${s.section} ${String(nights)} nights`
  }
  return null
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : {}
const figure = (record: ConfigRow | undefined, key: string): number | null => {
  const value = asRecord(record?.value)[key]
  return typeof value === 'number' ? value : null
}

/** The config key a row's grades and Max live under: the bare CampMinder id, or `type_<session type>`. */
const gradeKey = (rowKey: string) => rowKey.replace(/^session_/, '')

export function buildRows(
  sessions: readonly SetupSession[],
  gradeRecords: readonly ConfigRow[],
  budgetRecords: readonly ConfigRow[],
  facts: SetupFacts,
  year: number,
  /** The season's sessions marked cancelled: none has a row. */
  cancelled: readonly SetupSession[] = []
): SetupRow[] {
  const prices = new Map(facts.prices.map((p) => [p.cm_id, p]))
  const readOnlyOf = (cmId: number): ReadOnlyReason | null =>
    prices.get(cmId)?.not_running ? 'notRunning' : null
  const figures = (key: string) => {
    const grades = gradeRecords.find((r) => r.config_key === gradeKey(key))
    return {
      min_grade: figure(grades, 'min_grade'),
      max_grade: figure(grades, 'max_grade'),
      capacity_override: figure(grades, 'capacity_override'),
      participant_goal: figure(
        budgetRecords.find((r) => r.config_key === key),
        'participant_goal'
      ),
    }
  }
  const adultRegs = adultRegWeekends(sessions, prices)
  const withAdultReg = new Set(adultRegs.values())
  const NO_FEES = { price: null, family_rate_standard: null, family_rate_infant: null }

  /** CIT and SIT share one price, and so do all the B*Mitzvah sessions (owner rulings): one box, written to them all. */
  const typeRow = (s: SetupSession): SetupRow => {
    const all = sessions.filter((x) => x.session_type === s.session_type && isCollapsed(x))
    const ids = all.map((x) => x.cm_id)
    // A read-only member is never written; the row is read-only only when all are.
    const writable = ids.filter((id) => readOnlyOf(id) === null)
    const members = writable.length > 0 ? writable : ids
    const memberPrices = members.map((id) => prices.get(id)?.price ?? null)
    // The first fee found, so a fee that exists shows even when the first session has none; Save then gives it to the
    // sessions without one (Adam, 2026-12-23; in a locked season, owner, scan decision 3 on #3549).
    const price = memberPrices.find((p) => p !== null) ?? null
    // Left out: one that does not run, as on the card, and one whose set fee is locked (the server would refuse the
    // whole save over it).
    const takesTheFee = (id: number) =>
      readOnlyOf(id) === null && !(facts.locked && holdsAFee(prices.get(id)))
    const cancelledCmIds = cancelled
      .filter((x) => x.session_type === s.session_type && isCollapsed(x))
      .map((x) => x.cm_id)
      .filter(takesTheFee)
    const key = `type_${s.session_type}`
    const name = TYPE_ROW_NAMES[s.session_type] ?? s.session_type.toUpperCase()
    return {
      key,
      takesGoal: hasGrades(s.section),
      goalOnly: null,
      name,
      yearName: '',
      fullName: all.map((x) => x.name).join(', '),
      section: s.section,
      stored: { ...figures(key), ...NO_FEES, price },
      priceCmIds: members,
      memberPrices,
      cancelledCmIds,
      sessions: all.length,
      feesDiffer: memberPrices.some((p) => p !== price),
      readOnly: writable.length > 0 ? null : readOnlyOf(s.cm_id),
      feesLocked: facts.locked && memberPrices.some((p) => p !== null),
      feeFrom: null,
      length: null,
      hasAdultReg: false,
      noWeekend: false,
    }
  }

  const nameOf = setupNames(sessions, year)
  const sessionRow = (s: SetupSession): SetupRow => {
    const own = prices.get(s.cm_id)
    // Family Camp holds the two per-person rates and no price; every other section holds a price and no rates (the
    // server refuses the other shapes).
    const isFamily = s.section === 'family'
    const fees = isFamily
      ? {
          price: null,
          family_rate_standard: own?.family_rate_standard ?? null,
          family_rate_infant: own?.family_rate_infant ?? null,
        }
      : { ...NO_FEES, price: own?.price ?? null }
    // The server names an AG session's parent (`inherits_from`); the session's own link stands in until it does.
    const parentId = s.session_type === 'ag' ? (own?.inherits_from ?? s.parent_id) : null
    const parent = parentId === null ? undefined : sessions.find((x) => x.cm_id === parentId)
    const key = `session_${String(s.cm_id)}`
    return {
      key,
      takesGoal: hasGrades(s.section) || WEEKEND_SECTIONS.includes(s.section),
      goalOnly: null,
      ...nameOf(s),
      fullName: s.name,
      section: s.section,
      stored: { ...figures(key), ...fees },
      priceCmIds: [s.cm_id],
      memberPrices: [fees.price],
      cancelledCmIds: [],
      sessions: 1,
      feesDiffer: false,
      readOnly: readOnlyOf(s.cm_id),
      feesLocked: facts.locked && holdsAFee(own),
      feeFrom:
        s.session_type === 'ag'
          ? {
              rowKey: parentId === null ? null : `session_${String(parentId)}`,
              name: parent === undefined ? null : nameOf(parent).name,
            }
          : null,
      length: lengthOf(s),
      hasAdultReg: withAdultReg.has(s.cm_id),
      noWeekend: s.session_type === 'family_adult',
    }
  }

  /** A goal and no fee: every B*Mitzvah session shares one fee, and Forecast lists each; it lists Hebrew once. */
  const goalRow = (
    kind: 'bmitzvah' | 'hebrew',
    key: string,
    name: string,
    all: readonly SetupSession[]
  ): SetupRow => {
    const off = all.map((s) => readOnlyOf(s.cm_id))
    return {
      key,
      takesGoal: true,
      goalOnly: kind,
      name,
      yearName: '',
      fullName: all.map((s) => s.name).join(', '),
      section: 'downTheMountain',
      stored: { ...figures(key), ...NO_FEES },
      priceCmIds: [],
      memberPrices: [],
      cancelledCmIds: [],
      sessions: all.length,
      feesDiffer: false,
      readOnly: off.includes(null) ? null : (off[0] ?? null),
      feesLocked: false,
      feeFrom: null,
      length: null,
      hasAdultReg: false,
      noWeekend: false,
    }
  }
  const ofType = (type: string) => sessions.filter((s) => s.session_type === type)

  const seen = new Set<string>()
  const rows: SetupRow[] = []
  for (const s of sessions) {
    if (adultRegs.has(s.cm_id)) continue
    if (!isCollapsed(s)) {
      rows.push(sessionRow(s))
      continue
    }
    if (seen.has(s.session_type)) continue
    seen.add(s.session_type)
    rows.push(typeRow(s))
  }
  rows.push(
    ...ofType('bmitzvah')
      .map((s) => goalRow('bmitzvah', `session_${String(s.cm_id)}`, nameOf(s).name, [s]))
      .sort((a, b) => a.name.localeCompare(b.name))
  )
  const classes = ofType('hebrew')
  if (classes.length > 0) rows.push(goalRow('hebrew', 'type_hebrew', 'Hebrew', classes))
  return rows
}

// ---------------------------------------------------------------------------
// Edits
// ---------------------------------------------------------------------------

/** An all-gender cabin's session: its fee is its parent's, and its Max and goal are added to its parent's. */
export const isCabin = (row: Pick<SetupRow, 'feeFrom'>) => row.feeFrom !== null

/**
 * A read-only row takes nothing, except that a not-running cabin takes its Max and goal: with no Max it keeps its whole
 * session's "not set", and a 0 says it has no places (owner, 2026-12-26). The goal comes with it, because a Max can't be
 * below one typed before the cabin stopped running.
 */
export const takesField = (row: Pick<SetupRow, 'readOnly' | 'feeFrom'>, field: RowField): boolean =>
  row.readOnly === null ||
  (isCabin(row) && (field === 'capacity_override' || field === 'participant_goal'))

const takesAFee = (row: SetupRow) =>
  row.readOnly === null && !row.feesLocked && row.feeFrom === null

/**
 * Set one box. A fee typed on a row with a length also fills the blank boxes of the same section and length, and
 * changes the ones that still hold this row's own fill. Every other box is left alone: a stored fee, one staff typed in
 * or cleared, and one another row filled. So the row typed in first leads until a Save or Cancel, and a filled box typed
 * over leaves the group (Adam, 2026-12-23). Clearing a fee (or typing one that can't be saved) takes back only what it
 * filled.
 */
export function applyEdit(
  rows: readonly SetupRow[],
  edits: SeasonEdits,
  rowKey: string,
  field: RowField,
  value: number | null
): SeasonEdits {
  const fee = isFeeField(field)
  // A fee of 0 is no fee (blank = 0 ruling): it reads as blank, as the server stores it. A goal of 0 is a goal.
  const typed = fee && value === 0 ? null : value
  const source = rows.find((r) => r.key === rowKey)
  const next: Record<string, EditCell> = { ...edits, [cellKey(rowKey, field)]: { value: typed } }
  // Back to what is stored is no edit: left in place, it would hide, and undo, a value stored later.
  if (source?.stored[field] === typed) {
    if (fee && typed === null) next[cellKey(rowKey, field)] = { value: null, keptBlank: true }
    else Reflect.deleteProperty(next, cellKey(rowKey, field))
  }
  if (!fee || source === undefined || source.length === null || !takesAFee(source)) return next

  // A weekend takes both rates or neither, so a fee typed beside a rate already there brings that rate with it.
  const fees = FEE_FIELDS.map((f) => {
    const cell = next[cellKey(rowKey, f)]
    return { field: f, value: cell === undefined ? source.stored[f] : cell.value }
  }).filter((f): f is { field: FeeField; value: number } => isWholeFee(f.value))

  for (const row of rows) {
    if (row.key === rowKey || row.length !== source.length || !takesAFee(row)) continue
    const mayFill = (f: FeeField) => {
      const cell = edits[cellKey(row.key, f)]
      return row.stored[f] === null && (cell === undefined || cell.filledFrom === rowKey)
    }
    if (isWholeFee(typed)) {
      for (const f of fees.filter((x) => mayFill(x.field)))
        next[cellKey(row.key, f.field)] = { value: f.value, filledFrom: rowKey }
    } else if (edits[cellKey(row.key, field)]?.filledFrom === rowKey) {
      Reflect.deleteProperty(next, cellKey(row.key, field))
    }
  }
  return next
}

export const setSeasonValue = (
  edits: SeasonEdits,
  field: SeasonField,
  value: number | string | null,
  stored: StoredSeason
): SeasonEdits =>
  value === storedSeasonValue(field, stored)
    ? Object.fromEntries(Object.entries(edits).filter(([key]) => key !== field))
    : { ...edits, [field]: { value } }

/** Forget the cells named, except any changed since `saved` was taken: typing during a save survives it. */
export function dropCells(
  current: SeasonEdits,
  saved: SeasonEdits,
  keys: readonly string[]
): SeasonEdits {
  const dropped = new Set(keys.filter((k) => current[k] === saved[k]))
  return Object.fromEntries(Object.entries(current).filter(([k]) => !dropped.has(k)))
}

// ---------------------------------------------------------------------------
// The season line
// ---------------------------------------------------------------------------

function storedSeasonValue(field: SeasonField, stored: StoredSeason): number | string {
  if (field === 'aid_deadline') return stored.deadline ?? ''
  const value = stored.records.find((r) => r.config_key === field)?.value
  if (field === 'limited_threshold') return typeof value === 'number' ? value : DEFAULT_THRESHOLD
  return typeof value === 'string' ? value : ''
}

const editable = (field: SeasonField, stored: StoredSeason) =>
  !(field === 'aid_deadline' && stored.locked === true)

/** What a season box shows. An emptied box is '' or null while staff are in it. */
export function seasonValue(
  field: SeasonField,
  edits: SeasonEdits,
  stored: StoredSeason
): number | string | null {
  const cell = edits[field]
  return cell !== undefined && editable(field, stored)
    ? cell.value
    : storedSeasonValue(field, stored)
}

/** An emptied date or threshold is never a change: there is no Clear, and a half-typed date reads as empty. */
function seasonChanged(field: SeasonField, edits: SeasonEdits, stored: StoredSeason): boolean {
  const value = seasonValue(field, edits, stored)
  return value !== null && value !== '' && value !== storedSeasonValue(field, stored)
}

// ---------------------------------------------------------------------------
// What the card shows
// ---------------------------------------------------------------------------

const changedFee = (row: Pick<ShownRow, 'values' | 'stored'>) =>
  FEE_FIELDS.some((f) => row.values[f] !== row.stored[f])

function feeProblem(row: Pick<ShownRow, 'values' | 'stored'>): string | null {
  if (!changedFee(row)) return null
  const fees = FEE_FIELDS.map((f) => row.values[f]).filter((v) => v !== null)
  if (fees.some((v) => v <= 0)) return 'A fee must be more than 0'
  // Owner, round 5: "everything is whole dollars, including session fees".
  if (fees.some((v) => !Number.isInteger(v))) return 'A fee is whole dollars'
  if ((row.values.family_rate_standard === null) !== (row.values.family_rate_infant === null))
    return 'Family Camp needs a fee and an infant fee, or neither'
  return null
}

/**
 * A lowest grade above the highest: refused when either was just picked. A pair already wrong stops no other save, and
 * either may be blank. `season_grade_guard.go` refuses the same writes.
 */
function gradeProblem({ values, stored }: Pick<ShownRow, 'values' | 'stored'>): string | null {
  const { min_grade: lowest, max_grade: highest } = values
  if (lowest === stored.min_grade && highest === stored.max_grade) return null
  return lowest !== null && highest !== null && lowest > highest
    ? "The lowest grade can't be above the highest"
    : null
}

/**
 * A Max below the goal (owner, 2026-12-23): refused when either was just typed. A pair already wrong stops no other
 * save, and a blank Max is always fine. A 0 reads as blank, except a cabin's, which is no places.
 * `session_max_guard.go` refuses the same writes.
 */
function maxProblem(row: Pick<ShownRow, 'values' | 'stored' | 'feeFrom'>): string | null {
  const { capacity_override: max, participant_goal: goal } = row.values
  const typed = max !== row.stored.capacity_override || goal !== row.stored.participant_goal
  if (!typed || max === null || goal === null || (max === 0 && !isCabin(row))) return null
  return max < goal ? "Max can't be below the goal" : null
}

/** The rows with the edits laid over them. An edit on a row no longer running, or a fee since locked, is ignored. */
export function shownRows(rows: readonly SetupRow[], edits: SeasonEdits): ShownRow[] {
  const byKey = new Map(rows.map((r) => [r.key, r]))
  const own = rows.map((row) => {
    const values = { ...row.stored }
    const filledFrom: Partial<Record<FeeField, string>> = {}
    for (const field of ROW_FIELDS) {
      const cell = edits[cellKey(row.key, field)]
      if (cell === undefined || !takesField(row, field)) continue
      if (isFeeField(field)) {
        if (!takesAFee(row)) continue
        // A stored fee that arrived under a filled or kept-blank box (a Copy, another person) wins.
        if (row.stored[field] !== null && (cell.filledFrom !== undefined || cell.keptBlank))
          continue
        if (cell.filledFrom !== undefined) {
          filledFrom[field] = byKey.get(cell.filledFrom)?.name ?? ''
        }
      }
      values[field] = typeof cell.value === 'number' ? cell.value : null
    }
    return { ...row, values, filledFrom }
  })
  const shown = new Map(own.map((r) => [r.key, r]))
  return own.map((row) => {
    // An AG row shows its parent's fee as it is typed.
    const parent = row.feeFrom?.rowKey == null ? undefined : shown.get(row.feeFrom.rowKey)
    return {
      ...row,
      values: parent === undefined ? row.values : { ...row.values, price: parent.values.price },
      problem:
        (row.feeFrom === null ? feeProblem(row) : null) ?? gradeProblem(row) ?? maxProblem(row),
    }
  })
}

const changedFields = (row: ShownRow, fields: readonly RowField[]) =>
  fields.filter((f) => row.values[f] !== row.stored[f] && !(isFeeField(f) && row.feeFrom !== null))

/** How many boxes differ from what is stored, filled ones included. */
export function changeCount(
  rows: readonly SetupRow[],
  edits: SeasonEdits,
  stored: StoredSeason
): number {
  const boxes = shownRows(rows, edits).reduce((n, r) => n + changedFields(r, ROW_FIELDS).length, 0)
  return boxes + SEASON_FIELDS.filter((f) => seasonChanged(f, edits, stored)).length
}

/** "Hebrew 1 · Family School": each program behind the fold once, without its day or place. */
export function foldNames(rows: readonly SetupRow[]): string {
  const programs = rows.map((r) => r.name.split(/\s[-–]\s|:/)[0]?.trim() ?? r.name)
  return [...new Set(programs)].join(' · ')
}

// ---------------------------------------------------------------------------
// What a Save writes
// ---------------------------------------------------------------------------

/**
 * The fees to write, one entry per session, for one PUT. Besides the edited rows it carries a repair that needs no
 * typing, because the card marks it: sessions behind one box that hold different fees. It never writes a blank over a
 * stored fee, nor a stored fee the server would refuse (one with cents), which would refuse the whole PUT over something
 * nobody typed.
 * A fee that is written goes to the cancelled sessions sharing it as well; they alone never make a Save.
 */
export function priceWrites(shown: readonly ShownRow[]): SessionPriceChange[] {
  return shown.flatMap((row) => {
    // An AG fee is its parent's: never written (the server refuses one).
    if (row.readOnly !== null || row.feeFrom !== null) return []
    const { price, family_rate_standard, family_rate_infant } = row.values
    const edited = changedFee(row)
    const members = row.priceCmIds.filter((_, i) => {
      if (edited) return true
      const held = row.memberPrices[i] ?? null
      // A locked season takes a first fee and no change to a set one.
      return (
        row.feesDiffer && isWholeFee(price) && held !== price && !(row.feesLocked && held !== null)
      )
    })
    const all = members.length > 0 ? [...members, ...row.cancelledCmIds] : []
    return all.map((cm_id) => ({ cm_id, price, family_rate_standard, family_rate_infant }))
  })
}

/** One config row to create (no id) or update, and the cells it saves. */
export interface ConfigWrite {
  id: string | undefined
  cells: string[]
  payload: Record<string, unknown>
}

export interface SetupWrites {
  prices: SessionPriceChange[]
  deadline: string | null
  dates: ConfigWrite[]
  /**
   * Goals that came down, written before the Maxes; `goals` go after. The server checks each write against the figure
   * it holds, so both of a pair moved together must be a good pair halfway too.
   */
  loweredGoals: ConfigWrite[]
  grades: ConfigWrite[]
  threshold: ConfigWrite[]
  goals: ConfigWrite[]
}

export function buildWrites({
  rows,
  edits,
  year,
  stored,
  gradeRecords,
  budgetRecords,
  thresholdId,
}: {
  rows: readonly SetupRow[]
  edits: SeasonEdits
  year: number
  stored: StoredSeason
  gradeRecords: readonly ConfigRow[]
  budgetRecords: readonly ConfigRow[]
  thresholdId: string | undefined
}): SetupWrites {
  const subcategory = String(year)
  const shown = shownRows(rows, edits)
  // A box that takes nothing shows its stored value, so it never changes.
  const gradeRows = shown.filter((r) => hasGrades(r.section))
  const goalRows = shown.filter((r) => r.takesGoal)
  const changed = (field: SeasonField) => seasonChanged(field, edits, stored)
  const lowered = ({ values, stored: held }: ShownRow) =>
    (values.participant_goal ?? 0) < (held.participant_goal ?? 0)
  const goalWrites = (rowsToWrite: readonly ShownRow[]): ConfigWrite[] =>
    rowsToWrite
      .filter((r) => changedFields(r, ['participant_goal']).length > 0)
      .map((r) => {
        const record = budgetRecords.find((b) => b.config_key === r.key)
        return {
          id: record?.id,
          cells: [cellKey(r.key, 'participant_goal')],
          payload: {
            category: 'budget',
            subcategory,
            config_key: r.key,
            // Merge, never replace: the row may still hold keys this screen does not edit (the old `session_fee`).
            value: { ...asRecord(record?.value), participant_goal: r.values.participant_goal },
          },
        }
      })

  return {
    prices: priceWrites(shown),
    deadline: changed('aid_deadline') ? String(seasonValue('aid_deadline', edits, stored)) : null,
    dates: PHASE_DATES.filter((d) => changed(d.field)).map((d) => ({
      id: stored.records.find((r) => r.config_key === d.field)?.id,
      cells: [d.field],
      payload: {
        category: 'registration',
        subcategory,
        config_key: d.field,
        value: seasonValue(d.field, edits, stored),
        metadata: {
          business_category: 'registration',
          component_type: 'date',
          friendly_name: d.friendlyName,
          source: 'default_config',
        },
        description: d.description,
      },
    })),
    loweredGoals: goalWrites(goalRows.filter(lowered)),
    grades: gradeRows
      .filter((r) => changedFields(r, GRADE_FIELDS).length > 0)
      .map((r) => ({
        id: gradeRecords.find((g) => g.config_key === gradeKey(r.key))?.id,
        cells: GRADE_FIELDS.map((f) => cellKey(r.key, f)),
        payload: {
          category: 'session_availability',
          subcategory,
          config_key: gradeKey(r.key),
          value: {
            min_grade: r.values.min_grade,
            max_grade: r.values.max_grade,
            capacity_override: r.values.capacity_override,
          },
        },
      })),
    threshold: changed('limited_threshold')
      ? [
          {
            id: thresholdId,
            cells: ['limited_threshold'],
            payload: {
              category: 'session_availability',
              subcategory,
              config_key: 'limited_threshold',
              value: seasonValue('limited_threshold', edits, stored),
            },
          },
        ]
      : [],
    goals: goalWrites(goalRows.filter((r) => !lowered(r))),
  }
}
