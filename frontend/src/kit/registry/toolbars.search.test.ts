import { describe, expect, it } from 'vitest'
import { KIT_REGISTRY } from './index'

describe('grid search box copies', () => {
  it('records DataTable inline search as a nearest neighbour of the small search', () => {
    expect(KIT_REGISTRY.find((e) => e.id === 'toolbar.search-small')?.nearest).toContain(
      'table.data-table'
    )
  })
})
