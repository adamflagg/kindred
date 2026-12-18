import { describe, expect, it } from 'vitest'

import { CAPTURED_FAMILIES, KIT_REGISTRY } from '.'
import { captured, entries } from './overlays'

describe('registry/overlays (plan 08)', () => {
  it('dialog, popover, toast and drawer are captured families', () => {
    expect(captured).toEqual(['dialog', 'popover', 'toast', 'drawer'])
    expect(CAPTURED_FAMILIES).toEqual(
      expect.arrayContaining(['dialog', 'popover', 'toast', 'drawer'])
    )
  })

  it('leaves the History dates popover at the picker kit, which captured it first (plan 05)', () => {
    // PopPickerPanel look="dates" already draws this exact card on main; a MenuPanel twin would
    // register one look twice.
    expect(entries.map((e) => e.id)).not.toContain('popover.menu-history-dates')
    expect(KIT_REGISTRY.map((e) => e.id)).toContain('picker.pop-panel-dates')
  })
})
