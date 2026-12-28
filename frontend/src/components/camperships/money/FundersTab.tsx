import { Checkbox } from '../../../kit/Checkbox'
import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'

import { getCampNameShort } from '../../../config/branding'
import { Permission } from '../../../constants/permissions'
import { useAidDefinitions } from '../../../hooks/camperships/useAidDefinitions'
import { useAidFundingSources } from '../../../hooks/camperships/useAidFundingSources'
import { useAidFunds } from '../../../hooks/camperships/useAidFunds'
import { useAidProgramNames } from '../../../hooks/camperships/useAidProgramNames'
import { useAidSources } from '../../../hooks/camperships/useAidSources'
import { useConfiguredYear } from '../../../hooks/useCurrentYear'
import { usePermissions } from '../../../hooks/usePermissions'
import { QueryGuard } from '../../../kit/QueryGuard'
import type { AidView } from '../view/asOf'
import { DataTable, type DataColumn, type TableCsvExtra } from '../../../kit/DataTable'
import {
  KIT_BTN,
  KIT_CAPTION,
  KIT_FLABEL,
  KIT_LINK_CELL,
  KIT_PMETA,
  KIT_POPEN_TEXT,
} from '../../../kit/tokens'
import { Cut } from '../../../kit/Cut'
import { ToolbarStatus } from '../../../kit/Toolbar'
import { moneyCsv } from '../../../kit/money'
import { Money } from '../../../kit/MoneyText'
import { StatusPill } from '../../../kit/Pills'
import { Segmented } from '../../../kit/Segmented'
import { AidDefinitionNotes } from '../shell/AidDefinitionNotes'
import { FundEditor, type PoolsState } from './FundEditor'
import { FundOpenRow } from './FundOpenRow'
import {
  fundersCounts,
  fundersCsvName,
  fundersRows,
  fundersSwitcher,
  fundTermsOf,
  isArchived,
  NOT_AID,
  parseFundersFilter,
  type FundersRow,
  type FundersView,
} from './fundersModel'
import { LineOpenRow } from './LineOpenRow'
import { poolsOfGroups } from './sourcesModel'
import { REPORT_NOTE } from '../../../kit/reportStyles'
import { groupsFromWords } from '../reports/developmentModel'
import { BUTTON_LOOK } from '../../../kit/buttonLooks'

const rowKey = (row: FundersRow) => row.id
const rowTone = (row: FundersRow) =>
  row.kind === 'fund' || row.kind === 'not-aid-head'
    ? ('group' as const)
    : row.kind === 'needs-decision-head'
      ? ('warn' as const)
      : undefined
/** The mock's five columns. */
const COLUMN_COUNT = 5
/** A head, "+ more" or Not aid row owns the three word columns; a caption owns the row (mock `span`). */
const firstCellSpan = (row: FundersRow) =>
  row.kind === 'caption' || row.kind === 'archived-caption'
    ? COLUMN_COUNT
    : row.kind === 'needs-decision-head' || row.kind === 'more' || row.kind === 'not-aid-head'
      ? 3
      : undefined
/** The opened-row caret before a name (mock `.cf-caret`): ▸ shut, ▾ open. */
const CARET = 'text-muted-foreground inline-block w-3 flex-none text-[10px]'
const LABEL_WHY = "For Development's report only; changes no money"
const NEEDS_GROUP_WHY = 'Pick the one program group its money is reported under'
/** Rows a click opens; the rest (captions, heads, "+ more") open nothing on a click, and ↑/↓ step over them. */
const opens = (key: string) => key.startsWith('line:') || key.startsWith('fund:')
const rowOpens = (row: FundersRow) => opens(rowKey(row))

const linesOf = (row: FundersRow): number | null => {
  switch (row.kind) {
    case 'line':
      return row.source.lines ?? 0
    case 'fund':
    case 'more':
    case 'needs-decision-head':
      return row.lines
    default:
      return null
  }
}
const amountOf = (row: FundersRow): number | null => {
  switch (row.kind) {
    case 'line':
      return row.source.amount ?? 0
    case 'fund':
    case 'more':
    case 'needs-decision-head':
      return row.amount
    default:
      return null
  }
}
const groupValue = (row: FundersRow) =>
  row.kind !== 'fund' ? '' : row.needsGroup ? 'Needs a group' : row.groupWords
const nameValue = (row: FundersRow): string => {
  switch (row.kind) {
    case 'needs-decision-head':
      return `Needs a decision · ${row.words}`
    case 'line':
      return row.source.description
    case 'caption':
    case 'archived-caption':
      return row.title
    case 'fund':
      return row.fund.name
    case 'more':
      return row.words
    case 'not-aid-head':
      return `Not aid · ${row.words}`
  }
}
const nameTitle = (row: FundersRow): string => {
  switch (row.kind) {
    case 'needs-decision-head':
      return `Needs a decision · ${row.words} · ${row.meta}`
    case 'caption':
    case 'archived-caption':
      return `${row.title} · ${row.meta}`
    case 'fund':
      return `${row.fund.name} · ${row.meta}`
    default:
      return nameValue(row)
  }
}

/**
 * Money › Funders (who-pays spec PR 3, §5, §9; the approved mock `money-funders-reorg.html`, Proposed): every
 * CampMinder line grouped by who pays it. Needs a decision first, then the camp's own aid, the outside funders A–Z,
 * Not aid, and the archived funds with Show archived. A line opens to its one decision, "Who pays"; a fund opens to
 * its editor, whose group, label and pays-last are the season's. The URL holds `?row=` (a line), `?funder=` (a fund;
 * `?grantor=` reads the same), `?show=decide` and `?archived=1`. Finance (`rules`) decides any line and edits any
 * fund; development (`grantors`) never touches the camp's own side.
 */
export function FundersTab({ view }: { view: AidView }) {
  const sources = useAidSources()
  const funds = useAidFunds()
  const funding = useAidFundingSources()
  const names = useAidProgramNames()
  const defs = useAidDefinitions('money-sources')
  const { hasPermission } = usePermissions()
  const rules = hasPermission(Permission.FINANCIAL_AID_RULES)
  const canDecide = rules || hasPermission(Permission.FINANCIAL_AID_GRANTORS)
  const camp = getCampNameShort()
  // The dashboard's own season, whichever one the picker shows: the only one whose lines hold an archive.
  const currentSeason = useConfiguredYear()
  const [params, setParams] = useSearchParams()
  const filter = parseFundersFilter(params.get('show'))
  const rowParam = params.get('row')
  const funderParam = params.get('funder') ?? params.get('grantor')
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [notAidOpen, setNotAidOpen] = useState(false)
  /** New Funder's form, by the season it is open on; null is shut. It stays open, emptied, through a season switch. */
  const [creating, setCreating] = useState<number | null>(null)
  if (creating !== null && creating !== view.year) setCreating(view.year)
  const [result, setResult] = useState<{ words: string; year: number } | null>(null)

  const sourceList = sources.data?.sources
  const fundList = funds.data?.funds
  const terms = useMemo(() => fundTermsOf(fundList ?? []), [fundList])
  const pools = useMemo(() => poolsOfGroups(funding.data?.groups ?? []), [funding.data])
  const groupsFrom = funding.data === undefined ? null : groupsFromWords(funding.data)
  const poolsState: PoolsState =
    funding.data !== undefined ? 'ready' : funding.isError ? 'error' : 'loading'
  const fundNames = useMemo(
    () => new Map((fundList ?? []).map((f) => [f.key, f.name] as const)),
    [fundList]
  )

  const setUrl = useCallback(
    (changes: Readonly<Record<string, string | null>>) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current)
          for (const [name, value] of Object.entries(changes)) {
            if (value === null) next.delete(name)
            else next.set(name, value)
          }
          return next
        },
        { replace: true }
      ),
    [setParams]
  )

  // A link to a line or an archived fund shows it: its fund opens, an archived one with Show archived.
  const rowSource = rowParam === null ? undefined : sourceList?.find((s) => s.id === rowParam)
  const archivedKeys = useMemo(
    () => new Set((fundList ?? []).filter(isArchived).map((f) => f.key)),
    [fundList]
  )
  const showArchived =
    params.get('archived') === '1' ||
    (funderParam !== null && archivedKeys.has(funderParam)) ||
    (rowSource !== undefined && archivedKeys.has(rowSource.payer))
  const rowPayer = rowSource?.payer ?? null
  const rowNotAid = rowSource?.side === 'not_aid'
  // A fund whose line was opened stays expanded (adjusted during render, as React advises), so ↓ then ↑
  // comes back to that line instead of stopping at its fund's "+ more".
  if (rowPayer !== null && rowPayer !== '' && !expanded.has(rowPayer)) {
    setExpanded(new Set([...expanded, rowPayer]))
  }
  const tableView = useMemo((): FundersView => {
    const open = new Set(expanded)
    if (funderParam !== null) open.add(funderParam)
    if (rowPayer !== null && rowPayer !== '') open.add(rowPayer)
    return { showArchived, notAidOpen: notAidOpen || rowNotAid, expanded: open }
  }, [expanded, funderParam, rowPayer, showArchived, notAidOpen, rowNotAid])

  const rows = useMemo(
    () =>
      sourceList === undefined || fundList === undefined
        ? null
        : fundersRows(sourceList, fundList, terms, view.year, filter, query, tableView),
    [sourceList, fundList, terms, view.year, filter, query, tableView]
  )
  const counts = useMemo(
    () => fundersCounts(sourceList ?? [], fundList ?? [], terms, view.year),
    [sourceList, fundList, terms, view.year]
  )

  const expand = useCallback(
    (key: string) => setExpanded((current) => new Set([...current, key])),
    []
  )
  const highlighted =
    rowParam !== null ? `line:${rowParam}` : funderParam !== null ? `fund:${funderParam}` : null
  const open = useCallback(
    (key: string | null) => {
      if (key === null) setUrl({ row: null, funder: null, grantor: null })
      else if (key.startsWith('line:')) setUrl({ row: key.slice(5), funder: null, grantor: null })
      else setUrl({ funder: key.slice(5), row: null, grantor: null })
    },
    [setUrl]
  )
  /**
   * A line is `?row=`, a fund `?funder=`. ↑/↓ onto a caption, a head or "+ more" steps on past it to the next line
   * or fund. A click on one never gets here (`rowOpens`): it opens nothing, and their own buttons do the rest.
   */
  const onHighlight = useCallback(
    (key: string | null) => {
      if (key === null || opens(key)) {
        open(key)
        return
      }
      const order = (rows ?? []).map(rowKey)
      const at = order.indexOf(key)
      const from = highlighted === null ? -1 : order.indexOf(highlighted)
      if (at === -1) return
      // A fresh tab (nothing open): ↓ lands on the first row and ↑ on the last, so walk on from there.
      const step = from === -1 ? (at === 0 ? 1 : -1) : at > from ? 1 : -1
      for (let i = at; i >= 0 && i < order.length; i += step) {
        const next = order[i]
        if (next !== undefined && opens(next)) {
          open(next)
          return
        }
      }
    },
    [rows, highlighted, open]
  )
  const onDone = useCallback((words: string) => setResult({ words, year: view.year }), [view.year])
  // A decided line: its fund opens with every line showing; Not aid opens its list.
  const onDecided = useCallback(
    (words: string, payer: string) => {
      onDone(words)
      if (payer === NOT_AID) {
        setNotAidOpen(true)
        setUrl({ row: null, funder: null, grantor: null })
      } else {
        expand(payer)
        setUrl({ funder: payer, row: null, grantor: null })
      }
    },
    [onDone, expand, setUrl]
  )

  const notAidShown = tableView.notAidOpen === true

  // The footnote marks (§12): the registry's notes, numbered; none until it loads.
  const markOf = useCallback(
    (key: string) => {
      const n = defs.numberOf(key)
      const title = defs.entries.find((e) => e.key === key)?.text
      return n === null || title === undefined ? undefined : { n, title }
    },
    [defs]
  )

  // The model searched already (a fund's name finds its lines, Not aid opens): every row it returns matches.
  const searchExtra = useCallback(() => [query], [query])
  const csvExtra = useMemo(
    (): ReadonlyArray<TableCsvExtra<FundersRow>> => [
      {
        header: 'Who pays',
        value: (row) =>
          row.kind === 'fund'
            ? row.fund.name
            : row.kind === 'line'
              ? row.source.payer === NOT_AID
                ? 'Not aid'
                : (fundNames.get(row.source.payer) ?? '')
              : '',
      },
    ],
    [fundNames]
  )

  const columns = useMemo(
    (): ReadonlyArray<DataColumn<FundersRow>> => [
      {
        key: 'name',
        header: 'Funder · appears in CampMinder as',
        width: 470,
        pinned: true,
        mark: markOf('who_pays'),
        value: nameValue,
        title: nameTitle,
        render: (r, ctx) =>
          renderName(r, ctx.highlighted, notAidShown, expand, () => setNotAidOpen((o) => !o)),
      },
      {
        key: 'group',
        header: 'Program group',
        width: 170,
        mark: markOf('group_and_label'),
        value: groupValue,
        title: (r) => {
          if (r.kind !== 'fund') return undefined
          if (r.needsGroup) return NEEDS_GROUP_WHY
          if (r.terms?.by_request === true) {
            return `${camp}'s own aid is reported under the program of the request it pays`
          }
          return r.groupWords || undefined
        },
        render: (r) => {
          if (r.kind !== 'fund') return ''
          if (r.needsGroup) return <StatusPill tone="amber">Needs a group</StatusPill>
          if (r.terms?.by_request === true) {
            return <span className="text-muted-foreground">{r.groupWords}</span>
          }
          if (r.groupWords === '' && r.terms?.side === 'camp') {
            return <span className="text-muted-foreground">no group yet</span>
          }
          return r.groupWords
        },
      },
      {
        key: 'label',
        header: 'Label',
        width: 130,
        mark: markOf('group_and_label'),
        value: (r) => (r.kind === 'fund' ? r.labelWords : ''),
        title: (r) => (r.kind === 'fund' ? `${r.labelWords}: ${LABEL_WHY}` : undefined),
        render: (r) =>
          r.kind !== 'fund' ? (
            ''
          ) : (
            <StatusPill tone={r.incentive ? 'purple' : 'sky'} title={LABEL_WHY}>
              {r.labelWords}
            </StatusPill>
          ),
      },
      {
        key: 'lines',
        header: 'Lines this season',
        width: 120,
        align: 'right',
        mark: markOf('lines_this_season'),
        value: linesOf,
        render: (r) => {
          const n = linesOf(r)
          if (n === null) return r.kind === 'not-aid-head' ? '—' : ''
          return n > 0 ? String(n) : '—'
        },
      },
      {
        key: 'amount',
        header: '$ this season',
        width: 120,
        align: 'right',
        value: amountOf,
        render: (r) => {
          const amount = amountOf(r)
          if (amount === null) return r.kind === 'not-aid-head' ? '—' : ''
          return amount !== 0 ? <Money exact value={amount} /> : '—'
        },
        csv: (r) => moneyCsv(amountOf(r)),
      },
    ],
    [markOf, expand, camp, notAidShown]
  )

  // Keyed by season too: an editor holds what it was opened with, so one left open through a season switch would
  // save the other season's settings into this one.
  const renderDetail = (row: FundersRow): ReactNode => {
    if (row.kind === 'line') {
      return (
        <LineOpenRow
          key={`${String(view.year)}:${row.id}`}
          source={row.source}
          funds={fundList ?? []}
          terms={terms}
          year={view.year}
          canDecide={canDecide}
          canPickCampSide={rules}
          onDone={onDecided}
        />
      )
    }
    if (row.kind === 'fund') {
      const campSide = row.side === 'camp'
      return (
        <FundOpenRow
          key={`${String(view.year)}:${row.id}`}
          row={row}
          liveLineNames={
            (sourceList ?? []).filter((s) => s.payer === row.fund.key && (s.lines ?? 0) > 0).length
          }
          // Another season's lines don't hold Archive…: the server refuses (409, shown inline) if it must.
          linesHoldArchive={view.year === currentSeason}
          year={view.year}
          pools={pools}
          poolsState={poolsState}
          names={names}
          canEdit={rules || (canDecide && !campSide)}
          canPickCampSide={rules}
          readOnlyWhy={
            canDecide && campSide
              ? `Read only for you: ${camp}'s own aid is finance's to change.`
              : 'Read only for you.'
          }
          onDone={onDone}
        />
      )
    }
    return null
  }

  const shown = result?.year === view.year ? result.words : null
  const status =
    shown !== null ? <ToolbarStatus title={shown}>{`✓ ${shown}`}</ToolbarStatus> : undefined

  return (
    <QueryGuard
      isLoading={sources.isLoading || funds.isLoading}
      // Owner ruling Group 5: a failed background refetch keeps what loaded, and the guard says so.
      error={sources.error ?? funds.error}
      data={rows ?? undefined}
      label="funders"
      onRetry={() => {
        if (sources.error) void sources.refetch()
        if (funds.error) void funds.refetch()
      }}
    >
      {(tableRows) => (
        <div className="space-y-3">
          <DataTable
            rows={tableRows}
            columns={columns}
            rowKey={rowKey}
            rowTone={rowTone}
            rowOpens={rowOpens}
            firstCellSpan={firstCellSpan}
            nowrapHeaders
            sortable={false}
            query={query}
            onQueryChange={setQuery}
            searchExtra={searchExtra}
            urlPrefix="funders_"
            csvFilename={fundersCsvName(view.year, filter)}
            csvExtra={csvExtra}
            searchPlaceholder="Funder or line name"
            toolbarLead={
              <>
                <Segmented
                  label="Show"
                  value={filter}
                  options={fundersSwitcher(counts)}
                  onChange={(value) => {
                    setUrl({
                      show: value === 'all' ? null : value,
                      row: null,
                      funder: null,
                      grantor: null,
                    })
                  }}
                />
                <label
                  className={`${KIT_FLABEL} inline-flex flex-none cursor-pointer items-center gap-1.5`}
                  title="Archived funders: hidden from the pickers, kept for history"
                >
                  <Checkbox
                    checked={showArchived}
                    onChange={(event) => {
                      if (event.target.checked) {
                        setUrl({ archived: '1' })
                        return
                      }
                      // An open archived fund goes with its row: it would otherwise hold Show archived on.
                      const openArchived =
                        (funderParam !== null && archivedKeys.has(funderParam)) ||
                        (rowSource !== undefined && archivedKeys.has(rowSource.payer))
                      setUrl(
                        openArchived
                          ? { archived: null, row: null, funder: null, grantor: null }
                          : { archived: null }
                      )
                    }}
                  />
                  {`Show archived (${String(counts.archived)})`}
                </label>
              </>
            }
            toolbarStatus={status}
            toolbarActions={
              canDecide && creating === null ? (
                <button type="button" className={KIT_BTN} onClick={() => setCreating(view.year)}>
                  New Funder…
                </button>
              ) : undefined
            }
            belowToolbar={
              creating !== null ? (
                <FundEditor
                  key={view.year}
                  fund={null}
                  terms={null}
                  year={view.year}
                  pools={pools}
                  poolsState={poolsState}
                  names={names}
                  canPickCampSide={rules}
                  lineNames={0}
                  liveLineNames={0}
                  onCancel={() => setCreating(null)}
                  onDone={(words, key) => {
                    // A save begun on another season leaves the form open here: it is a new one.
                    setCreating((open) => (open === view.year ? null : open))
                    onDone(words)
                    expand(key)
                    setUrl({ funder: key, row: null, grantor: null })
                  }}
                />
              ) : undefined
            }
            highlighted={highlighted}
            onHighlight={onHighlight}
            renderDetail={renderDetail}
            arrowKeys
            emptyText={(searching) =>
              searching
                ? 'No funder or line name matches.'
                : filter === 'decide'
                  ? 'Nothing needs a decision.'
                  : 'No funders yet.'
            }
          />
          {groupsFrom !== null && <p className={REPORT_NOTE}>{groupsFrom}</p>}
          <AidDefinitionNotes surface="money-sources" />
        </div>
      )}
    </QueryGuard>
  )
}

/** The first cell, by kind (mock `pFunderHead`, `pLineRow`, the captions, "+ more" and the Not aid head). */
function renderName(
  r: FundersRow,
  highlighted: boolean,
  notAidShown: boolean,
  expand: (key: string) => void,
  toggleNotAid: () => void
): ReactNode {
  const caret = (on: boolean) => <span className={CARET}>{on ? '▾' : '▸'}</span>
  switch (r.kind) {
    case 'needs-decision-head':
      return (
        <span className="flex min-w-0 items-baseline">
          <span className="flex-none font-bold">Needs a decision</span>
          <Cut text={r.words} className={`${KIT_POPEN_TEXT} ml-2.5 min-w-0 font-normal`} />
          <Cut text={`· ${r.meta}`} className={`${KIT_PMETA} ml-1.5 min-w-0 font-normal`} />
        </span>
      )
    case 'caption':
    case 'archived-caption':
      return (
        <span className={`${KIT_CAPTION} flex min-w-0 items-baseline pt-3`}>
          <Cut text={r.title} className="min-w-0" />
          <Cut
            text={`· ${r.meta}`}
            className="ml-1.5 min-w-0 font-medium tracking-normal normal-case"
          />
        </span>
      )
    case 'fund':
      return (
        <span className="flex min-w-0 items-baseline gap-0">
          {caret(highlighted)}
          <Cut
            text={r.fund.name}
            className={r.archived ? 'text-muted-foreground min-w-0 font-bold' : 'min-w-0 font-bold'}
          />
          {r.paysLast && (
            <span className="ml-1.5 flex-none">
              <StatusPill
                tone="ok"
                title={`${getCampNameShort()} awards first; this funder covers what is left`}
              >
                Pays last
              </StatusPill>
            </span>
          )}
          <span className={`${KIT_PMETA} ml-1.5 flex-none font-normal`}>{`· ${r.meta}`}</span>
        </span>
      )
    case 'line':
      return (
        <span className="flex min-w-0 items-baseline gap-0 pl-4">
          {caret(highlighted)}
          {r.fundKey !== null && (
            <span className={`${KIT_PMETA} mr-1.5 flex-none`}>appears as</span>
          )}
          <Cut text={r.source.description} className="min-w-0" />
        </span>
      )
    case 'more':
      return (
        <button
          type="button"
          className={`${KIT_LINK_CELL} flex w-full min-w-0 pl-4 text-left`}
          onClick={(event) => {
            event.stopPropagation()
            expand(r.fundKey)
          }}
        >
          <Cut text={r.words} className="min-w-0" />
        </button>
      )
    case 'not-aid-head':
      return (
        <button
          type="button"
          className={`${BUTTON_LOOK.foldHeadBaseline} w-full min-w-0`}
          onClick={(event) => {
            event.stopPropagation()
            toggleNotAid()
          }}
        >
          {caret(notAidShown)}
          <span className="text-muted-foreground font-bold">Not aid</span>
          <Cut text={`· ${r.words}`} className={`${KIT_PMETA} ml-1.5 min-w-0 font-normal`} />
        </button>
      )
  }
}
