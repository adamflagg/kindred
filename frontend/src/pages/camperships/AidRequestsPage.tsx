import { ListChecks } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router'

import { QueryGuard } from '../../kit/QueryGuard'
import { aidHref } from '../../components/camperships/view/asOf'
import type { TableRowNav } from '../../kit/DataTable'
import { campToday } from '../../kit/dates'
import { KIT_BTN2, KIT_LINK_SM } from '../../kit/tokens'
import { FilterChip, Toolbar } from '../../kit/Toolbar'
import { EMPTY_NOTE_KEPT } from '../../components/camperships/editor/editor'
import type { EditorSave } from '../../components/camperships/editor/RequestEditor'
import { useEditorWalk } from '../../components/camperships/editor/useEditorWalk'
import { toPlaceHref } from '../../components/camperships/money/moneyTabs'
import { BulkConfirmDialog } from '../../components/camperships/requests/BulkConfirmDialog'
import { IntakeBandLink } from '../../components/camperships/intake/IntakeBandLink'
import { askDay, askNote } from '../../components/camperships/requests/gridEditor'
import { GridEditorRow } from '../../components/camperships/requests/GridEditorRow'
import { GridFiltersBar, ShowIdsToggle } from '../../components/camperships/requests/GridFiltersBar'
import { MarchFileItem } from '../../components/camperships/requests/MarchFileButton'
import { useMarchFile } from '../../components/camperships/requests/useMarchFile'
import {
  RequestsGrid,
  type HouseholdLinks,
} from '../../components/camperships/requests/RequestsGrid'
import { opRequestIds } from '../../components/camperships/requests/opFilter'
import { programGroups } from '../../components/camperships/requests/programLabel'
import {
  bothIds,
  reportParam,
  reportRequestIds,
} from '../../components/camperships/requests/reportFilter'
import { linkChips } from '../../components/camperships/requests/linkChips'
import {
  requestsStatus,
  type SaveFailure,
  type TickResult,
} from '../../components/camperships/requests/requestsStatus'
import { StatusSlot } from '../../components/camperships/requests/StatusSlot'
import { LISTED_CHIPS, todayRequestIds } from '../../components/camperships/requests/todayFilter'
import { RequestViewNav } from '../../components/camperships/requests/RequestViewNav'
import { FIGURE_PARAMS, figureParam } from '../../components/camperships/requests/seasonFigure'
import {
  lensCounts,
  lensRows,
  stripCsvName,
  type RequestLens,
} from '../../components/camperships/requests/strip'
import {
  hiddenTicks,
  tickedLine,
  tickPlan,
  type TickAction,
  type TickPlan,
} from '../../components/camperships/requests/ticks'
import {
  useGridParams,
  type GridParamName,
} from '../../components/camperships/requests/useGridParams'
import {
  filterRows,
  viewCounts,
  type GridFilters,
  type RequestView,
} from '../../components/camperships/requests/views'
import { camperLabel } from '../../components/camperships/requests/cells'
import { listOutside, OUTSIDE_FOOTNOTE } from '../../components/camperships/requests/outside'
import { AidDefinitionNotes } from '../../components/camperships/shell/AidDefinitionNotes'
import { LINE_WORDS } from '../../components/camperships/today/todayModel'
import { PageHead } from '../../kit/PageHead'
import { EmptyPanel } from '../../kit/States'
import { AidPageBand } from '../../components/camperships/shell/AidPageBand'
import { Permission } from '../../constants/permissions'
import { aidTinyNamer } from '../../components/camperships/sessions/sessionShort'
import { useAidAsOf } from '../../hooks/camperships/useAidAsOf'
import { useAidGrid } from '../../hooks/camperships/useAidGrid'
import { useAidHistoryOperation } from '../../hooks/camperships/useAidHistory'
import { useAidReportRequests } from '../../hooks/camperships/useAidReportRequests'
import { useAidToday } from '../../hooks/camperships/useAidToday'
import { useAidDefinitions } from '../../hooks/camperships/useAidDefinitions'
import { useAidApprovedRules } from '../../hooks/camperships/useAidRules'
import { useAidSessionRecords } from '../../hooks/camperships/useAidSessionNames'
import { useAidKeyAsk, useAidTickPosted } from '../../hooks/camperships/useAidWrites'
import { usePermissions } from '../../hooks/usePermissions'
import { useYear } from '../../hooks/useCurrentYear'
import { hasStatus } from '../../services/camperships/aidApi'
import type { ApiAidGridRow, ApiAidPostedIn, ApiAidWriteOut } from '../../types/api-types'

/** The URL's filters that name exact requests; the household page's walk reads none of them. */
const ID_FILTERS: readonly string[] = ['op', 'report', 'today']

/**
 * `/aid/requests` (§6.1, §6.2): the spine. One read, every view filtered from it in memory (D21,
 * §10). The view, the filters and Show IDs live in the URL (§3.6). The highlighted row is sync state,
 * mirrored to the URL (Decision 2; Ruling 2026-10-01 (plan review) I2).
 */
export default function AidRequestsPage() {
  const year = useYear()
  const asOf = useAidAsOf()
  const navigate = useNavigate()
  const {
    view,
    lens,
    stage,
    program,
    pool,
    round,
    live: liveOnly,
    figure,
    op,
    report,
    today: todayLine,
    showIds,
    sort,
    group,
    row: rowParam,
    setParam,
    setParams,
  } = useGridParams()
  const grid = useAidGrid()
  // Until the season's sessions are read, each row still prints its tiny name; only a shared one waits.
  const seasonSessions = useAidSessionRecords(year)
  const sessionOf = useMemo(
    () => aidTinyNamer([...(seasonSessions?.values() ?? [])]),
    [seasonSessions]
  )
  const opRead = useAidHistoryOperation(op ?? '', { enabled: op !== null })
  // While the operation loads (or failed), an empty set: the grid shows none of its rows rather than all of them.
  const opIds = useMemo(
    () => (op === null ? null : (opRequestIds(opRead.data) ?? new Set<string>())),
    [op, opRead.data]
  )
  // A Reports count's requests (slice 4 J): the same empty set while the ids read is out or failed.
  const reportRead = useAidReportRequests(report)
  const reportIds = useMemo(
    () => (report === null ? null : (reportRequestIds(reportRead.data) ?? new Set<string>())),
    [report, reportRead.data]
  )
  // A Today line's requests (Today › Open): the same empty set while Today is out, failed or has no such line.
  const todayRead = useAidToday({ enabled: todayLine !== null })
  const todayListed = useMemo(
    () =>
      todayLine === null || todayRead.data === undefined
        ? null
        : todayRequestIds(todayRead.data, todayLine),
    [todayLine, todayRead.data]
  )
  const ids = useMemo(
    () =>
      bothIds(
        bothIds(opIds, reportIds),
        todayLine === null ? null : (todayListed ?? new Set<string>())
      ),
    [opIds, reportIds, todayLine, todayListed]
  )
  const reportFailed = reportRead.data === undefined && reportRead.error !== null
  // The chip says the operation is being read, or failed, rather than "The 0 requests" (a 404 has its own words).
  const opFailed =
    opRead.data === undefined && opRead.error !== null && !hasStatus(opRead.error, 404)
  const opState =
    opRead.data !== undefined
      ? 'ready'
      : hasStatus(opRead.error, 404)
        ? 'missing'
        : opFailed
          ? 'failed'
          : 'reading'
  // The rules name their programs and pools. A failed or missing read never blocks the grid: keys spelled out.
  const approvedRules = useAidApprovedRules(null)
  const today = campToday()
  const viewState = useMemo(() => ({ year, asOf }), [year, asOf])

  // I2: a ↓ must move on React's sync lane, not a router transition, so the next row's editor has
  // focus before the next key. Seeded once from ?row=; the URL follows below, with replace.
  const [highlighted, setHighlighted] = useState<string | null>(rowParam)
  // The URL follows each highlight move directly (replace); nothing mirrors it in an effect, so
  // nothing can race a navigation that follows.
  // The last key `onHighlight` set, so "Go back" can tell whether the walk really moved there.
  const lastMoved = useRef<string | null>(null)
  const onHighlight = useCallback(
    (key: string | null) => {
      lastMoved.current = key
      setHighlighted(key)
      setParam('row', key)
    },
    [setParam]
  )

  const rows = grid.data?.rows
  // A past-date read carries `as_of`; its rows' queues are null (Decision 11).
  const live = !grid.data?.as_of
  // CLOSED-SEASONS-DONE (owner ruling NG-01): a closed season is history. The server says so (`season_done`) and
  // refuses its writes; here nothing that works is offered, and the strip counts its requests in one Closed chip.
  const closed = grid.data?.season_done === true
  const closedCount = useMemo(
    () => (closed ? (rows ?? []).filter((r) => r.stage?.code === 'closed').length : null),
    [closed, rows]
  )
  const filters = useMemo(
    (): GridFilters => ({ program, pool, round, live: liveOnly, figure, ids }),
    [program, pool, round, liveOnly, figure, ids]
  )
  // The lens narrows every row and count (T4, RULED P2); each lens counts itself over the filters.
  const lensed = useMemo(() => (rows ? lensRows(rows, lens) : undefined), [rows, lens])
  const visible = useMemo(
    () => (lensed ? filterRows(lensed, view.key, filters) : []),
    [lensed, view.key, filters]
  )
  // Footnote 5 (spec §12.2): only when the rows shown hold outside money.
  const outsideNotes = useMemo(
    () => (listOutside(visible) > 0 ? [OUTSIDE_FOOTNOTE] : []),
    [visible]
  )
  // The registry's notes, so a marked header (Decided¹, Posted², CM ✓³, Cost⁴) carries its number and
  // the note's words (§12); the outside note, drawn client-side, is numbered after them.
  const definitions = useAidDefinitions('requests')
  const { entries: noteEntries, notes: registryNotes } = definitions
  // `entries` and `notes` are the same list, memoised by the hook, so the page's memo stays stable.
  const noteMarks = useMemo(
    () =>
      Object.fromEntries(
        noteEntries.map((entry, i) => [
          entry.key,
          { n: registryNotes[i]?.n ?? i + 1, title: entry.text },
        ])
      ),
    [noteEntries, registryNotes]
  )
  // AidDefinitionNotes lists the outside note only once the registry has loaded (or a refetch failed
  // over loaded notes); until then a mark would point at a note that isn't there.
  const notesListed =
    !definitions.isPending && !(definitions.error && definitions.notes.length === 0)
  const outsideMark = useMemo(
    () => (notesListed ? { n: definitions.notes.length + 1, title: OUTSIDE_FOOTNOTE } : undefined),
    [notesListed, definitions.notes.length]
  )
  const counts = useMemo(
    () => (lensed ? viewCounts(lensed, filters, live) : null),
    [lensed, filters, live]
  )
  const countsByLens = useMemo(
    () => (rows ? lensCounts(rows, filters, live) : null),
    [rows, filters, live]
  )
  // T6: one Program dropdown, each budget pool a heading over its programs.
  const groups = useMemo(
    () =>
      programGroups(
        (rows ?? [])
          // A row the rules do not price (no program) is in no group: it is only under All.
          .filter((r) => r.program_key !== null)
          .map((r) => ({
            family: r.program_family ?? 'other',
            label: r.program_family_label ?? '',
            pool: r.pool,
          })),
        approvedRules.data
      ),
    [rows, approvedRules.data]
  )

  const { hasPermission } = usePermissions()
  // Casework edits a live read of an open season only: a past date shows what was, and a closed season is history.
  const canWork = hasPermission(Permission.FINANCIAL_AID_CASEWORK) && live && !closed
  // P-21, rework R1: Download CSV's menu offers the March File on Needs an offer with R1 lit, for casework
  // on a live read: a past date never offers the file.
  const march = useMarchFile(year)
  const marchOffered = view.key === 'needs_offer' && round === 1 && canWork
  const { mutateAsync: keyAsk } = useAidKeyAsk()
  // The hand Posted tick (#2996): the existing Posted write, one round at its decided amount.
  const { mutateAsync: tickPosted } = useAidTickPosted()
  const markPosted = useCallback(
    (r: ApiAidGridRow, round: number, amount: number, match?: boolean) => {
      if (round !== 1 && round !== 2 && round !== 3)
        return Promise.reject(new Error('No such round'))
      // A late match's own tick (its reason's `match`): the match, Round 1 only.
      const row: ApiAidPostedIn['rows'][number] = { request_id: r.request_id, round, amount }
      return tickPosted({ year, body: { rows: [match === true ? { ...row, match: true } : row] } })
    },
    [tickPosted, year]
  )
  // The rows now, for `save`, which must stay stable (the walk and the table's key listener follow it).
  const rowsNow = useRef(rows)
  useEffect(() => {
    rowsNow.current = rows
  }, [rows])
  const save = useCallback(
    async (requestId: string, entry: EditorSave) => {
      const row = rowsNow.current?.find((r) => r.request_id === requestId)
      const out = await keyAsk({
        requestId,
        // Decision 14: a first appeal is dated the day it is keyed, camp time; a correction keeps that day.
        body: { round: 2, amount: entry.amount, asked_on: askDay(row, 2), note: entry.reason },
      })
      if (out.written === 0 && entry.reason === '' && row && askNote(row, 2))
        throw new Error(EMPTY_NOTE_KEPT)
    },
    [keyAsk]
  )
  // Build ruling 2: a failure on a row the read no longer has is pruned, so it can't block a leave.
  const rowKeys = useMemo(() => new Set((rows ?? []).map((r) => r.request_id)), [rows])
  // The page's own `onHighlight`, never the bare setter: every walk move (↓, a jump back, Go back,
  // Esc) must write `?row=` too, or Back lands on a stale row (PR 2 final review, "PR 3 seams").
  const walk = useEditorWalk({ highlighted, setHighlighted: onHighlight, save, rowKeys })
  // Every way out the page owns saves first (Decision 4; I4). Without the walk, it just goes.
  const { leave } = walk
  // `leave` is stable while `onHighlight` and `save` are, so no ref is needed.
  const leaveThen = useCallback(
    (rowKey: string | null, go: () => void) => {
      if (canWork) leave(rowKey, go)
      else {
        if (rowKey !== null) onHighlight(rowKey)
        go()
      }
    },
    [canWork, leave, onHighlight]
  )
  // Bulk ticks (§4.10). Ticks persist across a search, a view and a filter (owner ruling
  // 2026-10-02): the selection is request ids, and what a tick does is chosen at the toolbar's Check
  // Accepted…, not by the view, so a row ticked anywhere means the same thing everywhere.
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set())
  const [plan, setPlan] = useState<TickPlan | null>(null)
  const [result, setResult] = useState<TickResult | null>(null)
  // The rows the table's search matches, told by the table (it owns the search); null until it has.
  const [matching, setMatching] = useState<ReadonlySet<string> | null>(null)
  const onMatchingChange = useCallback(
    (keys: ReadonlySet<string>) =>
      setMatching((prev) =>
        prev?.size === keys.size && [...keys].every((k) => prev.has(k)) ? prev : keys
      ),
    []
  )
  // The rows in a group the table has folded, told by the table.
  const [foldedRows, setFoldedRows] = useState<ReadonlySet<string>>(() => new Set())
  const onFoldedChange = useCallback(
    (keys: ReadonlySet<string>) =>
      setFoldedRows((prev) =>
        prev.size === keys.size && [...keys].every((k) => prev.has(k)) ? prev : keys
      ),
    []
  )
  // Every ticked row the read still has, on screen or not.
  const selectedRows = useMemo(
    () => (rows ? rows.filter((r) => selected.has(r.request_id)) : []),
    [rows, selected]
  )
  // Ticked, but not on screen: the search, the view or a filter hides it.
  const visibleKeys = useMemo(() => new Set(visible.map((r) => r.request_id)), [visible])
  const hiddenKeys = useMemo(
    () =>
      hiddenTicks(
        selectedRows.map((r) => r.request_id),
        matching,
        visibleKeys
      ),
    [selectedRows, matching, visibleKeys]
  )
  // A tick leaves through the walk's save-first exit like every page-owned exit (Decision 4; F2-4):
  // a typed ask on the row is saved first, a failed save opens nothing. The plan is then built in the
  // next render from the rows as they stand after that save, never from the click's stale closure.
  const [tickRequest, setTickRequest] = useState<{
    keys: readonly string[]
    action: TickAction
  } | null>(null)
  const startTick = useCallback(
    (keys: readonly string[], action: TickAction) =>
      leaveThen(null, () => {
        setResult(null)
        setTickRequest({ keys, action })
      }),
    [leaveThen]
  )
  if (tickRequest !== null) {
    const asked = new Set(tickRequest.keys)
    setTickRequest(null)
    setPlan(
      tickPlan(
        (rows ?? []).filter((r) => asked.has(r.request_id)),
        tickRequest.action,
        new Set([...asked].filter((k) => hiddenKeys.has(k))),
        sessionOf
      )
    )
  }
  const onTick = useCallback(
    (r: ApiAidGridRow, action: TickAction) => startTick([r.request_id], action),
    [startTick]
  )
  // A checkbox is an exit like ↓ and a filter (A18): what is typed on the open row is saved first,
  // then the selection changes. A failed save keeps the person here and leaves the box as it was.
  const changeSelected = useCallback(
    (next: ReadonlySet<string>) => leaveThen(null, () => setSelected(next)),
    [leaveThen]
  )
  const closePlan = useCallback(() => setPlan(null), [])
  const tickDone = useCallback(
    (words: string, out: ApiAidWriteOut) => {
      // Only the rows this tick wrote leave the selection: the person may have changed it while
      // the write was in flight, and a row that had nothing to tick stays selected.
      const ticked = new Set((plan?.rows ?? []).map((r) => r.requestId))
      setSelected((current) => new Set([...current].filter((key) => !ticked.has(key))))
      setResult({
        words,
        lines: (plan?.rows ?? []).map(tickedLine),
        someAlreadyTicked: out.unchanged > 0,
        nothingChanged: out.written === 0,
      })
      setPlan(null)
    },
    [plan]
  )
  const changeFilter = useCallback(
    (name: GridParamName, value: string | null) => leaveThen(null, () => setParam(name, value)),
    [leaveThen, setParam]
  )
  const onProgramPool = useCallback(
    (nextPool: string | null, nextProgram: string | null) =>
      leaveThen(null, () => setParams({ pool: nextPool, program: nextProgram })),
    [leaveThen, setParams]
  )
  // A Season figure chip's ✕ (§6; owner 10-06): the figure goes; the other filters keep their own
  // controls and chips.
  const clearFigure = useCallback(
    () =>
      leaveThen(null, () =>
        setParams(Object.fromEntries(FIGURE_PARAMS.map((name) => [name, null])))
      ),
    [leaveThen, setParams]
  )
  const openView = useCallback(
    (href: string) => leaveThen(null, () => void navigate(href)),
    [leaveThen, navigate]
  )
  const byKey = useMemo(() => new Map((rows ?? []).map((r) => [r.request_id, r] as const)), [rows])
  // "Go back" (Decision 3): a click on that row (ruling B). A row the view or a filter hides is
  // brought back on All (no `view` param: All is its absence) with no filters first (the PR 1 final review: `keep` would leave it hidden).
  // A row the table's search hides needs nothing: DataTable keeps the highlighted row through a
  // search (PR 1), out of the totals, group counts and CSV.
  const goBack = (key: string) => {
    lastMoved.current = null
    // Move first: the walk's own `?row=` replace reads the URL as rendered, so a navigation made
    // before it would be overwritten. The push after it carries `row` itself and wins.
    walk.onHighlight(key)
    // Read through a function: TypeScript would narrow the ref to the null just written above.
    const movedTo = (): string | null => lastMoved.current
    // Already highlighted counts too: a failed ↓ jumps back to its row before Go back is clicked.
    if ((movedTo() === key || highlighted === key) && !visibleKeys.has(key)) {
      void navigate(
        aidHref('/aid/requests', viewState, {
          row: key,
          ...(showIds ? { ids: '1' } : {}),
        })
      )
    }
  }

  // The filters and Show IDs travel with every link out (view links, and the household page and
  // back: M5). Built with spreads: the index-signature dot form is a tsc error here (I1).
  const keep = useMemo(
    (): Record<string, string> => ({
      ...(program !== null ? { program } : {}),
      ...(pool !== null ? { pool } : {}),
      ...(round !== null ? { round: String(round) } : {}),
      ...(figure !== null ? figureParam(figure) : {}),
      ...(liveOnly ? { live: '1' } : {}),
      ...(showIds ? { ids: '1' } : {}),
      ...(op !== null ? { op } : {}),
      ...(report !== null ? { report: reportParam(report) } : {}),
      ...(todayLine !== null ? { today: todayLine } : {}),
    }),
    [program, pool, round, figure, liveOnly, showIds, op, report, todayLine]
  )
  // One scheme (owner ruling 2026-10-03): `?view=<stage slug>` and `?lens=appeals`, each absent
  // for none. A stage link keeps the lens; a lens link clears the stage.
  const lensKeep = useMemo(
    (): Record<string, string> => (lens === 'appeals' ? { lens } : {}),
    [lens]
  )
  const hrefOf = useCallback(
    (v: RequestView) => aidHref('/aid/requests', viewState, { view: v.slug, ...lensKeep, ...keep }),
    [viewState, lensKeep, keep]
  )
  const lensHrefOf = useCallback(
    (l: RequestLens) =>
      aidHref('/aid/requests', viewState, { ...(l === 'appeals' ? { lens: l } : {}), ...keep }),
    [viewState, keep]
  )
  // The household page's walk reads the same pair: `from=<stage slug>` (or `all`) and the lens.
  const from = stage?.slug ?? 'all'

  // `op`, `report` and `today` stay out of the household link: the queue walk's filters do not read them, so
  // a link that carried one would walk every request and Back would drop it anyway.
  const householdKeep = useMemo(
    (): Record<string, string> =>
      Object.fromEntries(Object.entries(keep).filter(([k]) => !ID_FILTERS.includes(k))),
    [keep]
  )

  const links = useMemo(
    (): HouseholdLinks => ({
      href: (r: ApiAidGridRow) =>
        aidHref(`/aid/households/${String(r.household_cm_id)}`, viewState, {
          from,
          ...lensKeep,
          ...householdKeep,
          // The table's order, so the walk steps through, and Back restores, what is on screen (I1).
          ...(sort !== null ? { sort } : {}),
          ...(group !== null ? { group } : {}),
        }),
      // Ruling C: "Money to place" opens To place, filtered to the family (`?household=`).
      toPlace: (r: ApiAidGridRow) => toPlaceHref(viewState, r.household_cm_id),
      open: (r: ApiAidGridRow, href: string) => {
        // Back lands on this row (§3.5). With the editor open, what is typed is saved first, and
        // every save in flight has landed (Decision 4; C1). The walk highlights the row through
        // `onHighlight`, which writes `?row=` before `go` navigates; the explicit write stays for
        // the no-walk path and costs nothing.
        leaveThen(r.request_id, () => {
          setParam('row', r.request_id)
          void navigate(href)
        })
      },
    }),
    [viewState, from, lensKeep, householdKeep, sort, group, setParam, navigate, leaveThen]
  )

  const csvFilename = stripCsvName(
    lens,
    view,
    filters,
    year,
    asOf.kind === 'past' ? asOf.date : null
  )

  const filtersBar = (
    <GridFiltersBar
      groups={groups}
      program={program}
      pool={pool}
      round={round}
      onChange={changeFilter}
      onProgramPool={onProgramPool}
    />
  )
  // Folding the opened row's group saves first like every way out (lead ruling, scan of #3005).
  const leaveForFold = useCallback((go: () => void) => leaveThen(null, go), [leaveThen])
  // After the grid's Flat / By reason switch (owner rulings 10-04 late (grid follow-up)).
  const idsToggle = <ShowIdsToggle showIds={showIds} onChange={changeFilter} />
  // The filters share the grid's own toolbar line with search and Download CSV; with no grid on
  // screen (loading, failed, a past date) they stand on a line of their own.
  const gridShown = grid.data !== undefined && (live || view.key === 'all')

  // §6: every filter a link carries is a removable chip on the toolbar, its old sentence in the title.
  const reportCount = reportRead.data?.request_ids.length ?? 0
  const chips = linkChips({
    live: liveOnly,
    figure,
    op: { on: op !== null, state: opState, count: opIds?.size ?? 0 },
    report: {
      on: report !== null,
      state: reportRead.data !== undefined ? 'ready' : reportFailed ? 'failed' : 'reading',
      kind: report?.report ?? 'statistics',
      count: reportCount,
      missing:
        reportRead.data === undefined || rows === undefined
          ? 0
          : reportRead.data.request_ids.filter((id) => !rowKeys.has(id)).length,
    },
    today:
      todayLine === null
        ? null
        : {
            chip: LISTED_CHIPS[todayLine],
            label: LINE_WORDS[todayLine],
            state:
              todayListed !== null
                ? 'ready'
                : todayRead.data !== undefined
                  ? 'missing'
                  : todayRead.error !== null
                    ? 'failed'
                    : 'reading',
            count: todayListed?.size ?? 0,
            missing:
              rows === undefined
                ? 0
                : [...(todayListed ?? [])].filter((id) => !rowKeys.has(id)).length,
          },
  })
  const clearChip = (key: (typeof chips)[number]['key']) => {
    if (key === 'figure') clearFigure()
    else changeFilter(key, null)
  }
  const retryChip = (key: (typeof chips)[number]['key']) => {
    if (key === 'op') void opRead.refetch()
    if (key === 'report') void reportRead.refetch()
    if (key === 'today') void todayRead.refetch()
  }
  const chipsRow = chips.map((chip) => (
    <FilterChip
      key={chip.key}
      title={chip.title}
      warn={chip.warn}
      onClear={() => clearChip(chip.key)}
      onLabelClick={chip.retry ? () => retryChip(chip.key) : undefined}
    >
      {chip.label}
    </FilterChip>
  ))
  // After Flat / By reason: Show IDs, then the link chips (the mock: Program · Round · Flat / By reason · Show IDs · chip).
  const afterGrouping = (
    <>
      {idsToggle}
      {chipsRow}
    </>
  )

  // §5–6: failed saves, the checked rows, a bulk result and the March File result all say their words
  // in the toolbar's one status slot, and their buttons sit on the same row, so the grid never moves.
  const failures: SaveFailure[] = [...walk.failures].map(([key, message]) => {
    const failedRow = byKey.get(key)
    return { key, message, name: failedRow === undefined ? key : camperLabel(failedRow) }
  })
  const status = canWork
    ? requestsStatus({
        failures,
        selected: selectedRows.length,
        hidden: hiddenKeys.size,
        folded: selectedRows.filter((r) => foldedRows.has(r.request_id)).length,
        result,
        march: marchOffered ? { said: march.said, error: march.error, warned: march.warned } : null,
      })
    : null
  const dismissStatus = (which: 'result' | 'march') => {
    if (which === 'result') setResult(null)
    else march.dismiss()
  }
  const beforeSearch =
    status !== null && (status.goBack !== undefined || selectedRows.length > 0) ? (
      <>
        {status.goBack !== undefined && (
          <button type="button" className={KIT_BTN2} onClick={() => goBack(status.goBack ?? '')}>
            Go Back
          </button>
        )}
        {selectedRows.length > 0 && (
          <>
            <button
              type="button"
              className={KIT_BTN2}
              onClick={() =>
                startTick(
                  selectedRows.map((r) => r.request_id),
                  'accepted'
                )
              }
            >
              Check Accepted…
            </button>
            <button
              type="button"
              className={KIT_LINK_SM}
              title="Uncheck every row"
              onClick={() => changeSelected(new Set())}
            >
              Clear
            </button>
          </>
        )}
      </>
    ) : undefined
  // A link chip with checked rows is the one crowded case: the search narrows so the status keeps its count.
  const searchWidth = chips.length > 0 && selectedRows.length > 0 ? 110 : 180
  const statusNode = <StatusSlot status={status} onDismiss={dismissStatus} />

  return (
    <div className="space-y-2.5">
      <PageHead
        band={
          <AidPageBand
            icon={ListChecks}
            title="Requests"
            subtitle={`Season ${String(year)}`}
            asOf={asOf}
            closed={closed}
            stats={<IntakeBandLink />}
          />
        }
      />
      <RequestViewNav
        lens={lens}
        stage={stage?.key ?? null}
        counts={counts}
        lensCounts={countsByLens}
        hrefOf={hrefOf}
        lensHrefOf={lensHrefOf}
        onOpen={openView}
        closed={closedCount}
      />
      {!gridShown && (
        <Toolbar
          left={
            <>
              {filtersBar}
              {afterGrouping}
            </>
          }
          right={statusNode}
        />
      )}
      {canWork && (
        <BulkConfirmDialog plan={plan} year={year} onClose={closePlan} onDone={tickDone} />
      )}
      <QueryGuard
        isLoading={grid.isLoading}
        // Decision 33: a failed background refetch keeps what loaded, and the guard says so.
        error={grid.error}
        data={grid.data}
        label="Requests"
        onRetry={() => void grid.refetch()}
      >
        {(data) =>
          !live && view.key !== 'all' ? (
            <EmptyPanel
              title={<>{view.label} needs today&apos;s data</>}
              detail={
                <>
                  Which list a row is in isn&apos;t rebuilt for a past date. All shows that
                  day&apos;s figures.
                </>
              }
            />
          ) : (
            <RequestsGrid
              rows={visible}
              view={view}
              showIds={showIds}
              tickedSeason={data.ticked_season}
              today={today}
              figure={figure}
              round={round}
              sessionOf={sessionOf}
              csvFilename={csvFilename}
              highlighted={highlighted}
              onHighlight={canWork ? walk.onHighlight : onHighlight}
              marked={canWork ? walk.failed : undefined}
              renderEditor={
                canWork
                  ? (r: ApiAidGridRow, nav: TableRowNav) => (
                      <GridEditorRow
                        key={walk.editorKey(r.request_id)}
                        row={r}
                        walk={walk.editorFor(r.request_id, nav)}
                      />
                    )
                  : undefined
              }
              links={links}
              filters={filtersBar}
              filtersAfterGrouping={afterGrouping}
              noteMarks={noteMarks}
              outsideMark={outsideMark}
              toolbarBeforeSearch={beforeSearch}
              searchWidth={searchWidth}
              csvMenu={marchOffered ? <MarchFileItem march={march} /> : undefined}
              toolbarStatus={statusNode}
              // A plain CSV after a March File would leave "March File downloaded" standing, as if it ran again.
              onCsvDownload={marchOffered ? march.dismiss : undefined}
              onLeave={leaveForFold}
              foldScope={`${lens}/${view.key}`}
              selected={canWork ? selected : undefined}
              onSelectedChange={canWork ? changeSelected : undefined}
              onMatchingChange={canWork ? onMatchingChange : undefined}
              onFoldedChange={canWork ? onFoldedChange : undefined}
              onTick={canWork ? onTick : undefined}
              onMarkPosted={canWork ? markPosted : undefined}
            />
          )
        }
      </QueryGuard>
      <AidDefinitionNotes surface="requests" extra={outsideNotes} boldTerm />
    </div>
  )
}
