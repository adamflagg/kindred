/**
 * The app's type scale (spec §1.1; mockups/cs-type.css, measured from slice 1). Each role is named once as
 * KIT_<ROLE>. Where slice 1 has the class string, this RE-EXPORTS it, so householdStyles' promise ("imported or left
 * alone, never edited") holds; a new string exists only where slice 1 has none. tokens.test.ts pins each alias to its
 * source. Season components import roles from here, never a raw `text-*` size.
 */
import { TAB_NAV, TAB_PILL_ACTIVE, TAB_PILL_IDLE } from './kitStyles'
import {
  HH_AMBER_NOTE,
  HH_CARD,
  HH_DETAILS_BUTTON,
  HH_LOCK,
  HH_NOTE,
  HH_PANEL_TD,
  HH_TABLE,
  HH_TH,
  HH_TH_NUM,
} from './kitStyles'
import {
  KIT_SEARCH_INPUT,
  KIT_BAND,
  KIT_BAND_BORDER,
  KIT_BAND_EDGE,
  KIT_BAND_STOP,
  KIT_BAND_WARN,
  KIT_OK_BG,
  KIT_OK_INK,
  KIT_RULE,
  KIT_RULE_GROUP,
  DETAIL_LINE,
  DETAIL_ROW,
  FOLD_PANEL,
  HIGHLIGHT_EDGE,
  PILL,
  ROW_HIGHLIGHT,
  SCROLL_BOX,
  STRIP_BADGE,
  TD,
  TFOOT_CELL,
  TH,
  TH_GREY,
} from './kitStyles'

// ── Tabs, strips, filters (cs-tab, cs-tabbar, cs-strip, cs-chip, cs-flabel, cs-select, cs-search, cs-btn-tool) ──
export const KIT_TAB_ACTIVE = TAB_PILL_ACTIVE
export const KIT_TAB_IDLE = TAB_PILL_IDLE
export const KIT_TABBAR = TAB_NAV
/**
 * A label inside a card's form (Scenarios' Sandbox cards): 14px foreground, as KIT_FLABEL was before the kit. §1 moved
 * only TOOLBAR controls and their labels to 12.5px muted; a card form is neither a toolbar nor a §24 editor grid.
 */
export const KIT_CLABEL = 'text-foreground text-sm'
/** A filter's label in the toolbar (kit .cf-lab, design-language §1): 12.5/18, muted, one line. */
export const KIT_FLABEL = 'text-muted-foreground text-[12.5px] leading-[18px] whitespace-nowrap'
export const KIT_SEARCH = KIT_SEARCH_INPUT

// ── Tables (cs-th, cs-td, cs-tfoot; cs-th-card, cs-td-card inside a card) ──
export const KIT_TH = TH
/** The grey of a table's column headings, for a head drawn outside the kit's own strings. */
export const KIT_TH_GREY = TH_GREY
/** A heading's small second line ("read-only", a pool's note). */
export const KIT_TH_SUB = `${TH_GREY} block text-xs font-normal`
export const KIT_TD = TD
export const KIT_TFOOT = TFOOT_CELL
export const KIT_TH_CARD = HH_TH
export const KIT_TH_CARD_NUM = HH_TH_NUM
export const KIT_TABLE_CARD = HH_TABLE
export const KIT_TD_CARD = HH_PANEL_TD
export const KIT_SCROLL_BOX = SCROLL_BOX
export const KIT_ROW_HIGHLIGHT = ROW_HIGHLIGHT
export const KIT_HIGHLIGHT_EDGE = HIGHLIGHT_EDGE
export const KIT_DETAIL_ROW = DETAIL_ROW
export const KIT_DETAIL_LINE = DETAIL_LINE
/** A fold line's row opened in place onto a kit table (rule 23; `FoldPanel`). */
export const KIT_FOLD_PANEL = FOLD_PANEL

// ── An opened row's panels (cs-panel, cs-pmeta, cs-phead) ──
/** The dashed amber rule between panels (RequestDetailLine's). */
export const KIT_PANEL_RULE = 'border-dashed border-amber-300 dark:border-amber-800'
/** cs-pmeta 12/16 muted. */
export const KIT_PMETA = 'text-muted-foreground text-xs'
/** cs-phead 11.5/17.25 700 muted, sentence case (the household receipt's head). */
export const KIT_PANEL_HEAD = 'text-muted-foreground text-[11.5px] leading-[1.5] font-bold'
/**
 * The final mocks' `.cf-phead` (ux3 to-place-3): 11/15 700 uppercase, .05em. Where a mock draws it: To place's opened
 * rows, and the editors that pass EditorForm `heading="phead"` (To place's, Grants' and Funders'). Grants' opened-row
 * panels, Rules and Scenarios keep KIT_PANEL_HEAD for now.
 */
export const KIT_PHEAD =
  'text-muted-foreground text-[11px] leading-[15px] font-bold tracking-[.05em] uppercase'
/** A section caption row inside a grid (mock money-funders-reorg `tr.cap`): KIT_PHEAD's head at 800 (Money › Funders). */
export const KIT_CAPTION =
  'text-muted-foreground text-[11px] leading-[15px] font-extrabold tracking-[.05em] uppercase'
/** The opened row's own text size, 12.5/18 in the foreground (the adult aid form's three panels). */
export const KIT_POPEN_TEXT = 'text-[12.5px] leading-[18px]'
/** The opened row's and the editors' meta, the mock's `.cf-pmeta` 12.5/18 (KIT_PMETA's 12px stays elsewhere). */
export const KIT_POPEN_META = `text-muted-foreground ${KIT_POPEN_TEXT}`
/** cs-panel 14/20 400 (also cs-td's size): an opened row's panels, the History box's words, the Season notice. */
export const KIT_PANEL = 'text-sm'

// ── Cards and words (cs-card, cs-card-title, cs-body, cs-label, cs-muted, cs-small, cs-meta, cs-link) ──
export const KIT_CARD = HH_CARD
/** cs-card-title 13.5/700: inside KIT_CARD, which sets 13.5. */
export const KIT_CARD_TITLE = 'font-bold'
/**
 * cs-card-title on a real h2, h3 or h4. The bare heading rules sit in the base layer (index.css), so these classes win.
 */
export const KIT_CARD_HEADING = `${KIT_CARD_TITLE} font-sans text-[13.5px] leading-normal tracking-[inherit]`
/** The page box: one thin border, one corner, one faint shadow, no hover (`.card-box`, index.css). Pages use `Card`. */
export const CARD_BOX = 'card-box'
/**
 * What a page box adds when the box itself is the button: only then does it light up. Its green edge is `.card-opens`
 * (index.css), not a `hover:border-*` utility, so a tile with a red or amber edge of its own keeps it.
 */
export const CARD_OPENS = 'card-opens group cursor-pointer hover:bg-muted/30 transition-colors'

/** Today's hero (design-language section 13 "The hero bar"): a 16/22 bold title and a 24/28 headline figure. */
export const KIT_HERO_TITLE =
  'text-[16px] leading-[22px] font-bold font-sans tracking-[inherit] text-foreground'
export const KIT_HERO_FIG =
  'text-[24px] leading-[28px] font-bold tabular-nums tracking-[-0.01em] text-foreground'
export const KIT_HERO_CARD = 'rounded-xl border border-border bg-card px-[18px] pt-3.5 pb-3'
/** cs-body 13.5/20.25, for a block outside a card. */
export const KIT_BODY = 'text-[13.5px] leading-normal'
/** cs-label 13.5/600: a fold line's or a row's label. */
export const KIT_LABEL = 'text-foreground text-[13.5px] leading-normal font-semibold'
/** A card's sub-head, 12.5/18.75 600 (spec §6.2 D: "Which years count", "Applications and Round 1"). */
export const KIT_SUBHEAD = 'text-foreground text-[12.5px] leading-[18.75px] font-semibold'
export const KIT_MUTED = HH_NOTE
/** cs-small 12/16 muted. */
export const KIT_SMALL = 'text-muted-foreground text-xs'
export const KIT_META = HH_LOCK
const LINK_INK = 'text-primary font-medium hover:underline'
/**
 * A link carries a size (design-language §19, owner item 13: an unsized link inherited 16px and wrapped
 * the Rules bar). KIT_LINK is the body size, 13.5px; KIT_LINK_SM sits in a 12px line; KIT_LINK_CELL in a
 * 14px grid cell. Never compose a link with a second text size.
 */
export const KIT_LINK = `${LINK_INK} text-[13.5px]`
export const KIT_LINK_SM = `${LINK_INK} text-xs`
export const KIT_LINK_CELL = `${LINK_INK} text-sm`
/** KIT_LINK_SM in red, for words that delete or stop something: Weekend Setup's Delete and Deactivate, a role's Delete. */
export const KIT_LINK_SM_DANGER =
  'text-red-700 dark:text-red-300 font-medium hover:underline text-xs'
/** KIT_LINK_CELL in amber, for a count that waits on staff and goes to its list: Geo Data's "3 not on the map yet". */
export const KIT_LINK_CELL_AMBER =
  'text-amber-700 dark:text-amber-300 font-medium hover:underline text-sm'
/** The one link with no size: a few words inside a sentence, drawn at the sentence's (the household card's 12.5px lines). */
export const KIT_LINK_INLINE = LINK_INK
/** The same in grey, for a small action that isn't the point of its line (Add member, Back to batch view). */
const QUIET_LINK_INK =
  'text-muted-foreground hover:text-foreground cursor-pointer font-medium hover:underline disabled:cursor-not-allowed disabled:opacity-45 disabled:hover:no-underline'
export const KIT_QUIET_LINK_SM = `${QUIET_LINK_INK} text-xs`
export const KIT_QUIET_LINK_CELL = `${QUIET_LINK_INK} text-sm`
/** KIT_QUIET_LINK_SM with a dotted line at rest: words that read as a note but open something ('set by staff'). */
export const KIT_QUIET_LINK_SM_DOTTED =
  'text-muted-foreground hover:text-foreground cursor-pointer border-b border-dotted border-current text-xs font-medium'
/**
 * A person's name in a list of people, each opening that person (the guest panel's cabin-mates, owner
 * 2026-12-23): plain ink until pointed at, so a list of names doesn't read as a column of green links. 14px.
 */
export const KIT_LINK_NAME =
  'text-foreground hover:text-forest-700 dark:hover:text-forest-300 text-sm font-medium hover:underline'
export const KIT_AMBER_NOTE = HH_AMBER_NOTE
/**
 * A block that needs staff, drawn as one line on a page (Today's season-close warning, Decide walk #50): the
 * warn band (`KIT_BAND_WARN`) with its amber border, and `KIT_WARN_INK` for the line's bold lead.
 */
export const KIT_WARN_LINE = `${KIT_BAND_WARN} rounded-lg border border-amber-300 dark:border-amber-800`
/** The strip and the count of a list a check found: `ListCard`, and `DisclosureDetails` where the list folds. */
export const LIST_STRIP = {
  /** Somebody must act on it. */
  stop: { strip: KIT_BAND_STOP, chip: 'red' },
  /** It asks for a look. */
  warn: { strip: KIT_BAND_WARN, chip: 'amber' },
  /** It only tells. */
  plain: { strip: 'bg-muted/60', chip: 'stone' },
} as const
/** The same line for what blocks: Check Bunking's "8 campers need bunk assignment". */
export const KIT_STOP_LINE = `${KIT_BAND_STOP} rounded-lg border border-red-300 dark:border-red-800`
export const KIT_STOP_INK = 'text-red-800 dark:text-red-200'
export const KIT_WARN_INK = 'text-amber-800 dark:text-amber-200'

// ── Pills, badges ──
export const KIT_PILL = PILL
export const KIT_BADGE_AMBER = STRIP_BADGE.amber
export const KIT_BTN_SM = HH_DETAILS_BUTTON

// ═══ The final design language (2026-10-09; final-v2/kit.html + cs-final.css, owner-approved) ═══
// Every toolbar control is ONE height, 26px, at 12.5/18 on card white ("white" = --card in both
// themes); an editor's field is 30px at 13.5px (design-language §1–3).

/** One control height (kit --cf-ctl-h). */
export const KIT_CTL_H = 'h-[26px]'
const CTL_FACE =
  'bg-card border-border text-foreground box-border rounded-lg border text-[12.5px] leading-[18px] shadow-[0_1px_2px_hsl(var(--shadow-color)/0.07)]'
const CTL_FOCUS =
  'hover:border-[color-mix(in_oklab,var(--color-primary)_50%,var(--color-border))] focus-visible:border-[color-mix(in_oklab,var(--color-primary)_50%,var(--color-border))] focus-visible:ring-2 focus-visible:ring-primary/20 focus-visible:outline-none'
const FIELD_FACE =
  'bg-card border-border text-foreground box-border h-[30px] rounded-lg border text-[13.5px] shadow-[0_1px_2px_hsl(var(--shadow-color)/0.07)]'

/**
 * A row in a card laid out with divs, not a table: its rule and type. The rule is the theme's border colour: a
 * `color-mix` over the bare `--border` is three numbers, not a colour, so the browser dropped it and drew the line in the
 * text's own dark ink (owner 2026-12-21).
 */
export const KIT_ROW_RULE = 'border-border/60 border-b text-[13px] leading-5'

// ── The white stylized picker (§3; .cf-picker, .cf-pop): Picker dresses a Headless UI Listbox in these ──
export const KIT_PICKER = `${KIT_CTL_H} ${CTL_FACE} ${CTL_FOCUS} inline-flex max-w-[220px] cursor-pointer items-center gap-1.5 pr-2 pl-2.5 font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45`
/** The same picker filling its box (`Picker`'s `fill`): the box is the only limit. */
export const KIT_PICKER_FILL = KIT_PICKER.replace('max-w-[220px] ', '')
/** The same picker inside an editor: 30px at 13.5px, no width cap. */
export const KIT_PICKER_FIELD = `${FIELD_FACE} ${CTL_FOCUS} inline-flex cursor-pointer items-center gap-1.5 pr-2 pl-2.5 font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45`
/** The popover: a white card list with the existing 200ms fade-and-drop (needs the Listbox `transition` prop). */
export const KIT_PICKER_OPTIONS =
  'bg-card text-foreground border-border absolute top-[calc(100%+4px)] left-0 z-[70] max-h-[260px] w-max max-w-[320px] min-w-full overflow-auto rounded-[10px] border p-1 shadow-lg transition duration-200 ease-out focus:outline-none data-[closed]:-translate-y-1 data-[closed]:opacity-0'
/** The ✓ drawn in an option's left gutter (the `pl-[22px]` of KIT_PICKER_OPTION) beside the selected option. */
export const KIT_PICKER_CHECK = 'text-primary absolute left-[7px]'
export const KIT_PICKER_OPTION =
  'relative flex cursor-pointer items-center gap-1.5 rounded-md py-1 pr-2.5 pl-[22px] text-[12.5px] leading-[18px] whitespace-nowrap data-[focus]:bg-muted data-[selected]:font-semibold data-[disabled]:text-muted-foreground data-[disabled]:cursor-default'
/** A group heading inside the popover (programs under their pool). */
export const KIT_PICKER_GROUP =
  'text-muted-foreground px-2.5 pt-1.5 pb-0.5 text-[11px] font-bold tracking-[.05em] uppercase'
/**
 * The popover with choices kept in view (`Picker`'s `pinned`): the options scroll in a part of their own (`_SCROLL`), and
 * the pinned ones stand under a rule at its foot. A low window takes its height from the part that scrolls.
 */
export const KIT_PICKER_OPTIONS_PINNED =
  'bg-card text-foreground border-border absolute top-[calc(100%+4px)] left-0 z-[70] flex w-max max-w-[320px] min-w-full flex-col overflow-hidden rounded-[10px] border shadow-lg transition duration-200 ease-out focus:outline-none data-[closed]:-translate-y-1 data-[closed]:opacity-0'
export const KIT_PICKER_SCROLL = 'relative scroll-pt-7 overflow-y-auto overscroll-contain px-1 pb-1'
export const KIT_PICKER_PINNED = 'border-border flex-none border-t p-1'
/** A pinned row with a label: its choices stand in columns at the end, so the rows line up. */
export const KIT_PICKER_PINNED_ROW =
  'text-muted-foreground flex items-center text-[12.5px] leading-[18px] whitespace-nowrap'
export const KIT_PICKER_PINNED_LABEL = 'min-w-0 flex-1 pr-3 pl-[22px]'
/** A group heading that stays at the top of the part that scrolls while its options pass under it. */
export const KIT_PICKER_GROUP_HELD = `${KIT_PICKER_GROUP} bg-card sticky top-0 z-[1]`
/** A muted line inside the popover that is not a choice: under an option (`PickerOption.note`) or last (`footnote`). */
export const KIT_PICKER_NOTE =
  'text-muted-foreground max-w-[300px] pt-px pr-2.5 pb-[3px] pl-[22px] text-[11px] leading-[15px]'
/** A date is the product's <input type="date"> in the kit's dress (rev1: no preset date lists). */
export const KIT_DATE = `${KIT_CTL_H} ${CTL_FACE} ${CTL_FOCUS} pr-1.5 pl-2 tabular-nums [color-scheme:light] dark:[color-scheme:dark] disabled:cursor-not-allowed disabled:opacity-45`
/** A number box in a dense row (`NumberBox`): the 26px control, right-aligned so a column of figures lines up. */
export const KIT_NUM = `${KIT_CTL_H} ${CTL_FACE} ${CTL_FOCUS} px-2 text-right tabular-nums disabled:cursor-not-allowed disabled:opacity-45`
/** The same box holding a value the page filled in from another box, not one staff typed: forest ink, 600. */
export const KIT_NUM_FILLED = `${KIT_NUM.replace('text-foreground', 'text-primary')} font-semibold`
/** A short text in a dense row (the session names on Manage › Registration): the same box, left-aligned. */
export const KIT_TEXT = `${KIT_CTL_H} ${CTL_FACE} ${CTL_FOCUS} px-2 font-normal placeholder:text-muted-foreground/75 disabled:cursor-not-allowed disabled:opacity-45`
export const KIT_DATE_FIELD = `${FIELD_FACE} ${CTL_FOCUS} pr-1.5 pl-2 tabular-nums [color-scheme:light] dark:[color-scheme:dark] disabled:cursor-not-allowed disabled:opacity-45`
/** Typed text keeps its own weight inside a bold label, and a field that can't be typed in dims like a picker does. */
const FIELD_TYPED = 'font-normal disabled:cursor-not-allowed disabled:opacity-45'
/**
 * The app's one field (.cf-field; owner 2026-12-23, #3799): 30px at 13.5px on card white. A site adds placement, and for
 * figures `text-right tabular-nums`.
 */
export const KIT_FIELD = `${FIELD_FACE} ${CTL_FOCUS} px-2 ${FIELD_TYPED}`
/** The field with a KIT_FIELD_GLYPH in front, and room at its end for a clear button or a key cap. */
export const KIT_FIELD_SEARCH = `${FIELD_FACE} ${CTL_FOCUS} pr-7 pl-[34px] ${FIELD_TYPED}`
/** The glyph in a KIT_FIELD_SEARCH; the two share a `relative` box. */
export const KIT_FIELD_GLYPH =
  'text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 h-4 w-4 -translate-y-1/2'
/** The field over several lines: the same face, as tall as its `rows`, and staff can drag it taller. */
export const KIT_FIELD_AREA = `${FIELD_FACE.replace('h-[30px]', 'min-h-16')} ${CTL_FOCUS} resize-y px-2 py-[5px] leading-normal ${FIELD_TYPED}`
/** A picker drawn as a field whose picks sit inside it as chips: 30px, and it grows a line at a time. */
export const KIT_FIELD_FRAME = `${FIELD_FACE.replace('h-[30px]', 'min-h-[30px]')} flex flex-wrap items-center gap-1.5 py-0.5 pr-2 pl-[34px]`
/** `FilterListPicker`'s box beside a field, in the field's own face. */
export const KIT_FIELD_SELECT = `${FIELD_FACE} ${CTL_FOCUS} cursor-pointer px-2 font-medium disabled:cursor-not-allowed disabled:opacity-45`
/** A field staff left empty and tried to save: amber, not an error's red. It reads the field's `aria-invalid`. */
export const KIT_FIELD_MISSING =
  'aria-[invalid=true]:border-amber-500 aria-[invalid=true]:dark:border-amber-400'
/** A field's label: small, dark and bolder, no capitals (owner 2026-12-23, #3799). A label with an icon or badge adds `flex`. */
export const KIT_FIELD_LABEL = 'text-foreground block text-[12.5px] leading-[18px] font-semibold'

// ── Buttons (§4; .cf-btn, .cf-btn2, .cf-csv): 26px, 12.5/600, radius 8, Title Case words ──
// One set for the whole app (owner 2026-12-23, #3803), taller in a dialog: `Modal` and `DialogFrame` mark
// themselves `data-kit-dialog`, so a call site never picks a height. `justify-center` and `shrink-0` let one be
// stretched (`w-full`, `flex-1`), and the icon's size is the button's, not the call site's.
const BTN_BASE =
  'box-border inline-flex cursor-pointer items-center gap-[5px] rounded-lg border px-2.5 text-[12.5px] leading-[18px] font-semibold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45'
const BTN_TALL = 'in-data-kit-dialog:h-8 in-data-kit-dialog:px-3.5 in-data-kit-dialog:text-[13.5px]'
const BTN_SHAPE = `${KIT_CTL_H} ${BTN_BASE} shrink-0 justify-center [&_svg]:size-3.5 [&_svg]:flex-none ${BTN_TALL}`
const BTN_WHITE =
  'bg-card border-border shadow-[0_1px_2px_hsl(var(--shadow-color)/0.07)] hover:border-[color-mix(in_oklab,var(--color-primary)_45%,var(--color-border))]'
/** The primary action (Record a Commitment…, Save Funder). */
export const KIT_BTN = `${BTN_SHAPE} bg-forest-700 border-forest-700 text-white hover:bg-forest-800 hover:border-forest-800 dark:bg-forest-500 dark:border-forest-500 dark:hover:bg-forest-600 dark:hover:border-forest-600`
/** One part of what the main button runs, beside or below it (Sync's Run Phase down the page): the same green, pale. */
export const KIT_BTN_SOFT = `${BTN_SHAPE} bg-secondary border-border/60 text-secondary-foreground hover:bg-[color-mix(in_oklab,var(--color-primary)_14%,var(--color-secondary))]`
/** The secondary action (Close, Back, Clear). */
export const KIT_BTN2 = `${BTN_SHAPE} ${BTN_WHITE} text-foreground`
/** The primary action that deletes, clears or turns down (Clear Assignments, Decline). */
export const KIT_BTN_DANGER = `${BTN_SHAPE} border-red-700 bg-red-700 text-white dark:text-white hover:border-red-800 hover:bg-red-800 dark:border-red-600 dark:bg-red-600 dark:hover:border-red-700 dark:hover:bg-red-700`
/** The same as a second button, for a page where it isn't the main thing to do (Sign Out, Reset to Defaults). */
export const KIT_BTN_DANGER2 = `${BTN_SHAPE} ${BTN_WHITE} text-red-700 hover:bg-[color-mix(in_oklab,var(--color-red-500)_9%,var(--color-card))] dark:text-red-300`
// An icon with no words: a 26px square with no box of its own, on a page and in a dialog alike.
const GLYPH_SHAPE =
  'box-border inline-flex h-[26px] w-[26px] shrink-0 cursor-pointer items-center justify-center rounded-lg disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:size-4 [&_svg]:flex-none'
/** A close, an edit, a row's approve (`KIT_BTN_ICON` is the boxed one, for a season's chevrons). */
export const KIT_GLYPH_BTN = `${GLYPH_SHAPE} text-muted-foreground hover:bg-muted hover:text-foreground`
/** The same while what it turns on is on (the graph's help, a pinned run). */
export const KIT_GLYPH_BTN_ON = `${GLYPH_SHAPE} bg-primary text-primary-foreground`
/** The same when it deletes, clears or turns down. */
export const KIT_GLYPH_BTN_DANGER = `${GLYPH_SHAPE} text-red-600 hover:bg-[color-mix(in_oklab,var(--color-red-500)_12%,transparent)] dark:text-red-400`
/** The same on a green head or band. */
export const KIT_GLYPH_BTN_ON_GREEN = `${GLYPH_SHAPE} text-white/80 hover:bg-[color-mix(in_oklab,white_10%,transparent)] hover:text-white dark:text-white/80 dark:hover:text-white`
/** The secondary button holding one icon (a season's chevrons): a 26px square. */
export const KIT_BTN_ICON =
  'border-border bg-card text-forest-700 hover:border-forest-300 hover:bg-forest-50 dark:text-forest-300 dark:hover:border-forest-600 dark:hover:bg-forest-900/40 box-border inline-grid h-[26px] w-[26px] flex-none cursor-pointer place-items-center rounded-lg border disabled:cursor-default disabled:opacity-35 disabled:hover:border-border disabled:hover:bg-card'
/**
 * A row's own action inside a grid cell (design-language rule 20; the household card's Set Cost… grammar,
 * HH_DETAILS_BUTTON): 20px, border-box, 12/16 600 in forest ink. The 26px buttons would make the row taller
 * than its neighbours; this one is the cell's own 20px line, so the row stays the grid's 30px.
 */
export const KIT_ROW_BTN =
  'border-border bg-card text-forest-700 hover:bg-muted dark:text-forest-300 box-border inline-flex h-5 flex-none cursor-pointer items-center gap-1 rounded-[7px] border px-2 text-xs leading-4 font-semibold whitespace-nowrap disabled:hover:bg-card disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:size-3 [&_svg]:flex-none'
/**
 * B4 (design-language rule 29; owner 2026-12-08): a row's MAIN action, the fix itself, as the forest row button. The
 * same 20px box as `KIT_ROW_BTN`, filled, so the one thing to do on the row is the first thing seen.
 */
export const KIT_ROW_BTN_MAIN =
  'border-forest-700 bg-forest-700 text-white hover:bg-forest-800 hover:border-forest-800 dark:bg-forest-500 dark:border-forest-500 box-border inline-flex h-5 flex-none cursor-pointer items-center gap-1 rounded-[7px] border px-2 text-xs leading-4 font-semibold whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45 [&_svg]:size-3 [&_svg]:flex-none'
/** Rule 29: Mark Reviewed under the main action, small and grey: "I looked, and nothing needs changing". */
export const KIT_ROW_BTN_QUIET =
  'border-border bg-card text-muted-foreground hover:bg-muted box-border inline-flex h-[18px] flex-none cursor-pointer items-center rounded-[6px] border px-1.5 text-[11px] leading-[14px] font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-45'
/** Rule 29: the session tag before a stacked main action ("S3 Cancel Request…"), so two fixes on one row say which is which. */
export const KIT_ROW_ACTION_TAG =
  'inline-block min-w-[34px] text-[11.5px] font-bold text-muted-foreground'

/**
 * A session line's words as a button (B4, design-language rule 30; owner 2026-12-08 "the session requests should be
 * clickable?"): underlined words and a trailing › say "click it" at rest, with no hover. A plain chip opens the request.
 */
export const SESSION_CHIP =
  'inline-flex cursor-pointer items-baseline rounded-[6px] px-1 -mx-1 text-left underline decoration-1 underline-offset-[3px] decoration-[color-mix(in_oklab,currentColor_40%,transparent)] hover:decoration-current'
/** Rule 30: the tint of a chip whose session is where the fix is: amber (no request), stone (cancelled). */
export const SESSION_CHIP_FIX: Readonly<Record<'amber' | 'stone', string>> = {
  amber: 'bg-amber-50 ring-1 ring-inset ring-amber-200 dark:bg-amber-900/20 dark:ring-amber-800',
  stone: 'bg-stone-100 ring-1 ring-inset ring-stone-300 dark:bg-stone-800 dark:ring-stone-700',
}
// A toolbar control, so it stays 26px beside the pickers of a dialog too.
const BAR_SHAPE = `${KIT_CTL_H} ${BTN_BASE} flex-none`
/** The white button on a dialog's toolbar (Open All, Close All), as tall as the switches beside it. */
export const KIT_BTN2_BAR = `${BAR_SHAPE} ${BTN_WHITE} text-foreground`
/** Download CSV and Copy: the white button, the same on every page, always last on its row. */
export const KIT_BTN_CSV = KIT_BTN2_BAR
/** The same button on a WHITE surface (a dialog, a white card), in the band's green: white on white disappears. */
export const KIT_BTN_CSV_ON_WHITE = `${BAR_SHAPE} ${KIT_BAND} ${KIT_BAND_BORDER} text-forest-700 dark:text-forest-300 hover:bg-forest-100 dark:hover:bg-forest-900`
/** @deprecated The 38px tool button; Download CSV is the small one now. */
export const KIT_BTN_TOOL = KIT_BTN_CSV

// ── The one-row toolbar (§5; .cf-bar, .cf-status) ──
export const KIT_TOOLBAR =
  'flex min-h-[30px] flex-nowrap items-center gap-2.5 text-[12.5px] leading-[18px]'
/** A page's own header on the page itself, no card (Sync): the same row, wrapping, with a wider gap. */
export const KIT_TOOLBAR_PAGE =
  'flex min-h-[30px] flex-wrap items-center gap-x-3.5 gap-y-2 text-[12.5px] leading-[18px]'
export const KIT_TOOLBAR_LEFT = 'flex min-w-0 flex-nowrap items-center gap-2.5'
/** The right group may shrink only through its status slot; its controls are flex-none. */
export const KIT_TOOLBAR_RIGHT = 'ml-auto flex min-w-0 flex-nowrap items-center gap-2'
/** The lead: a count line that used to sit above the table. */
export const KIT_TOOLBAR_LEAD = 'font-semibold whitespace-nowrap'
/** The status slot: the result of the last action; it truncates, with the full words in its title. */
export const KIT_TOOLBAR_STATUS =
  'text-muted-foreground min-w-0 max-w-[340px] truncate text-[12.5px] leading-[18px]'
/** A filter from a link, as a removable chip (.cf-fchip): one line, the old sentence in its title. */
export const KIT_FCHIP =
  'border-[color-mix(in_oklab,var(--color-primary)_35%,var(--color-border))] bg-[color-mix(in_oklab,var(--color-forest-200)_30%,var(--color-card))] text-foreground box-border inline-flex h-[22px] flex-none cursor-help items-center gap-1 rounded-full border pr-1 pl-[9px] text-xs font-semibold whitespace-nowrap dark:bg-[color-mix(in_oklab,var(--color-forest-900)_60%,var(--color-card))]'
export const KIT_FCHIP_WARN =
  'box-border inline-flex h-[22px] flex-none cursor-help items-center gap-1 rounded-full border border-amber-300 bg-amber-50 pr-1 pl-[9px] text-xs font-semibold whitespace-nowrap text-amber-800 dark:border-amber-800 dark:bg-amber-900/40 dark:text-amber-200'

// ── The segmented switcher (§18; .cf-seg): every single-choice view filter, counts inside ──
export const KIT_SEG_WELL =
  'border-border box-border inline-flex h-[26px] flex-none gap-0.5 rounded-[9px] border bg-[color-mix(in_oklab,var(--color-muted)_55%,transparent)] p-0.5 dark:bg-[color-mix(in_oklab,var(--color-muted)_35%,transparent)]'
/** The same well where its choices may not fit on one line: it grows a row instead of overflowing. */
export const KIT_SEG_WELL_WRAP =
  'border-border box-border inline-flex min-h-[26px] max-w-full flex-wrap gap-0.5 rounded-[9px] border bg-[color-mix(in_oklab,var(--color-muted)_55%,transparent)] p-0.5 dark:bg-[color-mix(in_oklab,var(--color-muted)_35%,transparent)]'
/** On a phone every button is 44px tall (index.css): the one-line well grows around them, and may wrap. */
export const KIT_SEG_PHONE = 'max-sm:h-auto max-sm:max-w-full max-sm:flex-wrap'
export const KIT_SEG_BUTTON =
  'inline-flex h-5 cursor-pointer items-center rounded-md px-2.5 text-xs leading-4 font-medium whitespace-nowrap'
/** A choice that is only an icon and its count: closer sides, so a row of them fits a narrow list. */
export const KIT_SEG_BUTTON_ICON =
  'inline-flex h-5 cursor-pointer items-center rounded-md px-1.5 text-xs leading-4 font-medium whitespace-nowrap'
export const KIT_SEG_ON = 'bg-primary text-primary-foreground'
export const KIT_SEG_OFF = 'text-muted-foreground hover:text-foreground bg-transparent'
/** A choice's count, inside its segment, 3px off its label (a flex button drops the space; mock `.ct`). */
export const KIT_SEG_COUNT = 'ml-[3px] tabular-nums opacity-75'
/** A choice's icon, before its label or its count. */
export const KIT_SEG_ICON = 'mr-1 h-3.5 w-3.5 flex-none'
/** A choice's second, amber count (the to-link flag): beside the count, never replacing it. */
export const KIT_SEG_FLAG =
  'ml-1 inline-grid h-3.5 min-w-3.5 place-items-center rounded-full px-1 text-[10px] leading-none font-bold'
export const KIT_SEG_FLAG_OFF =
  'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-200'
/** The same flag on the picked (primary) choice. */
export const KIT_SEG_FLAG_ON = 'bg-amber-300 text-forest-900 dark:bg-amber-300 dark:text-forest-900'
/** The well under its older name (the Rules lead switch, Scenarios' panel switch). */
export const KIT_SEG = KIT_SEG_WELL

// ── Grid colour roles (§8–9; --cf-rule, --cf-band, --cf-ok-bg), defined beside the table in kitStyles ──
export {
  KIT_BAND,
  KIT_BAND_EDGE,
  KIT_BAND_STOP,
  KIT_BAND_WARN,
  KIT_OK_BG,
  KIT_OK_INK,
  KIT_RULE,
  KIT_RULE_GROUP,
}

// ── Footnotes (§12; .cf-sup, .cf-notes) ──
/** The footnote mark: 0.72em, raised, 500, muted (about 8.6px in a 12px header, 10px in a 14px cell); a heading's grey in a heading. */
export const KIT_SUP =
  'text-muted-foreground in-[thead]:text-table-head static ml-px align-super text-[0.72em] leading-[0] font-medium tabular-nums'
/** The notes list: 11.5/16 muted. */
export const KIT_NOTES = 'text-muted-foreground text-[11.5px] leading-4'

// ── Truncation (§13; .cf-cut) ──
export const KIT_CUT = 'inline-block max-w-full truncate align-bottom'
/**
 * `Cut keepLast`: one line that shows the whole name when it fits, else the name cut before its last
 * letter. The box wraps but is one line high. A name that fits stands on line 1 and leaves the drawn
 * form no width; one that does not drops to line 2, out of sight, and the drawn form takes line 1.
 */
export const KIT_CUT_LAST =
  'inline-flex h-[1lh] max-w-full flex-wrap content-start items-start truncate align-bottom'
/**
 * The cut form, "Maple Downst… A". It is drawn from data attributes, so the name stands in the page
 * once, and its own width is 0, so it never widens the box. The "… A" comes first and the line runs
 * right to left (each part still reads left to right), so as many letters as fit stand right against
 * the "…". A plain ellipsis would leave the width of the letter it dropped, up to 17px, before the
 * "A".
 */
export const KIT_CUT_LAST_DRAWN =
  'h-full w-0 grow overflow-hidden text-left break-all whitespace-normal [direction:rtl] before:whitespace-nowrap before:content-[attr(data-cut-tail)] before:[direction:ltr] before:[unicode-bidi:isolate] after:content-[attr(data-cut-head)] after:[direction:ltr] after:[unicode-bidi:isolate]'

// ── Scroll boxes (§23; .cf-card.is-bounded): a bounded card in the page flow, never sticky to the window ──
export const KIT_BOUNDED =
  'bg-card border-border shadow-lodge-sm max-h-[420px] overflow-auto rounded-xl border'

/** A long note inside a dialog: five lines of 14px text, then its own scroll bar. It draws nothing around a short note. */
export const KIT_NOTE_SCROLL = 'max-h-[100px] overflow-y-auto [overflow-wrap:anywhere]'

/** The off-white of a bounded box on a white card (rule 14); its sticky head repeats it. */
export const KIT_PAPER =
  'bg-[color-mix(in_oklab,var(--color-parchment-100)_70%,var(--color-card))] dark:bg-[color-mix(in_oklab,var(--color-bark-900)_35%,var(--color-card))]'

// ── Editors (§24; .cf-ed, .cf-form2, .cf-fgrid, .cf-edrow): wide and short ──
// ONE card in two fills (owner 10-10, editors.html option 3): "white on not white, and green on white".
// The shape is shared; only the colour part differs, and EditorLayout.test pins that.
const EDITOR_SHAPE = 'flex flex-col gap-1.5 self-stretch rounded-[10px] border px-2.5 py-2'
/** The card white, on a surface that is not white: the page, an opened row's cream, a popover. */
export const KIT_EDITOR = `bg-card border-border ${EDITOR_SHAPE}`
/** The same card on a WHITE surface (inside a white card): the band tint and the band's edge colour. */
export const KIT_EDITOR_ON_WHITE = `${KIT_BAND} ${KIT_BAND_BORDER} ${EDITOR_SHAPE}`
/**
 * Fields left, dependent choices right (3 : 2), a dashed rule between. Inside a container under 40rem
 * (the household page's editors, rev 3 ruling 5) the right column stacks under the fields, ruled above.
 */
export const KIT_FORM2 =
  'grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-start @max-[40rem]:grid-cols-1 @max-[40rem]:gap-y-2'
export const KIT_FORM2_SIDE =
  'border-border border-l border-dashed pl-4 @max-[40rem]:border-l-0 @max-[40rem]:border-t @max-[40rem]:pl-0 @max-[40rem]:pt-2'
/** The fields' column beside a right column: its gutter goes when the column stacks. */
export const KIT_FORM2_MAIN = 'min-w-0 pr-4 @max-[40rem]:pr-0'
/** label · field · label · field. */
export const KIT_FGRID =
  'grid grid-cols-[max-content_minmax(0,1fr)_max-content_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1.5'
export const KIT_FGRID_TWO =
  'grid grid-cols-[max-content_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1.5'
/** Payer Shares (#g6-shares): Household · Share · %, each in its own column, so the % is never covered. */
export const KIT_FGRID_PAYER =
  'grid grid-cols-[max-content_minmax(0,1fr)_max-content_72px_max-content] items-center gap-x-2.5 gap-y-1.5'
/** An editor grid's label: the field's label on one line (owner 2026-12-26). */
export const KIT_FGRID_LABEL = `${KIT_FIELD_LABEL} whitespace-nowrap`
/**
 * An editor's checkbox and its sentence (rule 14; Add a Request…'s "Record CampMinder's $X as Round 1, posted"): one
 * 30px row at 13.5px, the field height, so it lines up with the fields beside it. The row is the box's label.
 */
export const KIT_FIELD_CHECK =
  'inline-flex h-[30px] max-w-full min-w-0 items-center gap-2 text-[13.5px] leading-normal'
/** The buttons on one row, with the required-field reason or logged-with-who line beside them. */
export const KIT_EDROW = 'flex min-w-0 flex-nowrap items-center gap-2'
