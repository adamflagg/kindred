/**
 * The app-wide kit ratchet (docs/reference/camperships-design-language.md; owner 2026-12-10): it counts,
 * per file, the raw parts the kit already replaces. kitRatchet.guard.test.ts holds every file to the count
 * in kit-ratchet-baseline.json, and CI (scripts/ci/check_kit_ratchet_baseline.py) keeps each measure's
 * total from rising against main. A part joins only once the kit offers its replacement.
 */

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
 * The source with its // and /* *\/ comments blanked, so prose that names a part is not counted. Quoted
 * and template strings are kept whole (a URL's // is not a comment), and a backslash skips the next
 * character, so an escaped slash in a regex literal (/https?:\/\//) does not open one either. Good enough
 * for counting; not a parser.
 */
export function stripComments(source: string): string {
  let out = ''
  let quote: string | null = null
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    const next = source[i + 1]
    if (c === '\\') {
      out += c + (next ?? '')
      i++
    } else if (quote) {
      out += c
      // A quoted string ends at its quote, or at a line end (only a template literal spans lines).
      if (c === quote || (c === '\n' && quote !== '`')) quote = null
    } else if (c === '"' || c === "'" || c === '`') {
      quote = c
      out += c
    } else if (c === '/' && next === '/') {
      const end = source.indexOf('\n', i)
      i = (end === -1 ? source.length : end) - 1
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2)
      // Keep the line breaks, so a count is never joined across lines.
      out += source.slice(i, end === -1 ? source.length : end + 2).replace(/[^\n]/g, ' ')
      i = (end === -1 ? source.length : end + 2) - 1
    } else out += c
  }
  return out
}

/** How many of one raw part a file holds. The JSX parts (<select>, <table>) count only in .tsx files. */
export function countHits(measure: Measure, source: string, path: string): number {
  const code = stripComments(source)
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
