/**
 * The app-wide kit ratchet (docs/reference/camperships-design-language.md; owner 2026-12-10): it counts,
 * per file, the raw parts the kit already replaces. kitRatchet.guard.test.ts holds every file to the count
 * in kit-ratchet-baseline.json, and CI (scripts/ci/check_kit_ratchet_baseline.py) keeps each measure's
 * total from rising against main. A part joins only once the kit offers its replacement.
 */

import ts from 'typescript'

export type Measure = 'nativeSelect' | 'listboxImport' | 'rawTable' | 'csvBypass'

export const MEASURES: readonly Measure[] = [
  'nativeSelect',
  'listboxImport',
  'rawTable',
  'csvBypass',
]

/** What replaces each raw part, for the failure message. */
export const KIT_REPLACEMENT: Readonly<Record<Measure, string>> = {
  nativeSelect: 'AidPicker',
  listboxImport: 'AidPicker / AidPickerMulti',
  rawTable: 'AidTable',
  csvBypass: 'AidCsvButton (or AidTable, which uses it)',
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
const USES_KIT_CSV = /\b(AidCsvButton|useReportExport)\b/

/**
 * The source with its // and /* *\/ comments blanked, so prose that names a part is not counted. The
 * TypeScript parser finds the comments: every comment is trivia in front of some token, so this walks the
 * tokens and blanks the comments in front of each one. Strings, template and regex literals and JSX text
 * are tokens, not trivia, so a // inside one (a URL in a string or in <p>see http://x</p>) is kept. Line
 * breaks are kept, so a count is never joined across lines.
 */
export function stripComments(source: string, path: string): string {
  const file = ts.createSourceFile(
    path,
    source,
    ts.ScriptTarget.Latest,
    false,
    path.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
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

/** The last file stripped: the guard asks for every measure of one file in turn, so it parses each once. */
let lastStripped: { source: string; path: string; code: string } | null = null

/** How many of one raw part a file holds. The JSX parts (<select>, <table>) count only in .tsx files. */
export function countHits(measure: Measure, source: string, path: string): number {
  if (lastStripped?.source !== source || lastStripped.path !== path)
    lastStripped = { source, path, code: stripComments(source, path) }
  const { code } = lastStripped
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
