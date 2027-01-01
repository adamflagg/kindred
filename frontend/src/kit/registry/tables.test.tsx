import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { captured, entries } from './tables'
import { CAPTURED_FAMILIES, KIT_REGISTRY } from './index'
import { TABLE_LOOK } from '../tableLooks'

const looks = entries.filter((e) => e.export === 'TABLE_LOOK')

describe('table registry', () => {
  it('table is a captured family', () => {
    expect(captured).toEqual(['table'])
    expect(CAPTURED_FAMILIES).toContain('table')
  })

  it('registers TableSortHeader', () => {
    const found = entries.filter((e) => e.export === 'TableSortHeader')
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({
      id: 'table.sort-header',
      family: 'table',
      status: 'provisional',
      origin: ['frontend/src/components/metrics/MetricSortHeader.tsx'],
    })
  })

  it('registers every TABLE_LOOK key once', () => {
    const variants = looks.map((e) => e.variant)
    expect(new Set(variants).size).toBe(variants.length)
    expect([...variants].sort()).toEqual(Object.keys(TABLE_LOOK).sort())
  })

  it('every table entry is in family table and names nearest ids that exist; only the two looks are settled', () => {
    const ids = new Set(KIT_REGISTRY.map((e) => e.id))
    for (const e of entries) {
      expect(e.family).toBe('table')
      expect(e.status, e.id).toBe(
        ['table.figures', 'table.list'].includes(e.id) ? 'final' : 'provisional'
      )
      expect(e.nearest.length, e.id).toBeGreaterThan(0)
      for (const n of e.nearest) expect(ids.has(n), `${e.id} -> ${n}`).toBe(true)
    }
  })

  it('every specimen renders', () => {
    for (const e of entries) {
      const { container, unmount } = render(<>{e.specimen()}</>)
      const key = e.variant as keyof typeof TABLE_LOOK | undefined
      if (key && 'head' in TABLE_LOOK[key]) {
        expect(container.querySelectorAll('div > div').length, e.id).toBeGreaterThanOrEqual(2)
      } else {
        expect(container.querySelector('table'), e.id).not.toBeNull()
      }
      unmount()
    }
  })
})
