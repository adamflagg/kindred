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
  csvBypass: 'AidCsvButton (or AidTable / useReportExport, which use it)',
}

export type Baseline = Record<Measure, Record<string, number>>

/** An import of Listbox (or ListboxButton, ListboxOptions, …) from Headless UI. */
const LISTBOX_IMPORT =
  /import\s*(?:type\s*)?\{[^}]*\bListbox\w*\b[^}]*\}\s*from\s*['"]@headlessui\/react['"]/
const NATIVE_SELECT = /<select[\s>]/g
const RAW_TABLE = /<table[\s>]/g
const DOWNLOADS_CSV = /\bdownloadCsv\(/
const USES_KIT_CSV = /\b(AidCsvButton|useReportExport)\b/

export function countHits(measure: Measure, source: string): number {
  switch (measure) {
    case 'nativeSelect':
      return source.match(NATIVE_SELECT)?.length ?? 0
    case 'listboxImport':
      return LISTBOX_IMPORT.test(source) ? 1 : 0
    case 'rawTable':
      return source.match(RAW_TABLE)?.length ?? 0
    case 'csvBypass':
      return DOWNLOADS_CSV.test(source) && !USES_KIT_CSV.test(source) ? 1 : 0
  }
}

/** Every difference between the baseline and today's counts, as a message naming the file and the fix. */
export function compare(baseline: Baseline, counts: Baseline): string[] {
  const problems: string[] = []
  for (const measure of MEASURES) {
    const allowed = baseline[measure]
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
          `${measure} ${path}: baseline says ${String(was)}, now ${String(now)} — lower it to ${String(now)} in kit-ratchet-baseline.json`
        )
    }
  }
  return problems
}
