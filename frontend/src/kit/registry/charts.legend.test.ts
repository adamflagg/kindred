import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KIT_REGISTRY } from './index'

const ROOT = resolve(__dirname, '../../../..')

// Each legend look names the file(s) that drew it before capture (origin), and the kit now draws it.
const KIT_SOURCES = ['frontend/src/kit/Legend.tsx', 'frontend/src/kit/LegendGuide.tsx']
const LOOK: Record<string, { needle: string; files: string[] }> = {
  'legend.swatch-dot': {
    needle: 'h-2 w-2 shrink-0 rounded-full',
    files: ['frontend/src/components/PostValidationResultsModal.tsx'],
  },
  'legend.swatch-line': {
    needle: 'inline-block w-5 border-t',
    files: ['frontend/src/pages/metrics/trends/VelocityPage.tsx'],
  },
  'legend.hero-key-button': {
    needle: 'text-foreground cursor-pointer whitespace-nowrap hover:underline',
    files: ['frontend/src/pages/metrics/today/TodayPage.tsx'],
  },
  'legend.hero-key-row': {
    needle: 'mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] leading-[18px]',
    files: ['frontend/src/pages/metrics/today/TodayPage.tsx'],
  },
  'legend.swatch-key': {
    needle: 'size-[9px]',
    files: ['frontend/src/pages/metrics/today/TodayPage.tsx'],
  },
  'legend.key-row-heat': {
    needle: 'mt-4 flex items-center gap-3 text-xs',
    files: [
      'frontend/src/components/metrics/SessionBunkHeatmap.tsx',
      'frontend/src/pages/metrics/retention/StaffCabinAnalysisPage.tsx',
    ],
  },
}

describe('legend registry entries', () => {
  it('records the files that draw each look', () => {
    for (const [id, { needle, files }] of Object.entries(LOOK)) {
      const entry = KIT_REGISTRY.find((e) => e.id === id)
      expect(entry, id).toBeDefined()
      for (const f of files) {
        expect(entry?.origin, id).toContain(f)
      }
      // A call site migrated to the kit no longer holds the markup: the look lives in a kit file, or
      // (for a look not yet migrated) still in the origin file.
      const sources = [...KIT_SOURCES, ...files].map((f) => readFileSync(resolve(ROOT, f), 'utf8'))
      expect(
        sources.some((src) => src.includes(needle)),
        `${id}: ${needle}`
      ).toBe(true)
    }
  })

  it('lists the phase key in both velocity pages', () => {
    const e = KIT_REGISTRY.find((x) => x.id === 'legend.key-row-phase')
    expect(e?.origin).toContain('frontend/src/pages/metrics/trends/VelocityPage.tsx')
    expect(e?.origin).toContain('frontend/src/pages/metrics/trends/CancellationVelocityPage.tsx')
  })

  it('fills nearest on the legend entries the plan gives a neighbour', () => {
    const NEAR: Record<string, string[]> = {
      'legend.key-row-heat': ['legend.key-row-availability'],
      'legend.key-row-availability': ['legend.key-row-heat'],
      'legend.key-row-phase': ['legend.chart'],
      'legend.key-row-pace': ['legend.hero-keys'],
      'legend.key-row-freshness': ['legend.key-row-heat'],
      'legend.swatch-heat': ['legend.swatch-box'],
      'legend.swatch-box': ['legend.swatch-heat'],
      'legend.swatch-band': ['legend.chart'],
      'legend.swatch-dot': ['legend.swatch-pip'],
      'legend.swatch-pip': ['legend.swatch-dot'],
      'legend.swatch-key': ['legend.hero-keys'],
      'legend.hero-key-row': ['legend.hero-keys'],
      'legend.hero-key-button': ['legend.hero-keys'],
    }
    for (const [id, near] of Object.entries(NEAR)) {
      expect(KIT_REGISTRY.find((e) => e.id === id)?.nearest, id).toEqual(near)
    }
  })

  it("points the fill and spend meters at the kit's final Meter", () => {
    expect(KIT_REGISTRY.find((e) => e.id === 'chart.meter')?.status).toBe('final')
    expect(KIT_REGISTRY.find((e) => e.id === 'chart.fill-meter')?.nearest).toEqual([
      'chart.ratio-bar',
      'chart.meter',
    ])
    expect(KIT_REGISTRY.find((e) => e.id === 'chart.spend-meter')?.nearest).toEqual([
      'chart.fill-meter',
      'chart.meter',
    ])
  })
})
