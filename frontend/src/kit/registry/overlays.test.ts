import { describe, expect, it } from 'vitest'

import { CAPTURED_FAMILIES } from '.'
import { captured } from './overlays'

describe('registry/overlays (plan 08)', () => {
  it('dialog, popover, toast and drawer are captured families', () => {
    expect(captured).toEqual(['dialog', 'popover', 'toast', 'drawer'])
    expect(CAPTURED_FAMILIES).toEqual(
      expect.arrayContaining(['dialog', 'popover', 'toast', 'drawer'])
    )
  })
})
