import type { ReactNode } from 'react'

/**
 * Session header card: a lodge card holding the title switcher and its controls on the left and
 * the actions pushed right. Summer draws a `div` that never wraps; the weekend draws a `header`
 * that wraps and can drop off the paper for the Housing tab's printed board.
 */
export function SessionHead({
  variant,
  printHidden = false,
  actions,
  children,
}: {
  readonly variant: 'summer' | 'weekend'
  /** weekend only: adds print:hidden (the Housing tab's printed board). */
  readonly printHidden?: boolean
  readonly actions: ReactNode
  readonly children: ReactNode
}) {
  if (variant === 'summer') {
    return (
      <div className="mb-4">
        <div className="card-lodge p-3 sm:p-4">
          <div className="flex items-center gap-3">
            {children}
            <div className="ml-auto flex items-center gap-2">{actions}</div>
          </div>
        </div>
      </div>
    )
  }
  return (
    <header className={printHidden ? 'mb-4 print:hidden' : 'mb-4'}>
      <div className="card-lodge p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-3">
          {children}
          <div className="ml-auto flex items-center gap-2">{actions}</div>
        </div>
      </div>
    </header>
  )
}
