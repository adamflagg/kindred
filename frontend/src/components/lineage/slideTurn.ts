/**
 * The book's motion (spec 4.4, 4.5). A turn slides every card to its new column (GSAP Flip, about 300 ms): older
 * slides everything right, newer left. A card that leaves goes on as a copy, since React has already removed it.
 * Both apply the change at once, with nothing measured, for someone who asked for no motion.
 */
import gsap from 'gsap'
import { Flip } from 'gsap/Flip'

import { prefersReducedMotion } from '../../utils/prefersReducedMotion'

gsap.registerPlugin(Flip)

const LEAVE_PX = 110
const ENTER_PX = 60

const flipped = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-flip-id]')]

/** A copy of a card that left, in its host's layer, where it was. Pixels only: it answers for nothing. */
function copyOf(el: HTMLElement, rect: DOMRect, layer: HTMLElement): HTMLElement {
  const host = layer.getBoundingClientRect()
  const copy = el.cloneNode(true) as HTMLElement
  for (const node of [copy, ...copy.querySelectorAll<HTMLElement>('*')]) {
    for (const { name } of [...node.attributes]) {
      if (name === 'id' || name.startsWith('data-')) node.removeAttribute(name)
    }
  }
  Object.assign(copy.style, {
    position: 'absolute',
    left: `${rect.left - host.left}px`,
    top: `${rect.top - host.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: '0',
  })
  layer.append(copy)
  return copy
}

/**
 * Turns the book inside `root`. `change` must leave the new page in the DOM when it returns. Hosts are marked
 * `data-turn-host`, each with an empty `data-turn-layer` for what leaves it. Resolves when the slide ends, or when
 * `signal` stops it.
 */
export function slideTurn(
  root: HTMLElement,
  change: () => void,
  { from, to, signal }: { from: number; to: number; signal?: AbortSignal | undefined }
): Promise<void> {
  if (prefersReducedMotion()) {
    change()
    return Promise.resolve()
  }
  const dir = to < from ? 1 : -1
  const before = flipped(root).map((el) => ({
    el,
    rect: el.getBoundingClientRect(),
    layer: el.closest('[data-turn-host]')?.querySelector<HTMLElement>('[data-turn-layer]') ?? null,
    frame: el.parentElement?.closest<HTMLElement>('[data-flip-id]') ?? null,
  }))
  const state = Flip.getState(flipped(root))
  change()

  const targets = flipped(root)
  const now = new Set(targets.map((el) => el.dataset['flipId']))
  const gone = new Set(before.map((b) => b.el).filter((el) => !now.has(el.dataset['flipId'])))
  const copies: HTMLElement[] = []
  const running: Array<{ kill: () => void }> = []
  for (const { el, rect, layer, frame } of before) {
    // A frame that leaves carries its cards with it.
    if (!layer || !gone.has(el) || (frame && gone.has(frame))) continue
    const copy = copyOf(el, rect, layer)
    copies.push(copy)
    running.push(
      gsap.to(copy, { x: dir * LEAVE_PX, opacity: 0, duration: 0.17, ease: 'power2.in' })
    )
  }

  return new Promise((resolve) => {
    const end = () => {
      for (const copy of copies) copy.remove()
      signal?.removeEventListener('abort', stop)
      resolve()
    }
    const stop = () => {
      for (const r of running) r.kill()
      end()
    }
    signal?.addEventListener('abort', stop)
    running.push(
      Flip.from(state, {
        targets,
        duration: 0.3,
        ease: 'power3.inOut',
        nested: true,
        scale: true,
        prune: true,
        onEnter: (els) => {
          // A frame that arrives brings its cards with it.
          const arrived = new Set(els)
          const entering = gsap.fromTo(
            els.filter((el) => {
              const frame = el.parentElement?.closest('[data-flip-id]')
              return !frame || !arrived.has(frame)
            }),
            { opacity: 0, x: -dir * ENTER_PX },
            { opacity: 1, x: 0, duration: 0.26, delay: 0.04, ease: 'power2.out' }
          )
          running.push(entering)
          return entering
        },
        onComplete: () => {
          // What Flip leaves inline would make each card its own layer, and skew the next measure.
          gsap.set(targets, { clearProps: 'transform,opacity' })
          end()
        },
      })
    )
  })
}

const cardsOf = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLElement>('[data-key], [data-pair-title]'),
]

/** Brings `cards` up one after another, beside `also`. Resolves with the last card, or when `signal` stops it. */
function rise(
  cards: readonly HTMLElement[],
  signal?: AbortSignal,
  also: ReadonlyArray<{ kill: () => void }> = []
): Promise<void> {
  return new Promise((resolve) => {
    const end = () => {
      signal?.removeEventListener('abort', stop)
      resolve()
    }
    const tween = gsap.fromTo(
      cards,
      { opacity: 0, y: 8 },
      {
        opacity: 1,
        y: 0,
        duration: 0.22,
        stagger: 0.01,
        ease: 'power2.out',
        clearProps: 'transform,opacity',
        onComplete: end,
      }
    )
    const stop = () => {
      for (const t of [...also, tween]) t.kill()
      end()
    }
    signal?.addEventListener('abort', stop)
  })
}

/** Another tab: the new cards come up in turn. Resolves when the last has. */
export function fadeUp(
  root: HTMLElement,
  change: () => void,
  { signal }: { signal?: AbortSignal | undefined } = {}
): Promise<void> {
  change()
  const cards = cardsOf(root)
  if (prefersReducedMotion() || !cards.length) return Promise.resolve()
  return rise(cards, signal)
}

/** The page's first showing: it fades in where it is, and its cards come up. Null when there is nothing to play. */
export function openBook(
  root: HTMLElement,
  { signal }: { signal?: AbortSignal | undefined } = {}
): Promise<void> | null {
  const cards = cardsOf(root)
  if (prefersReducedMotion() || !cards.length) return null
  const page = gsap.fromTo(
    root,
    { opacity: 0 },
    { opacity: 1, duration: 0.3, ease: 'power2.out', clearProps: 'opacity' }
  )
  return rise(cards, signal, [page])
}
