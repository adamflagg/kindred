import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { gsap, Flip, tweens, flips } = vi.hoisted(() => {
  const tweens: Array<{ target: unknown; vars: Record<string, unknown>; kill: () => void }> = []
  const flips: Array<{ vars: Record<string, unknown>; kill: () => void }> = []
  const tween = (target: unknown, vars: Record<string, unknown>) => {
    const t = { target, vars, kill: vi.fn() }
    tweens.push(t)
    return t
  }
  return {
    tweens,
    flips,
    gsap: {
      registerPlugin: vi.fn(),
      set: vi.fn(),
      to: vi.fn(tween),
      fromTo: vi.fn((target: unknown, _from: unknown, vars: Record<string, unknown>) =>
        tween(target, vars)
      ),
    },
    Flip: {
      getState: vi.fn(() => ({})),
      from: vi.fn((_state: unknown, vars: Record<string, unknown>) => {
        const f = { vars, kill: vi.fn() }
        flips.push(f)
        return f
      }),
    },
  }
})
vi.mock('gsap', () => ({ default: gsap }))
vi.mock('gsap/Flip', () => ({ Flip }))

import { fadeUp, openBook, slideTurn } from './slideTurn'

function reduceMotion(reduce: boolean) {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) => ({ matches: reduce && query.includes('reduced-motion') }) as MediaQueryList
  )
}

/** A head and a body, each with its layer for the cards that leave. */
function book(...ids: string[]) {
  const root = document.createElement('div')
  root.innerHTML = `<div data-turn-host><div data-cards>${ids
    .map((id) => `<article data-flip-id="${id}" data-key="${id}">${id}</article>`)
    .join('')}</div><div data-turn-layer></div></div>`
  document.body.append(root)
  const cards = root.querySelector('[data-cards]') as HTMLElement
  const swap = (...next: string[]) => {
    cards.innerHTML = next
      .map((id) => `<article data-flip-id="${id}" data-key="${id}">${id}</article>`)
      .join('')
  }
  const layer = root.querySelector('[data-turn-layer]') as HTMLElement
  return { root, swap, layer }
}

beforeEach(() => {
  tweens.length = 0
  flips.length = 0
  vi.clearAllMocks()
  reduceMotion(false)
})
afterEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

const finish = () => {
  ;(flips[0]?.vars['onComplete'] as () => void)()
}

describe('slideTurn', () => {
  it('measures, changes, then slides what stayed for 300 ms, and resolves when that ends', async () => {
    const { root, swap } = book('a', 'b')
    let changed = false
    const turn = slideTurn(
      root,
      () => {
        expect(Flip.getState).toHaveBeenCalledTimes(1)
        swap('b', 'c')
        changed = true
      },
      { from: 2025, to: 2026 }
    )
    expect(changed).toBe(true)
    expect(flips[0]?.vars['duration']).toBe(0.3)
    let done = false
    void turn.then(() => (done = true))
    await Promise.resolve()
    expect(done).toBe(false)
    finish()
    await turn
    expect(done).toBe(true)
  })

  it.each([
    [2025, 2026, -1],
    [2026, 2025, 1],
    [2027, 2023, 1],
  ])('from %i to %i, leaving cards go the way the pages move', async (from, to, dir) => {
    const { root, swap, layer } = book('a', 'b')
    const turn = slideTurn(root, () => swap('b'), { from, to })
    expect(layer.children).toHaveLength(1)
    const leaving = tweens.find((t) => t.target === layer.firstElementChild)
    expect(leaving?.vars['x']).toBe(dir * 110)
    // The copy is only pixels: it can never answer for a real card.
    expect(layer.querySelector('[data-key], [data-flip-id]')).toBeNull()
    ;(flips[0]?.vars['onEnter'] as (els: Element[]) => void)([])
    expect(gsap.fromTo.mock.lastCall?.[1]).toMatchObject({ x: -dir * 60 })
    finish()
    await turn
    expect(layer.children).toHaveLength(0)
  })

  it('slides a frame that arrives as one piece, not its cards again inside it', async () => {
    const { root, swap } = book('a')
    void slideTurn(root, () => swap('frame', 'b'), { from: 2025, to: 2026 })
    const [frame, b] = [...root.querySelectorAll('[data-flip-id]')] as [Element, Element]
    frame.innerHTML = '<article data-flip-id="part">part</article>'
    const part = frame.firstElementChild as Element
    ;(flips[0]?.vars['onEnter'] as (els: Element[]) => void)([frame, part, b])
    expect(gsap.fromTo.mock.lastCall?.[0]).toEqual([frame, b])
  })

  it('jumps, with nothing measured and nothing slid, for someone who asked for no motion', async () => {
    reduceMotion(true)
    const { root } = book('a')
    const change = vi.fn()
    await slideTurn(root, change, { from: 2025, to: 2026 })
    expect(change).toHaveBeenCalledTimes(1)
    expect(Flip.getState).not.toHaveBeenCalled()
    expect(Flip.from).not.toHaveBeenCalled()
  })

  it('stops and cleans up when the page goes away mid-turn', async () => {
    const { root, swap, layer } = book('a', 'b')
    const page = new AbortController()
    const turn = slideTurn(root, () => swap('b'), { from: 2025, to: 2026, signal: page.signal })
    page.abort()
    await turn
    expect(flips[0]?.kill).toHaveBeenCalled()
    expect(tweens.every((t) => vi.mocked(t.kill).mock.calls.length === 1)).toBe(true)
    expect(layer.children).toHaveLength(0)
  })
})

describe('openBook', () => {
  it('fades the page in while its cards come up, and resolves with the last card', async () => {
    const { root } = book('a', 'b')
    const opened = openBook(root)
    expect(tweens.map((t) => t.target)).toEqual([root, [...root.querySelectorAll('[data-key]')]])
    // The box is measured while it opens, so it must not move.
    expect(tweens[0]?.vars).not.toHaveProperty('y')
    ;(tweens[1]?.vars['onComplete'] as () => void)()
    await opened
  })

  it('leaves the page alone, at once, for someone who asked for no motion', () => {
    reduceMotion(true)
    expect(openBook(book('a').root)).toBeNull()
    expect(tweens).toHaveLength(0)
  })

  it('stops when the page goes away', async () => {
    const page = new AbortController()
    const opened = openBook(book('a').root, { signal: page.signal })
    page.abort()
    await opened
    expect(tweens.every((t) => vi.mocked(t.kill).mock.calls.length === 1)).toBe(true)
  })
})

describe('fadeUp', () => {
  it('changes, then brings the new cards up in turn', async () => {
    const { root, swap } = book('a')
    const shown = fadeUp(root, () => swap('b', 'c'))
    const tween = tweens[0]
    expect((tween?.target as Element[]).map((e) => e.textContent)).toEqual(['b', 'c'])
    expect(tween?.vars).toMatchObject({ duration: 0.22, stagger: 0.01 })
    ;(tween?.vars['onComplete'] as () => void)()
    await shown
  })

  it('resolves at once when the new tab has no card, or with no motion wanted', async () => {
    const { root, swap } = book('a')
    await fadeUp(root, () => swap())
    reduceMotion(true)
    await fadeUp(root, () => swap('b'))
    expect(tweens).toHaveLength(0)
  })
})
