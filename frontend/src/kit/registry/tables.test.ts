import { describe, expect, it } from 'vitest'
import { entries } from './tables'

describe('table registry', () => {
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
})
