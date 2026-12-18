import { Dialog, DialogPanel, DialogTitle } from '@headlessui/react'
import type { ReactElement, ReactNode } from 'react'

/**
 * The right-hand sheet (capture C1, provisional): Headless `Dialog` with a scrim, a positioner and a
 * `max-w-md` panel. The Dialog moves in whole (its Escape and focus are Headless's own); what the sheet
 * holds is the caller's.
 */
export interface SideSheetProps {
  open: boolean
  onClose: () => void
  children: ReactNode
}

export function SideSheet({ open, onClose, children }: SideSheetProps): ReactElement {
  return (
    <Dialog open={open} onClose={onClose} className="relative z-50">
      <div className="fixed inset-0 bg-black/30" aria-hidden="true" />
      <div className="fixed inset-y-0 right-0 flex max-w-full pl-10">
        <DialogPanel className="bg-card flex w-screen max-w-md flex-col gap-4 overflow-y-auto p-6 shadow-xl">
          {children}
        </DialogPanel>
      </div>
    </Dialog>
  )
}

export function SideSheetTitle({ children }: { children: ReactNode }): ReactElement {
  return <DialogTitle className="font-display text-lg font-bold">{children}</DialogTitle>
}
