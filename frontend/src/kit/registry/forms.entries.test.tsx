import { existsSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { KIT_CAPTION_LOOKS } from '../captionLooks'
import { KIT_FIELD_LOOKS, KIT_FIELD_MARKS } from '../fieldLooks'
import { captured, entries } from './forms'
import { CAPTURED_FAMILIES } from './index'

const CHECKBOX_IDS = [
  'checkbox.native',
  'checkbox.accent',
  'checkbox.accent-sm',
  'checkbox.accent-md',
  'checkbox.accent13',
  'checkbox.kit-check',
  'checkbox.rounded',
  'checkbox.rounded-locked',
  'checkbox.rounded-gray',
  'checkbox.graph-tree',
  'checkbox.graph-leaf',
  'checkbox.geo-layer',
  'checkbox.amber',
  'checkbox.process',
  'checkbox.lodge',
  'checkbox.radio-native',
  'checkbox.radio-scenario',
  'checkbox.radio-hidden',
  'checkbox.radio-accent',
  'checkbox.swatch-md',
  'checkbox.swatch-sm',
  'checkbox.tick',
  'checkbox.tick-mark',
  'checkbox.toggle',
]

describe('forms registry (checkbox)', () => {
  it('checkbox is a captured family (09a finishes it)', () => {
    expect(captured).toContain('checkbox')
    expect(CAPTURED_FAMILIES).toContain('checkbox')
  })

  it('registers every captured checkbox, radio, swatch, tick and toggle as provisional', () => {
    const mine = entries.filter((e) => e.family === 'checkbox')
    expect(mine.map((e) => e.id).sort()).toEqual([...CHECKBOX_IDS].sort())
    expect(mine.every((e) => e.status === 'provisional')).toBe(true)
  })

  it('renders every specimen', () => {
    for (const e of entries) expect(() => e.specimen(), e.id).not.toThrow()
  })

  it('lists every Table 1 call-site file as a real repo path in origin', () => {
    const origin = (id: string) => entries.find((e) => e.id === id)?.origin ?? []
    const P = 'frontend/src/'
    const nativeSites = [
      'pages/summer/SolverDebugPage/SolverFiltersBar.tsx',
      'components/camperships/money/FundersTab.tsx',
      'components/camperships/reports/StatisticsTab.tsx',
      'components/camperships/reports/YearOverYear.tsx',
      'components/camperships/season/HistoryFilters.tsx',
      'components/camperships/season/rules/ApproveForm.tsx',
      'components/camperships/season/rules/ProgramsCostsEditor.tsx',
      'components/camperships/season/rules/RuleControl.tsx',
      'components/camperships/requests/GridFiltersBar.tsx',
      'components/admin/lodging/AliasUnitPicker.tsx',
      'components/admin/lodging/LodgingUnitRow.tsx',
      'components/admin/lodging/UnitMapPositionField.tsx',
      'components/admin/lodging/LodgingUnitForm.tsx',
      'components/admin/lodging/UnitAmenityFieldset.tsx',
      'components/admin/lodging/JotformFormCard.tsx',
      'components/weekend/LodgingMap.tsx',
    ].map((f) => P + f)
    expect(origin('checkbox.native')).toEqual(expect.arrayContaining(nativeSites))
    expect(origin('checkbox.accent')).toContain(`${P}components/ViewAsPermissionPicker.tsx`)
    expect(origin('checkbox.accent-sm')).toContain(`${P}pages/metrics/trends/TrendsOverview.tsx`)
    expect(origin('checkbox.rounded')).toEqual(
      expect.arrayContaining([
        `${P}components/BunkSocialGraphModal.tsx`,
        `${P}components/RequestRowDesktop.tsx`,
        `${P}components/SplitRequestModal.tsx`,
      ])
    )
    expect(origin('checkbox.lodge')).toContain(`${P}components/admin/geo/ResolveDialog.tsx`)
    expect(origin('checkbox.radio-native')).toContain(
      `${P}components/camperships/money/PlaceEditor.tsx`
    )
  })

  it('every origin path exists in the tree', () => {
    for (const e of entries) {
      for (const f of e.origin) {
        expect(existsSync(resolve(__dirname, '../../../..', f)), `${e.id}: ${f}`).toBe(true)
      }
    }
  })
})

const kebab = (k: string) => k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)

describe('forms registry (field)', () => {
  const mine = entries.filter((e) => e.family === 'field')

  it('field is a captured family (09b finishes it)', () => {
    expect(captured).toContain('field')
    expect(CAPTURED_FAMILIES).toContain('field')
  })

  it('registers the field looks left, the marks and the range field as provisional', () => {
    const want = [
      ...Object.keys(KIT_FIELD_LOOKS).map((k) => `field.${kebab(k)}`),
      ...Object.keys(KIT_FIELD_MARKS).map((k) => `field.mark-${kebab(k)}`),
      'field.range',
    ]
    const left = mine.filter((e) => e.status === 'provisional')
    expect(left.map((e) => e.id).sort()).toEqual(want.sort())
    expect(left).toHaveLength(12)
  })

  it('shows the one field as settled: the box, the search box, the text area (#3799)', () => {
    const settled = mine.filter((e) => e.status === 'final')
    expect(settled.map((e) => [e.id, e.export])).toEqual([
      ['field.field', 'KIT_FIELD'],
      ['field.search', 'KIT_FIELD_SEARCH'],
      ['field.area', 'KIT_FIELD_AREA'],
    ])
  })

  it('every field entry names a close neighbour that exists, and a real origin', () => {
    const ids = new Set(entries.map((e) => e.id))
    const captures = mine.filter((e) => e.status === 'provisional')
    for (const e of captures) {
      for (const n of e.nearest) expect(ids.has(n), `${e.id} -> ${n}`).toBe(true)
      if (e.id !== 'field.range') expect(e.origin.length, e.id).toBeGreaterThan(0)
    }
    for (const e of captures.filter((m) => m.id !== 'field.range'))
      expect(e.nearest.length, e.id).toBeGreaterThan(0)
  })

  it('renders every field specimen with a real field element', () => {
    for (const e of mine) {
      const html = renderToStaticMarkup(<>{e.specimen()}</>)
      expect(html, e.id).toMatch(/<(input|textarea)\b/)
    }
  })
})

describe('forms registry (editor)', () => {
  const mine = entries.filter((e) => e.family === 'editor')
  const captions = entries.filter((e) => e.export === 'KIT_CAPTION_LOOKS')

  it('editor is a captured family (09c finishes it, the last of the forms families)', () => {
    expect(captured).toEqual(['checkbox', 'field', 'editor'])
    expect(CAPTURED_FAMILIES).toContain('editor')
  })

  it('registers every caption look and the form section heading as provisional', () => {
    const want = [
      ...Object.keys(KIT_CAPTION_LOOKS).map((k) => `editor.caption-${kebab(k)}`),
      'editor.section',
    ]
    const got = mine
      .filter((e) => e.export === 'KIT_CAPTION_LOOKS' || e.export === 'KIT_FORM_SECTION')
      .map((e) => e.id)
    expect(got.sort()).toEqual(want.sort())
    expect(captions).toHaveLength(2)
    expect(mine.filter((e) => e.status === 'final').map((e) => [e.id, e.export])).toEqual([
      ['editor.label', 'KIT_FIELD_LABEL'],
    ])
    expect(mine.filter((e) => want.includes(e.id)).every((e) => e.status === 'provisional')).toBe(
      true
    )
  })

  it('names a real origin and a neighbour for every caption entry', () => {
    const ids = new Set(entries.map((e) => e.id))
    for (const e of mine.filter(
      (m) => m.id.startsWith('editor.caption-') || m.id === 'editor.section'
    )) {
      expect(e.origin.length, e.id).toBeGreaterThan(0)
      expect(e.nearest.length, e.id).toBeGreaterThan(0)
      for (const n of e.nearest) expect(ids.has(n), `${e.id} -> ${n}`).toBe(true)
    }
  })

  it('renders every caption specimen with its kit face', () => {
    for (const e of captions) {
      const look = e.variant as keyof typeof KIT_CAPTION_LOOKS
      const html = renderToStaticMarkup(<>{e.specimen()}</>)
      expect(html, e.id).toContain(KIT_CAPTION_LOOKS[look])
    }
  })
})
