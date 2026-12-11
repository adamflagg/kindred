/**
 * The app-wide kit ratchet (docs/reference/design-language.md; owner 2026-12-10): it counts,
 * per file, the raw parts the kit already replaces. kitRatchet.guard.test.ts holds every file to the count
 * in kit-ratchet-baseline.json, and CI (scripts/ci/check_kit_ratchet_baseline.py) keeps each measure's
 * total from rising against main. A part joins only once the kit offers its replacement.
 */

import ts from 'typescript'

export type Measure = 'nativeSelect' | 'listboxImport' | 'rawTable' | 'csvBypass' | 'darkUnpaired'

export const MEASURES: readonly Measure[] = [
  'nativeSelect',
  'listboxImport',
  'rawTable',
  'csvBypass',
  'darkUnpaired',
]

/** What replaces each raw part, for the failure message. */
export const KIT_REPLACEMENT: Readonly<Record<Measure, string>> = {
  nativeSelect: 'Picker',
  listboxImport: 'Picker / PickerMulti',
  rawTable: 'DataTable',
  csvBypass: 'CsvButton (or DataTable, which uses it)',
  darkUnpaired: 'a kit token (kit/tokens.ts, kit/kitStyles.ts) or a dark: partner',
}

export type Baseline = Record<Measure, Record<string, number>>

/** An import of Listbox (or ListboxButton, ListboxOptions, …) from Headless UI. */
const LISTBOX_IMPORT =
  /import\s*(?:type\s*)?\{[^}]*\bListbox\w*\b[^}]*\}\s*from\s*['"]@headlessui\/react['"]/
const NATIVE_SELECT = /<select[\s>]/g
const RAW_TABLE = /<table[\s>]/g
/** downloadCsv imported from utils/csvExport, under its own name or another (`downloadCsv as save`). */
const IMPORTS_DOWNLOAD_CSV =
  /import\s*\{[^}]*\bdownloadCsv\b[^}]*\}\s*from\s*['"][^'"]*\butils\/csvExport['"]/
const CALLS_DOWNLOAD_CSV = /\bdownloadCsv\(/
const USES_KIT_CSV = /\b(CsvButton|useReportExport)\b/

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
  const visit = (node: ts.Node) => {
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

/** A light class still waiting for its partner: its prefix and family (null for white/black). */
interface Light {
  prefix: string
  family: string | null
}

/**
 * One string-ish node and the unit it belongs to. `branches` maps each alternative it sits in (a
 * conditional, or a property value in an object literal) to the branch it takes, so a partner in
 * another branch, which never renders with it, does not pair it.
 */
interface Piece {
  lights: Light[]
  /** The utilities of its dark: classes, variants stripped (`dark:hover:bg-red-900` → `bg-red-900`). */
  darks: string[]
  branches: Map<ts.Node, ts.Node>
}

function readClasses(text: string): Pick<Piece, 'lights' | 'darks'> {
  const lights: Light[] = []
  const darks: string[] = []
  if (!MAY_HOLD_COLOUR.test(text)) return { lights, darks }
  for (const token of text.split(/\s+/)) {
    if (token === '') continue
    const { variants, utility } = splitVariants(token)
    // A dark: class (dark:hover:…, md:dark:…) is a partner, never a light class itself.
    if (variants.includes('dark')) darks.push(utility.replace(/^!/, ''))
    else {
      const match = PALETTE_CLASS.exec(utility)
      if (match) lights.push({ prefix: String(match[1]), family: match[2] ?? null })
    }
  }
  return { lights, darks }
}

/** Per family, an arbitrary dark value that names it: `[color-mix(in_oklab,var(--color-amber-900)_30%,x)]`. */
const NAMES_FAMILY = new Map(
  FAMILIES.split('|').map((family) => [family, new RegExp(`^\\[[^\\]]*-${family}-`)])
)

/** hasDarkPartner's rule: same prefix and family, or an arbitrary value naming the family; white/black take any dark: class of the prefix. */
function pairs(light: Light, dark: string): boolean {
  if (!dark.startsWith(`${light.prefix}-`)) return false
  if (light.family === null) return true
  const rest = dark.slice(light.prefix.length + 1)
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
 * Ambiguities, settled toward over-counting: a conditional's two branches are alternatives, so a class
 * in one is paired only by a partner in the same branch or outside the conditional (in the same unit),
 * never by one in the other branch; `cn(on ? 'bg-red-100 dark:bg-red-900' : 'bg-white')` counts the
 * bg-white. Property values of one object literal are alternatives the same way (a lookup map), while
 * keys (clsx's `{ 'bg-red-100 dark:bg-red-900': on }`) are always present. `&&`, `||` and `??` keep
 * their operand present. A climb stops at a function, statement or JSX element, so a string in a
 * callback body is not merged into the call around the callback.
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
          branches.set(parent.parent, parent)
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

  /** Two pieces render together unless they take different branches of one alternative. */
  const together = (a: Piece, b: Piece) => {
    for (const [alternative, branch] of b.branches) {
      const other = a.branches.get(alternative)
      if (other !== undefined && other !== branch) return false
    }
    return true
  }
  let count = 0
  for (const pieces of units.values())
    for (const piece of pieces)
      for (const light of piece.lights)
        if (!pieces.some((p) => together(piece, p) && p.darks.some((d) => pairs(light, d)))) count++
  return count
}

/** The last file read: the guard asks for every measure of one file in turn, so it parses each once. */
let last: {
  source: string
  path: string
  file: ts.SourceFile
  code: string
  darkUnpaired?: number
} | null = null

/** How many of one raw part a file holds. The JSX parts (<select>, <table>) count only in .tsx files. */
export function countHits(measure: Measure, source: string, path: string): number {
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
      return LISTBOX_IMPORT.test(code) ? 1 : 0
    case 'rawTable':
      return jsx ? (code.match(RAW_TABLE)?.length ?? 0) : 0
    case 'csvBypass':
      return (IMPORTS_DOWNLOAD_CSV.test(code) || CALLS_DOWNLOAD_CSV.test(code)) &&
        !USES_KIT_CSV.test(code)
        ? 1
        : 0
    case 'darkUnpaired':
      return (last.darkUnpaired ??= countDarkUnpaired(last.file))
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
      if (now > was)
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
