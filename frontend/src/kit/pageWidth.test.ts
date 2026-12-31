import { afterEach, describe, expect, it, vi } from 'vitest'

import { pageWidth } from './pageWidth'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('pageWidth', () => {
  it("is the page's own width, without the strip kept for the scrollbar", () => {
    vi.stubGlobal('innerWidth', 800)
    vi.spyOn(document.documentElement, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 790, 3000)
    )
    expect(pageWidth()).toBe(790)
  })

  it("is the window's width where nothing is laid out (jsdom)", () => {
    vi.stubGlobal('innerWidth', 800)
    expect(pageWidth()).toBe(800)
  })
})
