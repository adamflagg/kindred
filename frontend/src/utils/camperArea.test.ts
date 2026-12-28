import { expect, it } from 'vitest'

import { camperArea } from './camperArea'

// The board's area filter and the Sessions list both count by this, so their numbers agree (owner, 2026-12-27).
it('counts a camper in an all-gender group there, and as neither a boy nor a girl', () => {
  expect(camperArea('M', true)).toBe('all-gender')
  expect(camperArea('F', true)).toBe('all-gender')
  expect(camperArea(undefined, true)).toBe('all-gender')
})

it("counts everyone else by CampMinder's gender, and nobody without one", () => {
  expect(camperArea('M', false)).toBe('boys')
  expect(camperArea('F', false)).toBe('girls')
  expect(camperArea('Other', false)).toBeUndefined()
  expect(camperArea(undefined, false)).toBeUndefined()
})
