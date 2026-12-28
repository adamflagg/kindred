/**
 * The kit's class strings (grid colours, bands, pills, chips, table, tabs), kept apart from moneyInk.ts
 * so the shell's eager path (AppLayout -> RemainingLine -> MoneyText) pulls in only NEGATIVE_INK
 * and none of this. Same rules as moneyInk.ts: every raw palette colour has its `dark:` partner
 * (kitStyles.test.ts holds that line for both modules); `text-xs` is the floor.
 */

// ── Grid colour roles (design-language §8–9; cs-final.css --cf-rule, --cf-band, --cf-ok-bg) ──────
// Defined here, beside the table that wears them; tokens.ts re-exports them. This module imports
// nothing from tokens.ts (tokens.ts imports it).

/** THE green (§9): section rows and every total row. Emerald and yellow bands are retired. */
export const KIT_BAND =
  'bg-[color-mix(in_oklab,var(--color-forest-200)_24%,var(--color-card))] dark:bg-[color-mix(in_oklab,var(--color-forest-900)_55%,var(--color-card))]'
/** The band's top rule. */
export const KIT_BAND_EDGE =
  'border-t border-t-[color-mix(in_oklab,var(--color-forest-700)_28%,var(--color-border))] dark:border-t-[color-mix(in_oklab,var(--color-forest-600)_45%,var(--color-border))]'
/** The band's edge colour on all four sides: the editor card on a white surface (EditorForm `onWhite`). */
export const KIT_BAND_BORDER =
  'border-[color-mix(in_oklab,var(--color-forest-700)_28%,var(--color-border))] dark:border-[color-mix(in_oklab,var(--color-forest-600)_45%,var(--color-border))]'
/** A section that needs staff ("No funder yet"). */
export const KIT_BAND_WARN =
  'bg-[color-mix(in_oklab,var(--color-amber-100)_55%,var(--color-card))] dark:bg-[color-mix(in_oklab,var(--color-amber-900)_35%,var(--color-card))]'
/** The warn band's top rule: its own amber edge, as KIT_BAND_EDGE is the green band's (Needs a decision). */
export const KIT_BAND_WARN_EDGE =
  'border-t border-t-[color-mix(in_oklab,var(--color-amber-300)_60%,var(--color-border))] dark:border-t-[color-mix(in_oklab,var(--color-amber-700)_50%,var(--color-border))]'
/** A list somebody must act on first (Check Bunking's families to contact, why Optimize failed): the warn band in red. */
export const KIT_BAND_STOP =
  'bg-[color-mix(in_oklab,var(--color-red-100)_55%,var(--color-card))] dark:bg-[color-mix(in_oklab,var(--color-red-900)_35%,var(--color-card))]'
/** The positive pill and the done note (§9). */
export const KIT_OK_BG =
  'bg-[color-mix(in_oklab,var(--color-forest-200)_55%,var(--color-card))] dark:bg-[color-mix(in_oklab,var(--color-forest-700)_45%,var(--color-card))]'
export const KIT_OK_INK = 'text-forest-800 dark:text-forest-200'
/** The light rule on every column (§8; owner: "Grid style everywhere"). The first cell drops it. */
export const KIT_RULE =
  'border-l border-l-[color-mix(in_oklab,var(--color-border)_75%,var(--color-card))] dark:border-l-[color-mix(in_oklab,var(--color-border)_80%,var(--color-card))]'
/** The firmer rule on the first column of a column group. */
export const KIT_RULE_GROUP =
  'border-l border-l-[color-mix(in_oklab,var(--color-border),var(--color-foreground)_10%)] dark:border-l-[color-mix(in_oklab,var(--color-border),var(--color-foreground)_14%)]'

// ── Pills (§4.5; D19, D59) ────────────────────────────────────────────────────

/** One chip size (§11): 11.5/16 600, padding 1px 8px, ONE line, truncating inside a narrow column. */
export const PILL_SHAPE =
  'inline-block max-w-full truncate rounded-full px-2 py-px text-[11.5px] leading-4 font-semibold align-middle'

/** A header (or label) that explains itself on hover and click: the dotted underline the journey rows use for a Tooltip trigger, and the help cursor. */
export const HELP_HEADER =
  'decoration-muted-foreground/60 cursor-help text-left underline decoration-dotted underline-offset-2'
export type PillTone =
  'red' | 'amber' | 'ok' | 'emerald' | 'sky' | 'purple' | 'stone' | 'muted' | 'line'

/** The chip colours, one shade each (owner, 2026-12-23): `StatusPill` and `Chip` both draw them. */
export const PILL_PAINT = {
  red: 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300',
  amber: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300',
  /** The one green (§9): the forest ok tone. */
  ok: `${KIT_OK_BG} ${KIT_OK_INK}`,
  sky: 'bg-sky-100 text-sky-700 dark:bg-sky-900/35 dark:text-sky-300',
  purple: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300',
  stone: 'bg-stone-200 text-stone-700 dark:bg-stone-800 dark:text-stone-300',
  /** Outlined, no fill: a season's basis (P · to date, r) beside its year. */
  line: 'border-border text-foreground border bg-transparent',
} as const

export const PILL: Record<PillTone, string> = {
  red: `${PILL_SHAPE} ${PILL_PAINT.red}`,
  amber: `${PILL_SHAPE} ${PILL_PAINT.amber}`,
  /** The positive pill (§9): the forest ok tone. */
  ok: `${PILL_SHAPE} ${PILL_PAINT.ok}`,
  /** @deprecated Emerald is retired (§9); the old name draws the ok tone until its callers move. */
  emerald: `${PILL_SHAPE} ${PILL_PAINT.ok}`,
  sky: `${PILL_SHAPE} ${PILL_PAINT.sky}`,
  purple: `${PILL_SHAPE} ${PILL_PAINT.purple}`,
  stone: `${PILL_SHAPE} ${PILL_PAINT.stone}`,
  muted: `${PILL_SHAPE} bg-muted text-muted-foreground`,
  line: `${PILL_SHAPE} ${PILL_PAINT.line}`,
}

/**
 * A record CampMinder no longer returns (`RetiredMark`; owner ruling OD-08, mock retire-looks "Mark = Chip"): the
 * chip's shape with a 1px border, so 16px + 2px padding + 2px border is the mock's 20px. A neutral warm grey, the
 * mock's own hsl values: not stone (cancelled, reversed), because nothing was cancelled.
 */
export const RETIRED_PILL = `${PILL_SHAPE} border border-[hsl(30_10%_78%)] bg-[hsl(36_14%_93%)] text-[hsl(30_8%_32%)] dark:border-stone-600 dark:bg-stone-800 dark:text-stone-300`
/** Cream ink for words beside the dark mark (a retired adult's name on the household band). */
export const ON_DARK_INK = 'text-[#f3efe6]'
/** The same mark on a dark hero (the camper page, the household band): white-tinted, in cream ink. */
export const RETIRED_PILL_DARK = `${PILL_SHAPE} border border-white/28 bg-white/12 ${ON_DARK_INK}`

// ── Household chips (§4.9; D32: sky / purple / forest) ────────────────────────

export const CHIP_SHAPE =
  'inline-flex items-center rounded-md px-1.5 py-px text-xs font-bold whitespace-nowrap'

/** A matched CampMinder id under a name (D27). */
export const ID_CHIP =
  'inline-flex items-center rounded bg-amber-100 px-1 font-mono text-xs text-amber-800 dark:bg-amber-900/40 dark:text-amber-200'

// ── The table (§4.3; D18, D25, D28, D29, D31; mockups/round7.html) ────────────

/**
 * The grid's search box (design-language §2–3; kit .cf-search): the one 26px control height at
 * 12.5px on card white, the glyph 8px in.
 */
export const KIT_SEARCH_INPUT =
  'bg-card border-border text-foreground placeholder:text-muted-foreground box-border h-[26px] w-full rounded-lg border pr-2.5 pl-[26px] text-[12.5px] leading-[18px] shadow-[0_1px_2px_hsl(var(--shadow-color)/0.07)] focus:border-[color-mix(in_oklab,var(--color-primary)_50%,var(--color-border))] focus:ring-2 focus:ring-primary/15 focus:outline-none'

export const TABLE_CARD = 'bg-card border-border shadow-lodge-sm overflow-x-auto rounded-xl border'
/**
 * The opt-in screen box (grid layout T1): one box scrolling both ways. It never holds the wheel
 * (§23): at its end the page scrolls on, so the notes below stay reachable.
 */
export const SCROLL_BOX = 'bg-card border-border shadow-lodge-sm overflow-auto rounded-xl border'
export const TABLE = 'w-full table-fixed border-separate border-spacing-0 text-sm'
/**
 * The grey of every table's column headings: the muted grey, a little darker in light mode, where that one is 4.3 to 1
 * on a head's fill (owner, 2026-12-27). The same grey as ever in dark mode.
 */
export const TH_GREY = 'text-table-head'
/** The amber of a column heading whose figures are amber (not final yet): as easy to read as the grey beside it. */
export const TH_AMBER = 'text-table-head-amber'
/** The header (§8): 12/15 600 in TH_GREY on bg-muted, padded 5px 8px, the light column rule. */
export const TH = `bg-muted ${TH_GREY} border-border border-b px-2 py-[5px] align-bottom text-left text-xs leading-tight font-semibold whitespace-normal ${KIT_RULE} first:border-l-0`
/**
 * A cell (§2, §8): padded 5px 8px, the light column rule on every column but the first. No
 * `white-space` here: the cell picks nowrap, or normal on the highlighted flexible column (Ruling
 * 2026-10-01 (plan review): no two classes setting one property).
 */
export const TD = `border-border overflow-hidden border-b px-2 py-[5px] align-top text-ellipsis ${KIT_RULE} first:border-l-0`
/** Cells are opaque, so pinned columns hide what scrolls under them. */
export const CELL_BG = 'bg-card'
/** The highlighted row (D31): amber tint, opaque in both themes. */
export const ROW_HIGHLIGHT =
  'bg-amber-50 dark:bg-[color-mix(in_oklab,var(--color-amber-900)_30%,var(--color-card))]'
export const HIGHLIGHT_EDGE = 'shadow-[inset_3px_0_0_var(--color-amber-500)]'
/** The soft shadow on the last pinned column's edge (D25). */
export const PINNED_EDGE = 'shadow-[6px_0_6px_-6px_rgb(0_0_0/0.16)]'
/** The soft shadow on the left edge of a column frozen on the right (batch 4: Needs attention). */
export const RIGHT_PINNED_EDGE = 'shadow-[-6px_0_6px_-6px_rgb(0_0_0/0.16)]'
/** Both on one cell (a highlighted row's first cell is also the last pinned one): one shadow class, not two. */
export const HIGHLIGHT_PINNED_EDGE =
  'shadow-[inset_3px_0_0_var(--color-amber-500),6px_0_6px_-6px_rgb(0_0_0/0.16)]'
/** A total row (§10): the green band, bold, its edge on top. */
export const TFOOT_CELL = `${KIT_BAND} ${KIT_BAND_EDGE} px-2 py-[5px] font-bold whitespace-nowrap ${KIT_RULE} first:border-l-0`
/** The totals label's cell in the screen box: it wraps within the pinned column rather than printing over the next total. */
export const TFOOT_CELL_WRAP = `${KIT_BAND} ${KIT_BAND_EDGE} px-2 py-[5px] font-bold whitespace-normal ${KIT_RULE} first:border-l-0`
/** A section row's band and type without its side padding, for a table on another cell grid
 *  (Metrics' drill-down pads its cells px-4, PR 6b), so the heading lines up with the names below. */
export const GROUP_ROW_BAND = `${KIT_BAND} ${KIT_BAND_EDGE} text-foreground border-border border-b py-[5px] text-[13.5px] font-bold`
/** A section row (§9): the green band. */
export const GROUP_ROW = `${GROUP_ROW_BAND} px-2`
/**
 * The opened row's detail line (batch 4, grid-layout-options.html round 6): the mock's td.cf-detail tint (lighter
 * than the clicked row's, ux3 to-place-5) with an amber rule under it. Its cell must not clip (`overflow-visible`) and carries no side
 * padding, or the sticky line inside would be trapped by it or pushed off the box's left edge.
 */
const DETAIL_TINT =
  'bg-[color-mix(in_oklab,var(--color-amber-100)_22%,var(--color-card))] dark:bg-[color-mix(in_oklab,var(--color-amber-900)_18%,var(--color-card))]'
export const DETAIL_ROW = `${DETAIL_TINT} overflow-visible border-b border-amber-300 px-0 py-1.5 dark:border-amber-800`
/**
 * A fold line opened in place (design-language rule 23; the mock's Season td.cf-detail): the opened row's cream and
 * amber rule, unclipped, its table inset 34px under the line's label (past the caret), wrapping.
 */
export const FOLD_PANEL = `${DETAIL_TINT} overflow-visible border-b border-amber-300 pt-1 pr-3 pb-2 pl-[34px] whitespace-normal dark:border-amber-800`
/**
 * The layer of an opened row's sticky line and editor. Sticky makes each its own stacking context, so a picker
 * opened inside can rise no higher than the line: it must sit above the pinned body cells (z-10) of the rows below,
 * or the list drops behind them (Money › Funders' green bands), and under the held header (z-20 and up).
 */
export const OPENED_ROW_LAYER = 'z-[15]'
/** The line itself: stuck at the box's left, as wide as the box (set inline), wrapping. */
export const DETAIL_LINE = `sticky left-0 ${OPENED_ROW_LAYER} box-border px-3 whitespace-normal`

/** A row's own tick (the Tick column, and the detail line's Tick Accepted). */
export const TICK_BUTTON =
  'border-border hover:bg-muted rounded border px-1.5 py-0.5 text-xs font-medium whitespace-nowrap'
/** The editor row under the highlighted row (D22; `renderBelowHighlighted`, money's To place). */
export const EDITOR_ROW = 'bg-forest-50 dark:bg-forest-900 border-border border-b px-3 py-2.5'
export const TOTAL_BUTTON = 'tabular-nums hover:underline'
/** A total that opens its lines, said so by its title: a link in the band (kit `.cf-grid tfoot a`). */
export const TOTAL_LINK =
  'text-primary cursor-pointer font-bold tabular-nums underline decoration-dotted underline-offset-[3px] disabled:cursor-not-allowed disabled:opacity-60'

// ── The receipt (§4.7, §6.5; D33) ─────────────────────────────────────────────

// ── The Requests views strip (slice 1 grid layout T4; grid-layout-options.html v=f) ────────

/**
 * The Requests strip's own lenses (ux3 requests-4; mock `.cf-strip .lens button`): 24px, 7px radius,
 * a 1px border that is transparent while idle and primary while picked, in both views. Never filled.
 */
export const REQ_LENS_SHAPE =
  'inline-flex h-6 items-center gap-1 rounded-[7px] border px-[7px] text-[12.5px] leading-[18px]'

export const SEG_SHAPE =
  'inline-flex h-[26px] items-center gap-0 pr-5 pl-[18px] -ml-1.5 text-[12.5px] leading-[18px] [clip-path:polygon(0_0,calc(100%_-_10px)_0,100%_50%,calc(100%_-_10px)_100%,0_100%,10px_50%)] first:ml-0 first:rounded-l-md first:pl-3 first:[clip-path:polygon(0_0,calc(100%_-_10px)_0,100%_50%,calc(100%_-_10px)_100%,0_100%)]'
export const SEG_FILL = 'bg-[color-mix(in_oklab,var(--color-muted)_80%,var(--color-card))]'

export const COUNT = 'not-italic tabular-nums'
/** A chevron's count (mock `.stg .n`): 11px bold muted, a pill only where a tone below says so. */
export const STRIP_COUNT_BASE = `${COUNT} ml-1.5 inline-block min-w-[14px] rounded-full px-[5px] text-center text-[11px] leading-4 font-bold`

export const BADGE_SHAPE =
  'inline-flex h-[22px] items-center gap-1 rounded-full border px-[9px] py-0 text-xs leading-[18px] font-semibold [&>i]:font-bold [&>i]:not-italic [&>i]:tabular-nums'
/** An exception badge (k-pill tones): a hold or duplicate red, an unsettled session amber, none muted. */
export const STRIP_BADGE = {
  red: `${BADGE_SHAPE} border-red-200 bg-red-50 text-red-700 dark:border-red-700/60 dark:bg-red-900/40 dark:text-red-200`,
  amber: `${BADGE_SHAPE} border-amber-300 bg-amber-100 text-amber-700 dark:border-amber-700/60 dark:bg-amber-900/40 dark:text-amber-300`,
  zero: `${BADGE_SHAPE} text-muted-foreground border-transparent bg-transparent font-medium opacity-70`,
} as const

/**
 * A row of tab pills: `SessionTabs`' grammar, for tabs on this surface (the
 * settings sections, and the Jotform tab's one-per-weekend tabs).
 */
export const TAB_NAV = 'border-border/50 border-b py-2'

const TAB_PILL =
  'flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition-all duration-200'

export const TAB_PILL_ACTIVE = `${TAB_PILL} bg-primary text-primary-foreground shadow-lodge-sm`

// forest-800 where `SessionTabs` writes forest-950: the scale stops at 900, so
// its dark hover generates no rule at all. Matching the grammar, not the bug.
export const TAB_PILL_IDLE = `${TAB_PILL} text-muted-foreground hover:text-foreground hover:bg-forest-50/50 dark:hover:bg-forest-800/60`

/** A request card or a section (the mock's .reqc / .sec): 1px, radius 12, still. */
export const HH_CARD =
  'bg-card border-border shadow-lodge-sm rounded-xl border px-3.5 py-3 text-[13.5px] leading-normal'

/** A muted 12.5px note (the mock's .note). */
export const HH_NOTE = 'text-muted-foreground text-[12.5px]'

/** The mock's table.rounds / table.t: 13px, 1px bottom rules; size the columns, don't stretch values away from labels. */
export const HH_TABLE = 'border-collapse text-[13px]'

export const HH_TH = `${TH_GREY} border-border border-b px-2 py-1 text-left text-xs font-semibold whitespace-nowrap`

export const HH_TH_NUM = `${HH_TH} text-right`

/** A 12.5px amber line (the mock's .amberline): the server's notes, a refusal. */
export const HH_AMBER_NOTE = 'text-[12.5px] text-amber-700 dark:text-amber-400'

/** The panel's cells (the mock's table.rounds): padding 6/8, a bottom rule, 13px. */
export const HH_PANEL_TD = 'border-border border-b px-2 py-1.5 align-middle whitespace-nowrap'

/** A round's lock words ("locked Mar 9 · Riley"): 11.5px muted. */
export const HH_LOCK = 'text-muted-foreground text-[11.5px]'

/**
 * The small card button beside the card's cost (the mock's .btn.sm): Show / Hide Details,
 * receipt icon first, and Set Cost…, Set Match… and Award Type… (no icon). Award Type… can be off, so it dims as the
 * kit's other buttons do: no hover tint, a not-allowed cursor.
 */
export const HH_DETAILS_BUTTON =
  'inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-[7px] border border-border bg-card px-2 py-px text-xs leading-[1.5] font-semibold text-forest-700 hover:bg-muted dark:text-forest-300 disabled:hover:bg-card disabled:cursor-not-allowed disabled:opacity-45'

// The meter and share-bar fills (Cards.tsx's Meter and ShareBar).
export const TRACK = 'bg-[color-mix(in_oklab,var(--color-muted)_85%,var(--color-card))]'
export const STRIPES =
  'bg-[repeating-linear-gradient(45deg,var(--color-amber-500)_0_3px,var(--color-amber-300)_3px_6px)]'
/** The season's overage past its total: the one red state. */
export const RED_STRIPES =
  'bg-[repeating-linear-gradient(45deg,var(--color-red-600)_0_3px,var(--color-red-300)_3px_6px)] dark:bg-[repeating-linear-gradient(45deg,var(--color-red-400)_0_3px,var(--color-red-800)_3px_6px)]'
/** Round shades (R1 darkest) and pool shades; dark mode lifts them, and Round 3 lifts to a visible dim green inside a card. */
export const SWATCH = {
  r1: 'bg-forest-700 dark:bg-forest-400',
  r2: 'bg-forest-500 dark:bg-forest-600',
  r3: 'bg-forest-300 dark:bg-[color-mix(in_oklab,var(--color-forest-400)_42%,var(--color-card))]',
  p0: 'bg-forest-700 dark:bg-forest-400',
  p1: 'bg-forest-400 dark:bg-forest-600',
  p2: 'bg-forest-200 dark:bg-[color-mix(in_oklab,var(--color-forest-400)_42%,var(--color-card))]',
  /** Money from outside the camp: amber, so a small grant shows beside the camp's green in both themes. */
  grants: 'bg-amber-500 dark:bg-amber-400',
  /** What nobody filled, as a legend mark: the track itself, outlined. */
  rest: `${TRACK} border border-border`,
} as const

/** The binding limit's words: the line whose limit decided the amount. */
export const BINDING_TEXT = 'font-medium text-amber-700 dark:text-amber-400'

/**
 * A closed season's "Closed N" chip (CLOSED-SEASONS-DONE, CSD-4; kit export `ClosedChip`): the strip's badge shape in
 * stone, never a link. Stone is the kit's finished-and-quiet tone (Cancelled, reversed).
 */
export const STRIP_BADGE_CLOSED = `${BADGE_SHAPE} border-stone-300 bg-stone-100 text-stone-700 dark:border-stone-600 dark:bg-stone-800 dark:text-stone-300`

/** "1 · Johnson" (D32): the household chip's tones. The page-relative index is unbounded, so the fourth onward wears `neutral`. */
export const HOUSEHOLD_CHIP = {
  1: `${CHIP_SHAPE} bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200`,
  2: `${CHIP_SHAPE} bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-200`,
  // Conformance gap 3 (owner 10-10): the kit's plain forest ok tone (KIT_OK_BG / KIT_OK_INK); emerald is retired.
  3: `${CHIP_SHAPE} ${KIT_OK_BG} ${KIT_OK_INK}`,
  neutral: `${CHIP_SHAPE} bg-muted text-muted-foreground`,
} as const

/**
 * The Requests pipeline strip (design-language rule 12): one line, never wrapping: lenses | pipeline | exception badges,
 * the trailing badges folding into +N when they do not fit (owner 2026-10-04). One flat object so kitStyles.test checks
 * every string.
 */
export const REQUEST_STRIP = {
  /** `relative` anchors the badges' measuring copy. */
  box: 'border-border bg-card relative flex items-center gap-1 rounded-[10px] border p-[3px] whitespace-nowrap shadow-[0_1px_2px_hsl(var(--shadow-color)/0.07)]',
  lenses: 'mr-1.5 flex gap-0.5',
  lensIdle: `${REQ_LENS_SHAPE} text-muted-foreground border-transparent font-normal`,
  lensOn: `${REQ_LENS_SHAPE} border-primary text-primary font-bold`,
  pipe: 'flex',
  /** A chevron: to do (ink), watched (muted: Waiting on the family, rv=todo), or picked (forest). */
  segTodo: `${SEG_SHAPE} ${SEG_FILL} text-foreground font-semibold`,
  segWatch: `${SEG_SHAPE} ${SEG_FILL} text-muted-foreground font-normal`,
  segOn: `${SEG_SHAPE} bg-forest-700 dark:bg-forest-600 font-semibold text-white`,
  countPlain: `${STRIP_COUNT_BASE} text-muted-foreground`,
  /** Not reconciled's count: the amber pill, at any count (mock `.stg.amber .n`). */
  countAmber: `${STRIP_COUNT_BASE} bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300`,
  /** The picked stage's count: amber-400 on forest-900 in both themes (mock `.stg.on .n`). */
  countPicked: `${STRIP_COUNT_BASE} bg-amber-400 dark:bg-amber-400 text-forest-900`,
  countLens: `${COUNT} ml-px`,
  exceptions: 'border-border ml-auto flex gap-1 border-l pl-2',
  /** The badge picked: the mock's 1.5px inset ring in the badge's own ink. */
  badgeOn: 'shadow-[inset_0_0_0_1.5px_currentColor]',
  /** The badges' measuring copy: a 0x0 box clipping its content, so it neither shows nor widens the strip. */
  measure: 'pointer-events-none invisible absolute top-0 left-0 h-0 w-0 overflow-hidden',
  /** The +N chip's list of folded badges, anchored under the chip. */
  folded:
    'bg-popover border-border fixed z-[200] flex flex-col items-stretch gap-1 rounded-lg border p-1.5 whitespace-nowrap shadow-lg',
} as const

/** `DisclosureButton`'s `accent` tones: a side panel's section bands, one colour per kind of section. */
export const DISCLOSURE_TONE = {
  forest: 'bg-forest-50 dark:bg-forest-900/60 text-forest-700 dark:text-forest-100',
  amber: 'bg-amber-50 dark:bg-amber-900/60 text-amber-700 dark:text-amber-100',
  pink: 'bg-pink-50 dark:bg-pink-900/60 text-pink-700 dark:text-pink-100',
  stone: 'bg-stone-100 dark:bg-stone-700/60 text-stone-700 dark:text-stone-100',
} as const
