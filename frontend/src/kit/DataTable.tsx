import { Search, type LucideIcon } from 'lucide-react'
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from 'react'

import { buildCsvContent, downloadCsv } from '../utils/csvExport'
import { SortableColumnHeader } from './SortableColumnHeader'
import { Tooltip } from './Tooltip'
import { CsvButton } from './CsvButton'
import { DefRef } from './DefinitionNotes'
import { KIT_BOUNDED, KIT_TOOLBAR, KIT_TOOLBAR_LEFT, KIT_TOOLBAR_RIGHT } from './tokens'
import { Segmented } from './Segmented'
import {
  KIT_SEARCH_INPUT,
  CELL_BG,
  KIT_BAND,
  KIT_BAND_EDGE,
  KIT_BAND_WARN,
  KIT_BAND_WARN_EDGE,
  KIT_RULE,
  DETAIL_LINE,
  DETAIL_ROW,
  OPENED_ROW_LAYER,
  EDITOR_ROW,
  GROUP_ROW,
  HELP_HEADER,
  HIGHLIGHT_EDGE,
  HIGHLIGHT_PINNED_EDGE,
  PINNED_EDGE,
  RIGHT_PINNED_EDGE,
  ROW_HIGHLIGHT,
  SCROLL_BOX,
  TABLE,
  TABLE_CARD,
  TD,
  TFOOT_CELL,
  TFOOT_CELL_WRAP,
  TH,
  TOTAL_BUTTON,
  TOTAL_LINK,
} from './kitStyles'
import { csvCell, withLinkLine } from './csv'
import { isPageKey } from './keyboard'
import { formatExactMoney, formatMoney, moneyCsv } from './money'
import { formatCount, formatPct } from './report'
import { Money } from './MoneyText'
import {
  canvasMeasurer,
  fitColumnWidth,
  moneyColumnWidth,
  groupRows,
  matchesSearch,
  sortRows,
  stepHighlight,
  type CellValue,
  type FitContent,
  type RowGroup,
  type TextMeasurer,
} from './table'
import { useTableUrl } from './useTableUrl'

/** The grid's search box; it lives in kitStyles so tokens.ts can alias it without importing this module. */
export { KIT_SEARCH_INPUT } from './kitStyles'

export interface CellContext {
  readonly highlighted: boolean
  /** The search typed, so a cell can show D27's matched-id chip (`matchedId`, `IdChip`). */
  readonly query: string
}

/**
 * Handed to the editor, in the detail line or the row under (Ruling 2026-10-01 (plan review)):
 * while the editor holds focus the table's own ↑/↓ stand aside (`isPageKey`, and anywhere inside
 * `data-aid-editor`, so a focused Save or Cancel button never lets ↓ unmount the editor with
 * unsaved input; the row's next step drawn there, `data-aid-step`, is the table's again), so the
 * editor moves the highlight through these. `highlight` puts it on any row: owner ruling A
 * (2026-10-01) jumps back to a row whose save failed.
 */
export interface TableRowNav {
  readonly next: () => void
  readonly previous: () => void
  readonly close: () => void
  readonly highlight: (key: string | null) => void
}

/** What a total column's figures are (`DataColumn.totalFormat`). */
export type TotalFormat = 'money' | 'exact-money' | 'count' | 'percent'

export interface DataColumn<Row> {
  readonly key: string
  readonly header: string
  /** Explains the header on hover and click (the `Tooltip`); such a header does not sort. */
  readonly help?: string | undefined
  /** A native title on the header (the full words behind a short one); the column still sorts. */
  readonly headerTitle?: string | undefined
  /** The CSV's own header name, when it is fuller than the screen's. */
  readonly csvHeader?: string | undefined
  readonly width?: number | undefined
  readonly flex?: boolean | undefined
  /**
   * Words that are read, not scanned, wrap inside the column and the row grows (rule 28; Form intake's On the aid
   * form, Sessions and What to do). Every other column stays one line and cuts with its title (§8).
   */
  readonly wrap?: boolean | undefined
  readonly align?: 'left' | 'right' | undefined
  readonly pinned?: boolean | undefined
  /**
   * Frozen on the right edge (batch 4: Needs attention), over the columns scrolling under it. Put
   * it last; it is never also `pinned`.
   */
  readonly pinnedRight?: boolean | undefined
  /**
   * The width comes from the cells drawn, not `width`: the widest first element of this column's
   * rendered body cells (its chip), plus `pad`, never under `min`, re-measured every render, so it
   * follows the rows, the view, the search and the filters (batch 4, round 6's fitAttn).
   */
  readonly fitContent?: FitContent | undefined
  readonly value: (row: Row) => CellValue
  /**
   * The cell's native title (§13). A string cell titles itself with its own words; this gives a
   * short form its full ones ("S2" → "Session 2"), or a figure a title.
   */
  readonly title?: ((row: Row) => string | undefined) | undefined
  /** What a header click sorts on, when it isn't the value (Requested by sorts on the last name, T3). */
  readonly sortValue?: ((row: Row) => CellValue) | undefined
  readonly render?: ((row: Row, ctx: CellContext) => ReactNode) | undefined
  readonly csv?: ((row: Row) => string) | undefined
  readonly total?: ((rows: readonly Row[]) => number | null) | undefined
  /**
   * What a `total` column's figures are: money in whole dollars (the default), money to the cent
   * (`exact-money`, the Money tabs), a count ("1,293") or a percentage of 0–100 ("33.3%"). It sets how the cells, the footer total, its title and the CSV write them.
   */
  readonly totalFormat?: TotalFormat | undefined
  /** The total's ink, when its money means something apart (Form intake's amber "shown, never counted"). */
  readonly totalClassName?: string | undefined
  /** The opening total's native title ("In CampMinder (net): open the lines behind it"). Needs `onOpenTotal`. */
  readonly totalTitle?: ((rows: readonly Row[]) => string | undefined) | undefined
  /**
   * A line drawn in this column's footer cell when it has no `total` (spec §12.2: Requests' "incl. $X
   * outside the budget" in the Requested by footer). Null draws nothing.
   */
  readonly footerNote?: ((rows: readonly Row[]) => ReactNode) | undefined
  /**
   * The footer cell's native title when the cell is not the label's (§10): a footnote that can be
   * cut carries its full words. Undefined draws none.
   */
  readonly footerTitle?: ((rows: readonly Row[]) => string | undefined) | undefined
  readonly searchable?: boolean | undefined
  /** A footnote mark beside the header (§12: 0.72em, the note's words as its title). */
  readonly mark?: { readonly n: number; readonly title?: string | undefined } | undefined
  /** False leaves the column out of the CSV download: an action column has nothing to export (M16). */
  readonly inCsv?: boolean | undefined
  /** False: this one header does not sort (an action column, `actionColumn`); the others still do. */
  readonly sortable?: boolean | undefined
}

/** A column only the CSV carries: a figure the screen draws inside another cell (M16). */
export interface TableCsvExtra<Row> {
  readonly header: string
  readonly value: (row: Row) => string
}

export interface TableGrouping<Row> {
  readonly key: string
  readonly label: string
  readonly groupOf: (row: Row) => { id: string; heading: string }
  /** Group ids in the order they run (`groupRows`); without it, groups run in first-row order. */
  readonly order?: readonly string[] | undefined
}

/**
 * What a group's section above its table is handed (`groupSections`): the group's heading, its matching
 * rows (never the kept row), whether it is folded, and the fold's toggle. `grouped` is false for the one
 * section of a flat table, which has nothing to fold.
 */
export interface TableGroupSection<Row> {
  readonly id: string
  readonly heading: string
  readonly grouped: boolean
  readonly rows: readonly Row[]
  readonly folded: boolean
  readonly toggle: () => void
}

/**
 * Stability: `columns`, `groupings`, `rowKey` and `searchExtra` feed memos and effects, so pass
 * module-level constants or memoised values, never fresh literals each render. Only one table per
 * page may set `arrowKeys` (it adds a `window` ↑/↓ listener); a page whose two tables read as one
 * list walks both from the first (`arrowKeysAfter`).
 */
export interface DataTableProps<Row> {
  readonly rows: readonly Row[]
  readonly columns: ReadonlyArray<DataColumn<Row>>
  readonly rowKey: (row: Row) => string
  readonly searchExtra?: ((row: Row) => ReadonlyArray<string | number | null>) | undefined
  readonly groupings?: ReadonlyArray<TableGrouping<Row>> | undefined
  readonly defaultGrouping?: string | undefined
  readonly urlPrefix?: string | undefined
  readonly csvFilename: string
  readonly csvExtra?: ReadonlyArray<TableCsvExtra<Row>> | undefined
  /** Finished CSV rows added after the table's own, in the same column order (csvColumns, then csvExtra). */
  readonly csvAppend?: ReadonlyArray<readonly string[]> | undefined
  /** Why Download CSV is off, as its title: what the file would leave out is not loaded. Undefined: the button works. */
  readonly csvHeld?: string | undefined
  readonly onOpenTotal?: ((columnKey: string, rows: readonly Row[]) => void) | undefined
  /** True: the totals that open their rows are switched off (the rows on screen are a stand-in for a read in flight). */
  readonly totalsDisabled?: boolean | undefined
  /**
   * An editor row under the highlighted one (D22), marked `data-aid-editor`. The Requests grid moved
   * its editor into `renderDetail` (owner fast-follow 10-03); money's To place (#2990) still uses it.
   */
  readonly renderBelowHighlighted?: ((row: Row, nav: TableRowNav) => ReactNode) | undefined
  /**
   * The opened row's detail line (batch 4, owner LOCKED grid-layout-options.html#or=i): a row
   * straight under the highlighted one, as wide as the box's visible width and stuck at its left,
   * so it wraps and stays put while the rows scroll sideways. Esc closes the row (with `arrowKeys`).
   * It gets the row moves too, for an editor drawn inside it (the Requests grid, owner fast-follow
   * 10-03, arrangement 3); mark that editor's element `data-aid-editor` so ↑/↓ stay its own, and
   * any control drawn inside it that is not the editor's (the row's next step) `data-aid-step`, so
   * Esc and ↑/↓ stay the table's there.
   */
  readonly renderDetail?: ((row: Row, nav: TableRowNav) => ReactNode) | undefined
  readonly arrowKeys?: boolean | undefined
  /**
   * Row keys of a second table under this one: ↑/↓ go on into them past this table's last row, as one
   * list. Hold the one highlight on the page and pass it to both tables (`highlighted`, `onHighlight`);
   * the second reports its rows through `onRowOrderChange` and sets no `arrowKeys`. A key must name one
   * row across both tables: prefix the second's if both use the same kind of id. Memoised or state. When
   * an action takes the open row off the list, the next ↑/↓ goes on from its place.
   */
  readonly arrowKeysAfter?: readonly string[] | undefined
  /** The keys of the rows on screen, in screen order, fired when they change and as [] when the table goes. Stable. */
  readonly onRowOrderChange?: ((keys: readonly string[]) => void) | undefined
  /** Controls the page puts at the head of the toolbar line (the Requests filters). */
  readonly toolbarLead?: ReactNode
  /**
   * Controls drawn right after the Flat / By … switch. The toolbar is one row that never wraps (§5):
   * left, lead · switch · these; right, status · search · `toolbarActions` · Download CSV (always last).
   */
  readonly toolbarAfterGrouping?: ReactNode
  /** The page's own actions (Record a Commitment…), drawn after the search and before Download CSV. */
  readonly toolbarActions?: ReactNode
  /**
   * One control after Download CSV: the Ledger's lines card draws Close there (★13: "search, Download
   * CSV and Close on that same row"). Download CSV is last everywhere else.
   */
  readonly toolbarEnd?: ReactNode
  /**
   * A page-level editor between the toolbar and the table (Money › Funders' New Funder…, §24), as the mock
   * draws it; the page owns its open state and its buttons.
   */
  readonly belowToolbar?: ReactNode
  /**
   * Controls between the status and the search (Requests' checked-rows bar: Check Accepted… and
   * Clear, kit CF.bar's `acts` before `CF.search`). Everything else keeps §5's order.
   */
  readonly toolbarBeforeSearch?: ReactNode
  /** The search box's width in px; the default is the kit's 256. A crowded row narrows it (§5). */
  readonly searchWidth?: number | undefined
  /** True: every header stays on one line (§8), for a table whose columns are sized to its headers. */
  readonly nowrapHeaders?: boolean | undefined
  /**
   * Extra items for Download CSV's menu (slice 3 rework R1: the March file). When set, Download CSV becomes
   * a split button: the main part downloads as ever, the caret opens a menu holding Download CSV (hint "This
   * list, as filtered"), a rule, then these. Esc and an outside click close it; a click inside closes it.
   */
  readonly csvMenu?: ReactNode
  /** True: no toolbar at all (no search, switch or Download CSV), for a table whose page owns them. Default false. */
  readonly hideToolbar?: boolean | undefined
  /** True: the toolbar keeps its switch and Download CSV but draws no search box (a table with no names or ids). */
  readonly hideSearch?: boolean | undefined
  /** Runs when the CSV is downloaded, before the file is built (a page clearing a status line that is now stale). */
  readonly onCsvDownload?: (() => void) | undefined
  /** The result of the last action (the March file's), in the toolbar's right group before Download CSV (§5, §6). */
  readonly toolbarStatus?: ReactNode
  /** The search box's words and icon; the defaults are the kit's ("Search names or CM IDs", a magnifier). */
  readonly searchPlaceholder?: string | undefined
  readonly searchIcon?: LucideIcon | undefined
  /**
   * A controlled highlight (slice 1): pass both. Every change (a row click, ↑/↓, the editor's
   * nav) then goes through `onHighlight`, so a surface can save what is typed first (owner ruling B)
   * and keep the row in its URL. Without them the table keeps the highlight itself.
   */
  readonly highlighted?: string | null | undefined
  readonly onHighlight?: ((key: string | null) => void) | undefined
  /**
   * Rows to mark (Decision 3: a save that failed). Read at row render, so a change re-renders rows
   * without rebuilding columns. Pass a memoised Set.
   */
  readonly markedKeys?: ReadonlySet<string> | undefined
  /**
   * Rows an action moved out of the page's filter, kept in view where they were (design-language rule 22): the page
   * passes them in `rows` (`keepInView`) and their keys here. Like the search's kept row they are display only: no
   * total, count, check or CSV line takes them. The search still applies, except to the opened row. A memoised Set.
   */
  readonly keptKeys?: ReadonlySet<string> | undefined
  /** Bulk actions (§4.10): the selected row keys. Pass both; a checkbox column then leads the table. */
  readonly selected?: ReadonlySet<string> | undefined
  readonly onSelectedChange?: ((next: ReadonlySet<string>) => void) | undefined
  /**
   * The keys of the rows the search matches (never the kept row), fired when they change. The table
   * owns the search, so this is how a page learns which ticks the search hides (ticks persist across
   * searches; owner ruling 2026-10-02). Stable (useCallback or a state setter).
   */
  readonly onMatchingChange?: ((keys: ReadonlySet<string>) => void) | undefined
  /**
   * The keys of the matching rows that sit in a folded group (never the kept row), fired when they change: a
   * row you cannot see, so the page can say a tick on it is out of sight. Stable.
   */
  readonly onFoldedChange?: ((keys: ReadonlySet<string>) => void) | undefined
  readonly footerLabel?: ((rows: readonly Row[]) => ReactNode) | undefined
  /** The footer label's native title: it truncates (§10), so the full words live here. */
  readonly footerTitle?: ((rows: readonly Row[]) => string) | undefined
  /** How many columns the footer label spans; the default is the leading pinned columns with no total. */
  readonly footerSpan?: number | undefined
  readonly groupCount?: ((rows: readonly Row[]) => ReactNode) | undefined
  /** Words for an empty table; a function gets whether a search is active (typed) to pick between them. */
  readonly emptyText?: string | ((searching: boolean) => string) | undefined
  /**
   * Opt-in (grid layout T1, Scroll b): the table sits in one box that scrolls both ways, as tall as
   * the screen leaves room for, with the header and totals held, so the horizontal scrollbar is
   * always on screen. Off, the table renders as it always did.
   */
  readonly scrollBox?: boolean | undefined
  /**
   * A bounded card (§23): 420px tall at most, scrolling inside, in the page's flow and never sized
   * to the window, with the header and totals held. `scrollBox` wins when both are set.
   */
  readonly bounded?: boolean | undefined
  /**
   * A save-first way out (the Requests page's walk `leave`): folding the group that holds the
   * highlighted row goes through it, and folds only when it calls `go`, so a draft that can't be
   * saved yet, a save still out or a failure keeps the group open with the editor and its problem.
   * Without it the fold just asks `onHighlight` to drop the highlight.
   */
  readonly onLeave?: ((go: () => void) => void) | undefined
  /** Folds belong to this (the Requests grid's lens and view): a change clears them all. */
  readonly foldScope?: string | undefined
  /**
   * Draws a row as a group header inside a flat list (Money › Funders): a tinted, bold, ruled row
   * whose cells carry no background of their own, so text in one cell may run across the empty
   * cells beside it. `'warn'` is the same row in an amber tint. The row stays a row: it highlights,
   * opens and exports like any other.
   */
  readonly rowTone?: ((row: Row) => 'group' | 'warn' | undefined) | undefined
  /**
   * False for a row that opens nothing (Money › Funders' headings, "+ more"): a click on it leaves the highlight
   * where it is, and it shows no hand. ↑/↓ still report it to `onHighlight`, so the page steps past it. Unset, a
   * click opens every row.
   */
  readonly rowOpens?: ((row: Row) => boolean) | undefined
  /**
   * One full-width tone row first in the body (design-language rule 8), for a fact that holds for every row in view:
   * Form intake's refused Google read. It is not a data row, so the search, the footer's count, the CSV and the
   * highlight never see it, and it stays when the search empties the list. Flat tables only.
   */
  readonly bandRow?:
    | { readonly tone: 'warn' | 'group'; readonly content: ReactNode; readonly title?: string }
    | undefined
  /**
   * Opt-in (Money › Funders, design-language §5): how many columns a row's first cell spans. The cell owns
   * those columns and the cells under it are not drawn, so a funder's long name and terms line cut at the
   * totals instead of running over the next cells, and a muted "nothing under it" line has the width. A row
   * that asks for none is drawn as ever.
   */
  readonly firstCellSpan?: ((row: Row) => number | undefined) | undefined
  /** False: the headers do not sort and any sort in the URL is ignored. Default true. */
  readonly sortable?: boolean | undefined
  /**
   * Opt-in (Money › To place, design-language §16, §19): each group is its own section and its own
   * table, as the approved mock draws it, instead of one table with group rows. The callback draws what
   * sits above a group's table (its heading, callout and actions); a folded group keeps its section and
   * loses its table; a group the search empties draws nothing. The search, the checks (a header box
   * checks its own group), ↑/↓ and the CSV stay the one table's. A flat table is one section.
   */
  readonly groupSections?: ((section: TableGroupSection<Row>) => ReactNode) | undefined
  /**
   * A search the page holds itself, so a second table on the page answers the same box: pass both to the
   * table that draws the box, only `query` to one with `hideToolbar`. Without them the table keeps its own.
   */
  readonly query?: string | undefined
  readonly onQueryChange?: ((query: string) => void) | undefined
}

/** The box stops this far short of the screen's bottom (§23: the first footnote peeks above the fold). */
const BOX_GAP = 40
const BOX_MIN_HEIGHT = 420

/** A column with a `total` is a figure: its value is a number, or nothing there. */
const moneyValue = (value: CellValue): number | null => (typeof value === 'number' ? value : null)

/** A total column's footer figure: `Money` for money, the plain count or percentage otherwise. */
function TotalFigure<Row>({ column, value }: { column: DataColumn<Row>; value: number | null }) {
  if (column.totalFormat === 'count' || column.totalFormat === 'percent')
    return <span className={column.totalClassName}>{totalText(column.totalFormat, value)}</span>
  return (
    <Money
      exact={column.totalFormat === 'exact-money'}
      value={value}
      className={column.totalClassName}
    />
  )
}

/** How a total column's figure reads on screen and in its title. */
const totalText = (format: TotalFormat | undefined, value: number | null): string =>
  format === 'count'
    ? formatCount(value)
    : format === 'percent'
      ? formatPct(value)
      : format === 'exact-money'
        ? formatExactMoney(value)
        : formatMoney(value)

/** How a total column's figure is written to the CSV: plain numbers, as the report tables write them. */
const totalCsv = (format: TotalFormat | undefined, value: number | null): string =>
  format === 'count'
    ? value === null
      ? ''
      : String(value)
    : format === 'percent'
      ? value === null
        ? ''
        : value.toFixed(1)
      : moneyCsv(value)

const NO_GROUPINGS: readonly never[] = []
const NO_KEYS: ReadonlySet<string> = new Set()
/** A `rowTone` row's tint (§9), opaque in both themes (the row carries it; a pinned cell repeats it). */
const TONE_BG = { group: KIT_BAND, warn: KIT_BAND_WARN } as const
/**
 * A group row's cell: the band's grammar (§8, GROUP_ROW_BAND): its own top edge, bold 13.5 ink, and the column
 * rule kept after the first cell. Unclipped, so a heading's words may run across the empty cells beside it.
 */
const TONE_TD_SHAPE = `border-border border-b px-2 py-[5px] align-top text-[13.5px] font-bold ${KIT_RULE} first:border-l-0`
const TONE_TD = {
  group: `${TONE_TD_SHAPE} ${KIT_BAND_EDGE}`,
  warn: `${TONE_TD_SHAPE} ${KIT_BAND_WARN_EDGE}`,
} as const
const FLEX_MIN = 250
/** The selection's checkbox column (§4.10). */
const SELECT_WIDTH = 30

const join = (...classes: Array<string | false | undefined>) => classes.filter(Boolean).join(' ')

/**
 * The kit's table (§4.3; D18, D20, D24, D25, D28, D29, D31; round7.html): sortable by
 * every column and searchable (names and CampMinder ids), sort and grouping in the URL,
 * identity columns pinned while the money scrolls under them, one flexible column, a footer of
 * totals that each open their rows, a highlighted row (click, or ↑/↓) with its detail line (and
 * the editor in it) or an editor row under it, and "Download CSV" of exactly what is on screen.
 * It renders rows it was given (D21).
 */
export function DataTable<Row>({
  rows,
  columns,
  rowKey,
  searchExtra,
  groupings = NO_GROUPINGS,
  defaultGrouping,
  urlPrefix = '',
  csvFilename,
  csvExtra,
  csvAppend,
  csvHeld,
  onOpenTotal,
  totalsDisabled = false,
  renderBelowHighlighted,
  renderDetail,
  arrowKeys = false,
  arrowKeysAfter,
  onRowOrderChange,
  toolbarLead,
  toolbarAfterGrouping,
  toolbarActions,
  toolbarEnd,
  belowToolbar,
  toolbarBeforeSearch,
  searchWidth,
  nowrapHeaders = false,
  csvMenu,
  toolbarStatus,
  hideToolbar = false,
  hideSearch = false,
  onCsvDownload,
  searchPlaceholder = 'Search names or CM IDs',
  searchIcon: SearchIcon = Search,
  highlighted: highlightedProp,
  onHighlight,
  footerLabel,
  footerTitle,
  footerSpan,
  markedKeys,
  keptKeys = NO_KEYS,
  selected,
  onSelectedChange,
  onMatchingChange,
  onFoldedChange,
  groupCount,
  emptyText = 'No rows match.',
  scrollBox = false,
  bounded = false,
  onLeave,
  foldScope,
  rowTone,
  rowOpens,
  bandRow,
  firstCellSpan,
  sortable = true,
  groupSections,
  query: queryProp,
  onQueryChange,
}: DataTableProps<Row>) {
  const columnKeys = useMemo(() => columns.map((c) => c.key), [columns])
  const groupingKeys = useMemo(() => groupings.map((g) => g.key), [groupings])
  const { sort, group, toggleSort, setGroup } = useTableUrl(
    columnKeys,
    groupingKeys,
    urlPrefix,
    defaultGrouping
  )
  const [ownQuery, setOwnQuery] = useState('')
  const query = queryProp ?? ownQuery
  const setQuery = useCallback(
    (next: string) => {
      setOwnQuery(next)
      onQueryChange?.(next)
    },
    [onQueryChange]
  )
  const [ownHighlight, setOwnHighlight] = useState<string | null>(null)
  const highlighted = onHighlight ? (highlightedProp ?? null) : ownHighlight
  const setHighlight = useCallback(
    (key: string | null) => {
      if (onHighlight) onHighlight(key)
      else setOwnHighlight(key)
    },
    [onHighlight]
  )
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>())

  const searchable = useMemo(() => columns.filter((c) => c.searchable), [columns])
  const matchesQuery = useCallback(
    (row: Row, text: string) =>
      matchesSearch([...searchable.map((c) => c.value(row)), ...(searchExtra?.(row) ?? [])], text),
    [searchable, searchExtra]
  )
  const matches = useCallback((row: Row) => matchesQuery(row, query), [matchesQuery, query])
  // The row you are on stays on screen through a search: its editor, its typing and its failure are
  // on it. It is display only (owner ruling 2026-10-01): totals, group counts and the CSV always
  // mean the rows matching the search. Only a highlight the search would hide changes `kept`, so
  // ↑/↓ over matching rows never re-sorts.
  const kept = useMemo(() => {
    if (highlighted === null) return null
    const row = rows.find((r) => rowKey(r) === highlighted)
    return row !== undefined && !matches(row) ? highlighted : null
  }, [rows, rowKey, highlighted, matches])

  const sorted = useCallback(
    (list: readonly Row[]) => {
      const column = sortable && sort ? columns.find((c) => c.key === sort.key) : undefined
      return column && sort ? sortRows(list, column.sortValue ?? column.value, sort.dir) : [...list]
    },
    [columns, sort, sortable]
  )
  // The rows matching the search, less the rows kept in view after an action (`keptKeys`): what the totals, the
  // counts and the CSV are of.
  const counts = useCallback(
    (row: Row) => matches(row) && !keptKeys.has(rowKey(row)),
    [matches, keptKeys, rowKey]
  )
  const visible = useMemo(() => sorted(rows.filter(counts)), [rows, counts, sorted])
  // Their keys, for the page: independent of the sort, so only a change of match fires the callback.
  const matchingKeys = useMemo(
    () => new Set(rows.filter(counts).map(rowKey)),
    [rows, counts, rowKey]
  )
  useEffect(() => {
    onMatchingChange?.(matchingKeys)
  }, [matchingKeys, onMatchingChange])
  // What is drawn: those, plus the kept row, plus the rows kept in view that the search matches.
  const shown = useMemo(
    () =>
      kept === null && keptKeys.size === 0
        ? visible
        : sorted(rows.filter((row) => rowKey(row) === kept || matches(row))),
    [kept, keptKeys, visible, rows, rowKey, matches, sorted]
  )

  const grouping = groupings.find((g) => g.key === group)
  const groups: Array<RowGroup<Row>> = useMemo(
    () =>
      grouping
        ? groupRows(shown, grouping.groupOf, grouping.order)
        : [{ id: '', heading: '', rows: [...shown] }],
    [shown, grouping]
  )
  // Folded group ids (owner rulings 10-04 late (grid follow-up)): component state, so a fold lasts
  // the visit and never reaches the URL. Display only: the footer, the group counts and the CSV
  // still count a folded group's rows; ↑/↓, the editor's next / previous and Select all skip them.
  const [folded, setFolded] = useState<ReadonlySet<string>>(() => new Set())
  // A new scope (another lens or view) starts with every group open (lead ruling, scan of #3005);
  // Flat / By reason inside one view keeps them. Adjusted while rendering, so nothing draws stale.
  const [scopeSeen, setScopeSeen] = useState(foldScope)
  if (scopeSeen !== foldScope) {
    setScopeSeen(foldScope)
    setFolded(new Set())
  }
  // The highlighted row is always drawn: a highlight that lands in a folded group (a failed save
  // jumping back, a ?row= link, a save that regrouped the row, a refused leave) opens it for good.
  const highlightedGroup = useMemo(
    () =>
      grouping === undefined || highlighted === null
        ? undefined
        : groups.find((g) => g.rows.some((row) => rowKey(row) === highlighted))?.id,
    [grouping, highlighted, groups, rowKey]
  )
  if (highlightedGroup !== undefined && folded.has(highlightedGroup)) {
    const next = new Set(folded)
    next.delete(highlightedGroup)
    setFolded(next)
  }
  const isFolded = useCallback(
    (g: RowGroup<Row>) => grouping !== undefined && folded.has(g.id) && g.id !== highlightedGroup,
    [grouping, folded, highlightedGroup]
  )
  const ordered = useMemo(() => groups.flatMap((g) => g.rows), [groups])
  // The rows on screen, in screen order: what ↑/↓ walk and Select all takes.
  const unfolded = useMemo(
    () => groups.flatMap((g) => (isFolded(g) ? [] : g.rows)),
    [groups, isFolded]
  )
  const order = useMemo(() => unfolded.map(rowKey), [unfolded, rowKey])
  // Joined, so only a change of the rows themselves fires it, never a new array of the same ones.
  const orderKeys = order.join('\u0000')
  useEffect(() => {
    onRowOrderChange?.(orderKeys === '' ? [] : orderKeys.split('\u0000'))
    return () => onRowOrderChange?.([])
  }, [orderKeys, onRowOrderChange])
  // Without the kept rows: a group's count and the CSV are of matching rows only.
  const isKept = (key: string) => key === kept || keptKeys.has(key)
  const counted = (list: readonly Row[]) => list.filter((row) => !isKept(rowKey(row)))

  const selection =
    selected !== undefined && onSelectedChange !== undefined
      ? { selected, onChange: onSelectedChange }
      : null
  const selectable = selection !== null
  const span = columns.length + (selectable ? 1 : 0)
  // The rows the search matches, without the kept row (`counted`) and outside any folded group (a
  // row you cannot see is never ticked by Select all): what Select all takes.
  const selectableKeys = counted(unfolded).map(rowKey)
  const foldedKeys = groups
    .filter((g) => isFolded(g))
    .flatMap((g) => counted(g.rows).map(rowKey))
    .join('\u0000')
  useEffect(() => {
    onFoldedChange?.(new Set(foldedKeys === '' ? [] : foldedKeys.split('\u0000')))
  }, [foldedKeys, onFoldedChange])
  const allSelected =
    selection !== null &&
    selectableKeys.length > 0 &&
    selectableKeys.every((key) => selection.selected.has(key))
  const toggleAll = () => {
    if (selection === null) return
    const next = new Set(selection.selected)
    for (const key of selectableKeys) {
      if (allSelected) next.delete(key)
      else next.add(key)
    }
    selection.onChange(next)
  }
  const toggleFold = (g: RowGroup<Row>) => {
    if (folded.has(g.id)) {
      setFolded((now) => {
        const next = new Set(now)
        next.delete(g.id)
        return next
      })
      return
    }
    const fold = () =>
      setFolded((now) => {
        const next = new Set(now)
        next.add(g.id)
        return next
      })
    if (g.id !== highlightedGroup) {
      fold()
      return
    }
    // Folding the row you are on closes it first: nothing is left on screen to hold its detail
    // line. A surface that refuses (an unsaveable draft) keeps the highlight, so the group's
    // highlighted row reopens it (highlightedGroup) before anything is drawn.
    const closeThenFold = () => {
      setHighlight(null)
      fold()
    }
    if (onLeave) onLeave(closeThenFold)
    else closeThenFold()
  }
  const toggleOne = (key: string) => {
    if (selection === null) return
    const next = new Set(selection.selected)
    if (next.has(key)) next.delete(key)
    else next.add(key)
    selection.onChange(next)
  }

  // What ↑/↓ walk: this table's rows, then the second's.
  const walk = useMemo(
    () => (arrowKeysAfter === undefined ? order : [...order, ...arrowKeysAfter]),
    [order, arrowKeysAfter]
  )
  // The joined walk as it last held the open row, so when an action takes that row off the list ↑/↓ go
  // on from its place, not from the top of the other table.
  const lastWalk = useRef<readonly string[]>([])
  useEffect(() => {
    if (arrowKeysAfter !== undefined && highlighted !== null && walk.includes(highlighted))
      lastWalk.current = walk
  }, [arrowKeysAfter, walk, highlighted])

  useEffect(() => {
    if (!arrowKeys) return
    const onKey = (event: KeyboardEvent) => {
      const escape = event.key === 'Escape'
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && !escape) return
      // Not while a field (the search box, the editor) owns the key, a modifier is held, a modal is
      // open, or the key was already handled, held down or part of an IME composition (isPageKey).
      // Nor while focus is anywhere in the editor (a Save button is not a typing target), except on
      // a control drawn there that is not the editor's own, the row's next step (scan K1, #3000).
      if (
        event.target instanceof Element &&
        event.target.closest('[data-aid-editor]') !== null &&
        event.target.closest('[data-aid-step]') === null
      )
        return
      if (!isPageKey(event)) return
      // Esc closes the opened row (batch 4); an open tooltip or modal takes it first (isPageKey).
      if (escape) {
        if (highlighted !== null) setHighlight(null)
        return
      }
      if (walk.length === 0) return
      event.preventDefault()
      const step = event.key === 'ArrowDown' ? 1 : -1
      setHighlight(stepHighlight(walk, highlighted, step, lastWalk.current))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [arrowKeys, walk, highlighted, setHighlight])

  // The screen box: its height is what the screen leaves under its own top, measured on mount, on
  // resize and when anything above it changes height; the held header and totals' heights become
  // the rows' scroll margin, so a row moved into view is never left under them.
  const boxRef = useRef<HTMLDivElement>(null)
  // A bounded card holds its header and totals too (§10, §23); only the screen box is sized to the window.
  const held = scrollBox || bounded

  const headRef = useRef<HTMLTableSectionElement>(null)
  const footRef = useRef<HTMLTableSectionElement>(null)
  const [margins, setMargins] = useState({ top: 0, bottom: 0 })
  const measure = useCallback(() => {
    const element = boxRef.current
    if (!held || element === null) return
    if (scrollBox) {
      const top = element.getBoundingClientRect().top + window.scrollY
      element.style.maxHeight = `${String(Math.max(BOX_MIN_HEIGHT, window.innerHeight - top - BOX_GAP))}px`
    }
    const next = {
      top: headRef.current?.getBoundingClientRect().height ?? 0,
      bottom: footRef.current?.getBoundingClientRect().height ?? 0,
    }
    setMargins((was) => (was.top === next.top && was.bottom === next.bottom ? was : next))
  }, [held, scrollBox])
  const panelOpen = Boolean(belowToolbar)
  useLayoutEffect(() => {
    const element = boxRef.current
    if (!scrollBox || element === null) return
    window.addEventListener('resize', measure)
    // Whatever sits above the box (the views row, the filters, this table's own toolbar) moves it
    // when it changes height. Looked up again as the panel below the toolbar opens or closes
    // (`panelOpen`): it grows on its own, without this table rendering.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    if (observer) {
      for (let node: HTMLElement | null = element; node; node = node.parentElement) {
        for (let above = node.previousElementSibling; above; above = above.previousElementSibling)
          observer.observe(above)
      }
    }
    return () => {
      window.removeEventListener('resize', measure)
      observer?.disconnect()
    }
  }, [scrollBox, measure, panelOpen])
  // The height goes only with the screen box itself: cleared as a panel opens, a scrolled list would
  // jump to its top.
  useLayoutEffect(() => {
    const element = boxRef.current
    if (!scrollBox || element === null) return
    return () => {
      element.style.maxHeight = ''
    }
  }, [scrollBox])
  // Every render measures too: a note inserted above the box (a view change re-renders this table)
  // resizes no element the observer was handed, and the setState above is a no-op when unchanged.
  useLayoutEffect(measure)

  // Widths taken from what is drawn (batch 4): each fitted column from its rendered chips, and the
  // box's visible width for the detail line. Every render (the rows, view, search or filters may
  // have changed what is drawn) and on resize; each setState is a no-op when nothing moved.
  const [fitWidths, setFitWidths] = useState<Readonly<Record<string, number>>>({})
  const [boxWidth, setBoxWidth] = useState(0)
  // One canvas for this table's life (re-made only if its font changes), not one per render.
  const measurerRef = useRef<{ readonly font: string; readonly measure: TextMeasurer } | null>(null)
  const measureWidths = useCallback(() => {
    const element = boxRef.current
    if (element === null) return
    setBoxWidth(element.clientWidth)
    const next: Record<string, number> = {}
    for (const column of columns) {
      if (!column.fitContent) continue
      const chips = [...element.querySelectorAll(`td[data-fit-col="${column.key}"]`)]
        .map((cell) => cell.firstElementChild)
        .filter((chip): chip is Element => chip !== null)
        // A one-line chip truncates inside its column (§11), so its drawn width is capped by the
        // column being fitted; its natural width is the scroll width, or the column would creep.
        .map((chip) => Math.max(chip.getBoundingClientRect().width, chip.scrollWidth))
      next[column.key] = fitColumnWidth(chips, column.fitContent)
    }
    // A total column fits its footer total (ux3 requests-10), on the 14px bold the footer draws in.
    // Once per data set: the total of every row, not the searched ones, so typing in the search box
    // never moves a column (a searched total still says its full figure in its title). Nothing
    // measures in jsdom, so the spec width stands there.
    if (columns.some((column) => column.total && column.width !== undefined)) {
      const font = `700 14px ${getComputedStyle(element).fontFamily}`
      if (measurerRef.current?.font !== font)
        measurerRef.current = { font, measure: canvasMeasurer(font) }
      const { measure } = measurerRef.current
      for (const column of columns) {
        if (!column.total || column.fitContent || column.flex || column.width === undefined)
          continue
        const total = column.total(rows)
        if (total === null) continue
        next[column.key] = moneyColumnWidth(
          column.width,
          totalText(column.totalFormat, total),
          measure
        )
      }
    }
    setFitWidths((was) => {
      const keys = Object.keys(next)
      const same =
        keys.length === Object.keys(was).length && keys.every((key) => was[key] === next[key])
      return same ? was : next
    })
  }, [columns, rows])
  useLayoutEffect(measureWidths)
  useEffect(() => {
    window.addEventListener('resize', measureWidths)
    return () => window.removeEventListener('resize', measureWidths)
  }, [measureWidths])
  const widthOf = (column: DataColumn<Row>) =>
    column.fitContent
      ? (fitWidths[column.key] ?? column.fitContent.min)
      : column.total && column.width !== undefined
        ? (fitWidths[column.key] ?? column.width)
        : column.width

  // The opened row comes into view with its detail line under it (batch 4): the line first, then
  // the row, so a row taller than the room left still shows its top. Again once the held header and
  // totals are measured, so a row restored from the URL is not left under them.
  const detailRef = useRef<HTMLTableRowElement>(null)
  useEffect(() => {
    if (highlighted === null) return
    detailRef.current?.scrollIntoView({ block: 'nearest' })
    rowRefs.current.get(highlighted)?.scrollIntoView({ block: 'nearest' })
  }, [highlighted, margins])

  // Each move is worked out from the highlight this render shows, so two moves in one tick can't
  // step twice.
  const nav: TableRowNav = useMemo(
    () => ({
      next: () => setHighlight(stepHighlight(order, highlighted, 1)),
      previous: () => setHighlight(stepHighlight(order, highlighted, -1)),
      close: () => setHighlight(null),
      highlight: setHighlight,
    }),
    [order, highlighted, setHighlight]
  )

  const pinnedLeft = useMemo(() => {
    const out = new Map<string, number>()
    let left = selectable ? SELECT_WIDTH : 0
    for (const column of columns) {
      if (!column.pinned) break
      out.set(column.key, left)
      left += column.width ?? 0
    }
    return out
  }, [columns, selectable])
  const lastPinned = [...pinnedLeft.keys()].at(-1)
  // A flexible column with a width of its own never gets narrower than it (the Requests grid's
  // Requested by, which takes the spare width now Needs attention is fitted: batch 4, T3).
  const minWidth =
    columns.reduce((sum, c) => sum + (c.flex ? (c.width ?? FLEX_MIN) : (widthOf(c) ?? 0)), 0) +
    (selectable ? SELECT_WIDTH : 0)
  const isPinned = (column: DataColumn<Row>) =>
    pinnedLeft.has(column.key) || column.pinnedRight === true
  const edgeOf = (column: DataColumn<Row>) =>
    column.key === lastPinned ? PINNED_EDGE : column.pinnedRight ? RIGHT_PINNED_EDGE : undefined

  const pinStyle = (column: DataColumn<Row>): CSSProperties | undefined =>
    pinnedLeft.has(column.key)
      ? { left: pinnedLeft.get(column.key) }
      : column.pinnedRight
        ? { right: 0 }
        : undefined
  const pinClasses = (column: DataColumn<Row>, layer: string) =>
    join(isPinned(column) && `sticky ${layer}`, edgeOf(column))
  // In the screen box the header and totals are held on both axes: every cell sticks, and a pinned
  // one sits a layer above the rest (and above the pinned body cells), so nothing scrolls over it.
  const heldClasses = (column: DataColumn<Row>, side: 'top-0' | 'bottom-0', fallback: string) =>
    held
      ? join('sticky', side, isPinned(column) ? 'z-40' : 'z-30', edgeOf(column))
      : pinClasses(column, fallback)
  // One shadow class per cell (Ruling 2026-10-01 (plan review)): a highlighted first cell that is
  // also the last pinned one gets the combined shadow, never two competing `shadow-[…]` classes.
  // A marked row (a failed save) wears the same amber bar as the highlight, on its first cell only.
  const bodyEdge = (
    column: DataColumn<Row>,
    index: number,
    isHighlighted: boolean,
    isMarked: boolean
  ) => {
    // With a checkbox column the bar belongs to that cell instead.
    const highlightEdge = (isHighlighted || isMarked) && index === 0 && !selectable
    const pinnedEdge = column.key === lastPinned
    if (highlightEdge && pinnedEdge) return HIGHLIGHT_PINNED_EDGE
    if (column.pinnedRight) return RIGHT_PINNED_EDGE
    return highlightEdge ? HIGHLIGHT_EDGE : pinnedEdge ? PINNED_EDGE : ''
  }
  const scrollMargins: CSSProperties | undefined = held
    ? { scrollMarginTop: margins.top, scrollMarginBottom: margins.bottom }
    : undefined
  // §8: a table can ask for headers on one line; TH wraps, so its wrap word is swapped, not stacked.
  const thClass = nowrapHeaders ? TH.replace('whitespace-normal', 'whitespace-nowrap') : TH
  const markOf = (column: DataColumn<Row>) =>
    column.mark ? <DefRef n={column.mark.n} title={column.mark.title} /> : null
  const alignClass = (column: DataColumn<Row>) =>
    column.align === 'right' ? 'text-right tabular-nums' : ''

  const download = () => {
    onCsvDownload?.()
    const csvColumns = columns.filter((c) => c.inCsv !== false)
    const extra = csvExtra ?? []
    // counted(): the kept row (shown only because it is highlighted) stays out of the file.
    const data: string[][] = counted(ordered).map((row) => [
      ...csvColumns.map((c) =>
        c.csv
          ? c.csv(row)
          : c.total
            ? totalCsv(c.totalFormat, moneyValue(c.value(row)))
            : csvCell(c.value(row))
      ),
      ...extra.map((e) => e.value(row)),
    ])
    downloadCsv(
      buildCsvContent(
        [...csvColumns.map((c) => c.csvHeader ?? c.header), ...extra.map((e) => e.header)],
        withLinkLine([...data, ...(csvAppend ?? []).map((r) => [...r])], window.location.href)
      ),
      csvFilename
    )
  }

  const hasTotals = columns.some((c) => c.total)
  const labelSpan = (() => {
    // A caller's span stops before the first column with a total, so no total is swallowed.
    if (footerSpan !== undefined) {
      const firstTotal = columns.findIndex((c) => c.total)
      return Math.max(1, firstTotal < 0 ? footerSpan : Math.min(footerSpan, firstTotal))
    }
    if (!footerLabel) return 1
    let span = 0
    for (const c of columns) {
      if (!pinnedLeft.has(c.key) || c.total) break
      span += 1
    }
    return Math.max(span, 1)
  })()

  // Flat is always a choice, so one grouping is enough for a switch (owner ruling G1).
  const groupingSwitch =
    groupings.length > 0 ? (
      <Segmented
        label="Grouping"
        value={group ?? ''}
        options={[
          { value: '', label: 'Flat' },
          ...groupings.map((g) => ({ value: g.key, label: g.label })),
        ]}
        onChange={(key) => setGroup(key === '' ? null : key)}
      />
    ) : null

  const colgroup = (
    <colgroup>
      {selectable && <col style={{ width: SELECT_WIDTH }} />}
      {columns.map((c) => (
        <col key={c.key} style={c.flex ? undefined : { width: widthOf(c) }} />
      ))}
    </colgroup>
  )

  // The header row: its select-all box checks what `box` says (the whole table, or one section).
  const renderHead = (
    box: { readonly all: boolean; readonly toggle: () => void },
    ref?: Ref<HTMLTableSectionElement>
  ) => (
    <thead ref={ref}>
      <tr>
        {selection && (
          <th
            className={join(
              thClass,
              // Held top and left in the screen box, a layer above the scrolling headers.
              held ? 'sticky top-0 left-0 z-40' : 'sticky left-0 z-20'
            )}
          >
            <input
              type="checkbox"
              className="accent-primary align-[-2px]"
              aria-label="Select all"
              checked={box.all}
              onChange={box.toggle}
            />
          </th>
        )}
        {columns.map((c) =>
          c.help || !sortable || c.sortable === false ? (
            <th
              key={c.key}
              style={pinStyle(c)}
              title={c.headerTitle}
              className={join(
                thClass,
                heldClasses(c, 'top-0', 'z-20'),
                c.align === 'right' && 'text-right'
              )}
            >
              {c.help ? (
                <Tooltip content={c.help} className={HELP_HEADER}>
                  {c.header}
                </Tooltip>
              ) : (
                c.header
              )}
              {markOf(c)}
            </th>
          ) : (
            <SortableColumnHeader
              key={c.key}
              label={c.header}
              direction={
                sort?.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : null
              }
              onSort={() => toggleSort(c.key)}
              style={pinStyle(c)}
              title={c.headerTitle}
              className={join(thClass, heldClasses(c, 'top-0', 'z-20'))}
              {...(c.mark
                ? {
                    indicator: (
                      <>
                        {markOf(c)}
                        {sort?.key === c.key ? (
                          <span className="ml-1">{sort.dir === 'asc' ? '↑' : '↓'}</span>
                        ) : null}
                      </>
                    ),
                  }
                : {})}
              {...(c.align === 'right' || c.mark
                ? {
                    // A marked label sits on the baseline with no gap, so the mark reads "Decided¹" (§12);
                    // in a centred flex row vertical-align is ignored and the mark floated high and apart.
                    buttonClassName: join(
                      c.align === 'right' ? 'justify-end' : '',
                      c.mark ? 'items-baseline! gap-0!' : ''
                    ),
                  }
                : {})}
            />
          )
        )}
      </tr>
    </thead>
  )

  // The rows of one group (or the flat table): each with its detail line and editor row.
  const bodyRows = (list: readonly Row[]) =>
    list.map((row) => {
      const key = rowKey(row)
      const isHighlighted = key === highlighted
      const isMarked = markedKeys?.has(key) === true
      const tone = rowTone?.(row)
      const clickable = rowOpens?.(row) !== false
      // A row's first cell may own the columns beside it (firstCellSpan); the cells it covers are not drawn.
      const covers = Math.max(1, Math.min(firstCellSpan?.(row) ?? 1, columns.length))
      return (
        <Fragment key={key}>
          <tr
            data-row-key={key}
            data-highlighted={isHighlighted ? 'true' : undefined}
            data-marked={isMarked ? 'true' : undefined}
            data-kept={keptKeys.has(key) ? 'true' : undefined}
            ref={(element) => {
              if (element) rowRefs.current.set(key, element)
              else rowRefs.current.delete(key)
            }}
            onClick={() => {
              if (clickable && key !== highlighted) setHighlight(key)
            }}
            data-row-tone={tone}
            className={join(
              clickable && 'cursor-pointer',
              tone && (isHighlighted ? ROW_HIGHLIGHT : TONE_BG[tone])
            )}
            style={scrollMargins}
          >
            {selection && (
              <td
                // A tick is not a click on the row, and nor is the cell around the box:
                // no highlight, so no save-then-move.
                onClick={(event) => event.stopPropagation()}
                className={join(
                  TD,
                  isHighlighted ? ROW_HIGHLIGHT : CELL_BG,
                  'sticky left-0 z-10 whitespace-nowrap',
                  (isHighlighted || isMarked) && HIGHLIGHT_EDGE
                )}
              >
                {/* A kept row is on screen only for its highlight or its action: it isn't a match, so it can't be ticked (R1). */}
                {!isKept(key) && (
                  <input
                    type="checkbox"
                    className="accent-primary align-[-2px]"
                    aria-label="Select"
                    checked={selection.selected.has(key)}
                    onChange={() => toggleOne(key)}
                  />
                )}
              </td>
            )}
            {columns.map((c, index) => {
              if (index > 0 && index < covers) return null
              const value = c.render ? undefined : c.value(row)
              const content = c.render ? (
                c.render(row, { highlighted: isHighlighted, query })
              ) : c.total && typeof value === 'number' ? (
                c.totalFormat === 'count' || c.totalFormat === 'percent' ? (
                  totalText(c.totalFormat, value)
                ) : (
                  <Money exact={c.totalFormat === 'exact-money'} value={moneyValue(value)} />
                )
              ) : (
                value
              )
              // §13: a cut cell carries its full words; a string titles itself (a
              // placeholder dash has nothing to add).
              const title = c.title
                ? c.title(row)
                : typeof content === 'string' && content !== '' && content !== '—'
                  ? content
                  : undefined
              return (
                <td
                  key={c.key}
                  title={title}
                  colSpan={index === 0 && covers > 1 ? covers : undefined}
                  style={pinStyle(c)}
                  data-fit-col={c.fitContent ? c.key : undefined}
                  className={join(
                    tone ? TONE_TD[tone] : TD,
                    // A tone row's tint is on the row; only a pinned cell needs its own.
                    tone
                      ? isPinned(c) && (isHighlighted ? ROW_HIGHLIGHT : TONE_BG[tone])
                      : isHighlighted
                        ? ROW_HIGHLIGHT
                        : CELL_BG,
                    bodyEdge(c, index, isHighlighted, isMarked),
                    isPinned(c) && 'sticky z-10',
                    // A spanning cell cuts its words at the totals (the others let a heading spill over).
                    covers > 1 && index === 0 && 'overflow-hidden',
                    alignClass(c),
                    c.wrap === true || (c.flex === true && isHighlighted)
                      ? 'whitespace-normal'
                      : 'whitespace-nowrap'
                  )}
                >
                  {content ?? '—'}
                </td>
              )
            })}
          </tr>
          {isHighlighted && renderDetail && (
            <tr data-aid-detail="" ref={detailRef} style={scrollMargins}>
              {/* The cell must not clip, or the sticky line is trapped inside it (round 6). */}
              <td colSpan={span} className={DETAIL_ROW}>
                <div className={DETAIL_LINE} style={boxWidth > 0 ? { width: boxWidth } : undefined}>
                  {renderDetail(row, nav)}
                </div>
              </td>
            </tr>
          )}
          {isHighlighted && renderBelowHighlighted && (
            <tr>
              <td colSpan={span} className={EDITOR_ROW} data-aid-editor="">
                {/* Sticky-left like the group headings, so focus doesn't snap a right-scrolled table back. */}
                <div className={`sticky left-3 ${OPENED_ROW_LAYER} w-fit max-w-5xl`}>
                  {renderBelowHighlighted(row, nav)}
                </div>
              </td>
            </tr>
          )}
        </Fragment>
      )
    })

  // Money › To place's sections: each group a heading and its own table (`groupSections`).
  const cardClass = scrollBox ? SCROLL_BOX : bounded ? KIT_BOUNDED : TABLE_CARD
  const sectionMode = groupSections !== undefined && shown.length > 0
  const sectionNodes =
    groupSections !== undefined && sectionMode
      ? groups
          .filter((g) => g.rows.length > 0)
          .map((g) => {
            const folded = isFolded(g)
            const keys = counted(g.rows).map(rowKey)
            const all =
              selection !== null &&
              keys.length > 0 &&
              keys.every((key) => selection.selected.has(key))
            const toggleGroup = () => {
              if (selection === null) return
              const next = new Set(selection.selected)
              for (const key of keys) {
                if (all) next.delete(key)
                else next.add(key)
              }
              selection.onChange(next)
            }
            return (
              <div key={g.id || 'all'} data-aid-section={g.id} className="space-y-1.5">
                {groupSections({
                  id: g.id,
                  heading: g.heading,
                  grouped: grouping !== undefined,
                  rows: counted(g.rows),
                  folded,
                  toggle: () => toggleFold(g),
                })}
                {!folded && (
                  <div className={cardClass}>
                    <table className={TABLE} style={{ minWidth }}>
                      {colgroup}
                      {renderHead({ all, toggle: toggleGroup })}
                      <tbody>{bodyRows(g.rows)}</tbody>
                    </table>
                  </div>
                )}
              </div>
            )
          })
      : null

  return (
    <div className="space-y-2">
      {!hideToolbar && (
        <div data-aid-toolbar="" className={KIT_TOOLBAR}>
          <div className={KIT_TOOLBAR_LEFT}>
            {toolbarLead}
            {groupingSwitch}
            {toolbarAfterGrouping}
          </div>
          <div className={KIT_TOOLBAR_RIGHT}>
            {toolbarStatus !== undefined && (
              // The one part of the row that may shrink: it clips rather than push search and CSV off.
              <div className="max-w-[340px] min-w-0 overflow-hidden">{toolbarStatus}</div>
            )}
            {toolbarBeforeSearch}
            {!hideSearch && (
              <div
                className={
                  searchWidth === undefined ? 'relative w-64 flex-none' : 'relative flex-none'
                }
                style={searchWidth === undefined ? undefined : { width: searchWidth }}
              >
                <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 h-3.5 w-3.5 -translate-y-1/2" />
                <input
                  type="search"
                  aria-label="Search"
                  placeholder={searchPlaceholder}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  className={KIT_SEARCH_INPUT}
                />
              </div>
            )}
            {toolbarActions}
            <CsvButton
              onDownload={download}
              menu={csvMenu}
              disabled={csvHeld !== undefined}
              {...(csvHeld !== undefined && { title: csvHeld })}
            />
            {toolbarEnd}
          </div>
        </div>
      )}

      {belowToolbar}

      {sectionMode ? (
        // One measured box around every section (scan #3117 B): a ref on each card left it null once
        // the last section folded, and the widths stopped following the window.
        <div ref={boxRef} className="space-y-2">
          {sectionNodes}
        </div>
      ) : (
        <div ref={boxRef} data-aid-scroll-box={scrollBox ? '' : undefined} className={cardClass}>
          <table className={TABLE} style={{ minWidth }}>
            {colgroup}
            {renderHead({ all: allSelected, toggle: toggleAll }, headRef)}
            <tbody>
              {bandRow !== undefined && (
                <tr data-band-row="">
                  <td
                    colSpan={span}
                    title={bandRow.title}
                    className={join(TD, TONE_BG[bandRow.tone], 'font-semibold')}
                  >
                    {bandRow.content}
                  </td>
                </tr>
              )}
              {visible.length === 0 && (
                <tr>
                  <td
                    colSpan={span}
                    className={join(TD, CELL_BG, 'text-muted-foreground whitespace-nowrap')}
                  >
                    {typeof emptyText === 'function' ? emptyText(query.trim() !== '') : emptyText}
                  </td>
                </tr>
              )}
              {groups.map((g) => (
                <Fragment key={g.id || 'all'}>
                  {grouping && g.rows.length > 0 && (
                    <tr>
                      <td colSpan={span} className={GROUP_ROW} data-group-heading="">
                        {/* The heading folds its group (owner rulings 10-04 late); the count stays. */}
                        <button
                          type="button"
                          className="sticky left-2 cursor-pointer"
                          onClick={() => toggleFold(g)}
                        >
                          <span className="mr-1 inline-block">{isFolded(g) ? '▸' : '▾'}</span>
                          <span>{g.heading}</span>
                        </button>
                        {groupCount ? (
                          <span className="text-muted-foreground ml-1.5 text-xs font-normal">
                            {groupCount(counted(g.rows))}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  )}
                  {bodyRows(isFolded(g) ? [] : g.rows)}
                </Fragment>
              ))}
            </tbody>
            {hasTotals && (
              <tfoot ref={footRef}>
                <tr>
                  {columns.map((c, index) => {
                    // The footer label spans the leading pinned columns that carry no total, so the
                    // sticky cell after it can't paint over it (I1).
                    if (index > 0 && index < labelSpan) return null
                    const spans = index === 0 && labelSpan > 1
                    // The checkbox column has no footer cell: the first one covers it too.
                    const leadsSelect = index === 0 && selectable
                    const cellSpan = (spans ? labelSpan : 1) + (leadsSelect ? 1 : 0)
                    const total = c.total ? c.total(visible) : null
                    return (
                      <td
                        key={c.key}
                        colSpan={cellSpan > 1 ? cellSpan : undefined}
                        title={
                          index === 0 && footerTitle
                            ? footerTitle(visible)
                            : (c.footerTitle?.(visible) ??
                              // A total cut in a narrow column still says its full figure (requests-10).
                              (total !== null && !c.totalTitle
                                ? totalText(c.totalFormat, total)
                                : undefined))
                        }
                        style={leadsSelect ? { left: 0 } : pinStyle(c)}
                        className={join(
                          held && index === 0 && footerLabel && !footerTitle
                            ? TFOOT_CELL_WRAP
                            : TFOOT_CELL,
                          // §10: a titled label flows out of its column and truncates.
                          index === 0 && footerTitle && 'truncate',
                          // A footnote in its own cell (the outside note) is one line too.
                          !c.total && c.footerNote && 'truncate',
                          heldClasses(c, 'bottom-0', 'z-10'),
                          spans && labelSpan === pinnedLeft.size && PINNED_EDGE,
                          alignClass(c)
                        )}
                      >
                        {index === 0 && footerLabel ? footerLabel(visible) : null}
                        {!c.total && c.footerNote ? c.footerNote(visible) : null}
                        {c.total &&
                          (onOpenTotal ? (
                            <button
                              type="button"
                              className={c.totalTitle ? TOTAL_LINK : TOTAL_BUTTON}
                              title={c.totalTitle?.(visible)}
                              disabled={totalsDisabled}
                              onClick={() => onOpenTotal(c.key, visible)}
                            >
                              <TotalFigure column={c} value={total} />
                            </button>
                          ) : (
                            <TotalFigure column={c} value={total} />
                          ))}
                      </td>
                    )
                  })}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
    </div>
  )
}
