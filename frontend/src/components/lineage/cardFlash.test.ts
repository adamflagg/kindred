import { describe, expect, it, vi } from 'vitest'
import { cardOf, flashCard } from './cardFlash'

describe('cardOf', () => {
  it("is the session's card, not the slim row of the same name", () => {
    const root = document.createElement('div')
    root.innerHTML = '<button data-key="2026:1"></button><article data-key="2026:1"></article>'
    expect(cardOf(root, '2026:1')?.tagName).toBe('ARTICLE')
    expect(cardOf(root, '2026:2')).toBeNull()
  })
})

describe('flashCard', () => {
  it('is amber for one that still asks for something, else green', () => {
    const el = document.createElement('div')
    const animate = vi.fn()
    el.animate = animate
    flashCard(el, true)
    flashCard(el, false)
    const colours = animate.mock.calls.map((c) => JSON.stringify(c))
    expect(colours[0]).toMatch(/amber/)
    expect(colours[1]).toMatch(/forest/)
  })
})
