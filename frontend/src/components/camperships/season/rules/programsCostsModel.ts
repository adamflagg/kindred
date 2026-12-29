/**
 * Programs and costs (spec §4, §5): one card over the `programs` and `cost` sections, drawn by group (a budget pool,
 * named by its label; A3's `groups`). Pure: the card, its editor and its tests read the season through here. Programs
 * stay in the data (ground rule 1); a group is drawn from its sessions.
 */
import { sessionOrderIds, type SessionOrderInput } from '../../../../utils/sessionOrder'
import type { CatalogSession } from '../../../../hooks/camperships/useAidSessionCatalog'
import type { ApiAidGroup, ApiAidValidationIssue } from '../../../../types/api-types'
import { formatShortDate } from '../../../../kit/dates'
import { seasonNamer, sessionName } from '../../../../utils/sessionName'
import { splitWeekendName } from '../../../weekend/weekendNames'
import { boxText, type FieldSpec } from './sectionEdit'

export const NOT_OPEN = 'none'
/** A session no program claims yet: asked about, never drawn as Not open to aid (owner 2026-12-21, option A). */
export const UNFILED = 'unfiled'
export type SubSection = 'summer' | 'quest' | 'teen' | 'other'
/**
 * CampMinder session types → the card's sub-sections (§4.4). Vocabulary, never a session (ground rule 4). The words
 * are the family words every Camperships screen shares (server `FAMILY_WORDS`); teen-type sessions (Teen Winter
 * Retreat) sit with Teen Programs, not Quests (ux3 taxonomy).
 */
export const SUBSECTION_OF_TYPE: Readonly<Record<string, SubSection>> = {
  main: 'summer',
  embedded: 'summer',
  quest: 'quest',
  teen: 'teen',
  scit: 'teen',
  tli: 'teen',
}
export const SUBSECTION_LABELS: Readonly<Record<SubSection, string>> = {
  summer: 'At Camp',
  quest: 'Quests',
  teen: 'Teen Programs',
  other: 'Other',
}
const SUB_ORDER: readonly SubSection[] = ['summer', 'quest', 'teen', 'other']
export type PriceKind = 'catalog' | 'per_person' | 'typed'

export interface ProgramShape {
  label: string
  session_cm_ids?: number[]
  session_types?: string[]
  budget_pool?: string | null
  cost_source: PriceKind
  open_to_aid?: boolean
  equity_class?: string | null
  r1_table?: string | null
  table_from_equity_class?: boolean
}
export interface CostShape {
  tuition?: Record<string, string>
  family_rates?: Array<{ session_cm_id: number; standard: string; infant: string }>
  not_running_session_cm_ids?: number[]
  infant_age_cutoff_months?: number | null
  override_reasons?: string[]
}
export interface ProgramsCostsDoc {
  readonly programs: Record<string, ProgramShape>
  readonly cost: CostShape
  readonly pools: Record<string, { label: string }>
}
export interface CardRow {
  readonly session: CatalogSession
  /** The session's short name, or its full one where two of the season would print the same. */
  readonly shortName?: string
  /** The session's place in the Camperships order (Q8) among the season's sessions. */
  readonly rank: number
  readonly program: string | null
  readonly group: string
  readonly kind: PriceKind | null
  readonly sub: SubSection
  readonly tuition: string | null
  readonly standard: string | null
  readonly infant: string | null
  readonly notRunning: boolean
  readonly cancelledOnBoard: boolean
  readonly minimumOnly: boolean
  readonly tag: string | null
  /** The sessions sharing this row (SCIT, `shareRows`); undefined on a row of its own. */
  readonly also?: readonly CatalogSession[]
  /** A weekend's Adult Reg sessions: they draw no row, and their guests pay the weekend's own fee. */
  readonly adultRegs: readonly AdultReg[]
  /** An Adult Reg session that matches no weekend, so it keeps a row of its own. */
  readonly noWeekend: boolean
  /** An Adult Reg session the rules hold in another group than its weekend, or only one of the two off: its own row. */
  readonly apart: boolean
}
export interface AdultReg {
  readonly session: CatalogSession
  /** The fees Manage holds for it; none when its box is blank. */
  readonly fees: readonly string[]
}
export interface CardGroup {
  readonly pool: string
  readonly label: string
  readonly running: readonly CardRow[]
  readonly notRunning: readonly CardRow[]
  readonly agCount: number
  readonly subLabels: boolean
}
export interface CardView {
  readonly groups: readonly CardGroup[]
  readonly notOpen: readonly CardRow[]
  readonly unfiled: readonly CardRow[]
}

/** Every row of the card but the groups' own, in the session order. */
const outsideGroups = (view: CardView): CardRow[] =>
  [...view.notOpen, ...view.unfiled].sort(bySessionOrder)
/** Every row of the card, the groups first. */
export const rowsOf = (view: CardView): CardRow[] => [
  ...view.groups.flatMap((g) => [...g.running, ...g.notRunning]),
  ...outsideGroups(view),
]

const record = (v: unknown): Record<string, unknown> =>
  v !== null && typeof v === 'object' ? (v as Record<string, unknown>) : {}

/** The two sections and the pools' labels as the card reads them (decimals stay strings, as stored). */
export function docOf(document: {
  programs: unknown
  cost: unknown
  budget: unknown
}): ProgramsCostsDoc {
  return {
    programs: structuredClone(record(document.programs)) as Record<string, ProgramShape>,
    cost: structuredClone(record(document.cost)),
    pools: structuredClone(record(record(document.budget)['pools'])) as Record<
      string,
      { label: string }
    >,
  }
}

/** One session's price row on the season record, as `GET /api/season-facts/{year}` lists it (blank = null). */
export interface SeasonPrice {
  readonly cm_id: number
  readonly price: number | null
  readonly family_rate_standard: number | null
  readonly family_rate_infant: number | null
}

/**
 * The document as Camperships prices it: tuition and family rates replaced wholesale by the season record's (#3048).
 * The server does the same (B4), so a document's own stored prices are inert and never show. A Family Camp rate
 * needs both halves; a lone one reads as no rate. The input is not changed.
 */
export function withSeasonPrices(
  doc: ProgramsCostsDoc,
  prices: readonly SeasonPrice[]
): ProgramsCostsDoc {
  const tuition: Record<string, string> = {}
  const rates: Array<{ session_cm_id: number; standard: string; infant: string }> = []
  for (const p of prices) {
    if (p.price !== null) tuition[String(p.cm_id)] = String(p.price)
    if (p.family_rate_standard !== null && p.family_rate_infant !== null)
      rates.push({
        session_cm_id: p.cm_id,
        standard: String(p.family_rate_standard),
        infant: String(p.family_rate_infant),
      })
  }
  return { ...doc, cost: { ...doc.cost, tuition, family_rates: rates } }
}

/** The server's PARENT_PROGRAM_TYPES (lookup.py): unclaimed, these take their parent session's program. */
const PARENT_PROGRAM_TYPES: ReadonlySet<string> = new Set(['ag', 'family_adult'])

/** The server's `resolve_program` (lookup.py): an explicit id, then a type; then, for an AG or Adult Reg session no
 *  program claims, its parent's program (review M7). The card draws both on their parent's row either way. */
export function resolveProgram(
  doc: ProgramsCostsDoc,
  cmId: number,
  type: string,
  parent?: { readonly cmId: number; readonly type: string }
): string | null {
  const entries = Object.entries(doc.programs)
  const own =
    entries.find(([, p]) => (p.session_cm_ids ?? []).map(Number).includes(cmId))?.[0] ??
    entries.find(([, p]) => (p.session_types ?? []).includes(type))?.[0] ??
    null
  if (own !== null || !PARENT_PROGRAM_TYPES.has(type) || parent === undefined || parent.cmId <= 0)
    return own
  return resolveProgram(doc, parent.cmId, parent.type)
}

export const orderInput = (s: CatalogSession): SessionOrderInput => ({
  cm_id: s.cmId,
  name: s.name,
  session_type: s.type,
  start_date: s.startDate,
  end_date: s.endDate,
  parent_cm_id: s.parentId,
})

export function isAgChild(
  session: CatalogSession,
  byId: ReadonlyMap<number, CatalogSession>
): boolean {
  return session.type === 'ag' && session.parentId > 0 && byId.has(session.parentId)
}

/** An Adult Reg session whose weekend (`parent_id`, paired by the sync) is a live session: it rides on that row. */
function isPairedAdultReg(
  session: CatalogSession,
  byId: ReadonlyMap<number, CatalogSession>
): boolean {
  const weekend = session.parentId > 0 ? byId.get(session.parentId) : undefined
  return session.type === 'family_adult' && weekend !== undefined && weekend.retired !== true
}

const priceOf = (doc: ProgramsCostsDoc, cmId: number) => {
  const rate = (doc.cost.family_rates ?? []).find((r) => Number(r.session_cm_id) === cmId)
  return {
    tuition: doc.cost.tuition?.[String(cmId)] ?? null,
    standard: rate?.standard ?? null,
    infant: rate?.infant ?? null,
  }
}

/** The mock's rule: no tag that says "Summer", the group's name, or part of the session's own name. */
function tagOf(label: string, groupLabel: string, name: string): string | null {
  const l = label.toLowerCase()
  if (l === 'summer' || l === groupLabel.toLowerCase() || name.toLowerCase().includes(l))
    return null
  return label
}

/** Rows by their place in the Camperships session order (owner Q8; the rule itself lives in utils/sessionOrder.ts). */
export const bySessionOrder = (a: CardRow, b: CardRow) => a.rank - b.rank

export function cardView(
  doc: ProgramsCostsDoc,
  groups: readonly ApiAidGroup[],
  sessions: readonly CatalogSession[],
  cancelled: ReadonlySet<number>
): CardView {
  const byId = new Map(sessions.map((s) => [s.cmId, s] as const))
  const rankOf = new Map(
    sessionOrderIds(sessions.map(orderInput)).map((id, place) => [id, place] as const)
  )
  const pools = new Set(groups.map((g) => g.pool))
  const notRunningIds = new Set((doc.cost.not_running_session_cm_ids ?? []).map(Number))
  // A session CampMinder no longer returns is not laid out (PERSON-RETIRE, OD-08 "the mix": hidden where finance
  // chooses a group and price); what the rules say about it stays in the document. `byId` keeps it, so the AG
  // session of a retired parent is still known as an AG child, and is left out with its parent.
  const offered = sessions.filter((s) => s.retired !== true)
  const programOf = (session: CatalogSession) => {
    const key = resolveProgram(doc, session.cmId, session.type, {
      cmId: session.parentId,
      type: byId.get(session.parentId)?.type ?? '',
    })
    const program = key === null ? undefined : doc.programs[key]
    const open = program !== undefined && program.open_to_aid !== false
    const pool =
      key === null
        ? UNFILED
        : open && program.budget_pool && pools.has(program.budget_pool)
          ? program.budget_pool
          : NOT_OPEN
    return { key, program, open, pool }
  }
  /** It draws no row only while its group and its Off are its weekend's: a difference must be seen to be put right. */
  const ridesOnWeekend = (session: CatalogSession): boolean => {
    const weekend = isPairedAdultReg(session, byId) ? byId.get(session.parentId) : undefined
    return (
      weekend !== undefined &&
      programOf(session).pool === programOf(weekend).pool &&
      notRunningIds.has(session.cmId) === notRunningIds.has(weekend.cmId)
    )
  }
  const adultRegs = offered.filter(ridesOnWeekend)
  const riding = new Set(adultRegs.map((a) => a.cmId))
  // The whole season, retired sessions too: they still hold a name on the Weekend list.
  const nameOf = seasonNamer(
    sessions.map((s) => ({ name: s.name, session_type: s.type })),
    'short',
    // One season's, and with none there is no name to give
    sessions[0]?.year ?? 0
  )
  const rowOf = (session: CatalogSession): CardRow => {
    const { key, program, open, pool } = programOf(session)
    const grouped = pools.has(pool)
    const groupLabel = groups.find((g) => g.pool === pool)?.label ?? ''
    return {
      session,
      shortName: nameOf({ name: session.name, session_type: session.type }),
      rank: rankOf.get(session.cmId) ?? Number.MAX_SAFE_INTEGER,
      program: key,
      group: pool,
      kind: grouped ? (program?.cost_source ?? null) : null,
      sub: SUBSECTION_OF_TYPE[session.type] ?? 'other',
      ...priceOf(doc, session.cmId),
      notRunning: notRunningIds.has(session.cmId),
      cancelledOnBoard: cancelled.has(session.cmId),
      minimumOnly:
        open && program?.table_from_equity_class === false && (program.r1_table ?? null) === null,
      tag: program !== undefined && grouped ? tagOf(program.label, groupLabel, session.name) : null,
      adultRegs: adultRegs
        .filter((a) => a.parentId === session.cmId)
        .map((a) => {
          const { tuition, standard } = priceOf(doc, a.cmId)
          return { session: a, fees: [tuition, standard].filter((fee) => fee !== null) }
        }),
      noWeekend: session.type === 'family_adult' && !isPairedAdultReg(session, byId),
      apart: isPairedAdultReg(session, byId), // one that rides on its weekend gets no row
    }
  }
  const rows = offered.filter((s) => !isAgChild(s, byId) && !riding.has(s.cmId)).map(rowOf)
  const ags = offered.filter((s) => isAgChild(s, byId))
  const view: CardGroup[] = groups.map((g) => {
    const mine = rows.filter((r) => r.group === g.pool)
    const running = mine.filter((r) => !r.notRunning)
    const priced = running
      .filter((r) => r.kind !== 'per_person')
      .sort((a, b) => SUB_ORDER.indexOf(a.sub) - SUB_ORDER.indexOf(b.sub) || bySessionOrder(a, b))
    const perPerson = running.filter((r) => r.kind === 'per_person').sort(bySessionOrder)
    const parentRunsHere = (ag: CatalogSession) =>
      running.some((r) => r.session.cmId === ag.parentId)
    return {
      pool: g.pool,
      label: g.label,
      running: [...priced, ...perPerson],
      notRunning: mine.filter((r) => r.notRunning).sort(bySessionOrder),
      agCount: ags.filter(parentRunsHere).length,
      subLabels: new Set(priced.map((r) => r.sub)).size >= 2,
    }
  })
  const outside = (group: string) => rows.filter((r) => r.group === group).sort(bySessionOrder)
  return { groups: view, notOpen: outside(NOT_OPEN), unfiled: outside(UNFILED) }
}

/** The session types whose sessions share one row (owner 2026-10-10: SCIT, CIT + SIT). */
const SHARED_TYPES: ReadonlySet<string> = new Set(['scit'])

/** Two rows that read the same on the card: one program, price, flag and tag. */
const alike = (a: CardRow, b: CardRow) =>
  a.program === b.program &&
  a.kind === b.kind &&
  a.sub === b.sub &&
  a.tuition === b.tuition &&
  a.standard === b.standard &&
  a.infant === b.infant &&
  a.notRunning === b.notRunning &&
  a.cancelledOnBoard === b.cancelledOnBoard &&
  a.minimumOnly === b.minimumOnly &&
  a.tag === b.tag

/**
 * The card's rows with a group's SCIT sessions on ONE row (owner 2026-10-10, "approved to combine SCIT"): the
 * season's sessions of a shared type that read the same (`alike`, and `same` for what the card adds: a price
 * warning, an unsaved Off). Ones that differ stay rows of their own, side by side in the session
 * order. By session type, never by id. In the editor a change to the row is a change to each of its sessions.
 */
export function shareRows(
  rows: readonly CardRow[],
  same: (a: CardRow, b: CardRow) => boolean = () => true
): CardRow[] {
  const out: CardRow[] = []
  for (const row of rows) {
    const at = SHARED_TYPES.has(row.session.type)
      ? out.findIndex((r) => r.session.type === row.session.type && alike(r, row) && same(r, row))
      : -1
    const host = out[at]
    if (host === undefined) {
      out.push(row)
    } else {
      out[at] = { ...host, also: [...(host.also ?? []), row.session] }
    }
  }
  return out
}

export type EditField = 'g' | 'nr'
export const editKey = (cmId: number, field: EditField) => `${String(cmId)}:${field}`
export type Edits = ReadonlyMap<string, string>
export type CardSection = 'programs' | 'cost'
export interface SaveResult {
  readonly kind: 'ok'
  readonly contents: Readonly<Partial<Record<CardSection, Record<string, unknown>>>>
}

/** #3050's shared money box: whole dollars with digit grouping, cents to two places, as stored. */
export const MONEY_BOX: FieldSpec = { kind: 'number', unit: 'money', whole: false, nullable: true }
export const moneyText = (value: string | null) => (value === null ? '' : boxText(value, MONEY_BOX))

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function kindFor(row: CardRow, doc: ProgramsCostsDoc): PriceKind {
  const program = row.program === null ? undefined : doc.programs[row.program]
  if (program !== undefined && program.open_to_aid !== false && program.cost_source !== 'typed') {
    return program.cost_source
  }
  return row.session.type === 'family' ? 'per_person' : 'catalog'
}

export function pickTarget(doc: ProgramsCostsDoc, group: string, kind: PriceKind): string | null {
  const candidates = Object.entries(doc.programs).filter(([, p]) =>
    group === NOT_OPEN
      ? p.open_to_aid === false
      : p.open_to_aid !== false && p.budget_pool === group && p.cost_source === kind
  )
  let best: [string, ProgramShape] | undefined
  for (const c of candidates) {
    if (
      best === undefined ||
      (c[1].session_cm_ids ?? []).length > (best[1].session_cm_ids ?? []).length
    )
      best = c
  }
  return best?.[0] ?? null
}

export function buildContents(
  doc: ProgramsCostsDoc,
  view: CardView,
  sessions: readonly CatalogSession[],
  edits: Edits
): SaveResult {
  const programs = structuredClone(doc.programs)
  const cost = structuredClone(doc.cost)
  const rows = rowsOf(view)
  const byId = new Map(sessions.map((s) => [s.cmId, s] as const))
  const unlist = (cmId: number) => {
    // Only a program that lists the id is rewritten, so an unmoved program serialises exactly as stored.
    for (const p of Object.values(programs)) {
      if ((p.session_cm_ids ?? []).map(Number).includes(cmId))
        p.session_cm_ids = (p.session_cm_ids ?? []).map(Number).filter((id) => id !== cmId)
    }
  }
  const place = (cmId: number, target: string) => {
    unlist(cmId)
    const t = programs[target]
    if (t !== undefined) t.session_cm_ids = [...(t.session_cm_ids ?? []), cmId]
  }
  // 1. Group picks (§4.5): the target program of the picked group and the row's kind.
  let moved = 0
  const endsIn = new Map(rows.map((r) => [r.session.cmId, r.group] as const))
  for (const row of rows) {
    const picked = edits.get(editKey(row.session.cmId, 'g'))
    if (picked === undefined || picked === row.group) continue
    const target = pickTarget(doc, picked, kindFor(row, doc))
    if (target !== null) {
      place(row.session.cmId, target)
      // An Adult Reg session riding on the row has none of its own, so what is done to its weekend is done to it.
      for (const { cmId, type } of row.adultRegs.map((a) => a.session)) {
        // Unlisted, it resolves through its weekend, on the server too. Listed there by id it would need a per-person
        // fee of its own; that is only for a season where a program claims its session type first.
        unlist(cmId)
        const weekend = { cmId: row.session.cmId, type: row.session.type }
        if (resolveProgram({ ...doc, programs }, cmId, type, weekend) !== target)
          place(cmId, target)
      }
      endsIn.set(row.session.cmId, picked)
      moved += 1
    }
  }
  // 2. AG sessions follow their parent's program, in the same save: only after a group move, so a prices-only save
  // never writes an AG session no program lists (Review Focus 6).
  for (const ag of moved === 0 ? [] : sessions.filter((s) => isAgChild(s, byId))) {
    const parent = Object.entries(programs).find(([, p]) =>
      (p.session_cm_ids ?? []).map(Number).includes(ag.parentId)
    )
    const current = Object.entries(programs).find(([, p]) =>
      (p.session_cm_ids ?? []).map(Number).includes(ag.cmId)
    )
    if (parent !== undefined && current?.[0] !== parent[0]) place(ag.cmId, parent[0])
  }
  // 3. Not running. Prices are not edited here: they are the season record's (#3048), so the stored tuition and family
  // rates ride through untouched and a save never marks a price changed.
  const notRunning = new Set((cost.not_running_session_cm_ids ?? []).map(Number))
  for (const row of rows) {
    const nr = edits.get(editKey(row.session.cmId, 'nr'))
    if (nr === undefined) continue
    for (const { cmId } of [row.session, ...row.adultRegs.map((a) => a.session)]) {
      if (nr === 'true') notRunning.add(cmId)
      else notRunning.delete(cmId)
    }
  }
  const start = (id: number) => byId.get(id)?.startDate ?? ''
  const oldNotRunning = new Set((doc.cost.not_running_session_cm_ids ?? []).map(Number))
  if (
    notRunning.size !== oldNotRunning.size ||
    [...notRunning].some((id) => !oldNotRunning.has(id))
  ) {
    cost.not_running_session_cm_ids = [...notRunning].sort(
      (a, b) => start(a).localeCompare(start(b)) || a - b
    )
  }
  const contents: Partial<Record<CardSection, Record<string, unknown>>> = {}
  if (!same(programs, doc.programs)) contents.programs = programs
  if (!same(cost, doc.cost)) contents.cost = cost as Record<string, unknown>
  return { kind: 'ok', contents }
}

export interface ChangeLine {
  readonly lead: string
  readonly was: string | null
  readonly now: string
}

/** A price as the card words it: "$4,100", or "No fee yet" when none is stored. */
export const priceWords = (value: string | null) =>
  value === null ? 'No fee yet' : `$${moneyText(value)}`

/** The group header's AG line: AG sessions are never drawn. */
export const AG_WORDS = "AG sessions use their parent session's fee"

const OUTSIDE_WORDS: Readonly<Record<string, string>> = {
  [NOT_OPEN]: 'Not open to aid',
  [UNFILED]: 'No group yet',
}

// ── The weekends' table and the names (owner 2026-12-21) ──

const WEEKEND_TYPES: ReadonlySet<string> = new Set(['family', 'family_adult', 'adult'])
/** A row the weekend table draws: a weekend by its session type, or anything priced per person. */
export const usesWeekendTable = (row: CardRow): boolean =>
  WEEKEND_TYPES.has(row.session.type) || row.kind === 'per_person'

/**
 * A group's rows, cut between the columns and the weekend table. In a group that has weekends, the sessions of no
 * camp sub-section (a service weekend CampMinder types as "other") sit in the table with them.
 */
export function layoutRows(rows: readonly CardRow[]): {
  readonly columns: readonly CardRow[]
  readonly weekends: readonly CardRow[]
} {
  if (!rows.some(usesWeekendTable)) return { columns: rows, weekends: [] }
  const inTable = (r: CardRow) => usesWeekendTable(r) || r.sub === 'other'
  return {
    columns: rows.filter((r) => !inTable(r)),
    weekends: rows.filter(inTable).sort(bySessionOrder),
  }
}

export interface CardNames {
  readonly name: string
  /** What a weekend is called this year, where its CampMinder name says so after a colon; else ''. */
  readonly yearName: string
  readonly full: string
}

/** A row's words: the Camperships short name, or a weekend's stable name and this year's apart. */
export function cardNames(row: Pick<CardRow, 'session' | 'shortName'>): CardNames {
  const { name, type, year } = row.session
  const full = sessionName(name, type, 'full', year)
  // An Adult Reg session with a row of its own matches no weekend: its CampMinder name is the one to look for there.
  // One in-training session on its own row keeps its name too: "SCIT" is the two together (owner 2026-10-10).
  if (type === 'family_adult' || type === 'scit') return { name: full, yearName: '', full }
  const short = row.shortName ?? sessionName(name, type, 'short', year)
  const yearName = WEEKEND_TYPES.has(type) && short !== name ? splitWeekendName(name).qualifier : ''
  return { name: short, yearName, full }
}

export interface NotOpenName {
  readonly name: string
  readonly full: string
  readonly rows: readonly CardRow[]
}

/** Not open to aid in one line: each program once ("Hebrew 1", not each of its class times), each weekend its own. */
export function notOpenNames(rows: readonly CardRow[]): NotOpenName[] {
  const byName = new Map<string, CardRow[]>()
  for (const row of rows) {
    const { session } = row
    const name =
      cardNames(WEEKEND_TYPES.has(session.type) ? row : { session }).name.split(' · ')[0] ?? ''
    byName.set(name, [...(byName.get(name) ?? []), row])
  }
  return [...byName].map(([name, mine]) => ({
    name,
    full: mine.map((r) => cardNames(r).full).join(' + '),
    rows: mine,
  }))
}

/** "May 28–31", "Sep 30 – Oct 2": the season is the page's, so no year. */
export function weekendDates({ startDate, endDate }: CatalogSession): string {
  const [start, end] = [startDate, endDate].map((day) => formatShortDate(day))
  if (!start || !end || start === end) return start ?? ''
  const [month, day] = end.split(' ')
  return start.startsWith(`${month ?? ''} `) ? `${start}–${day ?? ''}` : `${start} – ${end}`
}

/**
 * The Adult Reg column (owner 2026-12-21). An adult-only family is priced from its weekend (`counted_enrollments`),
 * so "same fee" holds unless Manage has another figure for it, or the checks warn it has none (`pins`): that is then
 * shown. Null: no Adult Reg session.
 */
export function adultRegWords(
  row: CardRow,
  pins: ReadonlySet<number> = new Set()
): { readonly text: string; readonly differs: boolean } | null {
  if (row.adultRegs.length === 0) return null
  const weekend = row.standard ?? row.tuition
  const other = row.adultRegs
    .flatMap((a) => a.fees)
    .find((fee) => weekend === null || Number(fee) !== Number(weekend))
  if (
    other === undefined &&
    weekend !== null &&
    row.adultRegs.some((a) => pins.has(a.session.cmId))
  )
    return { text: 'no fee on Manage', differs: true }
  return other === undefined
    ? { text: 'same fee', differs: false }
    : { text: `${priceWords(other)} on Manage`, differs: true }
}

/** What changed since the approved rules, in session words (spec §5.2 D): group moves, then Not running. Never a
 * price: both sides read the season record's prices (#3048), so a price is never a change since the version in effect. */
export function changesSince(
  approved: ProgramsCostsDoc,
  draft: ProgramsCostsDoc,
  groups: readonly ApiAidGroup[],
  sessions: readonly CatalogSession[]
): ChangeLine[] {
  const none: ReadonlySet<number> = new Set()
  const before = cardView(approved, groups, sessions, none)
  const after = cardView(draft, groups, sessions, none)
  const order = rowsOf(after)
  const was = new Map(rowsOf(before).map((r) => [r.session.cmId, r] as const))
  const groupWords = (row: CardRow) =>
    OUTSIDE_WORDS[row.group] ?? groups.find((g) => g.pool === row.group)?.label ?? row.group
  const lines: ChangeLine[] = []
  for (const row of order) {
    const old = was.get(row.session.cmId)
    if (old !== undefined && old.group !== row.group) {
      lines.push({ lead: cardNames(row).name, was: groupWords(old), now: groupWords(row) })
    }
  }
  // One status-independent order, as programs-costs-v3's changes() walks: the card's group, then its sub-section,
  // then date. A walk of the draft's card order would put every running row before the not-running fold.
  const groupIndex = (row: CardRow) => {
    const i = after.groups.findIndex((g) => g.pool === row.group)
    return i === -1 ? after.groups.length : i // Not open to aid is drawn last
  }
  const flips = order
    .filter((row) => {
      const old = was.get(row.session.cmId)
      return old !== undefined && old.notRunning !== row.notRunning
    })
    .sort(
      (a, b) =>
        groupIndex(a) - groupIndex(b) ||
        SUB_ORDER.indexOf(a.sub) - SUB_ORDER.indexOf(b.sub) ||
        bySessionOrder(a, b)
    )
  for (const row of flips) {
    lines.push({
      lead: cardNames(row).name,
      was: null,
      now: row.notRunning ? 'not running' : 'running again',
    })
  }
  return lines
}

const PRICE_CODES: ReadonlySet<string> = new Set([
  'price_missing',
  'tuition_missing',
  'family_rate_missing',
])
/** The sessions a cost warning is about (§5.2 C): their rows carry the grey mark. */
export const pricePins = (issues: readonly ApiAidValidationIssue[]): ReadonlySet<number> =>
  new Set(issues.filter((i) => PRICE_CODES.has(i.code)).flatMap((i) => i.session_cm_ids ?? []))

/** The group header's pill: "No fees yet" when every priced row lacks one, else "n with no fee" (§5.2 I). */
export function groupPill(group: CardGroup, pins: ReadonlySet<number>): string | null {
  const priceable = group.running.filter((r) => r.kind !== 'typed')
  const missing = priceable.filter((r) => pins.has(r.session.cmId))
  if (missing.length === 0) return null
  return missing.length === priceable.length
    ? 'No fees yet'
    : `${String(missing.length)} with no fee`
}
