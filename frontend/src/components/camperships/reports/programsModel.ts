/**
 * Statistics' By session table (spec §9.3; RPT-11; the approved final mock reports-statistics.html; once
 * Reports › Programs): one row per session, grouped by pool with the server's subtotals, then its total;
 * an award table narrows it to that table's pools. Round 1 and Round 2 carry the
 * sheet's six columns, Round 3 two, then total awarded. Pure; every figure is the server's (D21),
 * subtotals are its pooled ratios. Sessions and pools are named by the server (the rules). Each block's
 * Apps opens the requests behind it (slice 4 J, #2974's `/programs/requests`).
 */
import { createElement } from 'react'

import type {
  ApiAidProgramPool,
  ApiAidProgramRow,
  ApiAidPrograms,
  ApiAidRoundBlock,
} from '../../../types/api-types'
import type { AidView } from '../view/asOf'
import { aidCsvFilename } from '../export/csvName'
import { awardsNotRecordedWords } from '../shell/AwardsNotRecorded'
import { BASIS_WORDS } from './basis'
import type { ReportHeading } from '../../../kit/report'
import {
  countValue,
  averageValue,
  moneyValue,
  pctValue,
  textValue,
  type ReportColumn,
  type ReportRow,
  type ReportValue,
} from '../../../kit/report'
import type { AidRequestSet } from '../../../services/camperships/aidApi'
import type { ReportAddress } from '../requests/reportFilter'
import { requestSetParam } from '../season/scenarios/controlsModel'
import { aidCellShortName } from '../sessions/sessionShort'
import { requestSetQuery } from './reportParams'
import { SessionNameCell } from './SessionNameCell'
import { sessionNameTitle } from './sessionNameTitle'
import type { LinkOf, NoteOf } from './statisticsModel'

export function programColumns(noteOf: NoteOf): ReportColumn[] {
  // The mock's widths: a long session name takes the rest; four ratio headers per block may wrap.
  const six = (
    group: string,
    asked: string,
    w: readonly [number, number, number, number, number, number]
  ): ReportColumn[] => [
    {
      key: `${group}-apps`,
      header: 'Apps',
      group,
      note: noteOf('apps'),
      divider: 'before',
      width: w[0],
    },
    { key: `${group}-requested`, header: asked, group, width: w[1] },
    // the raw sum beside the capped one: in Copy and Download CSV only (owner A3, 2026-10-09)
    { key: `${group}-requestedTyped`, header: `${asked} (as typed)`, group, exportOnly: true },
    { key: `${group}-awarded`, header: 'Awarded', group, note: noteOf('awarded'), width: w[2] },
    { key: `${group}-avgRequest`, header: 'Avg request', group, wrap: true, width: w[3] },
    {
      key: `${group}-avgAward`,
      header: 'Avg award',
      group,
      note: noteOf('average_award'),
      wrap: true,
      width: w[4],
    },
    {
      key: `${group}-pct`,
      header: '% awarded',
      group,
      note: noteOf('pct_of_ask'),
      wrap: true,
      width: w[5],
    },
  ]
  return [
    { key: 'session', header: 'Session' },
    ...six('Round 1', 'Requested', [56, 84, 84, 66, 66, 70]),
    ...six('Round 2 (appeals)', 'Asked', [50, 70, 76, 62, 62, 70]),
    { key: 'r3-apps', header: 'Apps', group: 'Round 3', divider: 'before', width: 48 },
    { key: 'r3-awarded', header: 'Awarded', group: 'Round 3', width: 72 },
    {
      key: 'total',
      header: 'Total awarded',
      divider: 'before',
      wrap: true,
      strong: true, // the mock draws every Total awarded figure bold
      width: 84,
      title: 'Rounds 1–3 Posted, net of clawbacks',
    },
  ]
}

function sixCells(block: ApiAidRoundBlock): ReportValue[] {
  return [
    countValue(block.apps),
    moneyValue(block.requested),
    moneyValue(block.requested_as_typed),
    moneyValue(block.awarded),
    averageValue(block.average_request),
    averageValue(block.average_award),
    pctValue(block.pct_awarded),
  ]
}

/** Each round block's Apps cell, by column key: Round 1's, Round 2's, Round 3's (see `programColumns`). */
const APPS_CELLS = [
  ['Round 1-apps', '1'],
  ['Round 2 (appeals)-apps', '2'],
  ['r3-apps', '3'],
] as const

/** A row's Apps links: `part` names the row (#2974: session, subtotal, total), one per round block. */
function appsLinks(
  requestSet: AidRequestSet,
  part: Readonly<Record<string, string>>,
  linkOf: LinkOf
): Record<number, string> {
  const links: Record<number, string> = {}
  const keys = programColumns(() => null).map((c) => c.key)
  for (const [key, block] of APPS_CELLS) {
    const cell = keys.indexOf(key)
    const address: ReportAddress = {
      report: 'programs',
      query: { ...requestSetQuery(requestSet), ...part, block, count: 'apps' },
    }
    links[cell] = linkOf(address)
  }
  return links
}

function cells(label: ReportValue, row: ApiAidProgramRow): ReportValue[] {
  return [
    label,
    ...sixCells(row.round1),
    ...sixCells(row.round2),
    countValue(row.round3.apps),
    moneyValue(row.round3.awarded),
    moneyValue(row.total_awarded),
  ]
}

/** The award table chosen, as the session rows filter by it: its pools and its (full) name. */
export interface SessionTableChoice {
  readonly pools: readonly string[]
  readonly label: string
}

const POOLED = 'subtotals and this total are pooled ratios, not averages of the rows'

/**
 * The rows: each pool's heading, sessions and subtotal, then the total. With an award table chosen, only
 * the pool groups that table sits in (the no-pool group never), and the total is that table's: the single
 * pool's own server subtotal. Over several pools there is no server total and a client sum would be an
 * estimate (D21), so there is no total row.
 */
export function programRows(
  programs: ApiAidPrograms,
  requestSet: AidRequestSet,
  linkOf: LinkOf,
  table: SessionTableChoice | null = null
): ReportRow[] {
  const rows: ReportRow[] = []
  const set = programs.request_set
  const counts = set === null ? '' : `: counts only ${set.label}`
  const groups: readonly ApiAidProgramPool[] =
    table === null
      ? programs.pools
      : programs.pools.filter((g) => g.pool !== null && table.pools.includes(g.pool))
  for (const pool of groups) {
    const key = pool.pool ?? 'none'
    // the no-pool group is the route's pool-absent group
    const inPool: Record<string, string> = pool.pool === null ? {} : { pool: pool.pool }
    const family = pool.sessions.some((s) => (s.session_type ?? '') === 'family')
    rows.push({
      key: `heading-${key}`,
      kind: 'heading',
      cells: [textValue(pool.pool_label)],
      meta: `${String(pool.sessions.length)} session${pool.sessions.length === 1 ? '' : 's'}${family ? ' · Family Camp apps count households' : ''}`,
    })
    pool.sessions.forEach((session, index) => {
      const type = session.session_type ?? ''
      // A shared row (SCIT: Counselor + Specialist In-Training, owner 2026-10-10) always reads short; the words
      // and the title keep every full name.
      const shared = (session.session_cm_ids ?? []).length > 1
      rows.push({
        key: `session-${key}-${String(session.session_cm_id)}-${String(index)}`,
        // "Session not matched" sits in the no-pool group: muted italic, as the mock draws it
        kind: pool.pool === null ? 'end' : 'body',
        cells: cells(
          {
            ...textValue(session.session_name),
            title: sessionNameTitle(session.session_name, type),
            display: shared
              ? aidCellShortName(session.session_name, type, programs.year)
              : createElement(SessionNameCell, {
                  name: session.session_name,
                  sessionType: type,
                  year: programs.year,
                }),
          },
          session
        ),
        // session 0 is "session not matched": the route takes it as such
        links: appsLinks(
          requestSet,
          { part: 'session', ...inPool, session: String(session.session_cm_id) },
          linkOf
        ),
      })
    })
    rows.push({
      key: `subtotal-${key}`,
      kind: 'subtotal',
      cells: cells(
        {
          ...textValue(`${pool.pool_label} subtotal`),
          twoLines: true, // the mock's .cf-cut2: "Weekend Programs subtotal" shows in full over two lines
          title: `${pool.pool_label} subtotal: pooled ratios, not averages of the rows`,
        },
        pool.subtotal
      ),
      links: appsLinks(requestSet, { part: 'subtotal', ...inPool }, linkOf),
    })
  }
  if (table === null) {
    rows.push(
      totalRow(
        programs.total,
        programs.total.session_name,
        counts,
        { part: 'total' },
        requestSet,
        linkOf
      )
    )
  } else if (groups.length === 1 && groups[0] !== undefined && groups[0].pool !== null) {
    const only = groups[0]
    const pool = groups[0].pool
    rows.push(
      totalRow(only.subtotal, table.label, counts, { part: 'subtotal', pool }, requestSet, linkOf)
    )
  }
  return rows
}

function totalRow(
  source: ApiAidProgramRow,
  label: string,
  counts: string,
  part: Readonly<Record<string, string>>,
  requestSet: AidRequestSet,
  linkOf: LinkOf
): ReportRow {
  return {
    key: 'total',
    kind: 'total',
    // no basis badge: this single-season report is all Posted, and the pill shows only on mixed-basis reports (isMixedBasis)
    cells: cells({ ...textValue(label), title: `${label}${counts} · ${POOLED}` }, source),
    links: appsLinks(requestSet, part, linkOf),
  }
}

/** How many requests Requested and Asked counted at their session's cost (owner A3), as the footnote lines. */
export function programsNotes(programs: {
  readonly requests_capped?: number | undefined
}): string[] {
  const n = programs.requests_capped ?? 0
  if (n === 0) return []
  const noun = n === 1 ? 'request above its' : 'requests above their'
  return [`Requested and Asked: ${String(n)} ${noun} session's cost counted at the cost.`]
}

export function programsHeading(programs: ApiAidPrograms): ReportHeading {
  const unrecorded = awardsNotRecordedWords(programs, programs.total.round1.apps === null)
  const notes = [...(unrecorded === null ? [] : [unrecorded]), ...programsNotes(programs)]
  return {
    title: 'By session',
    season: programs.year,
    figuresOn: programs.figures_on,
    live: programs.as_of === null,
    basis: BASIS_WORDS.P,
    requestSet: programs.request_set?.label ?? null,
    ...(notes.length === 0 ? {} : { notes }),
  }
}

/** The By session view's URL (D15): the request set, and the award table its rows are narrowed to. */
export function programsLinkParams(
  requestSet: AidRequestSet,
  table: string | null = null
): Record<string, string> {
  const through = requestSetParam(requestSet)
  return {
    rows: 'session',
    ...(table === null ? {} : { table }),
    ...(through === null ? {} : { through }),
  }
}

export function programsCsvName(
  view: AidView,
  requestSet: AidRequestSet,
  table: string | null = null
): string {
  const through = requestSetParam(requestSet)
  return aidCsvFilename({
    surface: 'reports',
    view: 'statistics-by-session',
    filters: [
      ...(table === null ? [] : [table]),
      ...(through === null ? [] : [`through-${through}`]),
    ],
    season: view.year,
    asOf: view.asOf.kind === 'past' ? view.asOf.date : null,
  })
}
