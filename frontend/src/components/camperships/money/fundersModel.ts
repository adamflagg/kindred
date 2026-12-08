/**
 * Money › Funders' model (who-pays spec §5, §9; the approved mock `money-funders-reorg.html`): every CampMinder line
 * grouped by who pays it. Needs a decision first (undecided lines, and outside funds with no reporting group), then
 * the camp's own aid, the outside funders A–Z, Not aid, and the archived funds when shown. A fund's reporting group,
 * label and pays-last are its terms for the season shown; its lines follow them. Pure: the screen draws what this
 * builds. The camp's name comes from branding, never from code.
 */
import { getCampNameShort } from '../../../config/branding'
import type {
  ApiAidFund,
  ApiAidFundTerms,
  ApiAidFundTermsIn,
  ApiAidSourceRow,
} from '../../../types/api-types'
import { aidCsvFilename } from '../kit/csv'
import type { AidPickerOption } from '../kit/pickerWords'
import { familyRank, programLabel } from '../requests/programLabel'

/** The payer that is never counted (the server reserves the key). */
export const NOT_AID = 'not_aid'

export type FundersFilter = 'all' | 'decide'

/** `?show=`: anything but `decide` is All. */
export function parseFundersFilter(raw: string | null): FundersFilter {
  return raw === 'decide' ? 'decide' : 'all'
}

/** What the screen holds open: archived funds shown, funds whose every line is shown, Not aid opened. */
export interface FundersView {
  readonly showArchived?: boolean
  /** Fund keys showing every line (the screen adds the fund it has open). */
  readonly expanded?: ReadonlySet<string>
  readonly notAidOpen?: boolean
}

export interface NeedsDecisionHead {
  readonly kind: 'needs-decision-head'
  readonly id: 'decide'
  /** Undecided line names (search applied). */
  readonly undecided: number
  /** Live outside funds with no reporting group. */
  readonly needsGroup: number
  readonly lines: number
  readonly amount: number
  readonly words: string
  readonly meta: string
}

export interface FundersLine {
  readonly kind: 'line'
  readonly id: string
  readonly source: ApiAidSourceRow
  /** The fund it sits under; null under Needs a decision or Not aid. */
  readonly fundKey: string | null
}

export interface FundersCaption {
  readonly kind: 'caption'
  readonly id: string
  readonly section: 'own' | 'outside' | 'not-aid'
  readonly title: string
  readonly meta: string
}

export interface FundersFund {
  readonly kind: 'fund'
  readonly id: string
  readonly fund: ApiAidFund
  /** The season's terms; null when the read sent none for this season. */
  readonly terms: ApiAidFundTerms | null
  readonly side: 'camp' | 'outside'
  readonly archived: boolean
  /** How many line names it pays (search not applied). */
  readonly lineNames: number
  readonly lines: number
  readonly amount: number
  readonly paysLast: boolean
  readonly incentive: boolean
  /** An outside fund with no reporting group: the screen draws "Needs a group". */
  readonly needsGroup: boolean
  /** "each request's program" (by request), the group's label, or "" with none. */
  readonly groupWords: string
  readonly labelWords: 'Incentive' | 'Need-based'
  /** "5 line names · pays last · archived". */
  readonly meta: string
}

export interface FundersMore {
  readonly kind: 'more'
  readonly id: string
  readonly fundKey: string
  readonly hidden: number
  readonly lines: number
  readonly amount: number
  readonly words: string
}

export interface NotAidHead {
  readonly kind: 'not-aid-head'
  readonly id: 'not-aid'
  readonly count: number
  readonly words: string
}

export interface ArchivedCaption {
  readonly kind: 'archived-caption'
  readonly id: 'caption:archived'
  readonly title: string
  readonly meta: string
}

export type FundersRow =
  | NeedsDecisionHead
  | FundersLine
  | FundersCaption
  | FundersFund
  | FundersMore
  | NotAidHead
  | ArchivedCaption

const plural = (n: number, one: string, many = `${one}s`) => `${String(n)} ${n === 1 ? one : many}`

const camp = () => getCampNameShort()

const linesOf = (s: ApiAidSourceRow) => s.lines ?? 0
const amountOf = (s: ApiAidSourceRow) => s.amount ?? 0
const sumLines = (rows: readonly ApiAidSourceRow[]) => rows.reduce((a, s) => a + linesOf(s), 0)
const sumAmount = (rows: readonly ApiAidSourceRow[]) => rows.reduce((a, s) => a + amountOf(s), 0)

/** The terms a funds read carries (`FundsResponse`), for `fundersRows` and `whoPaysOptions`. */
export function fundTermsOf(funds: readonly ApiAidFund[]): ApiAidFundTerms[] {
  return funds.flatMap((f) => (f.terms == null ? [] : [f.terms]))
}

/** Each fund's terms for `year`: a row read for another season is not this season's. */
function termsFor(terms: readonly ApiAidFundTerms[], year: number): Map<string, ApiAidFundTerms> {
  return new Map(terms.filter((t) => t.year === year).map((t) => [t.fund_key, t] as const))
}

export const isArchived = (fund: ApiAidFund) => fund.retired_at !== ''

/** A fund with no terms this season sits with the outside funds, asking for nothing. */
const sideOf = (terms: ApiAidFundTerms | undefined) => terms?.side ?? 'outside'

const byName = (a: ApiAidFund, b: ApiAidFund) => a.name.localeCompare(b.name)

/** The camp's funds: the by-request one (its own aid) first, then A–Z. */
function campOrder(t: Map<string, ApiAidFundTerms>) {
  return (a: ApiAidFund, b: ApiAidFund) =>
    Number(t.get(b.key)?.by_request === true) - Number(t.get(a.key)?.by_request === true) ||
    byName(a, b)
}

/**
 * A live outside fund with no reporting group: the server's `needs_group`, or no group and no group label at all
 * (the by-request fund reads its group per request and is camp-side, so never here).
 */
const fundNeedsGroup = (fund: ApiAidFund, t: ApiAidFundTerms | undefined) =>
  !isArchived(fund) &&
  t?.side === 'outside' &&
  (t.needs_group || (t.reporting_group === null && t.reporting_group_label === ''))

export interface FundersCounts {
  /** Live funds (the All count). */
  readonly funds: number
  readonly archived: number
  readonly undecided: number
  readonly needsGroup: number
  /** Undecided lines plus live outside funds with no group. */
  readonly needsDecision: number
}

export function fundersCounts(
  sources: readonly ApiAidSourceRow[],
  funds: readonly ApiAidFund[],
  terms: readonly ApiAidFundTerms[],
  year: number
): FundersCounts {
  const t = termsFor(terms, year)
  const undecided = sources.filter((s) => s.side === 'undecided').length
  const needsGroup = funds.filter((f) => fundNeedsGroup(f, t.get(f.key))).length
  const archived = funds.filter(isArchived).length
  return {
    funds: funds.length - archived,
    archived,
    undecided,
    needsGroup,
    needsDecision: undecided + needsGroup,
  }
}

/** The switcher (design-language §18): short words with the counts inside, the long words in each title. */
export function fundersSwitcher(
  c: FundersCounts
): Array<{ value: FundersFilter; label: string; count: number; title: string }> {
  return [
    { value: 'all', label: 'All', count: c.funds, title: plural(c.funds, 'funder') },
    {
      value: 'decide',
      label: 'Needs a decision',
      count: c.needsDecision,
      title: `${plural(c.undecided, 'line')} to decide · ${plural(c.needsGroup, 'funder')} with no group`,
    },
  ]
}

function groupWordsOf(t: ApiAidFundTerms | undefined): string {
  if (t === undefined) return ''
  if (t.by_request) return "each request's program"
  return t.reporting_group_label
}

function fundRow(
  fund: ApiAidFund,
  t: ApiAidFundTerms | undefined,
  lines: readonly ApiAidSourceRow[]
): FundersFund {
  const archived = isArchived(fund)
  const paysLast = t?.side === 'outside' && t.pays_last
  return {
    kind: 'fund',
    id: `fund:${fund.key}`,
    fund,
    terms: t ?? null,
    side: sideOf(t),
    archived,
    lineNames: lines.length,
    lines: sumLines(lines),
    amount: sumAmount(lines),
    paysLast,
    incentive: t?.incentive === true,
    needsGroup: fundNeedsGroup(fund, t),
    groupWords: groupWordsOf(t),
    labelWords: t?.incentive === true ? 'Incentive' : 'Need-based',
    meta: [
      plural(lines.length, 'line name'),
      ...(paysLast ? ['pays last'] : []),
      ...(archived ? ['archived'] : []),
    ].join(' · '),
  }
}

/** How many lines a fund shows before "more" (the mock: three with money this season). */
const FIRST_LINES = 3

/** A fund's lines as the mock lists them: live ones first, biggest $ this season first, then the rest A–Z. */
const lineOrder = (a: ApiAidSourceRow, b: ApiAidSourceRow) =>
  Number(linesOf(b) > 0) - Number(linesOf(a) > 0) ||
  amountOf(b) - amountOf(a) ||
  a.description.localeCompare(b.description)

/**
 * The table's rows, in the mock's order. A fund's lines run live-first by $ this season (`lineOrder`); other lines
 * keep the server's order. Search matches a line's name or its fund's name (a fund hit shows all its lines) and
 * opens every collapsed list; while searching, a caption or head with no match under it is left out, so nothing
 * matching leaves no rows (the table's empty words).
 */
export function fundersRows(
  sources: readonly ApiAidSourceRow[],
  funds: readonly ApiAidFund[],
  terms: readonly ApiAidFundTerms[],
  year: number,
  filter: FundersFilter,
  query: string,
  view: FundersView = {}
): FundersRow[] {
  const t = termsFor(terms, year)
  const q = query.trim().toLowerCase()
  const hit = (text: string) => q === '' || text.toLowerCase().includes(q)
  const expanded = view.expanded ?? new Set<string>()
  const rows: FundersRow[] = []

  const byPayer = new Map<string, ApiAidSourceRow[]>()
  for (const s of sources)
    if (s.side !== 'undecided') byPayer.set(s.payer, [...(byPayer.get(s.payer) ?? []), s])
  const lineRow = (source: ApiAidSourceRow, fundKey: string | null): FundersLine => ({
    kind: 'line',
    id: `line:${source.id}`,
    source,
    fundKey,
  })

  const fundBlock = (fund: ApiAidFund) => {
    const all = [...(byPayer.get(fund.key) ?? [])].sort(lineOrder)
    const shown = all.filter((s) => hit(s.description) || hit(fund.name))
    if (q !== '' && shown.length === 0 && !hit(fund.name)) return
    rows.push(fundRow(fund, t.get(fund.key), all))
    const live = shown.filter((s) => linesOf(s) > 0)
    const first =
      expanded.has(fund.key) || q !== ''
        ? shown
        : live.length > FIRST_LINES
          ? live.slice(0, FIRST_LINES)
          : shown.length <= FIRST_LINES
            ? shown
            : live
    for (const s of first) rows.push(lineRow(s, fund.key))
    const rest = shown.filter((s) => !first.includes(s))
    if (rest.length === 0) return
    const nothing = rest.filter((s) => linesOf(s) === 0).length
    rows.push({
      kind: 'more',
      id: `more:${fund.key}`,
      fundKey: fund.key,
      hidden: rest.length,
      lines: sumLines(rest),
      amount: sumAmount(rest),
      words: `+ ${plural(rest.length, 'more line name')}${
        nothing === rest.length
          ? ', nothing this season'
          : nothing > 0
            ? ` (${String(nothing)} with nothing this season)`
            : ''
      }`,
    })
  }

  const live = funds.filter((f) => !isArchived(f))
  /** A fund the search finds: by its name, or by one of its lines. */
  const fundHit = (f: ApiAidFund) =>
    hit(f.name) || (byPayer.get(f.key) ?? []).some((s) => hit(s.description))
  const noGroup = live.filter((f) => fundNeedsGroup(f, t.get(f.key)) && fundHit(f)).sort(byName)
  /** A caption that, while searching, is taken back when nothing under it matched. */
  const caption = (row: FundersCaption | ArchivedCaption, fill: () => void) => {
    const at = rows.length
    rows.push(row)
    fill()
    if (q !== '' && rows.length === at + 1) rows.pop()
  }

  // 1. Needs a decision.
  const undecided = sources.filter((s) => s.side === 'undecided' && hit(s.description))
  if (undecided.length > 0 || noGroup.length > 0) {
    rows.push({
      kind: 'needs-decision-head',
      id: 'decide',
      undecided: undecided.length,
      needsGroup: noGroup.length,
      lines: sumLines(undecided),
      amount: sumAmount(undecided),
      words: [
        ...(undecided.length > 0
          ? [`say who pays for ${plural(undecided.length, 'line name')}`]
          : []),
        ...(noGroup.length > 0
          ? [`give ${plural(noGroup.length, 'funder')} a reporting group`]
          : []),
      ].join(' · '),
      meta: 'until then a line lowers no award and counts nowhere',
    })
    for (const s of undecided) rows.push(lineRow(s, null))
    if (filter === 'decide') for (const f of noGroup) fundBlock(f)
  }
  if (filter === 'decide') return rows

  // 2. The camp's own aid.
  caption(
    {
      kind: 'caption',
      id: 'caption:own',
      section: 'own',
      title: `${camp()}'s own aid`,
      meta: 'counts toward the budget',
    },
    () => {
      for (const f of live.filter((f) => sideOf(t.get(f.key)) === 'camp').sort(campOrder(t)))
        fundBlock(f)
    }
  )

  // 3. The outside funders, A–Z.
  caption(
    {
      kind: 'caption',
      id: 'caption:outside',
      section: 'outside',
      title: 'Outside funders',
      meta: `never in the budget · each lowers ${camp()}'s award dollar for dollar unless it pays last`,
    },
    () => {
      for (const f of live.filter((f) => sideOf(t.get(f.key)) === 'outside').sort(byName))
        fundBlock(f)
    }
  )

  // 4. Not aid.
  const notAid = sources.filter((s) => s.side === 'not_aid' && hit(s.description))
  if (notAid.length > 0) {
    rows.push({
      kind: 'caption',
      id: 'caption:not-aid',
      section: 'not-aid',
      title: 'Not aid',
      meta: 'shown so nothing is hidden · never counted',
    })
    rows.push({
      kind: 'not-aid-head',
      id: 'not-aid',
      count: notAid.length,
      words: plural(notAid.length, 'line name'),
    })
    if (view.notAidOpen === true || q !== '') for (const s of notAid) rows.push(lineRow(s, null))
  }

  // 5. Archived, when shown.
  if (view.showArchived === true) {
    caption(
      {
        kind: 'archived-caption',
        id: 'caption:archived',
        title: 'Archived',
        meta: 'hidden from the pickers · kept for history',
      },
      () => {
        for (const f of funds.filter(isArchived).sort(byName)) fundBlock(f)
      }
    )
  }
  return rows
}

/** One "Who pays" choice, with the fund and its season's terms behind it (none for Not aid). */
export interface WhoPaysOption extends AidPickerOption<string> {
  readonly fund: ApiAidFund | null
  readonly terms: ApiAidFundTerms | null
}

/**
 * The "Who pays" picker (mock `whoOpts`): the camp's own funds, the outside ones A–Z, then Not aid; never an
 * archived fund. `canPickCampSide` false (development, §9) leaves out the camp's own funds.
 */
export function whoPaysOptions(
  funds: readonly ApiAidFund[],
  terms: readonly ApiAidFundTerms[],
  year: number,
  canPickCampSide: boolean
): WhoPaysOption[] {
  const t = termsFor(terms, year)
  const live = funds.filter((f) => !isArchived(f))
  const own = canPickCampSide
    ? live
        .filter((f) => sideOf(t.get(f.key)) === 'camp')
        .sort(campOrder(t))
        .map((f) => ({
          value: f.key,
          label: f.name + (t.get(f.key)?.incentive === true ? ' · incentive' : ''),
          group: `${camp()}'s own aid · counts toward the budget`,
          fund: f,
          terms: t.get(f.key) ?? null,
        }))
    : []
  const outside = live
    .filter((f) => sideOf(t.get(f.key)) === 'outside')
    .sort(byName)
    .map((f) => ({
      value: f.key,
      label: f.name + (t.get(f.key)?.pays_last === true ? ' · pays last' : ''),
      group: `Outside funders · lower ${camp()}'s award`,
      fund: f,
      terms: t.get(f.key) ?? null,
    }))
  return [
    ...own,
    ...outside,
    { value: NOT_AID, label: 'Not aid (never counted)', group: 'Neither', fund: null, terms: null },
  ]
}

/** A line the camp pays: only finance may move it, so it reads as read-only for development (§9). */
export const payerIsCampSide = (source: ApiAidSourceRow) => source.side === 'camp'

/** Whether this person may change who pays this line (`canPickCampSide`: they hold `rules`). */
export const canChangeWhoPays = (source: ApiAidSourceRow, canPickCampSide: boolean) =>
  canPickCampSide || !payerIsCampSide(source)

/** One run of the consequence sentence; `bold` where the mock draws `<b>`. */
export interface ConsequenceSegment {
  readonly text: string
  readonly bold?: boolean
}

const b = (text: string): ConsequenceSegment => ({ text, bold: true })
const plain = (text: string): ConsequenceSegment => ({ text })

/** What picking `option` does (the mock's `consequence()`), in runs, with the mock's bold words marked. */
export function consequenceSegments(option: WhoPaysOption | undefined): ConsequenceSegment[] {
  if (option === undefined || option.value === '') {
    return [plain('Pick who pays. Until then it lowers no award and counts nowhere.')]
  }
  if (option.value === NOT_AID) {
    return [
      b('Not aid:'),
      plain(' never counted, never lowers an award. It stays listed under Not aid.'),
    ]
  }
  const name = option.fund?.name ?? option.label
  const t = option.terms
  const group =
    t?.by_request === true
      ? "each request's program"
      : t !== null && t.reporting_group_label !== ''
        ? t.reporting_group_label
        : 'no reporting group yet'
  const reported = ` Reported under ${group}, ${t?.incentive === true ? 'incentive' : 'need-based'}.`
  if (t?.side === 'camp') {
    return [
      plain('It joins '),
      b(name),
      plain(': '),
      b(`${camp()}'s own aid`),
      plain(', so it '),
      b('counts toward the budget'),
      plain(` and comes out of what's left.${reported}`),
    ]
  }
  if (t?.pays_last === true) {
    return [
      plain('It joins '),
      b(name),
      plain(', which '),
      b('pays last'),
      plain(`: ${camp()} awards first and this funder covers what's left.${reported}`),
    ]
  }
  return [
    plain('It joins '),
    b(name),
    plain(': outside money, so it '),
    b(`lowers ${camp()}'s award dollar for dollar`),
    plain(` and never touches the budget.${reported}`),
  ]
}

/** What picking `option` does, in plain words (the segments joined). */
export function consequenceWords(option: WhoPaysOption | undefined): string {
  return consequenceSegments(option)
    .map((s) => s.text)
    .join('')
}

/**
 * The read-only "Covers" under a fund's reporting group: its program families in the shared program words
 * (`names`, normally `programWords`), in the family order. "" when it covers none.
 */
export function coversWords(
  families: readonly string[],
  names: Readonly<Record<string, string>> = {}
): string {
  if (families.length === 0) return ''
  const sorted = [...families].sort((a, b) => familyRank(a) - familyRank(b) || a.localeCompare(b))
  return `Covers: ${sorted.map((f) => programLabel(names, f)).join(', ')}`
}

/** What a fund's season settings hold while typed. */
export interface FundTermsDraft {
  /** A pool key, or null for no group. */
  readonly reportingGroup: string | null
  readonly incentive: boolean
  readonly paysLast: boolean
  readonly note: string
}

/**
 * The terms save's body: only what changed, since an omitted term keeps its stored value (the route is a patch),
 * and the note when one is typed. A fund read with "several groups" (no single group) keeps them unless a group
 * is picked.
 */
export function termsPatch(before: ApiAidFundTerms, draft: FundTermsDraft): ApiAidFundTermsIn {
  const note = draft.note.trim()
  return {
    ...(draft.reportingGroup !== before.reporting_group
      ? { reporting_group: draft.reportingGroup }
      : {}),
    ...(draft.incentive !== before.incentive ? { incentive: draft.incentive } : {}),
    ...(draft.paysLast !== before.pays_last ? { pays_last: draft.paysLast } : {}),
    ...(note === '' ? {} : { note }),
  }
}

export function fundersCsvName(year: number, filter: FundersFilter): string {
  return aidCsvFilename({
    surface: 'money',
    view: 'funders',
    filters: filter === 'all' ? [] : [filter],
    season: year,
  })
}
