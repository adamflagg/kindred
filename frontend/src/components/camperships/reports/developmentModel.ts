/**
 * Reports › Development's table (spec §9.4; D65, D66, D87–D94, D96, D99, D158; the approved final mock
 * reports-development): rows are development's lines grouped Money · Counts · Appeals and cancellations, each for a
 * group or for every group; columns are seasons, stored (r) or the dashboard's (P), and the one
 * dated column staff ask for (saved nowhere). Definitions are numbered notes under the table, each row a
 * superscript. Pure; every figure is the server's (D21), and no row is a family (D66).
 */
import { createElement } from 'react'

import type {
  ApiAidDevelopment,
  ApiAidDevelopmentColumn,
  ApiAidDevelopmentRow,
} from '../../../types/api-types'
import type { AidView } from '../view/asOf'
import { aidCsvFilename } from '../export/csvName'
import { formatLongDate, formatShortDate, parseIsoDay } from '../../../kit/dates'
import type { DefinitionNote } from '../../../kit/DefinitionNotes'
import { formatMoney, toCents } from '../../../kit/money'
import { FunderCell } from './FunderCell'
import { tableShortLabel } from './statisticsModel'
import {
  averageValue,
  countValue,
  moneyValue,
  pctValue,
  textValue,
  type ReportColumn,
  type ReportRow,
  type ReportValue,
} from '../../../kit/report'
import type { ReportHeading } from '../../../kit/report'

const BUDGET_KEY = 'budget'
const OUTSIDE_KEY = 'outside_awards'
const ANOTHER_FUNDER = 'another funder'
const THE_CAMP = 'the camp'
const CAMP_KEY = 'camp_awards'

export const SECTION_WORDS: Readonly<Record<ApiAidDevelopmentRow['section'], string>> = {
  money: 'Money',
  counts: 'Counts',
  appeals: 'Appeals and cancellations',
}

/** The muted words after each section's name, on the same line (the final mock's section rows). */
export const SECTION_DESCRIPTIONS: Readonly<Record<ApiAidDevelopmentRow['section'], string>> = {
  money: "all money: the camp's awards (its match included) and every outside grant",
  counts:
    'campers who attended and got money from any source, once per program; Weekend counts families',
  appeals: "the camp's own requests",
}

/** The first season the dashboard decides itself; an earlier closed P column is reproduced from the sheet. */
const FIRST_DECIDED_SEASON = 2027

/** A column's header as the final mock draws it: short and on one line, the long form in its title. */
export interface ColumnHead {
  readonly header: string
  /** The small muted line under the year ("closed", "live · Jun 3", "as of Mar 9"). */
  readonly sub?: string
  readonly title: string
}

/**
 * A column's head: the year alone, a sub-line for a dashboard column ("closed", "live · Jun 3"), and the
 * long words in the title. Where a past column's figures come from rides in its title too; note 6 says
 * the rest. Built from the seasons the server sends; no year is written here. `closed`: the report year's own
 * season is closed (`useAidSeasonClosed`), so its column says so and never "live" (CSD-2).
 */
export function columnHead(
  column: ApiAidDevelopmentColumn,
  dev: ApiAidDevelopment,
  closed = false
): ColumnHead {
  const season = String(column.season)
  if (column.rebuilt) {
    return {
      header: season,
      title: `${season}: rebuilt from that season's Campership sheet and CampMinder`,
    }
  }
  if (column.basis === 'r') {
    return { header: season, title: `${season}: as reported, the figures sent to funders` }
  }
  const short = formatShortDate(column.as_of ?? dev.figures_on)
  if (column.as_of !== dev.figures_on) {
    return {
      header: season,
      sub: `as of ${short}`,
      title: `${column.label}: recomputed from dated records, never saved. A line the dashboard can't rebuild for that day reads "—", never an estimate.`,
    }
  }
  if (column.season === dev.year && !closed) {
    return {
      header: season,
      sub: `live · ${short}`,
      title: `${season}, live: the dashboard's decisions as of ${short}`,
    }
  }
  return {
    header: season,
    sub: 'closed',
    title:
      column.season < FIRST_DECIDED_SEASON
        ? `${season}, closed: reproduced by the dashboard from finance's repaired sheet`
        : `${season}, closed: the dashboard's decisions at the season's end`,
  }
}

/** The one on-demand column staff asked for: a season as of a past day (component state only). */
export interface AsOfPick {
  readonly season: number
  readonly day: string
}

/** The read's `?column=` address: `<season>:<YYYY-MM-DD>`. */
export const columnParam = (pick: AsOfPick): string => `${String(pick.season)}:${pick.day}`

export const NOT_SAVED_TAG = 'not saved'

export const PAST_GROUP = 'Past seasons'
export const AS_REPORTED_GROUP = 'As reported'
export const DASHBOARD_GROUP = 'The dashboard'

/** The header a column sits under: rebuilt past seasons, what was reported (a typed 2026), the dashboard's. */
function columnGroup(column: ApiAidDevelopmentColumn): string {
  if (column.rebuilt) return PAST_GROUP
  return column.basis === 'r' ? AS_REPORTED_GROUP : DASHBOARD_GROUP
}

/**
 * The columns: Metric, then the rebuilt seasons under "Past seasons" and a typed 2026 under "As reported"
 * (the past seasons' note on the first of each), and the dashboard's under "The dashboard", a stronger rule
 * before it. The column asked for as of a
 * day carries "not saved" under its year, and the mock's amber tint.
 */
export function developmentColumns(
  dev: ApiAidDevelopment,
  shown?: AsOfPick | null,
  options: {
    readonly pastNote?: number | null | undefined
    /** The report year's season is closed (see `columnHead`). */
    readonly closed?: boolean
  } = {}
): ReportColumn[] {
  const closed = options.closed ?? false
  const dated = dev.columns.some((c) => c.basis === 'P' && c.as_of !== dev.figures_on)
  const base = dated ? 98 : 104
  const begun = new Set<string>()
  return [
    { key: 'line', header: 'Metric' },
    ...dev.columns.map((c, index): ReportColumn => {
      const head = columnHead(c, dev, closed)
      const reported = c.basis === 'r'
      const group = columnGroup(c)
      const temporary = shown?.season === c.season && c.as_of === shown.day
      const live = !closed && !reported && c.as_of === dev.figures_on && c.season === dev.year
      const column: ReportColumn = {
        key: `column-${String(index)}`,
        header: head.header,
        title: temporary
          ? `${String(c.season)} as of ${formatLongDate(c.as_of ?? dev.figures_on)}: recomputed from dated records for you only, never saved; gone when you leave the page. A line the dashboard can't rebuild for that day reads "—", never an estimate.`
          : head.title,
        group,
        width: temporary ? base + 14 : live ? base + (dated ? 10 : 12) : base,
        ...(temporary
          ? {
              sub: `${formatShortDate(c.as_of ?? dev.figures_on)} · ${NOT_SAVED_TAG}`,
              tone: 'decided' as const,
            }
          : head.sub === undefined
            ? {}
            : { sub: head.sub }),
      }
      if (begun.has(group)) return column
      begun.add(group)
      if (!reported) return { ...column, divider: 'before' as const }
      return options.pastNote ? { ...column, groupNote: options.pastNote } : column
    }),
  ]
}

/** The group's label from the read (the rules'). */
export function groupWords(dev: ApiAidDevelopment, group: string): string {
  return dev.groups.find((g) => g.key === group)?.label ?? group.replace(/_/g, ' ')
}

function valueCell(row: ApiAidDevelopmentRow, value: number | null): ReportValue {
  const unit = row.unit
  if (row.key === AVERAGE_KEY) return averageValue(value)
  if (unit === 'dollars') return moneyValue(value)
  if (unit === 'percent') return pctValue(value)
  return countValue(value)
}

/** The lines the mock breaks out by group, under the line's every-group figure. */
const BROKEN_OUT: ReadonlySet<string> = new Set(['total_awards', 'recipients'])
const TOTAL_AWARDS_KEY = 'total_awards'
const RECIPIENTS_KEY = 'recipients'
const AVERAGE_KEY = 'average_award'
/** Total Awards Granted's own sub-lines: its pools follow them (development-v2's order, final audit O1). */
const TOTAL_AWARDS_PARTS: ReadonlySet<string> = new Set([
  'camp_awards',
  'outside_awards',
  'incentive_awards',
])

/**
 * The mock's hierarchy: a sub-line sits under its parent (1); incentive is its own part of the total, since it counts a camp fund's money as well as outside grants, so it is no child of either (the grantor and camp fund lines sit at 2). The
 * gender and cancel-reason lines sit flush (final mock): indented, they'd read as children of the line above.
 */
export const SUB_LINES: Readonly<Record<string, 1 | 2>> = {
  camp_awards: 1,
  outside_awards: 1,
  incentive_awards: 1,
  shared_households: 1,
  shared_campers: 1,
  appeals_in_full: 1,
  appeals_in_part: 1,
  appeals_approved: 1,
  not_in_group_amount: 1,
  not_in_group_awards: 1,
}

/**
 * The registry note (`reports-development`) each line points at: the final mock's six notes. The server's
 * own per-row definition text no longer numbers a row; the registry's six do, in the registry's order.
 */
const NOTE_BUDGET = 'dev_budget'
const NOTE_NEED = 'need'
const NOTE_TOTAL = 'total_awards_granted'
const NOTE_WHO = 'dev_recipients'
const NOTE_FIRST = 'first_time'
/** The note on the "Past seasons" and "As reported" headers. */
export const PAST_NOTE_KEY = 'past_seasons'
const REGISTRY_NOTE: Readonly<Record<string, string>> = {
  budget: NOTE_BUDGET,
  total_requests: NOTE_NEED,
  need_met: NOTE_NEED,
  total_awards: NOTE_TOTAL,
  outside_awards: NOTE_TOTAL,
  awards: NOTE_TOTAL,
  average_award: NOTE_TOTAL,
  recipients: NOTE_WHO,
  families: NOTE_WHO,
  teens: NOTE_WHO,
  youth: NOTE_WHO,
  gender_recipients: NOTE_WHO,
  gender_enrolled: NOTE_WHO,
  household_level_lines: NOTE_WHO,
  household_level_amount: NOTE_WHO,
  first_time: NOTE_FIRST,
  returning: NOTE_FIRST,
  appeals_submitted: NOTE_FIRST,
  appeals_in_full: NOTE_FIRST,
  appeals_in_part: NOTE_FIRST,
  appeals_approved: NOTE_FIRST,
  declined_insufficient: NOTE_FIRST,
}

/** A registry note: its key and its words (`useAidDefinitions('reports-development').entries`). */
export interface RegistryNote {
  readonly key: string
  readonly text: string
  /** The note's lead term, set bold in the notes. */
  readonly term?: string
}

function lineIndent(key: string): 0 | 1 | 2 {
  return SUB_LINES[key] ?? 0
}

/**
 * Where a funder line opens on Money › Funders: its fund (the server keys a source a fund pays
 * `funder:<fund key>`), or Needs a decision (`show=decide`) for a description no fund claims.
 */
export function fundersParams(sourceKey: string): Record<string, string> {
  return sourceKey.startsWith('funder:')
    ? { funder: sourceKey.slice('funder:'.length) }
    : { show: 'decide' }
}

/** What `developmentTable` takes beside the read. */
export interface DevelopmentTableOptions {
  /** Links each funder line to Money › Funders; leave it out for a user who can't open it. */
  readonly fundersHref?: ((params: Readonly<Record<string, string>>) => string) | undefined
  /** The registry's six notes for the report, numbered in the registry's order. */
  readonly registry?: readonly RegistryNote[] | undefined
}

/**
 * The table and its numbered notes (the approved final mock reports-development). Rows are development's
 * lines, each section once in SECTION_WORDS' order, its lines in the server's order (the Budget line
 * leads Money wherever it is sent). Total Awards Granted's pools follow its own sub-lines; Recipients'
 * groups sit right under it. A line limited to some group kinds reads "label, group" for each group.
 * Every row stays one line: a note is a superscript number on the row and a numbered note under the
 * table; the registry's six notes are numbered in the registry's order, whichever rows call for them.
 */
export function developmentTable(
  dev: ApiAidDevelopment,
  options: DevelopmentTableOptions = {}
): { rows: ReportRow[]; notes: DefinitionNote[] } {
  const registry = options.registry ?? []
  const drafted: ReportRow[] = []
  const order = Object.keys(SECTION_WORDS)
  const lead = (row: ApiAidDevelopmentRow) => (row.key === BUDGET_KEY ? 0 : 1)
  const sent = [...dev.rows].sort(
    (a, b) => order.indexOf(a.section) - order.indexOf(b.section) || lead(a) - lead(b)
  )
  // A line's note number is its registry note's place in the registry's order: six, fixed (final mock).
  const noteFor = (row: ApiAidDevelopmentRow): number | undefined => {
    const key = REGISTRY_NOTE[row.key]
    const at = key === undefined ? -1 : registry.findIndex((note) => note.key === key)
    return at < 0 ? undefined : at + 1
  }
  const cells = (label: string, row: ApiAidDevelopmentRow) => [
    textValue(label),
    ...row.values.map((value) => valueCell(row, value)),
  ]
  let section: string | null = null
  let pools: ReportRow[] = [] // Total Awards Granted's pools, waiting for its sub-lines to pass
  const flushPools = () => {
    drafted.push(...pools)
    pools = []
  }
  let start = 0
  while (start < sent.length) {
    const first = sent[start] as ApiAidDevelopmentRow
    let end = start
    while (sent[end + 1]?.key === first.key) end += 1
    const line = sent.slice(start, end + 1)
    if (!TOTAL_AWARDS_PARTS.has(first.key)) flushPools()
    if (first.section !== section) {
      section = first.section
      drafted.push({
        key: `section-${first.section}`,
        kind: 'heading',
        cells: [textValue(SECTION_WORDS[first.section])],
        meta: SECTION_DESCRIPTIONS[first.section],
      })
    }
    const rowKey = (row: ApiAidDevelopmentRow, offset: number) =>
      `${row.key}-${row.group ?? 'every'}-${String(start + offset)}`
    const indent = lineIndent(first.key)
    const everyIndex = line.findIndex((row) => row.group === null)
    if (everyIndex >= 0) {
      const every = line[everyIndex] as ApiAidDevelopmentRow
      drafted.push({
        key: rowKey(every, everyIndex),
        kind: 'body',
        indent,
        ref: noteFor(every),
        cells: cells(every.label, every),
      })
      if (first.key === CAMP_KEY) {
        drafted.push(...sourceRows(dev, indent, options.fundersHref, isCampFund))
      }
      if (first.key === OUTSIDE_KEY) {
        drafted.push(
          ...sourceRows(dev, indent, options.fundersHref, (s) => s.who_paid === ANOTHER_FUNDER)
        )
      }
      if (BROKEN_OUT.has(first.key)) {
        const groups: ReportRow[] = []
        line.forEach((row, offset) => {
          if (row.group === null) return
          groups.push({
            key: rowKey(row, offset),
            kind: 'body',
            indent: Math.min(indent + 1, 2) as 1 | 2,
            cells: cells(groupLineWords(dev, first.key, row.group), row),
          })
        })
        if (first.key === TOTAL_AWARDS_KEY) pools = groups
        else drafted.push(...groups)
      }
    } else {
      line.forEach((row, offset) => {
        drafted.push({
          key: rowKey(row, offset),
          kind: 'body',
          indent,
          ref: noteFor(row),
          cells: cells(
            row.group === null ? row.label : `${row.label}, ${groupWords(dev, row.group)}`,
            row
          ),
        })
      })
    }
    start = end + 1
  }
  flushPools()
  const notes = registry.map((note, index) =>
    note.term === undefined
      ? { n: index + 1, text: note.text }
      : { n: index + 1, term: note.term, text: note.text }
  )
  return { rows: drafted, notes }
}

/** The table's rows (see `developmentTable`). */
export function developmentRows(
  dev: ApiAidDevelopment,
  fundersHref?: (params: Readonly<Record<string, string>>) => string,
  registry?: readonly RegistryNote[]
): ReportRow[] {
  return developmentTable(dev, { fundersHref, registry }).rows
}

/** A group's line under a broken-out line: Recipients count campers, or families in a families group. */
function groupLineWords(dev: ApiAidDevelopment, key: string, group: string): string {
  const label = groupWords(dev, group)
  if (key !== RECIPIENTS_KEY) return label
  const kind = dev.groups.find((g) => g.key === group)?.kind
  return `${label} ${kind === 'families' ? 'families' : 'campers'}`
}

/** What each group of columns is, for a copied table: it carries the headers and none of the notes. */
const GROUP_BASIS: Readonly<Record<string, string>> = {
  [PAST_GROUP]: "that season's Campership sheet and CampMinder",
  [AS_REPORTED_GROUP]: 'typed once',
  [DASHBOARD_GROUP]: 'Posted',
}

export function developmentHeading(dev: ApiAidDevelopment, title: string): ReportHeading {
  return {
    title,
    season: dev.year,
    figuresOn: dev.figures_on,
    live: true,
    basis: [...new Set(dev.columns.map(columnGroup))]
      .map((group) => `${group}: ${GROUP_BASIS[group] ?? ''}`)
      .join(' · '),
  }
}

/**
 * How many requests counted at their session's cost (owner Rule M, revised 10-08): an ask above its
 * priced session's cost counts at the cost in Total Requests and % of need met, so this line says how
 * many, one clause per column that has any, in column order.
 */
export function cappedWords(dev: ApiAidDevelopment): string | null {
  const clauses = dev.columns
    .filter((c) => (c.requests_capped ?? 0) > 0)
    .map((c) => {
      const n = c.requests_capped ?? 0
      const noun = n === 1 ? 'request above its' : 'requests above their'
      return `${String(n)} ${noun} session's cost counted at the cost (${c.label})`
    })
  if (clauses.length === 0) return null
  return `Total Requests and % of need met: ${clauses.join('; ')}.`
}

/**
 * #53 (owner 2026-10-16, ruling a): while the report year's rules aren't approved, its groups are the newest
 * approved season's, and the read names it (`groups_from`). One muted line under the table says so.
 * ZIP codes and Money › Funders follow the same groups and say the same line (owner 2026-12-23).
 */
export function groupsFromWords(read: {
  readonly not_built?: ReadonlyArray<{ readonly figure: string; readonly reason: string }>
}): string | null {
  const reason = read.not_built?.find((item) => item.figure === 'groups_from')?.reason
  return reason ? `${reason}.` : null
}

/**
 * A past day's column keeps its figures when a posted award can't be placed on that day (CampMinder posted it before
 * the dashboard had the request), and this line says how many requests it leaves out (owner 2026-12-23), as
 * Statistics does: never a silent $0.
 */
export function notPlacedWords(dev: ApiAidDevelopment): string | null {
  const clauses = dev.columns
    .filter((c) => (c.awards_not_placed ?? 0) > 0)
    .map((c) => {
      const n = c.awards_not_placed ?? 0
      const requests = n === 1 ? '1 request' : `${String(n)} requests`
      return `${c.label} leaves out what CampMinder had posted by then on ${requests}: the dashboard can't place it on that day.`
    })
  return clauses.length === 0 ? null : clauses.join(' ')
}

/**
 * Why a total can read a dollar away from its lines (owner 2026-12-24): each figure is the exact one rounded once, as
 * on every page. Null while no figure in the table has cents, when every sum reads exact.
 */
export function roundedWords(rows: readonly ReportRow[]): string | null {
  const cents = rows.some((row) =>
    row.cells.some((cell) => cell.kind === 'money' && toCents(cell.value ?? 0) % 100 !== 0)
  )
  return cents
    ? 'Shown in whole dollars, added up with the cents, so a total can look $1 off.'
    : null
}

/** Why a line in no group has none (owner ruling 2026-12-08: an unplaced line takes its funder's one group). */
export type NoGroupReason = 'needs a group' | 'several groups' | 'no group'

/** One of the read's source lines: a funder's money in one group. A funder line on screen is one or more of them. */
type Source = ApiAidDevelopment['sources'][number]

/** A funder line's facts, as the final mock draws them at the right of its name. */
export interface FunderFacts {
  readonly kind: 'incentive' | 'need-based'
  /** Its reporting groups by short name (title: the full names), or null: none of its money is in a group. */
  readonly pool: { readonly short: string; readonly full: string } | null
  /**
   * Why its money in no group has none: its funder has no group ("needs a group"), or pays for several; else "no
   * group", where the line's own placement or its family keeps it out of its funder's one group. Beside a `pool`, it
   * is about the part in no group. Null when all of it is in a group.
   */
  readonly noGroup: NoGroupReason | null
  /** The source has no funder yet: a CampMinder description no funder claims. */
  readonly noFunder: boolean
}

/**
 * A camp fund's line (a match): paid by the camp but keyed by a fund's description, where the camp's own by-request
 * aid has no key. It is the camp's money and has no outside funder to find.
 */
export function isCampFund(source: Source): boolean {
  return source.who_paid === THE_CAMP && source.source_key !== ''
}

function noGroupReason(parts: readonly Source[]): NoGroupReason {
  if (parts.some((part) => part.needs_group === true)) return 'needs a group'
  return parts.some((part) => part.several_groups === true) ? 'several groups' : 'no group'
}

/** A line's parts in the report's own group order: a group it no longer has after those, money in no group last. */
function inGroupOrder(parts: readonly Source[], groups: ApiAidDevelopment['groups']): Source[] {
  const place = (part: Source) => {
    if (part.group === '') return groups.length + 1
    const at = groups.findIndex((g) => g.key === part.group)
    return at < 0 ? groups.length : at
  }
  return [...parts].sort((a, b) => place(a) - place(b))
}

/** The facts of one funder line, from its parts (one per group; `groups` is the report's, for their order). */
export function funderFacts(
  parts: readonly [Source, ...Source[]],
  groups: ApiAidDevelopment['groups'] = []
): FunderFacts {
  const [first] = parts
  const grouped = inGroupOrder(parts, groups).filter((part) => part.group !== '')
  const ungrouped = parts.filter((part) => part.group === '')
  return {
    kind: first.incentive ? 'incentive' : 'need-based',
    pool:
      grouped.length === 0
        ? null
        : {
            short: grouped
              .map((part) => tableShortLabel({ key: part.group, label: part.group_label }))
              .join(', '),
            full: grouped.map((part) => part.group_label).join(', '),
          },
    noGroup: ungrouped.length === 0 ? null : noGroupReason(ungrouped),
    noFunder: !isCampFund(first) && !first.source_key.startsWith('funder:'),
  }
}

/** The facts in words, for the cell's title and the CSV ("another funder" rides here, not on screen). */
function factsWords(whoPaid: string, facts: FunderFacts): string {
  const groups =
    facts.pool === null
      ? [facts.noGroup]
      : [
          facts.pool.full,
          ...(facts.noGroup === null ? [] : ['part in no group']),
          ...(facts.noGroup === 'needs a group' ? [facts.noGroup] : []),
        ]
  return [whoPaid, facts.kind, ...groups, ...(facts.noFunder ? ['no funder yet'] : [])].join(' · ')
}

/** Where a line of several parts has its money this season ("2027: Camp & Quest $1,000, no group $50"), or null. */
function splitWords(parts: readonly Source[], dev: ApiAidDevelopment): string | null {
  const paid = inGroupOrder(parts, dev.groups).filter((part) => part.amount !== 0)
  if (parts.length < 2 || paid.length === 0) return null
  const words = paid.map((part) => `${part.group_label || 'no group'} ${formatMoney(part.amount)}`)
  return `${String(dev.year)}: ${words.join(', ')}`
}

/** A column's figure over a line's parts: null (not worked out) only when every part is. */
function sumOrNull(values: ReadonlyArray<number | null>): number | null {
  const known = values.filter((value) => value !== null)
  if (known.length === 0) return null
  return known.reduce((cents, value) => cents + toCents(value), 0) / 100
}

/** One funder's line: its parts, and their sum in each column. */
interface FunderLine {
  readonly parts: readonly [Source, ...Source[]]
  readonly values: ReadonlyArray<number | null>
}

/** Funder lines by name ignoring case, then need-based before incentive, then key: no amount or season decides it. */
function byFunder(a: FunderLine, b: FunderLine): number {
  const [x] = a.parts
  const [y] = b.parts
  return (
    x.name.localeCompare(y.name, 'en', { sensitivity: 'base' }) ||
    Number(x.incentive) - Number(y.incentive) ||
    x.source_key.localeCompare(y.source_key, 'en')
  )
}

/**
 * The read's sources as one line per funder (owner 2026-12-22): it sends a funder's money split by group, and the
 * parts of one funder, one side and one label (incentive or need-based) are one line. This season's funders and those
 * with money only in another column are one list, alphabetical (`byFunder`): amounts change year to year, so the
 * order must not.
 */
function funderLines(dev: ApiAidDevelopment, keep: (source: Source) => boolean): FunderLine[] {
  const live = liveColumnIndex(dev)
  const merged = new Map<string, [Source, ...Source[]]>()
  const add = (source: Source) => {
    const key = JSON.stringify([source.who_paid, source.incentive, source.source_key])
    const parts = merged.get(key)
    if (parts === undefined) merged.set(key, [source])
    else parts.push(source)
  }
  dev.sources.filter(keep).forEach(add)
  ;(dev.past_sources ?? []).filter(keep).forEach(add)
  return [...merged.values()]
    .map((parts): FunderLine => ({
      parts,
      values: dev.columns.map((_, at) =>
        sumOrNull(parts.map((part) => (at === live ? part.amount : (part.past?.[at] ?? null))))
      ),
    }))
    .sort(byFunder)
}

/**
 * The funder lines under Outside grants (D88) and a camp fund's under this camp's awards: one per funder
 * (`funderLines`), ONE line each: the name (a link to Money › Funders, cut with an ellipsis) and its facts at the
 * right of the cell. Its amount sits in the read's own season, the dashboard's column as of the figures day, and its
 * dollars in every other column the dashboard works out (owner 2026-12-22), $0 where it paid nothing; a typed column
 * has nothing there (D74), so it reads "—". The camp's own by-request aid is no line.
 */
function sourceRows(
  dev: ApiAidDevelopment,
  indent: 0 | 1 | 2,
  fundersHref: ((params: Readonly<Record<string, string>>) => string) | undefined,
  keep: (source: Source) => boolean
): ReportRow[] {
  return funderLines(dev, keep).map(({ parts, values }) => {
    const [source] = parts
    const facts = funderFacts(parts, dev.groups)
    const words = `${source.name} (${factsWords(source.who_paid, facts)})`
    const split = splitWords(parts, dev)
    const href = fundersHref?.(isCampFund(source) ? {} : fundersParams(source.source_key))
    return {
      // What the parts were merged on, so no two lines share it, under either total.
      key: `grantor-${source.who_paid}-${facts.kind}-${source.source_key}`,
      kind: 'body' as const,
      indent: Math.min(indent + 1, 2) as 1 | 2,
      // The CSV has no facts column: they ride in the name cell there.
      cells: [
        {
          ...textValue(source.name, words),
          title: [
            words,
            ...(split === null ? [] : [split]),
            ...(href === undefined ? [] : ['opens Money › Funders']),
          ].join(' · '),
          display: createElement(FunderCell, { name: source.name, facts, href }),
        },
        ...values.map(moneyValue),
      ],
      links: href === undefined ? undefined : { 0: href },
    }
  })
}

export function developmentCsvName(view: AidView, table: string): string {
  return aidCsvFilename({ surface: 'reports', view: `development-${table}`, season: view.year })
}

// --- The on-demand as-of column (Show As Of a Date…; D68, reworked: not saved) ---------------------------

/** The chip's words: "2027 as of Mar 9 · not saved". */
export function asOfChipWords(column: AsOfPick): string {
  return `${String(column.season)} as of ${formatShortDate(column.day)} · ${NOT_SAVED_TAG}`
}

/** The first season the dashboard keeps dated records for (D67): the server refuses an earlier one. */
const FIRST_DATED_SEASON = 2027

/**
 * The seasons a dated column can take: the report's own P seasons (the dashboard's) from 2027, newest
 * first. Before 2027 there are no dated records to query (D67), so the server's 422 is never offered.
 */
export function datedSeasons(dev: ApiAidDevelopment): number[] {
  const seasons = new Set(
    dev.columns
      .filter((c) => c.basis === 'P' && c.season >= FIRST_DATED_SEASON)
      .map((c) => c.season)
  )
  return [...seasons].sort((a, b) => b - a)
}

/**
 * The day before a YYYY-MM-DD day: the latest a dated column can take, since the server refuses a
 * day not yet past (#2967). Counted on the calendar from its parts, never through a local `Date`.
 */
export function dayBefore(iso: string): string {
  const day = parseIsoDay(iso)
  if (day === null) return iso
  const before = new Date(Date.UTC(day.year, day.month - 1, day.day - 1))
  return before.toISOString().slice(0, 10)
}

/**
 * Why there is nothing to show, in plain words (the table's own empty body): a season with no columns has no figures
 * yet, and 55 empty metric rows would only hide that. Before 2027 the dashboard has not decided the season.
 */
export function noFiguresWords(dev: ApiAidDevelopment): string | null {
  if (dev.columns.length > 0) return null
  const year = String(dev.year)
  return dev.year < 2027
    ? `No development figures for ${year}: it starts with 2027, the first season decided in the dashboard.`
    : `No development figures for ${year} yet: they start with that season's decisions.`
}

/** The index of the live column (the dashboard's season, as of the figures day) among `dev.columns`, or -1. */
export function liveColumnIndex(dev: ApiAidDevelopment): number {
  return dev.columns.findIndex(
    (c) => c.season === dev.year && c.basis === 'P' && c.as_of === dev.figures_on
  )
}
