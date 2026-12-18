import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'

import { KIT_REGISTRY } from './index'

// The two always-portalled specimens must not mount open: an open ConfirmPopover steals focus and traps
// Tab across the whole gallery page, and both portal out of the cell's dark wrapper.
describe('overlay specimens that portal to the body', () => {
  for (const id of ['popover.confirm', 'popover.cursor-card']) {
    it(`${id} mounts closed and opens on click`, () => {
      const entry = KIT_REGISTRY.find((e) => e.id === id)
      if (!entry) throw new Error(`missing ${id}`)
      render(<>{entry.specimen()}</>)
      expect(document.body.querySelector('.fixed')).toBeNull()
      expect(screen.queryByRole('dialog')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Open' }))
      expect(document.body.querySelector('.fixed')).not.toBeNull()
    })
  }
})
