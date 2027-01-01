/**
 * The two looks of every table outside Analytics, `figures` and `list`, and the hand-drawn looks not merged into them
 * yet, captured as data (C1, provisional). One key per distinct look; a captured one is a record of the class strings
 * its call sites write, copied verbatim. Call sites keep their own `<table>` markup and their
 * data-driven modifiers (tints, widths, selected rows) and take their literal class strings from here.
 *
 * A `<table>` look always has `table`, `th` and `td`; a div-grid look always has `head` and `row`.
 * A captured string either appears at a call site today or is built from the kit's own grid constants
 * exactly as that site built it.
 */
import {
  CELL_BG,
  GROUP_ROW,
  HH_TABLE,
  HH_TH,
  HH_TH_NUM,
  KIT_BAND,
  KIT_BAND_EDGE,
  KIT_RULE,
  KIT_RULE_GROUP,
  TABLE,
  TABLE_CARD,
  TD,
  TFOOT_CELL,
  TH,
  TH_GREY,
} from './kitStyles'
import { TD_LABEL, TH_LABEL } from './reportStyles'
import { KIT_BODY, KIT_HIGHLIGHT_EDGE } from './tokens'

/** One captured table look: its slots' class strings, verbatim from the call sites (C1, provisional). */
export type TableLookClasses = Readonly<Record<string, string>>

// ── The two looks (owner, 2026-12-31) ─────────────────────────────────────────

/** A head or a cell without its column line. */
const noLine = (classes: string) => classes.replace(` ${KIT_RULE} first:border-l-0`, '')
/** With no lines to hold the columns, a list stands 12px clear of its card at both ends. */
const LIST_EDGE = 'first:pl-3 last:pr-3'

/** One of the two looks, from its head, its cell and its total. Both have the same slots. */
const lookFrom = (th: string, cell: string, groupCell: string, totalCell: string) => {
  const td = `${cell} ${CELL_BG} whitespace-nowrap`
  /** For words that wrap, or a cell whose button opens something past its edge. */
  const tdWrap = `${cell.replace('overflow-hidden ', '').replace(' text-ellipsis', '')} ${CELL_BG} whitespace-normal`
  const tdBare = tdWrap.replace('px-2 py-[5px]', 'p-0').replace(` ${LIST_EDGE}`, '')
  return {
    frame: TABLE_CARD,
    table: 'w-full border-separate border-spacing-0 text-sm tabular-nums',
    th,
    thNum: th.replace('text-left', 'text-right'),
    thMid: th.replace('text-left', 'text-center'),
    /** The same head in full ink, for a window read on its own. */
    thInk: th.replace(TH_GREY, 'text-foreground'),
    groupCell,
    totalCell,
    /** A row that opens something: the whole row answers the pointer, over its opaque cells. */
    rowOpens: 'cursor-pointer [&:hover>*]:bg-muted',
    /** A ticked row, or the one whose panel is open: a green wash laid over each cell's own fill. */
    rowPicked: '[&>*]:bg-linear-to-b [&>*]:from-primary/10 [&>*]:to-primary/10',
    /** The same wash on one cell, for a picked column. */
    cellPicked: 'bg-linear-to-b from-primary/10 to-primary/10',
    /** Rows of different heights: a short cell stands at the middle of its row. */
    rowMid: '[&>*]:align-middle',
    td,
    tdNum: `${td} text-right`,
    tdMid: `${td} text-center`,
    tdMuted: `${td} text-muted-foreground`,
    tdWrap,
    /** A cell whose own content fills it to the edge and brings its padding along. */
    tdBare,
    /**
     * Added to a first column's head and cells: they stay at the left while the box scrolls sideways, with an edge
     * once something is under them. The box is `group/scroll` and says `data-scrolled`.
     */
    pin: 'sticky left-0 z-[1] group-data-[scrolled=true]/scroll:border-r group-data-[scrolled=true]/scroll:shadow-[6px_0_8px_-6px_hsl(var(--shadow-color)/0.35)]',
    footBar: `${CELL_BG} text-muted-foreground flex items-center justify-between gap-3 px-3 py-2 text-xs`,
  } as const
}

/**
 * FINAL: a table read down its columns, most of them numbers. The kit grid's own cells, a light line between
 * columns, close rows. Its strings are `DataTable`'s, for a table `DataTable` can't draw (dividers between groups,
 * pinned runs, thousands of virtual rows).
 */
const FIGURES = lookFrom(TH, TD, GROUP_ROW, TFOOT_CELL)

/** FINAL: a table read along its rows: names, words, chips. `figures` without the lines. */
const LIST = lookFrom(
  `${noLine(TH).replace('whitespace-normal', 'whitespace-nowrap')} ${LIST_EDGE}`,
  `${noLine(TD)} ${LIST_EDGE}`,
  GROUP_ROW.replace('px-2', 'px-3'),
  `${noLine(TFOOT_CELL)} ${LIST_EDGE}`
)

/** Air, the one switch on either look: 8px over and under a body cell in place of 5. */
export function airy<Look extends TableLookClasses>(
  look: Look
): Readonly<Record<keyof Look, string>> {
  return Object.fromEntries(
    Object.entries(look).map(([slot, classes]) => [
      slot,
      slot.startsWith('td') ? classes.replace('py-[5px]', 'py-2') : classes,
    ])
  ) as Record<keyof Look, string>
}

// ── Analytics reports ─────────────────────────────────────────────────────────

/** The Analytics report table: muted head band, 16/12 cell padding, hover rows, a muted total row. */
const REPORT_ROW = 'border-border hover:bg-muted/20 border-b transition-colors last:border-0'
const REPORT_HEAD_ROW = 'border-border bg-muted/30 border-b'
/** The ruled bar above a report table inside its card (the title; the split one also holds the CSV buttons). */
const HEAD_BAR = 'border-border border-b px-4 py-3'
const HEAD_BAR_SPLIT = 'border-border flex items-center justify-between gap-3 border-b px-4 py-3'
const REPORT = {
  headBar: HEAD_BAR,
  headBarSplit: HEAD_BAR_SPLIT,
  table: 'w-full text-sm',
  headRow: REPORT_HEAD_ROW,
  th: 'text-table-head px-4 py-3 font-medium',
  thLeft: 'text-table-head px-4 py-3 text-left font-medium',
  thNum: 'text-table-head px-4 py-3 text-right font-medium',
  row: REPORT_ROW,
  td: 'px-4 py-3',
  tdText: 'text-foreground px-4 py-3',
  tdLabel: 'text-foreground px-4 py-3 font-medium',
  tdNum: 'text-foreground px-4 py-3 text-right',
  tdDelta: 'px-4 py-3 text-right',
  totalRow: 'border-border bg-muted/30 border-t font-semibold',
  totalCell: 'text-foreground px-4 py-3 whitespace-nowrap',
  /** Under the last row: the link that opens the rest of a long table. */
  footBar: 'border-border border-t px-4 py-3',
} as const

/**
 * `report` with 4px side padding and edge padding on the first and last cells (Year by year). Its columns sit
 * under group headings, each group after the first ruled off by its `<colgroup>`, and no line wraps: at 1280px the
 * live season's row ("to date", a note mark) fits its card only at this padding.
 */
const REPORT_TIGHT = {
  headBarSplit: HEAD_BAR_SPLIT,
  table: REPORT.table,
  headRow: REPORT.headRow,
  colGroupRuled: 'border-border border-l',
  thGroup: 'text-table-head px-1 py-3 text-center font-medium',
  th: 'text-table-head px-1 py-3 font-medium whitespace-nowrap first:pl-4 last:pr-4',
  row: REPORT.row,
  td: 'px-1 py-3 first:pl-4 last:pr-4',
  tdLabel: 'text-foreground px-1 py-3 font-medium whitespace-nowrap first:pl-4 last:pr-4',
  tdNum: 'text-foreground px-1 py-3 text-right first:pl-4 last:pr-4',
  tdDelta: 'px-1 py-3 text-right whitespace-nowrap first:pl-4 last:pr-4',
  tdMuted: 'text-muted-foreground px-1 py-3 text-right first:pl-4 last:pr-4',
  tdFigure: 'text-foreground px-1 py-3 text-right tabular-nums first:pl-4 last:pr-4',
} as const

/** The drill-down modal: a sticky head with hover-ink header buttons (`buttonClassName`s), nowrap cells. */
const DRILL_DOWN = {
  table: 'w-full text-sm',
  thead: 'bg-muted sticky top-0 z-10',
  th: 'text-table-head hover:text-foreground px-4 py-3 text-left font-medium',
  thMid: 'text-table-head hover:text-foreground justify-center px-4 py-3 text-center font-medium',
  row: 'border-border hover:bg-muted/30 border-b transition-colors last:border-0',
  td: 'text-foreground px-4 py-3 whitespace-nowrap',
  tdText: 'text-foreground px-4 py-3',
  tdMid: 'text-foreground px-4 py-3 text-center whitespace-nowrap',
} as const

/** Cancellation and Waitlist analysis: 8px rows, unmuted header ink, a column-group left rule, soft row rule. */
const REPORT_COMPACT = {
  headBar: HEAD_BAR,
  table: 'w-full text-sm',
  headRow: REPORT_HEAD_ROW,
  th: 'px-4 py-2 text-left font-medium',
  thNum: 'px-4 py-2 text-right font-medium',
  thNumRuled: 'border-border border-l px-4 py-2 text-right font-medium',
  row: 'border-border/50 border-b',
  td: 'px-4 py-2',
  tdLabel: 'px-4 py-2 font-medium',
  tdNum: 'px-4 py-2 text-right',
  tdMuted: 'text-muted-foreground px-4 py-2 text-right',
  tdNumRuled: 'border-border border-l px-4 py-2 text-right',
  tdStrongRuled: 'border-border border-l px-4 py-2 text-right font-medium',
} as const

/** Retention by gender: muted header ink at 8px, a full row rule, a plain total row. */
const RETENTION_GENDER = {
  headBar: HEAD_BAR,
  table: 'w-full text-sm',
  headRow: REPORT_HEAD_ROW,
  th: 'text-table-head px-4 py-2 font-medium',
  row: 'border-border border-b',
  td: 'px-4 py-2',
  tdLabel: 'text-foreground px-4 py-2 font-medium',
  tdNum: 'px-4 py-2 text-right tabular-nums',
  totalRow: 'bg-muted/30 font-semibold',
  totalCell: 'px-4 py-2',
} as const

const SIDE_CELL = 'px-1.5 py-0.5 whitespace-nowrap'
const SIDE_HEAD = `${SIDE_CELL} text-table-head border-border border-b text-[11.5px] font-medium`
/** The chart's side table: content-width, 12.5px, tight 6/2px cells. */
const SIDE_TABLE = {
  table: 'text-foreground border-collapse text-[12.5px]',
  th: `${SIDE_HEAD} text-right`,
  thLabel: `${SIDE_HEAD} text-left`,
  td: `${SIDE_CELL} text-right tabular-nums`,
  tdLabel: `${SIDE_CELL} text-left`,
  totalRow: 'font-semibold',
} as const

/** The rounded frame Day 1 and Forecast draw around their scroll box. */
const SCROLL_FRAME = 'border-border overflow-x-auto rounded-xl border'
/** Day 1: collapsed borders, two header rows, a year column group. */
const YEAR_GRID = {
  wrap: SCROLL_FRAME,
  table: 'w-full border-collapse',
  headRow: 'bg-muted/50',
  th: 'border-border border-b px-3 py-2 text-left text-xs font-semibold',
  thGroup: 'border-border border-b border-l px-3 py-2 text-center text-xs font-semibold',
  subHeadRow: 'bg-muted/30',
  thSub: 'border-border border-b px-3 py-2 text-left text-xs font-medium',
  thYear: 'border-border border-b px-3 py-2 text-right text-xs',
  row: 'border-border border-b',
  totalRow: 'border-border bg-muted/20 border-t-2 font-semibold',
  td: 'px-3 py-2 text-sm',
  tdNum: 'px-3 py-2 text-right text-sm tabular-nums',
} as const

/** Forecast: collapsed borders in a framed scroll box, a bold total row. Its 14 columns fit a 1280 screen with dollars in. */
const FORECAST = {
  wrap: SCROLL_FRAME,
  table: 'w-full border-collapse',
  headRow: 'bg-muted/50',
  th: 'px-2 py-2 text-right text-xs font-semibold',
  thSort: 'px-2 py-2 text-xs font-semibold',
  row: 'border-border border-b last:border-b-0',
  totalRow: 'font-bold bg-muted/30',
  td: 'px-2 py-2 text-sm whitespace-nowrap',
  tdNum: 'px-2 py-2 text-right text-sm whitespace-nowrap',
  tdStrong: 'px-2 py-2 text-right text-sm font-medium whitespace-nowrap',
} as const

const HEATMAP_TABLE = 'w-full border-separate border-spacing-0 text-xs'
const HEATMAP_TH = 'text-table-head px-2 py-2 text-center font-medium'
const HEATMAP_EMPTY =
  'bg-muted/30 text-muted-foreground border-border/50 min-w-[2.5rem] border px-2 py-2 text-center'
/** Bunk by session matrix: solid pinned row heads, bordered cells (the rate tint and cursor stay at the site). */
const HEATMAP = {
  table: HEATMAP_TABLE,
  pinHead: 'bg-muted text-table-head sticky left-0 z-10 px-3 py-2 text-left font-medium',
  th: HEATMAP_TH,
  pinCell:
    'bg-muted text-foreground border-border/50 sticky left-0 z-10 border px-3 py-2 text-left text-xs font-semibold whitespace-nowrap',
  tdEmpty: HEATMAP_EMPTY,
  td: 'min-w-[2.5rem] border border-border/50 px-2 py-2 text-center font-medium',
} as const

/** The staff cabin matrix: `heatmap` with a soft row head and a pinned right "overall" column. */
const HEATMAP_STAFF = {
  table: HEATMAP_TABLE,
  pinHead: 'bg-muted/50 sticky left-0 z-10',
  pinEnd: 'bg-muted/50 sticky right-0 z-10',
  th: HEATMAP_TH,
  pinCell:
    'bg-muted/50 text-foreground sticky left-0 z-10 px-3 py-2 text-left text-xs font-semibold whitespace-nowrap',
  tdEmpty: HEATMAP_EMPTY,
  td: 'border-border/50 min-w-[2.5rem] cursor-help border px-2 py-2 text-center',
  tdOverall:
    'border-border/50 sticky right-0 z-10 cursor-help border px-3 py-2 text-center font-bold',
} as const

/** Session availability: gender and grade column groups with tints, a pinned first column. */
const AVAILABILITY = {
  table: 'w-full border-separate border-spacing-0 text-xs',
  pinHead:
    'bg-muted/50 text-table-head border-border sticky left-0 z-10 border-r border-b px-3 py-2 text-left font-medium',
  thGirls:
    'border-border border-r border-b bg-pink-50 px-2 py-2 text-center font-medium dark:bg-pink-950/30',
  thBoys: 'border-border border-b bg-blue-50 px-2 py-2 text-center font-medium dark:bg-blue-950/30',
  th: 'text-table-head border-border border-b bg-pink-50/50 px-2 py-2 text-center font-medium dark:bg-pink-950/20',
  thBoysSub:
    'text-table-head border-border border-b bg-blue-50/50 px-2 py-2 text-center font-medium dark:bg-blue-950/20',
  thPurpleSub:
    'text-table-head border-border border-b bg-purple-50/50 px-2 py-2 text-center font-medium dark:bg-purple-950/20',
  thTealSub:
    'text-table-head border-border border-b bg-teal-50/50 px-2 py-2 text-center font-medium dark:bg-teal-950/20',
  gapHead: 'w-3 border-b',
  gap: 'w-3',
  pinCell:
    'bg-muted/50 text-foreground border-border sticky left-0 z-10 border-r px-3 py-2 text-xs font-semibold whitespace-nowrap',
  td: 'border-border/50 min-w-[2.5rem] border px-2 py-2 text-center',
} as const

/** Session fill: the kit report cells, middle-aligned, plus a muted small cell. */
const REPORT_MID_TD = TD_LABEL.replace('align-top', 'align-middle').replace('min-w-28 ', '')
const REPORT_MID = {
  table: TABLE,
  th: TH_LABEL,
  td: REPORT_MID_TD,
  tdMuted: `${REPORT_MID_TD} text-muted-foreground text-xs whitespace-nowrap`,
} as const

// ── Summer ────────────────────────────────────────────────────────────────────

/** Scenario comparison's changes: no box, the table stands on the page beside its figures; 34px rows under a rule. */
const SCENARIO_CHANGES = {
  table: 'w-full text-sm',
  thead: 'border-border border-b',
  th: 'text-table-head px-2 py-1.5 text-left text-xs font-semibold tracking-wider uppercase',
  tbody: 'divide-border divide-y',
  row: 'hover:bg-muted/60',
  tdLabel: 'px-2 py-[7px] font-medium',
  tdMuted: 'text-muted-foreground px-2 py-[7px]',
  td: 'px-2 py-[7px]',
  tdText: 'px-2 py-[7px]',
} as const

/** Permissions by role: a small uppercase bold header over carded rows (`GRID`, the column template, stays in the module). */
const PERMISSIONS_GRID = {
  head: 'text-table-head border border-transparent px-4 text-[11px] font-bold tracking-wider uppercase',
  row: 'px-4 py-2.5',
} as const

// ── Family Camp ───────────────────────────────────────────────────────────────

/** The cabin aliases list: an uppercase header row, unpadded side cells at 6px. It takes `figures` next (#3596). */
const LODGING = {
  table: 'w-full text-left text-sm',
  headRow: 'border-border text-table-head border-b text-xs font-semibold tracking-wide uppercase',
  th: 'pb-2',
  row: 'border-border/50 border-b',
  td: 'py-1.5',
  tdMono: 'py-1.5 font-mono text-xs',
  tdMuted: 'text-muted-foreground py-1.5 text-xs',
  tdEnd: 'py-1.5 text-right',
} as const

// ── Admin / Manage ────────────────────────────────────────────────────────────

/** The Audit Log: a fixed layout, a framed card with hidden overflow, top-aligned cells. */
const AUDIT = {
  wrap: 'bg-card border-border shadow-lodge-sm overflow-hidden rounded-xl border',
  table: 'w-full table-fixed text-sm',
  thead: 'bg-muted/50',
  th: 'text-table-head border-border border-b px-3 py-2 text-left text-sm font-medium',
  row: 'border-border hover:bg-muted/30 border-b transition-colors last:border-0',
  td: 'px-3 py-2.5 align-top',
} as const

// ── Camperships ───────────────────────────────────────────────────────────────

const RULED_TH_GROUP = TH.replace(KIT_RULE, KIT_RULE_GROUP)
const RULED_TD = `${TD.replace('align-top', 'align-middle').replace('overflow-hidden ', '')} whitespace-nowrap`
const RULED_TD_NUM = `${RULED_TD} text-right tabular-nums`
const RULED_TH_GROUP_MID = RULED_TH_GROUP.replace('text-left', 'text-center')
const RULED_WRAP = `${TABLE_CARD} mt-1.5`
const RULED_TABLE = 'w-full border-separate border-spacing-0 text-sm'
const RULED_FOOT_NUM = `${TFOOT_CELL} text-right tabular-nums`
/** The Rules card grids: the kit grid's TH/TD re-aligned (right/centre), middle-aligned unclipped cells, the firmer group rule. */
const RULED = {
  wrap: RULED_WRAP,
  wrapFit: `${RULED_WRAP} inline-block max-w-full align-top`,
  table: RULED_TABLE,
  tableFit: RULED_TABLE.replace('w-full', 'w-auto'),
  th: TH,
  thNum: TH.replace('text-left', 'text-right'),
  thMid: TH.replace('text-left', 'text-center'),
  thGroup: RULED_TH_GROUP,
  thGroupNum: RULED_TH_GROUP.replace('text-left', 'text-right'),
  thGroupMid: RULED_TH_GROUP_MID,
  thGroupHead: RULED_TH_GROUP_MID.replace(TH_GREY, 'text-foreground'),
  thNowrap: TH.replace('whitespace-normal', 'whitespace-nowrap'),
  td: RULED_TD,
  tdNum: RULED_TD_NUM,
  tdMid: `${RULED_TD} text-center`,
  tdName: `${RULED_TD} font-bold`,
  tdGroupNum: RULED_TD_NUM.replace(KIT_RULE, KIT_RULE_GROUP),
  footNum: RULED_FOOT_NUM,
  footGroupNum: RULED_FOOT_NUM.replace(KIT_RULE, KIT_RULE_GROUP),
} as const

const SETTINGS_TD = 'border-border border-b px-2 py-1.5 text-left whitespace-nowrap'
/**
 * The rules settings table: the ruled grid at 6px side padding. The first replace on `th` matches
 * nothing today (the kit TH wraps); it is kept as the call site wrote it.
 */
const SETTINGS = {
  table: 'border-separate border-spacing-0 text-sm',
  th: TH.replace(' whitespace-nowrap', ' align-bottom').replace('px-2', 'px-1.5'),
  td: SETTINGS_TD.replace(' whitespace-nowrap', '').replace('px-2', 'px-1.5'),
} as const

/** The season history panels: the kit grid at 3px row padding, 12.5px, a band footer. */
const COMPACT = {
  wrap: 'bg-card border-border w-full overflow-hidden rounded-lg border',
  table: 'w-full table-fixed border-separate border-spacing-0 text-[12.5px] leading-[18px]',
  th: `bg-muted text-table-head border-border border-b px-2 py-[3px] text-left text-xs leading-tight font-semibold whitespace-nowrap ${KIT_RULE} first:border-l-0`,
  td: `border-border overflow-hidden border-b px-2 py-[3px] align-top text-ellipsis whitespace-nowrap ${KIT_RULE} first:border-l-0`,
  totalCell: `${KIT_BAND} ${KIT_BAND_EDGE} px-2 py-[3px] font-bold whitespace-nowrap ${KIT_RULE} first:border-l-0`,
} as const

const HISTORY_TD = `${TD} whitespace-nowrap`
/** The history log: a sticky kit header, one-line/cut/money cells, an amber opened-row detail cell. */
const HISTORY = {
  table: TABLE,
  th: `${TH} whitespace-nowrap sticky top-0 z-30`,
  thMoney: `${TH.replace('text-left', 'text-right')} whitespace-nowrap sticky top-0 z-30`,
  td: HISTORY_TD,
  tdCut: `${HISTORY_TD} overflow-hidden text-ellipsis`,
  tdMoney: `${TD} text-right tabular-nums whitespace-nowrap`,
  detail: `${KIT_HIGHLIGHT_EDGE} overflow-visible border-b border-amber-300 bg-amber-50 p-0 dark:border-amber-800 dark:bg-[color-mix(in_oklab,var(--color-amber-900)_18%,var(--color-card))]`,
  detailFrame: 'sticky left-0 box-border pt-[3px] pr-3 pb-2 pl-[34px] whitespace-normal',
} as const

const COMPARE_HEAD = `${TH.replace('text-left', 'text-right').replace('whitespace-normal', 'whitespace-nowrap')} overflow-hidden`
const COMPARE_CELL = TD.replace('align-top', 'align-middle')
const COMPARE_OPTION = `${COMPARE_CELL} text-right whitespace-nowrap`
/** Scenario compare: a pinned label column, group-ruled option columns. */
const COMPARE = {
  table: `${KIT_BODY} w-full table-fixed border-separate border-spacing-0 tabular-nums`,
  cell: COMPARE_CELL,
  th: `${TH} sticky left-0 z-10`,
  thNum: COMPARE_HEAD,
  thGroup: COMPARE_HEAD.replace(KIT_RULE, KIT_RULE_GROUP),
  td: COMPARE_OPTION,
  tdGroup: COMPARE_OPTION.replace(KIT_RULE, KIT_RULE_GROUP),
  tdLabel: `${COMPARE_CELL.replace('overflow-hidden ', '')} bg-card sticky left-0 whitespace-normal`,
} as const

/** The request card's share table: collapsed 13px, 4/6px cells. */
const SHARE = {
  table: 'mt-1.5 w-full border-collapse text-[13px]',
  th: 'text-table-head border-border border-b px-1.5 py-1 text-left text-xs font-semibold',
  td: 'border-border border-b px-1.5 py-1',
} as const

const HOUSEHOLD_PANEL_TD = 'border-border border-b px-2 py-1.5 align-middle whitespace-nowrap'
/** The decision panel's table: collapsed 13px, an actionable amber row. */
const DECISION = {
  table: 'w-full border-collapse text-[13px]',
  th: HH_TH,
  td: HOUSEHOLD_PANEL_TD,
  tdNote: 'px-2 py-1.5',
  tdTotal: 'px-2 py-1.5 font-bold',
  tdTotalNum: 'px-2 py-1.5 text-right font-bold tabular-nums',
  rowActionable: 'bg-amber-100/45 dark:bg-amber-900/20',
} as const

const HOUSEHOLD_TD = 'border-border border-b px-2 py-[5px] align-middle whitespace-nowrap'
/** The household answers tables: separate borders, nowrap/wrap cells, a form header, an amber band row. */
const HOUSEHOLD = {
  table: `${HH_TABLE.replace('border-collapse', 'border-separate')} border-spacing-0 w-full`,
  cardTable: `${HH_TABLE} w-full`,
  th: HH_TH,
  thForm: `${HH_TH_NUM.replace('whitespace-nowrap', 'whitespace-normal')} leading-tight align-bottom`,
  td: HOUSEHOLD_TD,
  tdNum: `${HOUSEHOLD_TD} text-right tabular-nums`,
  tdWrap: HOUSEHOLD_TD.replace('whitespace-nowrap', 'whitespace-normal'),
  tdNote: 'pr-2 pl-0 text-muted-foreground text-[11.5px]',
  bandRow: 'bg-amber-50 dark:bg-amber-900/20',
  bandCell: `${HOUSEHOLD_TD} ${KIT_BAND} ${KIT_BAND_EDGE} font-semibold`,
} as const

export const TABLE_LOOK = {
  figures: FIGURES,
  list: LIST,
  report: REPORT,
  reportTight: REPORT_TIGHT,
  drillDown: DRILL_DOWN,
  reportCompact: REPORT_COMPACT,
  retentionGender: RETENTION_GENDER,
  sideTable: SIDE_TABLE,
  yearGrid: YEAR_GRID,
  forecast: FORECAST,
  heatmap: HEATMAP,
  heatmapStaff: HEATMAP_STAFF,
  availability: AVAILABILITY,
  reportMid: REPORT_MID,
  scenarioChanges: SCENARIO_CHANGES,
  permissionsGrid: PERMISSIONS_GRID,
  lodging: LODGING,
  audit: AUDIT,
  ruled: RULED,
  settings: SETTINGS,
  compact: COMPACT,
  history: HISTORY,
  compare: COMPARE,
  share: SHARE,
  decision: DECISION,
  household: HOUSEHOLD,
} as const satisfies Readonly<Record<string, TableLookClasses>>

export type TableLook = keyof typeof TABLE_LOOK
