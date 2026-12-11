/**
 * The app-wide kit ratchet (owner 2026-12-10): no file may gain a raw part the kit already replaces — a
 * native <select>, a Headless UI Listbox, a raw <table>, a CSV download that skips the kit button, a light
 * palette colour with no dark: partner — and a file that loses one lowers its count in
 * kit-ratchet-baseline.json in the same change. CI keeps each measure's total from rising against main.
 * Source-level, like the other *.guard tests.
 *
 * To rewrite the baseline after a cleanup or a file move: KIT_RATCHET_WRITE=1 npx vitest run
 * src/kit/kitRatchet.guard.test.ts. That run writes the file and passes; a rising total still fails in CI.
 */
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import baselineJson from './kit-ratchet-baseline.json'
import { compare, countHits, MEASURES, type Baseline } from './kitRatchet'

const SOURCES = import.meta.glob<string>(
  ['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!./**', '!../utils/csvExport.ts'],
  { query: '?raw', import: 'default', eager: true }
)
/** Paths as the baseline writes them: relative to frontend/src. */
const FILES = Object.entries(SOURCES).map(
  ([path, source]) => [path.replace(/^\.\.\//, ''), source] as const
)

function countAll(): Baseline {
  const counts = Object.fromEntries(MEASURES.map((m) => [m, {}])) as Baseline
  for (const [path, source] of FILES)
    for (const measure of MEASURES) {
      const n = countHits(measure, source, path)
      if (n > 0) counts[measure][path] = n
    }
  for (const measure of MEASURES)
    counts[measure] = Object.fromEntries(
      Object.entries(counts[measure]).sort(([a], [b]) => a.localeCompare(b))
    )
  return counts
}

describe('the kit ratchet', () => {
  it('reads the app sources outside the kit (the glob is not empty)', () => {
    const paths = FILES.map(([path]) => path)
    expect(paths.length).toBeGreaterThan(400)
    expect(paths).toContain('components/BunkCard.tsx')
    expect(paths.some((path) => path.startsWith('kit/'))).toBe(false)
  })

  it('has no raw part beyond the baseline, and the baseline is not stale', () => {
    const counts = countAll()
    if (process.env['KIT_RATCHET_WRITE'] === '1') {
      writeFileSync(
        join(__dirname, 'kit-ratchet-baseline.json'),
        `${JSON.stringify(counts, null, 2)}\n`
      )
      // The baseline was imported before this write, so comparing now would fail against the old copy.
      // The written file is today's counts; any run without the variable checks it.
      return
    }
    expect(compare(baselineJson as Baseline, counts)).toEqual([])
    // Parsing every app file with the TypeScript compiler takes about 2 s alone; a busy CI shard can
    // pass the 5 s default.
  }, 30_000)

  it('keeps Camperships at zero native selects and Listboxes', () => {
    const baseline = baselineJson as Baseline
    const camperships = (path: string) =>
      path.startsWith('components/camperships/') || path.startsWith('pages/camperships/')
    expect(Object.keys(baseline.nativeSelect).filter(camperships)).toEqual([])
    expect(Object.keys(baseline.listboxImport).filter(camperships)).toEqual([])
  })
})
