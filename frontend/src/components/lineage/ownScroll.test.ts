import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetOwnScroll, scrollBox, scrollToCard, settleScroll } from './ownScroll'

const box = document.createElement('div')
const card = document.createElement('div')
card.scrollIntoView = vi.fn()
box.scrollTo = vi.fn()
box.scrollBy = vi.fn()

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined)
  forgetOwnScroll()
})
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('settleScroll', () => {
  it('has nothing to wait for when the page has not scrolled itself', () => {
    expect(settleScroll(box)).toBeNull()
  })

  it.each([
    ['a scroll to a card', () => scrollToCard(card)],
    ['a drag near an edge', () => scrollBox(box, 10)],
  ])('stops %s where it is, and waits until its scroll events are out', async (_, scroll) => {
    scroll()
    box.scrollTop = 40
    const done = vi.fn()
    void settleScroll(box)?.then(done)
    expect(box.scrollTo).toHaveBeenCalledWith({ top: 40, behavior: 'instant' })
    expect(window.scrollTo).toHaveBeenCalledWith({ top: window.scrollY, behavior: 'instant' })
    await vi.advanceTimersByTimeAsync(16)
    expect(done).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(20)
    expect(done).toHaveBeenCalled()
    expect(settleScroll(box)).toBeNull()
  })

  it('has nothing to wait for once the scroll is long over', () => {
    scrollToCard(card)
    vi.advanceTimersByTime(1600)
    expect(settleScroll(box)).toBeNull()
  })
})
