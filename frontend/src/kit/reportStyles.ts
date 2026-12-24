/**
 * Reports' table grammar (spec §9; the compact admin dialect, D19). One text-align per class string:
 * a header or cell takes `…_LABEL` or `…_NUMBER`, never the kit's `TH` plus `text-right` (slice 2's
 * styling rule: no two classes setting one property). Indents are inline padding for the same reason.
 */
import { KIT_CARD_HEADING } from './tokens'
import { KIT_BAND, KIT_BAND_EDGE, KIT_RULE, KIT_RULE_GROUP } from './kitStyles'

// A header is one line by default (the final mock's `nowrap`); a column that must wrap says so
// (`ReportColumn.wrap`), bottom-aligned. Figures never wrap.
export const TH_SHAPE = `text-muted-foreground border-border border-b px-2 py-[5px] align-bottom text-xs font-semibold whitespace-nowrap first:border-l-0 ${KIT_RULE}`
const TH_BASE = `bg-muted ${TH_SHAPE}`
export const TH_LABEL = `${TH_BASE} text-left`
export const TH_NUMBER = `${TH_BASE} text-right`
/** A heading over several columns ("Round 1"). */
export const TH_GROUP = `${TH_BASE} text-center`

const TD_BASE = `border-border border-b px-2 py-[5px] align-top first:border-l-0 ${KIT_RULE}`
/** A row's label may wrap (a long Development line, "All award tables · Round 1"); it keeps 7rem. */
export const TD_LABEL = `${TD_BASE} min-w-28 text-left`
export const TD_NUMBER = `${TD_BASE} text-right tabular-nums whitespace-nowrap`

/** "Decided (not yet offered)": an amber column, header and cells (D130; slice 4 K; the mock's `.dec`). */
export const DECIDED_FILL = 'bg-amber-50 dark:bg-amber-900/20'
/** The same amber as ink alone (the final mock's `.cf-dec`): no fill, header and cells. */
export const AMBER_INK = 'text-amber-700 dark:text-amber-300'

/** A group's name over its rows (Programs' pools; Development's sections). */
export const ROW_HEADING = `${KIT_BAND} ${KIT_BAND_EDGE} text-foreground border-border border-b px-2 py-[5px] text-left text-[13.5px] leading-5 font-bold`
export const ROW_SUBTOTAL = 'font-bold'
/**
 * A total row: the band, bold, and the band's edge rule on its CELLS (a separated-borders table
 * draws no border on a <tr>). The edge colours are KIT_BAND_EDGE's, written out for Tailwind.
 */
export const ROW_TOTAL = `${KIT_BAND} font-bold *:border-t *:border-t-[color-mix(in_oklab,var(--color-forest-700)_28%,var(--color-border))] dark:*:border-t-[color-mix(in_oklab,var(--color-forest-600)_45%,var(--color-border))]`
/** An "outside the list" row after the body (kind `end`): muted italic. */
export const ROW_END = 'text-muted-foreground italic'

/** A row's own words across the whole table, on the line under it (`ReportRow.wideNote`). */
export const ROW_WIDE_NOTE = 'text-muted-foreground border-border border-b px-2 py-1 text-xs'

/** The muted description right after a table's title, on the same row (the mock's CF.thead desc). */
export const REPORT_DESC = 'text-muted-foreground min-w-0 flex-1 truncate text-xs'
/** A table's heading: the sans card heading, not the display serif (owner Q7 true-up). */
export const REPORT_TITLE = KIT_CARD_HEADING
/** A small line of words under a table or a control. */
export const REPORT_NOTE = 'text-muted-foreground text-xs'

/** A count that opens its requests (the final kit's `table.cf-grid td a`): plain primary at weight 500, underlined on hover only. */
export const COUNT_LINK = 'text-primary font-medium whitespace-nowrap tabular-nums hover:underline'
/** A divider between a table's words and its figures (the mock's `.bl`), on a header and its cells. */
export const DIVIDER_BEFORE = KIT_RULE_GROUP

/** "P" or "r" beside a table's or a season's name (§9.7: every figure prints its basis). */
export const BASIS_BADGE =
  'ml-1.5 inline-block cursor-help rounded-full bg-sky-100 px-2 py-px text-[11.5px] leading-4 font-semibold text-sky-800 dark:bg-sky-900/40 dark:text-sky-200'

/** "Decided (not yet offered)" as ink (D130; S4-3): Statistics' decided figures. */
export const DECIDED_INK = 'text-amber-700 dark:text-amber-400'
