import type { ReactNode } from 'react'

import { Card } from './CardSurface'

/**
 * Session header card: a lodge `Card` (kit/CardSurface.tsx) holding the title switcher and its controls on the left and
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
        <Card pad="3-4">
          <div className="flex items-center gap-3">
            {children}
            <div className="ml-auto flex items-center gap-2">{actions}</div>
          </div>
        </Card>
      </div>
    )
  }
  return (
    <header className={printHidden ? 'mb-4 print:hidden' : 'mb-4'}>
      <Card pad="3-4">
        <div className="flex flex-wrap items-center gap-3">
          {children}
          <div className="ml-auto flex items-center gap-2">{actions}</div>
        </div>
      </Card>
    </header>
  )
}
