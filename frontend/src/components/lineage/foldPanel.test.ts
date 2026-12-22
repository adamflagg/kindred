import { afterEach, describe, expect, it, vi } from 'vitest'
import { prefersReducedMotion } from '../../utils/prefersReducedMotion'
import { foldPanel } from './foldPanel'

vi.mock('../../utils/prefersReducedMotion', () => ({ prefersReducedMotion: vi.fn(() => false) }))

const page = () => {
  document.body.innerHTML = '<div id="root"><div data-side=""><section></section></div></div>'
  return {
    root: document.getElementById('root') as HTMLElement,
    side: document.querySelector('[data-side]') as HTMLElement,
  }
}
afterEach(() => {
  vi.mocked(prefersReducedMotion).mockReturnValue(false)
})

describe('foldPanel', () => {
  it('changes at once, moves the width, and leaves no style behind', async () => {
    const { root, side } = page()
    const change = vi.fn()
    const done = foldPanel(root, change, { open: true })
    expect(change).toHaveBeenCalledTimes(1)
    expect(side.style.width).not.toBe('')
    await done
    expect(side.style.width).toBe('')
    expect(side.style.overflow).toBe('')
  })

  it('stops when the page goes', async () => {
    const { root, side } = page()
    const life = new AbortController()
    const done = foldPanel(root, vi.fn(), { open: false, signal: life.signal })
    life.abort()
    await done
    expect(side.style.width).toBe('')
  })

  it('only changes for someone who asked for no motion', async () => {
    vi.mocked(prefersReducedMotion).mockReturnValue(true)
    const { root, side } = page()
    const change = vi.fn()
    await foldPanel(root, change, { open: true })
    expect(change).toHaveBeenCalledTimes(1)
    expect(side.style.width).toBe('')
  })
})
