/** Opens the side panel or folds it into its rail: its width moves, and the book takes or gives the room. */
import gsap from 'gsap'
import { prefersReducedMotion } from '../../utils/prefersReducedMotion'

/** `change` must leave the other one in the DOM when it returns, inside the element marked `data-side`. */
export function foldPanel(
  root: HTMLElement,
  change: () => void,
  { open, signal }: { open: boolean; signal?: AbortSignal | undefined }
): Promise<void> {
  const side = root.querySelector<HTMLElement>('[data-side]')
  if (!side || prefersReducedMotion()) {
    change()
    return Promise.resolve()
  }
  const from = side.offsetWidth
  change()
  const to = side.offsetWidth
  return new Promise((resolve) => {
    const end = () => {
      signal?.removeEventListener('abort', stop)
      gsap.set([side, ...side.children], { clearProps: 'width,overflow,opacity,transform' })
      resolve()
    }
    const motion = gsap
      .timeline({ onComplete: end })
      .fromTo(
        side,
        { width: from, overflow: 'hidden' },
        // Drawn at once: a frame at the new width would jump.
        { width: to, duration: 0.28, ease: 'power2.inOut', lazy: false },
        0
      )
      .fromTo(
        side.children,
        { opacity: 0, x: open ? 14 : 0 },
        { opacity: 1, x: 0, duration: 0.2, ease: 'power2.out', lazy: false },
        0.08
      )
    const stop = () => {
      motion.kill()
      end()
    }
    signal?.addEventListener('abort', stop)
  })
}
