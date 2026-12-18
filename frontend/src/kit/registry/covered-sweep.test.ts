import { describe, expect, it } from 'vitest'

import { BUTTON_LOOK } from '../buttonLooks'
import type { CsvLook } from '../CsvButton'
import type { DefRefLook } from '../DefinitionNotes'
import { captured, entries } from './covered-sweep'
import { KIT_REGISTRY } from './index'

/** Every captured look of each prop (the type is the source; a missing key is a type error here). */
const CSV_LOOKS: Record<Exclude<CsvLook, 'kit'>, true> = {
  ghostLabel: true,
  ghostIcon: true,
  mutedPill: true,
  primaryNote: true,
  hhDownload: true,
}
const DEF_REF_LOOKS: Record<Exclude<DefRefLook, 'kit'>, true> = {
  em80: true,
  chartTitle: true,
  onPrimary: true,
  onForestBand: true,
}

const variantsOf = (exportName: string) =>
  new Set(entries.filter((e) => e.export === exportName).map((e) => e.variant))

describe('covered-sweep registry (kit capture 12a)', () => {
  it('registers every BUTTON_LOOK key', () => {
    expect(variantsOf('BUTTON_LOOK')).toEqual(new Set(Object.keys(BUTTON_LOOK)))
  })

  it('registers every captured CsvButton look', () => {
    expect(variantsOf('CsvButton')).toEqual(new Set(Object.keys(CSV_LOOKS)))
  })

  it('registers every captured DefRef look', () => {
    expect(variantsOf('DefRef')).toEqual(new Set(Object.keys(DEF_REF_LOOKS)))
  })

  it('marks every captured entry provisional', () => {
    for (const e of entries.filter((x) => x.variant !== undefined))
      expect(e.status, e.id).toBe('provisional')
  })

  it('adds the final entries for the kit button tokens it names as nearest', () => {
    const finals = entries.filter((e) => e.status === 'final')
    expect(finals.map((e) => [e.id, e.export])).toEqual([
      ['button.kit-btn', 'KIT_BTN'],
      ['button.kit-btn2', 'KIT_BTN2'],
      ['button.kit-btn-sm', 'KIT_BTN_SM'],
      ['button.kit-row-btn', 'KIT_ROW_BTN'],
    ])
    for (const e of finals) {
      expect(e.origin, e.id).toEqual([])
      expect(e.variant, e.id).toBeUndefined()
    }
  })

  it('has every nearest id in KIT_REGISTRY', () => {
    const ids = new Set(KIT_REGISTRY.map((e) => e.id))
    for (const e of entries) {
      expect(e.nearest.length, e.id).toBeGreaterThan(0)
      for (const n of e.nearest) expect(ids.has(n), `${e.id} -> ${n}`).toBe(true)
    }
  })

  it('declares csv and note captured', () => {
    expect(captured).toContain('csv')
    expect(captured).toContain('note')
    expect(captured).not.toContain('button')
  })
})
