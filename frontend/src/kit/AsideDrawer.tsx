import type { ReactElement, ReactNode } from 'react'

/**
 * The solver run drawer's frame (capture C1, provisional): a scrim and a 600px aside under the top bar.
 * Look only: Escape, focus and the title's id stay with the caller.
 */
export interface AsideDrawerProps {
  titleId: string
  onClose: () => void
  children: ReactNode
}

export function AsideDrawer({ titleId, onClose, children }: AsideDrawerProps): ReactElement {
  return (
    <>
      <div onClick={onClose} className="fixed inset-0 z-30 bg-black/30" aria-hidden />
      <aside
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="border-border bg-card text-foreground fixed top-16 right-0 bottom-0 z-40 w-[600px] overflow-y-auto border-l shadow-2xl"
      >
        {children}
      </aside>
    </>
  )
}
