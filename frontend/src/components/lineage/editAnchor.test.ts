import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { askedAt, forgetAsker, recordAsker } from './editAnchor'

const rect = (top: number, left: number, width = 100, height = 26) =>
  ({ top, left, width, height }) as DOMRect

function button(at: DOMRect) {
  const el = document.createElement('button')
  let now = at
  el.getBoundingClientRect = () => now
  document.body.append(el)
  return { el, move: (to: DOMRect) => (now = to) }
}

beforeEach(forgetAsker)
afterEach(() => document.body.replaceChildren())

describe('editAnchor', () => {
  it('is where the button that asked is now', () => {
    const b = button(rect(200, 300))
    recordAsker(b.el)
    b.move(rect(150, 300))
    expect(askedAt()).toEqual({ top: 150, left: 300, width: 100, height: 26 })
  })

  it('is where the button was, once a refetch has taken it away', () => {
    const b = button(rect(200, 300))
    recordAsker(b.el)
    b.el.remove()
    b.move(rect(0, 0, 0, 0))
    expect(askedAt()).toEqual({ top: 200, left: 300, width: 100, height: 26 })
  })

  it('stays on the screen when the button has scrolled off it', () => {
    const b = button(rect(200, 300))
    recordAsker(b.el)
    b.move(rect(-500, 300))
    expect(askedAt().top).toBe(0)
    b.move(rect(5000, 5000))
    expect(askedAt()).toMatchObject({
      top: window.innerHeight - 26,
      left: window.innerWidth - 100,
    })
  })

  it('counts the page without the strip kept for the scrollbar', () => {
    const page = vi
      .spyOn(document.documentElement, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 790, 3000))
    expect(askedAt().left).toBe(395)
    const b = button(rect(200, 5000))
    recordAsker(b.el)
    expect(askedAt().left).toBe(690)
    page.mockRestore()
  })

  it('is the middle of the screen when nothing asked', () => {
    expect(askedAt()).toEqual({
      top: window.innerHeight / 3,
      left: window.innerWidth / 2,
      width: 0,
      height: 0,
    })
  })
})
