/**
 * The two looks of every table outside Camperships, `figures` and `list`, the legend beside a donut (`sideTable`), and
 * Camperships' own hand-drawn looks (with the Permissions tab's), captured as data (C1, provisional). One key per distinct look; a captured one is a record of the class strings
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
import { KIT_BODY, KIT_HIGHLIGHT_EDGE } from './tokens'

/** One captured table look: its slots' class strings, verbatim from the call sites (C1, provisional). */
export type TableLookClasses = Readonly<Record<string, string>>

// ── The two looks (owner, 2026-12-31) ─────────────────────────────────────────

/** A head or a cell without its column line. */
const noLine = (classes: string) => classes.replace(` ${KIT_RULE} first:border-l-0`, '')
/**
 * 24px before a column, in place of a line: where a figure at the right of one column would run into a bar, a pill or
 * words at the left of the next (Today, owner, 2027-01-01, 465). Goes after a look's own class.
 */
export const COLUMN_APART = 'pl-6'
/** With no lines to hold the columns, a list stands 12px clear of its card at both ends. */
const LIST_EDGE = 'first:pl-3 last:pr-3'

/** One of the two looks, from its head, its cell and its total. Both have the same slots. */
const lookFrom = (
  th: string,
  cell: string,
  groupCell: string,
  totalCell: string,
  titleSides: string
) => {
  const td = `${cell} ${CELL_BG} whitespace-nowrap`
  /** For words that wrap, or a cell whose button opens something past its edge. */
  const tdWrap = `${cell.replace('overflow-hidden ', '').replace(' text-ellipsis', '')} ${CELL_BG} whitespace-normal`
  const tdBare = tdWrap.replace('px-2 py-[5px]', 'p-0').replace(` ${LIST_EDGE}`, '')
  return {
    frame: TABLE_CARD,
    /** The title over a table inside its card, on its first column's edge; the CSV buttons stand at its right. */
    titleBar: `border-border flex items-center justify-between gap-3 border-b ${titleSides} py-2.5`,
    /** The notes under a table inside its card, on the same edge (`inCard` gives them their line and their room). */
    notes: titleSides,
    /** On every `<tbody>` in a card: its last row stands on the card's own line, or on the one its notes bring. */
    bodyEnd: '[&>tr:last-child>*]:border-b-0',
    table: 'w-full border-separate border-spacing-0 text-sm tabular-nums',
    /** A heat map: a small figure in many narrow cells. */
    tableHeat: 'w-full border-separate border-spacing-0 text-xs tabular-nums',
    th,
    thNum: th.replace('text-left', 'text-right'),
    thMid: th.replace('text-left', 'text-center'),
    /** The same head in full ink, for a window read on its own. */
    thInk: th.replace(TH_GREY, 'text-foreground'),
    /** A head that brings its own fill (the girls' and the boys' grades). */
    thTint: th.replace('bg-muted ', '').replace('text-left', 'text-center'),
    /** A row's name in a heat map: the head's grey, in full ink. */
    rowHead: th
      .replace(TH_GREY, 'text-foreground')
      .replace('whitespace-normal', 'whitespace-nowrap')
      .replace('align-bottom', 'align-middle'),
    groupCell,
    totalCell,
    totalNum: `${totalCell} text-right`,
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
    /** A cell that brings its own fill (a heat map's colour). */
    tdTint: `${td.replace(` ${CELL_BG}`, '')} text-center`,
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
const FIGURES = lookFrom(TH, TD, GROUP_ROW, TFOOT_CELL, 'px-2')

/** FINAL: a table read along its rows: names, words, chips. `figures` without the lines. */
const LIST = lookFrom(
  `${noLine(TH).replace('whitespace-normal', 'whitespace-nowrap')} ${LIST_EDGE}`,
  `${noLine(TD)} ${LIST_EDGE}`,
  GROUP_ROW.replace('px-2', 'px-3'),
  `${noLine(TFOOT_CELL)} ${LIST_EDGE}`,
  'px-3'
)

/**
 * The heads of Availability's heat map keep their colours: the girls' grades pink, the boys' blue, the all-gender
 * cabins' purple, the teen programs' teal. Each goes on a `thTint`.
 */
export const HEAD_TINT = {
  girlsTop: 'bg-pink-50 dark:bg-pink-950/30',
  girls: 'bg-pink-50/50 dark:bg-pink-950/20',
  boysTop: 'bg-blue-50 dark:bg-blue-950/30',
  boys: 'bg-blue-50/50 dark:bg-blue-950/20',
  allGender: 'bg-purple-50/50 dark:bg-purple-950/20',
  teen: 'bg-teal-50/50 dark:bg-teal-950/20',
} as const

/** The same look with each slot's classes passed through `change`. */
const mapLook = <Look extends TableLookClasses>(
  look: Look,
  change: (classes: string, slot: string) => string
) =>
  Object.fromEntries(
    Object.entries(look).map(([slot, classes]) => [slot, change(classes, slot)])
  ) as Readonly<Record<keyof Look, string>>

/** Air on the body alone: 8px over and under a cell in place of 5. In a card the head has it too (`roomy`). */
export const airy = <Look extends TableLookClasses>(look: Look) =>
  mapLook(look, (classes, slot) =>
    slot.startsWith('td') ? classes.replace('py-[5px]', 'py-2') : classes
  )

/**
 * A head whose letters stand in its middle: 9px over and under them in place of 8 and 9, so one pixel taller
 * (owner, 2027-01-01). Today's Session fill alone wears it; `roomy` has its own.
 */
export const levelHead = <Look extends TableLookClasses>(look: Look) =>
  mapLook(look, (classes, slot) =>
    /^th([A-Z]|$)/.test(slot) ? classes.replace('leading-tight', 'leading-4') : classes
  )

/**
 * The same air everywhere in a table: 8px over and under every cell, total and head, so rows of 37 and a header row
 * of 33 with the line under each (owner, 2027-01-01). A head's letters stand in its middle, one line of 16px.
 */
export const roomy = <Look extends TableLookClasses>(look: Look) =>
  mapLook(look, (classes, slot) => {
    if (/^(td|total)/.test(slot)) return classes.replace('py-[5px]', 'py-2')
    if (!/^(th([A-Z]|$)|rowHead)/.test(slot)) return classes
    return classes
      .replace('py-[5px]', 'py-2')
      .replace('leading-tight', 'leading-4')
      .replace('align-bottom', 'align-middle')
  })

/** Either look without the light line between columns. A group's firm line is `startsGroup`'s, and stays. */
export const noLines = <Look extends TableLookClasses>(look: Look) => mapLook(look, noLine)

/** The side padding of a card with a chart or a donut in it. */
const CARD_EDGE = 'first:pl-4 last:pr-4'

/**
 * A table's title, its notes and its two end columns stand 16px in, on the left edge the charts' titles keep on a
 * page of cards (owner, 2027-01-01). A frozen page or a table in a frame of its own keeps 8 or 12.
 */
export const cardEdge = <Look extends TableLookClasses>(look: Look) =>
  mapLook(look, (classes, slot) => {
    if (['titleBar', 'notes', 'footBar', 'groupCell'].includes(slot))
      return classes.replace(/(^| )px-\S+/, '$1px-4')
    if (slot === 'tdBare' || !/^(th|td|rowHead|total)/.test(slot)) return classes
    return `${classes.replace(` ${LIST_EDGE}`, '')} ${CARD_EDGE}`
  })

/** Words under a table: their line whole width, 10px over and under them, and nothing at all when there are none. */
const UNDER_TABLE = 'border-border border-t py-2.5'
/** A chart's note brings a line and room of its own, which would be a second one here. */
const PLAIN_NOTES = 'flex flex-col gap-2 empty:hidden [&>*]:mt-0 [&>*]:border-t-0 [&>*]:pt-0'

/**
 * THE RULE for a table inside a card on a page of cards, as on every Analytics page (owner, 2027-01-01, 449 to 451):
 * no light lines, only the firm one a group of columns starts on; `roomy`; on the card's edge; and one line under its
 * last row only where a note or a link follows (with `bodyEnd` on its `<tbody>`). A heat map is `heatInCard`: each
 * cell is a box of colour, so it keeps its lines. Day 1, Forecast, Today and Manage's tables are not in this rule.
 */
export const inCard = <Look extends TableLookClasses>(look: Look) =>
  mapLook(cardEdge(roomy(noLines(look))), (classes, slot) => {
    if (slot === 'notes') return `${classes} ${UNDER_TABLE} ${PLAIN_NOTES}`
    return slot === 'footBar' ? `${classes.replace('py-2 ', '')} ${UNDER_TABLE}` : classes
  })

/**
 * THE RULE for a heat map in a card, on its own or under others (owner, 2027-01-01, 463 a): `roomy`, and to the card's
 * edges with no white round it. Its names stand 16px in, its last box of colour ends at the edge. Each table's name
 * wears `titleBar`; a last row has no line of its own (`bodyEnd`), the next title or the key (`KeyRow`) brings it.
 */
export const heatInCard = <Look extends TableLookClasses>(look: Look) => ({
  ...mapLook(cardEdge(roomy(look)), (classes, slot) => {
    if (slot === 'titleBar') return `${classes} h-[46px]`
    const edged = classes.replace(' last:pr-4', '')
    // In a head of two rows a tinted one can come first, beside a name that spans both: it is no end column
    return slot === 'thTint' ? edged.replace(' first:pl-4', '') : edged
  }),
  /**
   * The names stay at the left while the boxes scroll, over them and under the page's own tabs (z-10). The line beside
   * them is their own, so it stays too.
   */
  pin: 'sticky left-0 z-[1] border-r [&+*]:border-l-0',
  /** An overall stays at the right, on a fill nothing shows through (`getPinnedRetentionColor`). */
  pinEnd: 'sticky right-0 z-[1]',
})

/** For a table whose columns fit a 1280px screen only so: 6px or 4px at a cell's sides in place of 8. */
export const narrowSides = <Look extends TableLookClasses>(look: Look, sides: 'px-1.5' | 'px-1') =>
  mapLook(look, (classes, slot) =>
    slot === 'titleBar' ? classes : classes.replace(/(^| )px-2(?= |$)/, `$1${sides}`)
  )

/** The first column of a group of columns: the firmer line, in place of a light one or where there is none. */
export const startsGroup = (classes: string) =>
  classes.includes(KIT_RULE)
    ? classes.replace(KIT_RULE, KIT_RULE_GROUP)
    : `${classes} ${KIT_RULE_GROUP}`

// ── A donut's legend ──────────────────────────────────────────────────────────

const SIDE_CELL = 'px-1.5 py-0.5 whitespace-nowrap'
const SIDE_HEAD = `${SIDE_CELL} text-table-head border-border border-b text-[11.5px] font-medium`
/**
 * The table beside a donut is the chart's legend, so it blends into the card (owner, 2027-01-01): no fill, and
 * no lines but one under its head and one over its total. As wide as its words, 12.5px, tight 6/2px cells.
 */
const SIDE_TABLE = {
  table: 'text-foreground border-collapse text-[12.5px]',
  th: `${SIDE_HEAD} text-right`,
  thLabel: `${SIDE_HEAD} text-left`,
  td: `${SIDE_CELL} text-right tabular-nums`,
  tdLabel: `${SIDE_CELL} text-left`,
  totalRow: 'font-semibold',
} as const

// ── Manage ────────────────────────────────────────────────────────────────────

/** Permissions by role: a small uppercase bold header over carded rows (`GRID`, the column template, stays in the module). */
const PERMISSIONS_GRID = {
  head: 'text-table-head border border-transparent px-4 text-[11px] font-bold tracking-wider uppercase',
  row: 'px-4 py-2.5',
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
  sideTable: SIDE_TABLE,
  permissionsGrid: PERMISSIONS_GRID,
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
