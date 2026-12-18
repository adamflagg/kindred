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
import {
  compare,
  countHits,
  countProvisional,
  exemptHits,
  KIT_EXEMPT,
  KIT_EXEMPT_DEBT,
  KIT_EXEMPT_REPLACEMENT,
  MEASURES,
  SOURCE_MEASURES,
  type Baseline,
  type SourceMeasure,
} from './kitRatchet'
import { CAPTURED_FAMILIES, KIT_REGISTRY_FILES } from './registry'

const SOURCES = import.meta.glob<string>(
  ['../**/*.{ts,tsx}', '!../**/*.test.{ts,tsx}', '!./**', '!../utils/csvExport.ts'],
  { query: '?raw', import: 'default', eager: true }
)
/** The kit's own pieces; the registry, capture and gallery folders are tooling, not pieces. */
const KIT_SOURCES = import.meta.glob<string>(
  ['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}', '!./registry/**', '!./capture/**', '!./gallery/**'],
  { query: '?raw', import: 'default', eager: true }
)
/** Paths as the baseline writes them: relative to frontend/src. */
const FILES = [
  ...Object.entries(SOURCES).map(
    ([path, source]) => [path.replace(/^\.\.\//, ''), source] as const
  ),
  ...Object.entries(KIT_SOURCES).map(
    ([path, source]) => [path.replace(/^\.\//, 'kit/'), source] as const
  ),
]

function countAll(): Baseline {
  const counts = Object.fromEntries(MEASURES.map((m) => [m, {}])) as Baseline
  for (const [path, source] of FILES)
    for (const measure of SOURCE_MEASURES) {
      const n = exemptHits(measure, path, countHits(measure, source, path))
      if (n > 0) counts[measure][path] = n
    }
  counts.provisional = countProvisional(KIT_REGISTRY_FILES)
  for (const measure of MEASURES)
    counts[measure] = Object.fromEntries(
      Object.entries(counts[measure]).sort(([a], [b]) => a.localeCompare(b))
    )
  return counts
}

describe('the kit ratchet', () => {
  it("reads the app sources and the kit's own pieces, but not the registry, capture or gallery", () => {
    const paths = FILES.map(([path]) => path)
    expect(paths.length).toBeGreaterThan(400)
    expect(paths).toContain('components/BunkCard.tsx')
    expect(paths).toContain('kit/HeroBar.tsx')
    for (const prefix of ['kit/registry/', 'kit/capture/', 'kit/gallery/'])
      expect(paths.filter((path) => path.startsWith(prefix))).toEqual([])
  })

  it('has no raw part beyond the baseline, and the baseline is not stale', () => {
    const counts = countAll()
    if (process.env['KIT_RATCHET_WRITE'] === '1') {
      writeFileSync(
        join(__dirname, 'kit-ratchet-baseline.json'),
        `${JSON.stringify({ ...counts, capturedFamilies: [...CAPTURED_FAMILIES].sort() }, null, 2)}\n`
      )
      // The baseline was imported before this write, so comparing now would fail against the old copy.
      // The written file is today's counts; any run without the variable checks it.
      return
    }
    expect(compare(baselineJson as Baseline, counts)).toEqual([])
    // Parsing every app file with the TypeScript compiler takes about 2 s alone; a busy CI shard can
    // pass the 5 s default.
  }, 30_000)

  it('exempts no more than each kit file holds (KIT_EXEMPT only shrinks)', () => {
    const problems: string[] = []
    for (const [path, byMeasure] of Object.entries(KIT_EXEMPT)) {
      const source = FILES.find(([p]) => p === path)?.[1]
      for (const [measure, n] of Object.entries(byMeasure)) {
        const hits = source === undefined ? 0 : countHits(measure as SourceMeasure, source, path)
        if (hits < n) problems.push(`lower KIT_EXEMPT['${path}'].${measure} to ${String(hits)}`)
      }
    }
    expect(problems).toEqual([])
  })

  it("keeps KIT_EXEMPT_DEBT's total at or under 31", () => {
    const total = Object.values(KIT_EXEMPT_DEBT)
      .flatMap((m) => Object.values(m))
      .reduce((a, b) => a + b, 0)
    expect(total).toBeLessThanOrEqual(31)
  })

  it('never raises any one KIT_EXEMPT_DEBT entry above its plan-00 value', () => {
    // The total cap alone would let debt move between files (HeroBar up 2, Modal down 2). Each entry
    // only falls; lower the number here when C2 pays a file down, never raise it.
    const PLAN_00_DEBT: Readonly<Record<string, Partial<Record<SourceMeasure, number>>>> = {
      'kit/Pagination.tsx': { nativeSelect: 1 },
      'kit/Effects.tsx': { darkUnpaired: 2 },
      'kit/HeroBar.tsx': { darkUnpaired: 19 },
      'kit/Modal.tsx': { darkUnpaired: 4 },
      'kit/kitStyles.ts': { darkUnpaired: 2 },
      'kit/regStatus.ts': { darkUnpaired: 1 },
      'kit/tokens.ts': { darkUnpaired: 2 },
    }
    const raised: string[] = []
    for (const [path, byMeasure] of Object.entries(KIT_EXEMPT_DEBT))
      for (const [measure, n] of Object.entries(byMeasure)) {
        const ceiling = PLAN_00_DEBT[path]?.[measure as SourceMeasure] ?? 0
        if (n > ceiling) raised.push(`${path} ${measure}: ${String(n)} > ${String(ceiling)}`)
      }
    expect(raised).toEqual([])
  })

  it('never lists one path and measure in both exemption groups', () => {
    const both: string[] = []
    for (const [path, byMeasure] of Object.entries(KIT_EXEMPT_REPLACEMENT))
      for (const measure of Object.keys(byMeasure))
        if (KIT_EXEMPT_DEBT[path]?.[measure as SourceMeasure] !== undefined)
          both.push(`${path} ${measure}`)
    expect(both).toEqual([])
  })

  it('records the captured families, so CI can freeze them', () => {
    expect((baselineJson as { capturedFamilies?: string[] }).capturedFamilies).toEqual(
      [...CAPTURED_FAMILIES].sort()
    )
  })

  it('keeps Camperships at zero native selects and Listboxes', () => {
    const baseline = baselineJson as Baseline
    const camperships = (path: string) =>
      path.startsWith('components/camperships/') || path.startsWith('pages/camperships/')
    expect(Object.keys(baseline.nativeSelect).filter(camperships)).toEqual([])
    expect(Object.keys(baseline.listboxImport).filter(camperships)).toEqual([])
  })
})
