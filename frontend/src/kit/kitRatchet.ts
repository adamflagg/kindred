/**
 * The app-wide kit ratchet (docs/reference/design-language.md; owner 2026-12-10): it counts,
 * per file, the raw parts the kit already replaces. kitRatchet.guard.test.ts holds every file to the count
 * in kit-ratchet-baseline.json, and CI (scripts/ci/check_kit_ratchet_baseline.py) keeps each measure's
 * total from rising against main. A part joins only once the kit offers its replacement.
 */

import ts from '../test/typescriptApi'
import type { KitEntry } from './registry/types'

export type SourceMeasure =
  | 'nativeSelect'
  | 'listboxImport'
  | 'rawTable'
  | 'csvBypass'
  | 'darkUnpaired'
  | 'nativeDetails'
  | 'rawKbd'
  | 'rawDl'
  | 'chartColor'
  | 'rawSpinner'
  | 'rawNavLink'
  | 'rawPageBand'
  | 'rawCard'
  | 'windowConfirm'
  | 'toastImport'
  | 'nativeCheck'
  | 'globalButtonClass'
  | 'rawSup'
  | 'rawDateFormat'
  | 'handStyledButton'
  | 'handStyledBox'
export type Measure = SourceMeasure | 'provisional'

export const SOURCE_MEASURES: readonly SourceMeasure[] = [
  'nativeSelect',
  'listboxImport',
  'rawTable',
  'csvBypass',
  'darkUnpaired',
  'nativeDetails',
  'rawKbd',
  'rawDl',
  'chartColor',
  'rawSpinner',
  'rawNavLink',
  'rawPageBand',
  'rawCard',
  'windowConfirm',
  'toastImport',
  'nativeCheck',
  'globalButtonClass',
  'rawSup',
  'rawDateFormat',
  'handStyledButton',
  'handStyledBox',
]

export const MEASURES: readonly Measure[] = [...SOURCE_MEASURES, 'provisional']

/** What replaces each raw part, for the failure message. */
export const KIT_REPLACEMENT: Readonly<Record<Measure, string>> = {
  nativeSelect: 'Picker (NativeSelect is a captured raw select and still counts)',
  listboxImport: 'Picker / PickerMulti (ListPicker is a captured raw Listbox and still counts)',
  rawTable: 'DataTable (or BandTable, for rows under bands with cells that run over columns)',
  csvBypass: 'CsvButton (or DataTable, which uses it)',
  darkUnpaired: 'a kit token (kit/tokens.ts, kit/kitStyles.ts) or a dark: partner',
  nativeDetails: 'DisclosureDetails',
  rawKbd: 'Keycap',
  rawDl: 'KeyValueList',
  chartColor: 'a kit chart colour (kit/charts/chartLook.ts: CHART_HUE, CHART_INK, the palettes)',
  rawSpinner: 'Spinner / LoadingBlock (kit/States.tsx)',
  rawNavLink: 'NavLinkItem (kit/AppNav.tsx)',
  rawPageBand: 'PageBand / PageBandFrame (kit/PageBand.tsx)',
  rawCard: 'Card (kit/CardSurface.tsx); a popover, dialog or state box uses its own kit piece',
  windowConfirm: 'askConfirm (kit/confirm.ts)',
  toastImport: 'toast (kit/toast.ts) and KitToaster (kit/Toaster.tsx)',
  nativeCheck: 'Checkbox / Radio (kit/Checkbox.tsx), ColorSwatchRadio, TickCheck or Toggle',
  globalButtonClass: 'KIT_BTN / KIT_BTN2 / KIT_BTN_SM / KIT_ROW_BTN (kit/tokens.ts)',
  rawSup: 'DefRef (kit/DefinitionNotes.tsx)',
  rawDateFormat:
    'kit/dates.ts (formatShortDate, formatLongDate, formatCampDateTime, formatCampTime, campToday) or a captured formatDateLook key (kit/dateFormats.ts)',
  handStyledButton:
    'a kit button, link or tab look (KIT_BTN, KIT_BTN2, KIT_ROW_BTN, KIT_LINK, PageTab, Segmented) with placement classes only',
  handStyledBox:
    'a kit surface (Card, the kit tiles, Chip and the pills, PopoverCard, the kit/States panels); a new look joins kit/ with a registry entry',
  provisional: 'a final kit piece (C2 merges it or marks it final)',
}

export type Baseline = Record<Measure, Record<string, number>>

/** The baseline file: the measures, plus the families CI holds to shrink-only. */
export interface BaselineFile extends Partial<Baseline> {
  capturedFamilies?: string[]
}

/** Per registry file and family, how many entries are still provisional (final ones and zeros left out). */
export function countProvisional(
  files: Readonly<
    Record<string, { readonly entries: ReadonlyArray<Pick<KitEntry, 'family' | 'status'>> }>
  >
): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const [path, file] of Object.entries(files))
    for (const e of file.entries)
      if (e.status === 'provisional')
        counts[`${path}#${e.family}`] = (counts[`${path}#${e.family}`] ?? 0) + 1
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)))
}

/** Raw parts a kit file may hold without counting, per path and measure. */
export type ExemptMap = Readonly<Record<string, Readonly<Partial<Record<SourceMeasure, number>>>>>

/** INDEX 2026-12-17: replacement primitives (their raw part is the kit's replacement); family plans add here; no total cap. */
export const KIT_EXEMPT_REPLACEMENT: ExemptMap = {
  'kit/DataTable.tsx': { rawTable: 2, nativeCheck: 2 },
  // the kit's table for rows under bands with cells that run over columns, which DataTable cannot draw
  'kit/BandTable.tsx': { rawTable: 1 },
  // the seasons beside a season chart: its key and picker as much as a table, redrawn as the pointer moves
  'kit/charts/SeasonTable.tsx': { rawTable: 1 },
  'kit/Picker.tsx': { listboxImport: 1 },
  // a captured raw select: counted at each use instead, so capture never lowers nativeSelect
  'kit/NativeSelect.tsx': { nativeSelect: 1 },
  // a captured raw Listbox: counted at each import of it instead
  'kit/ListPicker.tsx': { listboxImport: 1 },
  'kit/TitleSwitcher.tsx': { listboxImport: 1 },
  'kit/Disclosure.tsx': { nativeDetails: 2 },
  'kit/Keycap.tsx': { rawKbd: 1 },
  'kit/KeyValue.tsx': { rawDl: 1 },
  'kit/AppNav.tsx': { rawNavLink: 1 },
  'kit/PageBand.tsx': { rawPageBand: 4 },
  // rawCard: Card itself, and the kit tiles, chart frames and state boxes whose lodge card is their own look.
  'kit/CardSurface.tsx': { rawCard: 1 },
  'kit/Tiles.tsx': { rawCard: 2 },
  'kit/ChartFrame.tsx': { rawCard: 2 },
  'kit/States.tsx': { rawSpinner: 1, rawCard: 2 },
  'kit/confirm.ts': { windowConfirm: 1 },
  'kit/toast.ts': { toastImport: 1 },
  'kit/Toaster.tsx': { toastImport: 1 },
  // nativeCheck: the kit's own boxes (Checkbox and Radio, TickCheck, EditorCheck; DataTable's row selects above).
  'kit/Checkbox.tsx': { nativeCheck: 2 },
  'kit/Tick.tsx': { nativeCheck: 1 },
  'kit/EditorLayout.tsx': { nativeCheck: 1 },
  // DefRef's own kit mark only: its captured looks' <sup> is a separate tag and stays counted.
  'kit/DefinitionNotes.tsx': { rawSup: 1 },
  // The designed date formats' own two Intl.DateTimeFormat calls, and campDayOfEastern's; the captured looks (kit/dateFormats.ts) stay counted.
  'kit/dates.ts': { rawDateFormat: 3 },
}

/** INDEX 2026-12-17: final pieces' plan-00 debt; C2 pays it down. Total capped, shrink-only. */
export const KIT_EXEMPT_DEBT: ExemptMap = {
  'kit/Pagination.tsx': { nativeSelect: 1 },
  'kit/Effects.tsx': { darkUnpaired: 2 },
  'kit/HeroBar.tsx': { darkUnpaired: 19 },
  'kit/Modal.tsx': { darkUnpaired: 4 },
  'kit/kitStyles.ts': { darkUnpaired: 2 },
  'kit/regStatus.ts': { darkUnpaired: 1 },
  'kit/tokens.ts': { darkUnpaired: 2 },
}

/** Both records merged, per path and measure. */
export const KIT_EXEMPT: ExemptMap = (() => {
  const merged: Record<string, Partial<Record<SourceMeasure, number>>> = {}
  for (const group of [KIT_EXEMPT_REPLACEMENT, KIT_EXEMPT_DEBT])
    for (const [path, byMeasure] of Object.entries(group))
      merged[path] = { ...merged[path], ...byMeasure }
  return merged
})()

/** What a file's hits count once its exemption is taken off. */
export function exemptHits(measure: SourceMeasure, path: string, hits: number): number {
  return Math.max(0, hits - (KIT_EXEMPT[path]?.[measure] ?? 0))
}

/** An import of Listbox (or ListboxButton, ListboxOptions, …) from Headless UI. */
const LISTBOX_IMPORT =
  /import\s*(?:type\s*)?\{[^}]*\bListbox\w*\b[^}]*\}\s*from\s*['"]@headlessui\/react['"]/
/** An import of the captured ListPicker parts, which stand for a raw Listbox until C2 folds them into Picker. */
const CAPTURED_LISTBOX_IMPORT =
  /import\s*(?:type\s*)?\{[^}]*\bListPicker\w*\b[^}]*\}\s*from\s*['"][^'"]*\bkit\/ListPicker['"]/
const NATIVE_SELECT = /<(?:select|NativeSelect)[\s>/]/g
const RAW_TABLE = /<table[\s>]/g
const NATIVE_DETAILS = /<details[\s>]/g
const RAW_KBD = /<kbd[\s>]/g
const RAW_DL = /<dl[\s>]/g
/** The nav link class (index.css), drawn by kit NavLinkItem. */
const RAW_NAV_LINK = /\bnav-link-lodge\b/g
/** A forest page band's outer string: the rounded-xl (lander, aid, frame) or flex (bar) form. */
const RAW_PAGE_BAND = /\bfrom-forest-700 to-forest-800 (?:rounded-xl|flex)\b/g
/** The lodge card class (index.css), drawn by kit Card. */
const RAW_CARD = /\bcard-lodge\b/g
/** downloadCsv imported from utils/csvExport, under its own name or another (`downloadCsv as save`). */
const IMPORTS_DOWNLOAD_CSV =
  /import\s*\{[^}]*\bdownloadCsv\b[^}]*\}\s*from\s*['"][^'"]*\butils\/csvExport['"]/
const CALLS_DOWNLOAD_CSV = /\bdownloadCsv\(/
const USES_KIT_CSV = /\b(CsvButton|useReportExport)\b/
/** A global button class from index.css (.btn-primary and its siblings); nav-btn-icon-only is not one. */
const GLOBAL_BUTTON_CLASS = /(?<![\w-])btn-(?:primary|secondary|ghost|accent)(?![\w-])/g
const RAW_SUP = /<sup[\s>]/g
/**
 * A raw date format call: toLocaleDateString, toLocaleTimeString, an Intl.DateTimeFormat (not its
 * Options type) or date-fns formatDistanceToNow. A numeric toLocaleString is not a date, and a date's
 * toLocaleString cannot be told from one without types, so neither counts.
 */
const RAW_DATE_CALL =
  /\.toLocale(?:Date|Time)String\(|\bIntl\.DateTimeFormat\(|(?<![\w.])formatDistanceToNow\(/g
/** date-fns's format imported, under its own name or another (`format as fmt`): once per file. */
const IMPORTS_FNS_FORMAT =
  /import\s*\{[^}]*(?<![\w$])format(?![\w$])[^}]*\}\s*from\s*['"]date-fns(?:\/format)?['"]/
/** A file that draws a chart: it imports Recharts, or anything under kit/charts/. */
const DRAWS_CHART = /\b(?:from|import)\s*['"](?:recharts|[^'"]*\bkit\/charts\/[^'"]*)['"]/
/** A string literal that opens with a colour: hex, hsl()/hsla() (var() inks included) or rgb()/rgba(). */
const COLOUR_LITERAL = /['"`](?:#[0-9a-fA-F]{3,8}\b|hsla?\(|rgba?\()/g
/** A spinning mark: Tailwind's animate-spin or the lodge ring class. */
const RAW_SPINNER = /\banimate-spin\b|\bspinner-lodge\b/g
/** A native checkbox or radio: type="checkbox", type='radio', type={'checkbox'}. */
const NATIVE_CHECK = /\btype=(?:"|'|\{\s*['"])(?:checkbox|radio)['"]/g

/** Parse a file once; stripComments and the dark-mode count both read this tree. */
function parse(source: string, path: string): ts.SourceFile {
  return ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    false,
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
}

/**
 * The source with its // and /* *\/ comments blanked, so prose that names a part is not counted. The
 * TypeScript parser finds the comments: every comment is trivia in front of some token, so this walks the
 * tokens and blanks the comments in front of each one. Strings, template and regex literals and JSX text
 * are tokens, not trivia, so a // inside one (a URL in a string or in <p>see http://x</p>) is kept. Line
 * breaks are kept, so a count is never joined across lines.
 */
export function stripComments(source: string, path: string): string {
  return blankComments(parse(source, path), source)
}

function blankComments(file: ts.SourceFile, source: string): string {
  const chars = source.split('')
  // TypeScript splits a token's trivia: comments before the first line break are the previous token's
  // "trailing" ranges, the rest its "leading" ones. Both are comments, so both go.
  const blank = (pos: number) => {
    const ranges = [
      ...(ts.getTrailingCommentRanges(source, pos) ?? []),
      ...(ts.getLeadingCommentRanges(source, pos) ?? []),
    ]
    for (const range of ranges)
      for (let i = range.pos; i < range.end; i++) if (chars[i] !== '\n') chars[i] = ' '
  }
  // Listing a node's tokens scans its text again, so skip every node whose text opens no comment.
  const opensBefore = new Uint32Array(source.length + 1)
  for (let i = 0; i < source.length; i++) {
    const opens = source[i] === '/' && (source[i + 1] === '/' || source[i + 1] === '*')
    opensBefore[i + 1] = Number(opensBefore[i]) + (opens ? 1 : 0)
  }
  const mayHoldComment = (node: ts.Node) =>
    Number(opensBefore[node.end]) > Number(opensBefore[node.pos])
  const visit = (node: ts.Node) => {
    if (!mayHoldComment(node)) return
    // A JSDoc node is the comment itself (its trivia is blanked through the next token); JSX text starts
    // at its own pos, so scanning it for comments would read text as one.
    if (ts.isJSDoc(node) || node.kind === ts.SyntaxKind.JsxText) return
    const children = node.getChildren(file)
    if (children.length === 0) blank(node.pos)
    else for (const child of children) visit(child)
  }
  visit(file)
  return chars.join('')
}

// ── darkUnpaired ─────────────────────────────────────────────────────────────────────────────────────
// The app-wide form of kitStyles.test.ts's Camperships rule (hasDarkPartner): a light palette colour
// needs a dark: partner with the same prefix and colour family in the same class unit, or it is
// unreadable once ThemeContext sets .dark.

const PREFIXES = 'bg|text|border|ring|divide|outline|fill|stroke'
/** Every Tailwind v4 palette family; white and black (no shade) are handled apart. */
const FAMILIES =
  'red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone'
/** A light palette class once its variants are split off: `bg-red-100`, `text-white`, `bg-red-100/50`. An arbitrary value (`bg-[…]`) is not a palette class. */
const PALETTE_CLASS = new RegExp(
  `^!?(${PREFIXES})-(?:(${FAMILIES})-\\d{2,3}|white|black)(?:/\\S+)?!?$`
)
/** A cheap pre-test, so a string with no colour-bearing prefix is never split. */
const MAY_HOLD_COLOUR = new RegExp(`(?:^|[\\s:!])(?:${PREFIXES})-`)

/** Split `md:hover:bg-red-100` into its variants and its utility, ignoring colons inside […] and (…). */
function splitVariants(token: string): { variants: string[]; utility: string } {
  const variants: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < token.length; i++) {
    const c = token[i]
    if (c === '[' || c === '(') depth++
    else if (c === ']' || c === ')') depth--
    else if (c === ':' && depth === 0) {
      variants.push(token.slice(start, i))
      start = i + 1
    }
  }
  return { variants, utility: token.slice(start) }
}

/** A light class still waiting for its partner: its prefix, family (null for white/black) and variants. */
interface Light {
  prefix: string
  family: string | null
  variants: string[]
}

/** A dark: class: its utility (`bg-red-900`) and its variants other than dark (`dark:hover:…` → hover). */
interface Dark {
  utility: string
  variants: string[]
}

/**
 * One string-ish node and the unit it belongs to. `branches` maps each alternative it sits in (a
 * conditional, the right operand of `&&`/`||`/`??`, or a property value in an object literal) to the
 * branch it takes, so a partner that may be absent when the light class renders does not pair it.
 */
interface Piece {
  lights: Light[]
  darks: Dark[]
  branches: Map<ts.Node, ts.Node>
}

function readClasses(text: string): Pick<Piece, 'lights' | 'darks'> {
  const lights: Light[] = []
  const darks: Dark[] = []
  if (!MAY_HOLD_COLOUR.test(text)) return { lights, darks }
  for (const token of text.split(/\s+/)) {
    if (token === '') continue
    const { variants, utility } = splitVariants(token)
    // A dark: class (dark:hover:…, md:dark:…) is a partner, never a light class itself.
    if (variants.includes('dark'))
      darks.push({
        utility: utility.replace(/^!/, '').replace(/!$/, ''),
        variants: variants.filter((v) => v !== 'dark'),
      })
    else {
      const match = PALETTE_CLASS.exec(utility)
      if (match) lights.push({ prefix: String(match[1]), family: match[2] ?? null, variants })
    }
  }
  return { lights, darks }
}

/**
 * Per family, an arbitrary dark value that names it: `[color-mix(in_oklab,var(--color-amber-900)_30%,x)]`,
 * or Tailwind v4's parenthesised variable `(--color-amber-900)`.
 */
const NAMES_FAMILY = new Map(
  FAMILIES.split('|').map((family) => [family, new RegExp(`^(?:\\[[^\\]]*|\\([^)]*)-${family}-`)])
)

/**
 * What follows a prefix when the class is not a colour, so it cannot pair white or black (owner ruling,
 * fix round 1: a denylist, so a theme token such as `dark:bg-card` still pairs). Sizes and widths
 * (`text-sm`, `border-2`, `text-[13px]`), alignment, wrap and overflow, border styles and `none`,
 * background keywords, `offset`, and a side (`border-x-2`, `border-t`).
 */
const NOT_A_COLOUR = new RegExp(
  [
    String.raw`^\[?\d`,
    String.raw`^(?:xs|sm|base|lg|\d*xl)(?:$|/)`,
    String.raw`^(?:left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|truncate)$`,
    String.raw`^(?:solid|dashed|dotted|double|hidden|none)$`,
    String.raw`^(?:cover|contain|auto|fixed|local|scroll|repeat|no-repeat|top|bottom|inset)(?:$|-)`,
    String.raw`^(?:gradient|linear|radial|conic|blend|origin|clip|position|size|offset)(?:$|-)`,
    String.raw`^[xytrblse](?:$|-)`,
  ].join('|')
)

/**
 * hasDarkPartner's rule: same prefix and family, or an arbitrary value naming the family; white/black
 * take any dark: colour of the prefix. The partner's variants (less dark) must all be on the light class
 * too: `dark:bg-red-900` and `dark:hover:bg-red-900` pair `hover:bg-red-100`, but `dark:hover:bg-red-900`
 * and `md:dark:bg-red-900` leave a plain `bg-red-100` unpaired (owner ruling, fix round 1).
 */
function pairs(light: Light, dark: Dark): boolean {
  if (!dark.variants.every((v) => light.variants.includes(v))) return false
  if (!dark.utility.startsWith(`${light.prefix}-`)) return false
  const rest = dark.utility.slice(light.prefix.length + 1)
  if (light.family === null) return !NOT_A_COLOUR.test(rest)
  return (
    rest.startsWith(`${light.family}-`) || (NAMES_FAMILY.get(light.family)?.test(rest) ?? false)
  )
}

/** Nodes a string climbs through on the way to its unit; any other node (a statement, a function, a JSX element) ends the climb. */
const PASS_THROUGH = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.ParenthesizedExpression,
  ts.SyntaxKind.ConditionalExpression,
  ts.SyntaxKind.BinaryExpression,
  ts.SyntaxKind.TemplateExpression,
  ts.SyntaxKind.TemplateSpan,
  ts.SyntaxKind.ArrayLiteralExpression,
  ts.SyntaxKind.ObjectLiteralExpression,
  ts.SyntaxKind.PropertyAssignment,
  ts.SyntaxKind.SpreadElement,
  ts.SyntaxKind.SpreadAssignment,
  ts.SyntaxKind.AsExpression,
  ts.SyntaxKind.SatisfiesExpression,
  ts.SyntaxKind.NonNullExpression,
  ts.SyntaxKind.TypeAssertionExpression,
  ts.SyntaxKind.PropertyAccessExpression,
  ts.SyntaxKind.ElementAccessExpression,
  ts.SyntaxKind.ComputedPropertyName,
  ts.SyntaxKind.JsxExpression,
])
/** Nodes that are a unit: a JSX attribute's value, or a call's arguments (cn, clsx, a tagged template). */
const UNIT = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.JsxAttribute,
  ts.SyntaxKind.CallExpression,
  ts.SyntaxKind.NewExpression,
  ts.SyntaxKind.TaggedTemplateExpression,
])
/** Binary operators whose right operand may not be there. */
const OPTIONAL_RIGHT = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
])
const STRINGISH = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.StringLiteral,
  ts.SyntaxKind.NoSubstitutionTemplateLiteral,
  ts.SyntaxKind.TemplateHead,
  ts.SyntaxKind.TemplateMiddle,
  ts.SyntaxKind.TemplateTail,
])

/**
 * Light palette classes with no dark: partner in their class unit. The unit is the nearest enclosing JSX
 * attribute or call (all its arguments, so a partner in a sibling cn() argument pairs), else the
 * outermost template literal (so `${}` between a class and its partner does not split them), else the
 * single string. Only string-ish nodes are read, so comments and JSX text never count.
 *
 * Ambiguities, settled toward over-counting (under-counting is the worse error): a partner pairs a light
 * class only if it is present whenever the light class is. A conditional's branches, the right operand
 * of `&&`, `||` and `??`, and each property value of an object literal (a lookup map, nested maps each
 * their own) are alternatives, so a partner inside one pairs only a light class in that same branch;
 * `cn(on ? 'bg-red-100 dark:bg-red-900' : 'bg-white')` and `cn('bg-white', on && 'dark:bg-gray-900')`
 * each count the bg-white. Object keys (clsx's `{ 'bg-red-100 dark:bg-red-900': on }`) and the items of
 * an array (`new Map([['ok', 'bg-white'], ['dark', 'dark:bg-gray-900']])`) count as all present. A climb
 * stops at a function, statement or JSX element, so a string in a callback body is not merged into the
 * call around the callback. A class built from a dynamic family or shade (`` `bg-${tone}-100` ``) is
 * never counted: its pieces are not palette classes.
 */
function countDarkUnpaired(file: ts.SourceFile): number {
  const units = new Map<ts.Node, Piece[]>()
  const stack: ts.Node[] = []
  const record = (node: ts.Node) => {
    const { lights, darks } = readClasses((node as ts.LiteralLikeNode).text)
    if (lights.length === 0 && darks.length === 0) return
    const branches = new Map<ts.Node, ts.Node>()
    let template: ts.Node | null = null
    let unit: ts.Node | null = null
    let child = node
    for (let i = stack.length - 1; i >= 0 && unit === null; i--) {
      const parent = stack[i] as ts.Node
      if (UNIT.has(parent.kind)) unit = parent
      else if (!PASS_THROUGH.has(parent.kind)) unit = template ?? node
      else {
        if (ts.isConditionalExpression(parent) && child !== parent.condition)
          branches.set(parent, child)
        else if (ts.isPropertyAssignment(parent) && child === parent.initializer)
          branches.set(stack[i - 1] as ts.Node, parent)
        // `on && 'x'`, `a || 'x'`, `a ?? 'x'`: the right operand may be absent.
        else if (
          ts.isBinaryExpression(parent) &&
          child === parent.right &&
          OPTIONAL_RIGHT.has(parent.operatorToken.kind)
        )
          branches.set(parent, child)
        else if (ts.isTemplateExpression(parent)) template = parent
        child = parent
      }
    }
    const key = unit ?? template ?? node
    const pieces = units.get(key) ?? []
    pieces.push({ lights, darks, branches })
    units.set(key, pieces)
  }
  const visit = (node: ts.Node) => {
    if (STRINGISH.has(node.kind)) record(node)
    stack.push(node)
    ts.forEachChild(node, visit)
    stack.pop()
  }
  visit(file)

  /** Partner b is present whenever a is: every branch b sits in, a sits in too. */
  const alwaysWith = (a: Piece, b: Piece) => {
    for (const [alternative, branch] of b.branches)
      if (a.branches.get(alternative) !== branch) return false
    return true
  }
  let count = 0
  for (const pieces of units.values())
    for (const piece of pieces)
      for (const light of piece.lights)
        if (!pieces.some((p) => alwaysWith(piece, p) && p.darks.some((d) => pairs(light, d))))
          count++
  return count
}

// ── windowConfirm and toastImport ─────────────────────────────────────────────────────────────────────
// Both read the parsed tree, so a confirm( or an import named in a comment or a string never counts.

/** Does anything in the file declare the name `confirm` (variable, function, class, parameter, import, destructured name)? */
function bindsConfirm(file: ts.SourceFile): boolean {
  let found = false
  const visit = (node: ts.Node) => {
    if (found) return
    const name =
      ts.isVariableDeclaration(node) ||
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isClassDeclaration(node) ||
      ts.isParameter(node) ||
      ts.isBindingElement(node) ||
      ts.isImportSpecifier(node) ||
      ts.isImportClause(node) ||
      ts.isNamespaceImport(node) ||
      ts.isImportEqualsDeclaration(node)
        ? node.name
        : undefined
    if (name !== undefined && ts.isIdentifier(name) && name.text === 'confirm') found = true
    else ts.forEachChild(node, visit)
  }
  visit(file)
  return found
}

/** Calls to the browser's confirm box: window.confirm(…) and globalThis.confirm(…), plus a bare confirm(…) the file does not bind. */
function countWindowConfirm(file: ts.SourceFile): number {
  // Every hit spells the name out, and most files never do.
  if (!file.text.includes('confirm')) return 0
  const bare = !bindsConfirm(file)
  let count = 0
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression
      if (
        ts.isPropertyAccessExpression(callee) &&
        callee.name.text === 'confirm' &&
        ts.isIdentifier(callee.expression) &&
        (callee.expression.text === 'window' || callee.expression.text === 'globalThis')
      )
        count++
      else if (bare && ts.isIdentifier(callee) && callee.text === 'confirm') count++
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return count
}

/** 1 when the file imports from (or re-exports) 'react-hot-toast' directly. */
function importsHotToast(file: ts.SourceFile): number {
  return file.statements.some(
    (statement) =>
      (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
      statement.moduleSpecifier !== undefined &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text === 'react-hot-toast'
  )
    ? 1
    : 0
}

// ── handStyledButton and handStyledBox ───────────────────────────────────────────────────────────────
// The looks with no tag or class name of their own (kindred#3596): a button, tab, tile or chip written
// straight in Tailwind. Both leave kit/ alone, since that is where a new look belongs. An exported kit
// component needs a registry entry; a class constant added to kit/ does not, so review watches those.

/** Tags staff click. */
const CLICKABLE = new Set(['button', 'a', 'Link', 'NavLink'])
/** Headless UI's buttons ship unstyled, so the className passed is their look. */
const HEADLESS_CLICKABLE = new Set([
  'Button',
  'MenuButton',
  'PopoverButton',
  'DisclosureButton',
  'ListboxButton',
  'ComboboxButton',
  'Tab',
])
/** Calls that join their arguments into one class string. */
const CLASS_JOINERS = new Set(['cn', 'clsx', 'classNames', 'twMerge', 'join'])
/** Array methods that hand back the array's own items. */
const SAME_ITEMS = new Set([
  'filter',
  'find',
  'slice',
  'sort',
  'toSorted',
  'reverse',
  'at',
  'concat',
])
/** Alignment, wrapping and resets that share a prefix with paint but draw nothing. */
const NOT_PAINT =
  /^(?:text-(?:left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip|inherit|current)|bg-(?:transparent|none|inherit|center|top|bottom|left|right|cover|contain|auto|fixed|local|scroll|repeat|no-repeat)|border-(?:none|transparent|collapse|separate)|outline-hidden|outline-offset-\S+|(?:border|rounded|shadow|ring|outline|inset-ring|inset-shadow|drop-shadow)(?:-[a-z]{1,2})?-(?:0|none))$/
const ROUNDED = /^rounded(?:-|$)/
const PADDED = /^p[xytrblse]?-(?!0$)/
const EDGE = 'bg|border|shadow|ring|outline|inset-ring|inset-shadow|drop-shadow'
/** What draws a box's face or edge. */
const SURFACE = new RegExp(`^(?:${EDGE})(?:-|$)`)
/** What gives a control a look of its own: a face, an edge, corners or type. Padding alone is a hit target. */
const PAINT = new RegExp(
  `^(?:(?:${EDGE}|rounded)(?:-|$)|(?:text|font|tracking|from|via|to)-|(?:underline|line-through|uppercase|lowercase|capitalize|italic)$)`
)

/** Every utility in a class string, variants and `!` split off, resets left out. */
function utilitiesOf(text: string): string[] {
  return text
    .split(/\s+/)
    .map((token) => splitVariants(token).utility.replace(/^!|!$/g, ''))
    .filter((utility) => utility !== '' && !NOT_PAINT.test(utility))
}

/**
 * A name the file binds: where it is visible, and the values it can hold, each with the property path to
 * read there (`const { c } = S` is S at c). No values (a parameter, say) still hides an outer name.
 */
interface Binding {
  scope: ts.Node
  values: Array<{ node: ts.Node; path: readonly string[] }>
}

interface Names {
  bindings: Map<string, Binding[]>
  /** Names imported from the app's own files outside kit/. */
  moduleImports: Set<string>
  /** Local name → Headless UI's name. */
  headless: Map<string, string>
  /** Names from any other package but the router: lucide's `Link` is an icon. */
  otherPackages: Set<string>
}

function readNames(file: ts.SourceFile): Names {
  const names: Names = {
    bindings: new Map(),
    moduleImports: new Set(),
    headless: new Map(),
    otherPackages: new Set(),
  }
  const assignments: Array<{ target: ts.Identifier; value: ts.Node }> = []
  const add = (name: string, scope: ts.Node, values: Binding['values']) => {
    names.bindings.set(name, [...(names.bindings.get(name) ?? []), { scope, values }])
  }
  const bind = (
    name: ts.BindingName,
    scope: ts.Node,
    source: ts.Node | undefined,
    path: readonly string[],
    defaults: Binding['values']
  ) => {
    if (ts.isIdentifier(name)) {
      add(name.text, scope, source === undefined ? defaults : [{ node: source, path }, ...defaults])
      return
    }
    for (const element of name.elements) {
      if (ts.isOmittedExpression(element)) continue
      const key = element.propertyName ?? element.name
      const step = ts.isObjectBindingPattern(name) && ts.isIdentifier(key) ? [key.text] : []
      bind(
        element.name,
        scope,
        source,
        [...path, ...step],
        element.initializer ? [{ node: element.initializer, path: [] }] : []
      )
    }
  }
  /** `list` is the array a callback is run over, for `list.map((item) => …)`. */
  const visit = (node: ts.Node, scope: ts.Node, list?: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const from = node.moduleSpecifier.text
      const clause = node.importClause
      const bound = clause?.namedBindings
      const named = bound && ts.isNamedImports(bound) ? [...bound.elements] : []
      const locals = [
        ...(clause?.name ? [clause.name.text] : []),
        ...(bound && ts.isNamespaceImport(bound) ? [bound.name.text] : []),
        ...named.map((e) => e.name.text),
      ]
      if (from === '@headlessui/react')
        for (const e of named) names.headless.set(e.name.text, (e.propertyName ?? e.name).text)
      else if (/^(?:\.|@\/)/.test(from)) {
        if (!/(?:^|\/)kit\//.test(from)) for (const local of locals) names.moduleImports.add(local)
      } else if (!from.startsWith('react-router'))
        for (const local of locals) names.otherPackages.add(local)
      return
    }
    if (
      ts.isBinaryExpression(node) &&
      ts.isIdentifier(node.left) &&
      (node.operatorToken.kind === ts.SyntaxKind.EqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken)
    )
      assignments.push({ target: node.left, value: node.right })
    if (ts.isVariableDeclaration(node)) bind(node.name, scope, node.initializer, [], [])
    if (ts.isFunctionDeclaration(node) && node.name)
      add(node.name.text, scope, node.body ? [{ node: node.body, path: [] }] : [])
    const inner = ts.isFunctionLike(node) || ts.isBlock(node) ? node : scope
    if (ts.isFunctionLike(node))
      node.parameters.forEach((parameter, i) => {
        bind(
          parameter.name,
          node,
          i === 0 ? list : undefined,
          [],
          parameter.initializer ? [{ node: parameter.initializer, path: [] }] : []
        )
      })
    const mapped =
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ['map', 'flatMap'].includes(node.expression.name.text)
        ? node.expression.expression
        : undefined
    ts.forEachChild(node, (child) => {
      visit(child, inner, mapped !== undefined && ts.isFunctionLike(child) ? mapped : undefined)
    })
  }
  visit(file, file)
  // Once every name is known: a variable can also hold what it is assigned later.
  for (const { target, value } of assignments)
    resolve(target, names)?.values.push({ node: value, path: [] })
  return names
}

/** The binding a use sees: the innermost scope around it that declares the name. */
function resolve(use: ts.Identifier, names: Names): Binding | undefined {
  const width = (b: Binding) => b.scope.end - b.scope.pos
  return (names.bindings.get(use.text) ?? [])
    .filter((b) => b.scope.pos <= use.pos && use.end <= b.scope.end)
    .sort((a, b) => width(a) - width(b))[0]
}

function calleeName(call: ts.CallExpression): string {
  const callee = call.expression
  if (ts.isIdentifier(callee)) return callee.text
  return ts.isPropertyAccessExpression(callee) ? callee.name.text : ''
}

/** className, or a prop such as panelClassName. */
function isClassAttribute(node: ts.Node, file: ts.SourceFile): node is ts.JsxAttribute {
  return ts.isJsxAttribute(node) && /class(?:Name)?$/i.test(node.name.getText(file))
}

/** The value of a clickable tag's className; undefined for any other tag. */
function clickableClass(node: ts.Node, file: ts.SourceFile, names: Names): ts.Node | undefined {
  if (!ts.isJsxOpeningElement(node) && !ts.isJsxSelfClosingElement(node)) return undefined
  const [root = '', member] = node.tagName.getText(file).split('.')
  const headless = names.headless.get(root)
  const clicks =
    headless === undefined
      ? member === undefined && CLICKABLE.has(root) && !names.otherPackages.has(root)
      : HEADLESS_CLICKABLE.has(member ?? headless)
  if (!clicks) return undefined
  for (const attribute of node.attributes.properties)
    if (ts.isJsxAttribute(attribute) && attribute.name.getText(file) === 'className')
      return attribute.initializer
  return undefined
}

/**
 * Clickable tags whose className paints: any string it can take, read through the file's own names, with a
 * face, edge, corner or type utility. A kit look is an import from kit/, so it adds nothing, and layout,
 * placement and padding are free beside it. A class imported from a module file counts, since its look
 * cannot be a kit one. Conditions are not read, only what they pick. `strings` is every string reached,
 * bar those another element's class also reaches, so handStyledBox does not count the same look again.
 */
function readClickables(file: ts.SourceFile): { count: number; strings: Set<ts.Node> } {
  const names = readNames(file)
  const strings = new Set<ts.Node>()
  /**
   * `path` is the properties still to be read off this value: `T.a.c` reads T at ['a', 'c']. `told` marks
   * what a function other than a joiner is passed: often a flag or a variant's name, so there only a
   * hyphenated class counts, and a module's value does not.
   */
  const paints = (
    node: ts.Node,
    path: readonly string[],
    seen: Set<string>,
    reached: Set<ts.Node>,
    told = false
  ): boolean => {
    const visit = (child: ts.Node | undefined, at = path, asTold = told) =>
      child !== undefined && paints(child, at, seen, reached, asTold)
    // Every part is read, never stopping at the first hit, so `strings` is complete.
    const any = (children: readonly ts.Node[], at = path, asTold = told) =>
      children.map((child) => visit(child, at, asTold)).includes(true)

    if (STRINGISH.has(node.kind)) {
      reached.add(node)
      return utilitiesOf((node as ts.LiteralLikeNode).text).some(
        (u) => PAINT.test(u) && (!told || u.includes('-'))
      )
    }
    if (ts.isIdentifier(node)) {
      const key = `${String(node.pos)}|${path.join('.')}|${String(told)}`
      if (seen.has(key)) return false
      seen.add(key)
      const binding = resolve(node, names)
      if (binding === undefined)
        return (
          !told &&
          names.moduleImports.has(node.text) &&
          !CLASS_JOINERS.has(node.text) &&
          // A hook hands back state, not a class.
          !/^use[A-Z]/.test(node.text)
        )
      return binding.values.map((v) => visit(v.node, [...v.path, ...path])).includes(true)
    }
    if (ts.isPropertyAccessExpression(node))
      // Four steps is deeper than any class map; the cap ends `n = n.next`.
      return visit(node.expression, [node.name.text, ...path].slice(0, 4))
    if (ts.isElementAccessExpression(node)) return visit(node.expression)
    if (ts.isConditionalExpression(node)) return any([node.whenTrue, node.whenFalse])
    if (ts.isBinaryExpression(node)) {
      const operator = node.operatorToken.kind
      if (operator === ts.SyntaxKind.AmpersandAmpersandToken) return visit(node.right)
      const joins = operator === ts.SyntaxKind.PlusToken || OPTIONAL_RIGHT.has(operator)
      return joins && any([node.left, node.right])
    }
    if (ts.isObjectLiteralExpression(node)) {
      const [first, ...rest] = path
      const named = node.properties.filter(
        (p) => p.name !== undefined && ts.isIdentifier(p.name) && p.name.text === first
      )
      return named.length > 0 ? any(named, rest) : any(node.properties)
    }
    if (ts.isPropertyAssignment(node)) return visit(node.initializer)
    if (ts.isCallExpression(node)) {
      const from = ts.isPropertyAccessExpression(node.expression)
        ? node.expression.expression
        : node.expression
      const joins = CLASS_JOINERS.has(calleeName(node))
      // clsx's `{ 'bg-card': on }` holds its classes in the keys.
      const parts = node.arguments.flatMap((argument): ts.Node[] =>
        joins && ts.isObjectLiteralExpression(argument)
          ? argument.properties.flatMap((p) => (p.name && !ts.isIdentifier(p.name) ? [p.name] : []))
          : [argument]
      )
      const kept = SAME_ITEMS.has(calleeName(node)) ? path : []
      return [visit(from, kept), any(parts, [], told || !joins)].includes(true)
    }
    if (ts.isTemplateExpression(node)) {
      // `w-[${n}px]` completes the class before it, so only that text is read.
      const parts: ts.Node[] = [node.head]
      let before = node.head.text
      for (const span of node.templateSpans) {
        if (!/[-[(:,/_]$/.test(before)) parts.push(span.expression)
        parts.push(span.literal)
        before = span.literal.text
      }
      return any(parts)
    }
    if (ts.isSwitchStatement(node)) return any(node.caseBlock.clauses.flatMap((c) => c.statements))
    if (ts.isIfStatement(node))
      return any(
        node.elseStatement ? [node.thenStatement, node.elseStatement] : [node.thenStatement]
      )
    // A helper's parameters and locals are read where they are used.
    if (ts.isVariableStatement(node) || ts.isParameter(node) || ts.isTypeNode(node)) return false
    const children: ts.Node[] = []
    ts.forEachChild(node, (child) => {
      children.push(child)
    })
    return any(children)
  }
  /** The clickable tags' own className values, and what every other class attribute reaches. */
  const own = new Set<ts.Node>()
  const elsewhere = new Set<ts.Node>()
  let count = 0
  const walk = (node: ts.Node) => {
    const className = clickableClass(node, file, names)
    if (className !== undefined) {
      own.add(className)
      if (paints(className, [], new Set(), strings)) count++
    } else if (isClassAttribute(node, file) && node.initializer && !own.has(node.initializer))
      paints(node.initializer, [], new Set(), elsewhere)
    ts.forEachChild(node, walk)
  }
  walk(file)
  return { count, strings: new Set([...strings].filter((node) => !elsewhere.has(node))) }
}

/**
 * Class units that round, pad and paint a box: a hand-made tile, chip, pill, card or panel. A unit is one
 * class string however it is put together (a class attribute, a cn() call and the calls inside it, a
 * template, a `+` chain, a joined array), with every branch read together; any other string stands alone,
 * so each value of a map counts. A string a clickable tag reaches is handStyledButton's.
 */
function countHandStyledBoxes(file: ts.SourceFile, clickable: ReadonlySet<ts.Node>): number {
  const units = new Map<ts.Node, string[]>()
  const stack: ts.Node[] = []
  const unitOf = (node: ts.Node): ts.Node => {
    let unit = node
    for (let i = stack.length - 1; i >= 0; i--) {
      const parent = stack[i] as ts.Node
      if (ts.isJsxAttribute(parent)) return isClassAttribute(parent, file) ? parent : unit
      if (ts.isCallExpression(parent)) {
        // `[…].filter(Boolean).join(' ')`: the join is further up.
        if (calleeName(parent) === 'filter') continue
        if (!CLASS_JOINERS.has(calleeName(parent))) return unit
        unit = parent
      } else if (!PASS_THROUGH.has(parent.kind)) return unit
      else if (
        ts.isTemplateExpression(parent) ||
        (ts.isBinaryExpression(parent) && parent.operatorToken.kind === ts.SyntaxKind.PlusToken)
      )
        unit = parent
    }
    return unit
  }
  const visit = (node: ts.Node) => {
    if (STRINGISH.has(node.kind) && !clickable.has(node)) {
      const unit = unitOf(node)
      const utilities = utilitiesOf((node as ts.LiteralLikeNode).text)
      units.set(unit, [...(units.get(unit) ?? []), ...utilities])
    }
    stack.push(node)
    ts.forEachChild(node, visit)
    stack.pop()
  }
  visit(file)
  return [...units.values()].filter((utilities) =>
    [ROUNDED, PADDED, SURFACE].every((part) => utilities.some((u) => part.test(u)))
  ).length
}

// ── csvBypass ────────────────────────────────────────────────────────────────────────────────────────

/** The `look` a `<CsvButton>` tag passes: 'kit' when it passes none, null when it is not a plain string. */
function csvLookOf(element: ts.JsxOpeningLikeElement, file: ts.SourceFile): string | null {
  for (const attribute of element.attributes.properties) {
    if (!ts.isJsxAttribute(attribute) || attribute.name.getText(file) !== 'look') continue
    const value = attribute.initializer
    if (value !== undefined && ts.isStringLiteral(value)) return value.text
    return null
  }
  return 'kit'
}

/**
 * Does the file use the kit's CSV button? Through `useReportExport`, or `CsvButton` drawing its own kit
 * look. A `<CsvButton look="…">` with a captured look (kit capture 12a) draws today's hand-rolled
 * download button, so it is not the kit's: a file whose every `<CsvButton>` tag carries one still
 * counts as a bypass. A `CsvButton` named without a tag (passed on by reference) is trusted, as before.
 */
function usesKitCsv(file: ts.SourceFile, code: string): boolean {
  if (!USES_KIT_CSV.test(code)) return false
  if (/\buseReportExport\b/.test(code)) return true
  let tags = 0
  let kit = false
  const visit = (node: ts.Node) => {
    if (kit) return
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      node.tagName.getText(file) === 'CsvButton'
    ) {
      tags++
      if (csvLookOf(node, file) === 'kit') kit = true
    }
    ts.forEachChild(node, visit)
  }
  visit(file)
  return tags === 0 || kit
}

/** The last file read: the guard asks for every measure of one file in turn, so it parses each once. */
let last: {
  source: string
  path: string
  file: ts.SourceFile
  code: string
  darkUnpaired?: number
  clickables?: ReturnType<typeof readClickables>
} | null = null

/** How many of one raw part a file holds. The JSX parts (<select>, <table>, <details>, <kbd>, <dl>, native checkboxes and radios) count only in .tsx files. */
export function countHits(measure: SourceMeasure, source: string, path: string): number {
  if (last?.source !== source || last.path !== path) {
    const file = parse(source, path)
    last = { source, path, file, code: blankComments(file, source) }
  }
  const { code } = last
  const jsx = path.endsWith('.tsx')
  switch (measure) {
    case 'nativeSelect':
      return jsx ? (code.match(NATIVE_SELECT)?.length ?? 0) : 0
    case 'listboxImport':
      return LISTBOX_IMPORT.test(code) || CAPTURED_LISTBOX_IMPORT.test(code) ? 1 : 0
    case 'rawTable':
      return jsx ? (code.match(RAW_TABLE)?.length ?? 0) : 0
    case 'csvBypass':
      return (IMPORTS_DOWNLOAD_CSV.test(code) || CALLS_DOWNLOAD_CSV.test(code)) &&
        !usesKitCsv(last.file, code)
        ? 1
        : 0
    case 'darkUnpaired':
      return (last.darkUnpaired ??= countDarkUnpaired(last.file))
    case 'nativeDetails':
      return jsx ? (code.match(NATIVE_DETAILS)?.length ?? 0) : 0
    case 'rawKbd':
      return jsx ? (code.match(RAW_KBD)?.length ?? 0) : 0
    case 'rawDl':
      return jsx ? (code.match(RAW_DL)?.length ?? 0) : 0
    case 'chartColor':
      return DRAWS_CHART.test(code) ? (code.match(COLOUR_LITERAL)?.length ?? 0) : 0
    case 'rawSpinner':
      return code.match(RAW_SPINNER)?.length ?? 0
    case 'rawNavLink':
      return code.match(RAW_NAV_LINK)?.length ?? 0
    case 'rawPageBand':
      return code.match(RAW_PAGE_BAND)?.length ?? 0
    case 'rawCard':
      return code.match(RAW_CARD)?.length ?? 0
    case 'windowConfirm':
      return countWindowConfirm(last.file)
    case 'toastImport':
      return importsHotToast(last.file)
    case 'nativeCheck':
      return jsx ? (code.match(NATIVE_CHECK)?.length ?? 0) : 0
    case 'globalButtonClass':
      return code.match(GLOBAL_BUTTON_CLASS)?.length ?? 0
    case 'rawSup':
      return jsx ? (code.match(RAW_SUP)?.length ?? 0) : 0
    case 'rawDateFormat':
      return (code.match(RAW_DATE_CALL)?.length ?? 0) + (IMPORTS_FNS_FORMAT.test(code) ? 1 : 0)
    case 'handStyledButton':
      return jsx && !path.startsWith('kit/')
        ? (last.clickables ??= readClickables(last.file)).count
        : 0
    case 'handStyledBox':
      return path.startsWith('kit/')
        ? 0
        : countHandStyledBoxes(last.file, (last.clickables ??= readClickables(last.file)).strings)
  }
}

/** Every difference between the baseline and today's counts, as a message naming the file and the fix. */
export function compare(baseline: Partial<Baseline>, counts: Baseline): string[] {
  const problems: string[] = []
  for (const measure of MEASURES) {
    // A measure the baseline does not list yet (the change that adds it) starts from empty.
    const allowed = baseline[measure] ?? {}
    const found = counts[measure]
    const paths = [...new Set([...Object.keys(allowed), ...Object.keys(found)])].sort()
    for (const path of paths) {
      const was = allowed[path] ?? 0
      const now = found[path] ?? 0
      if (measure === 'provisional' && now !== was)
        problems.push(
          `provisional ${path}: registry has ${String(now)}, baseline says ${String(was)} — rewrite kit-ratchet-baseline.json (KIT_RATCHET_WRITE=1); CI holds a captured family to shrink-only`
        )
      else if (now > was)
        problems.push(
          `${measure} ${path}: ${String(now)} found, baseline allows ${String(was)} — use the kit (${KIT_REPLACEMENT[measure]}) or, if this is a move, update kit-ratchet-baseline.json`
        )
      else if (now < was)
        problems.push(
          `${measure} ${path}: baseline says ${String(was)}, now ${String(now)} — ${
            now === 0 ? `remove ${path} from` : `lower it to ${String(now)} in`
          } kit-ratchet-baseline.json`
        )
    }
  }
  return problems
}
