import { describe, expect, it } from 'vitest'
import { KIT_REGISTRY } from './index'

describe('grid search box copies', () => {
  it('records DataTable inline search as a nearest neighbour of both kit search entries', () => {
    for (const id of ['toolbar.search-kit-form', 'toolbar.search-kit-fixed']) {
      expect(KIT_REGISTRY.find((e) => e.id === id)?.nearest, id).toContain('table.data-table')
    }
  })
})
