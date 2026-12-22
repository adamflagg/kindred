/** True when the viewer asked for no motion. jsdom honours no media query; tests mock this. */
export function prefersReducedMotion(): boolean {
  if (typeof window.matchMedia !== 'function') return false
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}
