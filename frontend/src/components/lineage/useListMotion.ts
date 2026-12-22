/**
 * An item that leaves the list shrinks out where it stood, and what is under it slides up. Every element marked
 * `data-moves` inside `root` (which must be positioned) takes part. Another `page` is another list: nothing moves.
 */
import { useLayoutEffect, useRef, type RefObject } from 'react'
import { prefersReducedMotion } from '../../utils/prefersReducedMotion'

const MOVE: KeyframeAnimationOptions = { duration: 200, easing: 'ease-out' }

interface Spot {
  readonly el: HTMLElement
  readonly top: number
  readonly left: number
  readonly width: number
}

export function useListMotion(root: RefObject<HTMLElement | null>, page: number): void {
  const last = useRef<{ page: number; spots: Map<string, Spot> } | null>(null)
  useLayoutEffect(() => {
    const box = root.current
    if (!box) return
    const spots = new Map<string, Spot>()
    for (const el of box.querySelectorAll<HTMLElement>('[data-moves]')) {
      spots.set(el.dataset['moves'] ?? '', {
        el,
        top: el.offsetTop,
        left: el.offsetLeft,
        width: el.offsetWidth,
      })
    }
    const before = last.current
    last.current = { page, spots }
    if (before?.page !== page) return
    if (typeof box.animate !== 'function' || prefersReducedMotion()) return
    for (const [key, was] of before.spots) {
      const is = spots.get(key)
      if (!is) shrinkOut(box, was)
      else if (is.top !== was.top) {
        is.el.animate(
          [{ transform: `translateY(${was.top - is.top}px)` }, { transform: 'none' }],
          MOVE
        )
      }
    }
  })
}

/** A picture of the item, because React has already taken the real one away. */
function shrinkOut(box: HTMLElement, { el, top, left, width }: Spot): void {
  const ghost = el.cloneNode(true) as HTMLElement
  for (const name of ['data-moves', 'data-item']) ghost.removeAttribute(name)
  ghost.setAttribute('data-leaving', '')
  ghost.inert = true
  Object.assign(ghost.style, {
    position: 'absolute',
    top: `${top}px`,
    left: `${left}px`,
    width: `${width}px`,
    pointerEvents: 'none',
  })
  box.append(ghost)
  const motion = ghost.animate(
    [
      { opacity: 1, transform: 'none' },
      { opacity: 0, transform: 'scale(0.9)' },
    ],
    { ...MOVE, fill: 'forwards' }
  )
  motion.onfinish = () => ghost.remove()
  motion.oncancel = () => ghost.remove()
}
